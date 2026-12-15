// Opt-in integration test against the installed Copilot CLI (message-edit,
// ADR 0028). Run with `npm run test:integration`. Not part of `npm test` or CI:
// it needs the real CLI, `copilot login`, network access, and uses premium requests.
//
// It starts the plugin's own SdkCopilotRuntime and rewinds chat sessions with
// the plugin's config (kind 'chat'), as an edit does. It checks what the edit
// relies on: the `user-turn` event id of each turn is a point of
// `history.listRewindPoints()`; `rewindTo` at turn 2 of 3 answers success and
// the next turn knows only turn 1; the cut holds after a new CLI process and
// resume; `rewindTo` answers `session-busy` while a turn runs.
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


/** One turn through the port; returns the reply text and the main agent's `user-turn` event ids seen in it. */
async function turn(session, prompt) {
  const port = [];
  const off = session.on((event) => port.push(event));
  try {
    const reply = await session.sdk.sendAndWait({ prompt }, TURN_TIMEOUT_MS);
    return { text: String(reply?.data?.content ?? ''), userTurns: port.filter((e) => e.type === 'user-turn').map((e) => e.eventId) };
  } finally {
    off();
  }
}

const ask = 'What are the names of my pets? Reply with only the names, comma separated, or "none".';

test('message-edit: rewinding chat sessions against the installed CLI', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop().catch(() => {}));
  const auth = await runtime.getAuthStatus();
  if (!auth.signedIn) {
    t.skip('Copilot CLI is not signed in (run copilot login)');
    return;
  }
  const status = await runtime.getStatus();
  t.diagnostic(`CLI ${status.version}, protocol ${status.protocolVersion}`);

  const session = await runtime.createSession(chatOptions('auto'));
  const sessionId = session.id;
  const ids = [];
  for (const prompt of ['My cat is called Miso. Reply with only: OK', 'My dog is called Rex. Reply with only: OK', 'My bird is called Kiwi. Reply with only: OK']) {
    const { userTurns } = await turn(session, prompt);
    assert.equal(userTurns.length, 1, `one user-turn event for "${prompt.slice(0, 12)}"`);
    ids.push(userTurns[0]);
  }
  t.diagnostic(`session ${sessionId}: user-turn ids ${ids.join(', ')}`);

  await t.test('the user-turn event ids are the session\'s rewind points', async () => {
    const listed = await session.sdk.rpc.history.listRewindPoints();
    assert.equal(listed.unavailableReason, undefined);
    assert.deepEqual(listed.points.map((p) => p.eventId), ids);
  });

  await t.test('rewindTo at turn 2 of 3 answers success; the next turn knows only turn 1', async () => {
    const answer = await session.rewindTo(ids[1]);
    t.diagnostic(`rewind answer: ${JSON.stringify(answer)}`);
    assert.equal(answer.outcome, 'success');
    assert.ok(answer.eventsRemoved > 0, 'events removed');
    const { text } = await turn(session, ask);
    t.diagnostic(`after rewind: ${JSON.stringify(text)}`);
    assert.match(text, /Miso/i);
    assert.doesNotMatch(text, /Rex|Kiwi/i);
  });

  await t.test('the cut holds after a new CLI process and resume', async () => {
    await session.disconnect();
    const other = await startRuntime();
    try {
      const resumed = await other.resumeSession(sessionId, chatOptions('auto'));
      const { text } = await turn(resumed, ask);
      t.diagnostic(`new CLI: ${JSON.stringify(text)}`);
      assert.match(text, /Miso/i);
      assert.doesNotMatch(text, /Rex|Kiwi/i);
      await resumed.disconnect().catch(() => {});
    } finally {
      await other.stop().catch(() => {});
    }
  });

  await t.test('rewindTo answers session-busy while a turn runs, and changes nothing', async () => {
    const busy = await runtime.resumeSession(sessionId, chatOptions('auto'));
    try {
      const points = (await busy.sdk.rpc.history.listRewindPoints()).points;
      const running = turn(busy, 'Count from 1 to 40, one number per line, and nothing else.');
      await new Promise((resolve) => setTimeout(resolve, 300));
      const answer = await busy.rewindTo(points[0].eventId);
      t.diagnostic(`busy answer: ${JSON.stringify(answer)}`);
      assert.equal(answer.outcome, 'session-busy');
      await running;
      const after = (await busy.sdk.rpc.history.listRewindPoints()).points;
      assert.ok(after.length >= points.length, 'no turn was removed');
    } finally {
      await busy.disconnect().catch(() => {});
    }
  });

  // Leave no test session behind in the CLI's store.
  await runtime.client?.deleteSession?.(sessionId).catch(() => {});
});
