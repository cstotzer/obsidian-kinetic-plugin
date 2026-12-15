// Opt-in integration test against the installed Copilot CLI (conversation-resume,
// ADR 0026). Run with `npm run test:integration`. Not part of `npm test` or CI:
// it needs the real CLI, `copilot login`, network access, and uses premium requests.
//
// It starts the plugin's own SdkCopilotRuntime and resumes chat sessions with
// the plugin's config (kind 'chat': tool filter, hook, broker, managed rules),
// as the chat does after a switch, a restart or a model change. It checks what
// the chat relies on: a resumed session keeps the earlier turns, also from a
// new CLI process; it accepts another model and another system message; an
// unknown id rejects (the chat then falls back to a new session); and the first
// turn after a resume does not replay earlier events into the turn.
//
// Re-run after every CLI or SDK update (docs/cli-sdk-update-checklist.md).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadSource } = require('../tests/helpers/load-source.cjs');

const TURN_TIMEOUT_MS = 180_000;
const WORD = 'Heron';

function findCli() {
  if (process.env.COPILOT_CLI_PATH) {
    return fs.existsSync(process.env.COPILOT_CLI_PATH) ? process.env.COPILOT_CLI_PATH : null;
  }
  for (const candidate of ['/opt/homebrew/bin/copilot', '/usr/local/bin/copilot']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['copilot'], { encoding: 'utf8' })
      .trim().split(/\r?\n/)[0];
    return found && fs.existsSync(found) ? found : null;
  } catch {
    return null;
  }
}

// Mirrors the plugin's restricted CLI environment on macOS/Linux (src/main.ts).
function cliEnvironment() {
  if (process.platform === 'win32') return { ...process.env };
  return { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' };
}

let sdk;
try {
  sdk = require('@microsoft/copilot-sdk');
} catch {
  sdk = null;
}

const cliPath = findCli();
const skipReason = !sdk
  ? '@microsoft/copilot-sdk is not installed (run npm install)'
  : !cliPath
    ? 'Copilot CLI not found (install it or set COPILOT_CLI_PATH)'
    : null;

const { getWorkspaceDirectory } = loadSource('adapters/node/workspace-directory.ts');
const { SdkCopilotRuntime } = skipReason ? {} : loadSource('adapters/sdk/copilot-runtime.ts');
const { chatSystemMessage } = loadSource('core/chat-session/session-manager.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quietLog; } };

async function startRuntime() {
  const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
  fs.mkdirSync(workingDirectory, { recursive: true });
  const runtime = new SdkCopilotRuntime(quietLog, process.platform);
  await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
  return runtime;
}

const chatOptions = (model, writesOn = false) => ({ kind: 'chat', model, systemMessage: chatSystemMessage(writesOn), tools: [], agents: [], hiddenBuiltinAgents: ['explore'] });

/** One turn through the raw SDK session; returns the reply text and the raw events of the turn. */
async function turn(session, prompt) {
  const raw = [];
  const port = [];
  const offRaw = session.sdk.on((event) => raw.push(event));
  const offPort = session.on((event) => port.push(event));
  try {
    const reply = await session.sdk.sendAndWait({ prompt }, TURN_TIMEOUT_MS);
    return { text: String(reply?.data?.content ?? ''), raw, port };
  } finally {
    offRaw();
    offPort();
  }
}

const usedModels = (raw) => [...new Set(raw.filter((e) => e.type === 'assistant.usage').map((e) => e.data?.model).filter(Boolean))];

test('conversation-resume: resumed chat sessions against the installed CLI', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop().catch(() => {}));
  const auth = await runtime.getAuthStatus();
  if (!auth.signedIn) {
    t.skip('Copilot CLI is not signed in (run copilot login)');
    return;
  }
  const status = await runtime.getStatus();
  t.diagnostic(`CLI ${status.version}, protocol ${status.protocolVersion}`);

  // The conversation's first session: remember a word, then leave it (disconnect keeps it on disk).
  const first = await runtime.createSession(chatOptions('auto'));
  const sessionId = first.id;
  const told = await turn(first, `Remember the word ${WORD}. Reply with only: OK`);
  t.diagnostic(`first session ${sessionId}: ${JSON.stringify(told.text.slice(0, 40))}`);
  await first.disconnect();

  await t.test('a resumed session keeps the earlier turns, and the first turn after it replays nothing', async () => {
    const resumed = await runtime.resumeSession(sessionId, chatOptions('auto'));
    try {
      assert.equal(resumed.id, sessionId);
      const { text, port } = await turn(resumed, 'Which word did I ask you to remember? Reply with only the word.');
      t.diagnostic(`same CLI: ${JSON.stringify(text)}`);
      assert.match(text, new RegExp(WORD, 'i'));
      const messages = port.filter((e) => e.type === 'message').map((e) => e.content);
      assert.ok(messages.every((m) => !/^OK\.?$/i.test(m.trim())), `an earlier reply was replayed into the turn: ${JSON.stringify(messages)}`);
    } finally {
      await resumed.disconnect().catch(() => {});
    }
  });

  await t.test('a new CLI process resumes it too (after an Obsidian restart)', async () => {
    const other = await startRuntime();
    try {
      const resumed = await other.resumeSession(sessionId, chatOptions('auto'));
      const { text } = await turn(resumed, 'Which word did I ask you to remember? Reply with only the word.');
      t.diagnostic(`new CLI: ${JSON.stringify(text)}`);
      assert.match(text, new RegExp(WORD, 'i'));
      await resumed.disconnect().catch(() => {});
    } finally {
      await other.stop().catch(() => {});
    }
  });

  await t.test('resume with another model and another system message', async () => {
    const models = (await runtime.listModels()).filter((m) => !m.disabledByPolicy && m.id !== 'auto');
    const model = models[0]?.id;
    if (!model) {
      t.skip('no second model offered');
      return;
    }
    let resumed;
    try {
      resumed = await runtime.resumeSession(sessionId, chatOptions(model, true));
    } catch (error) {
      // The chat falls back to a new session with the "earlier turns" line (design.md Decision 3).
      t.diagnostic(`resume with model ${model} was rejected: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
    try {
      const { text, raw } = await turn(resumed, 'Which word did I ask you to remember? Reply with only the word.');
      t.diagnostic(`model ${model}: ${JSON.stringify(text)}; usage models ${JSON.stringify(usedModels(raw))}`);
      assert.match(text, new RegExp(WORD, 'i'));
      const used = usedModels(raw);
      if (used.length) assert.ok(used.includes(model), `ran with ${used.join(', ')}, not ${model}`);
    } finally {
      await resumed.disconnect().catch(() => {});
    }
  });

  await t.test('resuming an unknown session id rejects', async () => {
    const unknown = crypto.randomUUID();
    await assert.rejects(runtime.resumeSession(unknown, chatOptions('auto')), (error) => {
      t.diagnostic(`unknown id: ${error instanceof Error ? error.message : String(error)}`);
      return true;
    });
  });

  // Leave no test session behind in the CLI's store.
  await runtime.client?.deleteSession?.(sessionId).catch(() => {});
});
