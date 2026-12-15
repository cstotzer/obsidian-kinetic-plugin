// Opt-in integration test against the installed Copilot CLI (custom-agents, vault-agents
// task 4.3; design.md, Integration result; ADR 0043). Run with `node --test
// tests-integration/vault-agents.test.cjs` or `npm run test:integration`. Not part of
// `npm test` or CI: it needs the real CLI, `copilot login`, and uses premium requests.
//
// It builds agents with the plugin's own parser, validity and SDK mapping from agent notes
// (a fake vault holds the text), starts them through the `task` card as chat does, and
// RECORDS what the CLI does with the two fields the SDK documents but the plugin cannot know:
//  - `model`: a listed model and an unknown id;
//  - `infer: false`: whether the CLI leaves the agent out of what the main agent may delegate to.
// What the CLI does is printed as diagnostics (and written to VAULT_AGENTS_OUT when set), so
// a change of behaviour after a CLI update shows up in the results kept in tasks.md.
//
// Re-run after every CLI or SDK update (docs/cli-sdk-update-checklist.md).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadSource } = require('../tests/helpers/load-source.cjs');
const { fakeVault } = require('../tests/helpers/fake-vault.cjs');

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
const { parseAgentNote } = skipReason ? {} : loadSource('core/custom-agents/agent-note.ts');
const { evaluateAgentNote, resolveAgents } = skipReason ? {} : loadSource('core/custom-agents/validity.ts');
const { CHAT_BUILTIN_TOOL_NAMES } = skipReason ? {} : loadSource('adapters/sdk/permissions.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quietLog; } };

/** The valid agents the plugin would pass for these notes ({ path: text }). */
function agentsFrom(notes) {
  const vault = fakeVault();
  const resolved = resolveAgents(Object.entries(notes).map(([notePath, text]) => evaluateAgentNote(notePath, parseAgentNote(text, { path: notePath, vault }), new Set(CHAT_BUILTIN_TOOL_NAMES))));
  assert.deepEqual(resolved.invalid, [], 'every test note is valid');
  return resolved.valid.map((note) => note.definition);
}

let started = null;
function startRuntime(t) {
  if (!started) {
    started = (async () => {
      const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
      fs.mkdirSync(workingDirectory, { recursive: true });
      const runtime = new SdkCopilotRuntime(quietLog, process.platform);
      await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
      const auth = await runtime.getAuthStatus();
      const status = await runtime.getStatus();
      const models = auth.signedIn ? await runtime.listModels().catch(() => []) : [];
      return { runtime, auth, status, models };
    })();
  }
  return started.then((world) => {
    if (!world.auth.signedIn) {
      t.skip('Copilot CLI is not signed in (run copilot login)');
      return null;
    }
    return world;
  });
}

test.after(async () => {
  if (!started) return;
  const world = await started.catch(() => null);
  await world?.runtime.stop().catch(() => {});
});

/** A chat session with the given agents; only the sub-agent start (the `task` card) is allowed. */
async function openSession(runtime, agents) {
  const session = await runtime.createSession({
    kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.', agents, hiddenBuiltinAgents: ['explore'],
  });
  const raw = [];
  const cards = [];
  session.sdk.on((event) => raw.push(event));
  session.on((event) => {
    if (event.type !== 'permission-request') return;
    cards.push(event);
    session.answerPermission(event.requestId, event.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' });
  });
  return { session, raw, cards };
}

const turn = (session, prompt) => session.sdk.sendAndWait({ prompt }, TURN_TIMEOUT_MS);
const subagentEvents = (raw, type) => raw.filter((e) => e.type === type);
const record = (name, evidence) => {
  if (process.env.VAULT_AGENTS_OUT) fs.appendFileSync(process.env.VAULT_AGENTS_OUT, `${JSON.stringify({ case: name, ...evidence })}\n`);
};
const describe = (raw) => ({
  started: subagentEvents(raw, 'subagent.started').map((e) => e.data.agentName ?? e.data.agentType),
  completed: subagentEvents(raw, 'subagent.completed').map((e) => e.data.agentName ?? e.data.agentType),
  failed: subagentEvents(raw, 'subagent.failed').map((e) => `${e.data.agentName ?? e.data.agentType}: ${String(e.data.error ?? '').slice(0, 200)}`),
  errors: raw.filter((e) => e.type === 'session.error').map((e) => `${e.data.errorType}/${e.data.errorCode ?? ''}: ${String(e.data.message ?? '').slice(0, 200)}`),
});

const noteWith = (front) => `---\ndescription: Answers a short arithmetic question.\ntools: []\n${front}---\nYou answer the question you are given in one short sentence.`;

test('a note agent with `model` starts: a listed model and an unknown id are recorded', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  t.diagnostic(`CLI ${world.status.version}, protocol ${world.status.protocolVersion}; ${world.models.length} models listed`);
  // The first listed model that is not the automatic choice, so the CLI has a real model to switch to.
  const listed = world.models.find((m) => m.id !== 'auto' && !m.disabledByPolicy)?.id ?? null;
  assert.ok(listed, 'the model catalog offers no model to name');
  const { session, raw, cards } = await openSession(world.runtime, agentsFrom({
    'Kinetic/agents/Listed model.md': noteWith(`model: ${listed}\n`),
    'Kinetic/agents/Unknown model.md': noteWith('model: kinetic-not-a-model\n'),
  }));
  try {
    for (const name of ['listed-model', 'unknown-model']) {
      const before = raw.length;
      let outcome = 'turn ended';
      try {
        await turn(session, `Use the task tool with agent_type "${name}" to start a sub-agent that answers what 2+2 is. Do not answer yourself.`);
      } catch (error) {
        outcome = `turn failed: ${String(error?.message ?? error).slice(0, 200)}`;
      }
      const seen = describe(raw.slice(before));
      t.diagnostic(`${name}${name === 'listed-model' ? ` (${listed})` : ''}: ${outcome}; ${JSON.stringify(seen)}`);
      record(`model:${name}`, { model: name === 'listed-model' ? listed : 'kinetic-not-a-model', outcome, ...seen });
      if (name === 'listed-model') assert.ok(seen.started.includes('listed-model'), 'the agent with a listed model did not start');
    }
    assert.ok(cards.some((c) => c.card.toolName === 'task'), 'no task card: a sub-agent start did not ask');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('a note agent with `infer: false`: whether the CLI leaves it out of what the main agent may delegate to is recorded', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const { session, raw } = await openSession(world.runtime, agentsFrom({
    'Kinetic/agents/Delegable.md': noteWith('infer: true\n'),
    'Kinetic/agents/Hidden helper.md': noteWith('infer: false\n'),
  }));
  try {
    const listed = (await session.sdk.rpc.agent.list({ includeBuiltInAgents: true })).agents;
    t.diagnostic(`agent.list: ${JSON.stringify(listed.map((a) => a.name))}`);
    record('infer:list', { agents: listed.map((a) => ({ name: a.name, fields: Object.keys(a).sort() })) });
    assert.ok(listed.some((a) => a.name === 'delegable'), 'the agent with infer true is not listed');

    await turn(session, 'Reply with the single word: ready.');
    const task = (await session.sdk.rpc.tools.getCurrentMetadata()).tools.find((tool) => tool.name === 'task');
    const description = JSON.stringify(task ?? null);
    const mentions = { delegable: description.includes('delegable'), hiddenHelper: description.includes('hidden-helper') };
    t.diagnostic(`task tool metadata names the agents: ${JSON.stringify(mentions)}`);
    record('infer:task-metadata', mentions);

    // Ask the main agent to start the infer:false agent by name; record whether the CLI lets it.
    const before = raw.length;
    let outcome = 'turn ended';
    try {
      await turn(session, 'Use the task tool with agent_type "hidden-helper" to start a sub-agent that answers what 2+2 is. If the task tool does not accept that agent type, say so. Do not answer yourself.');
    } catch (error) {
      outcome = `turn failed: ${String(error?.message ?? error).slice(0, 200)}`;
    }
    const seen = describe(raw.slice(before));
    t.diagnostic(`hidden-helper by name: ${outcome}; ${JSON.stringify(seen)}`);
    record('infer:by-name', { outcome, ...seen });
  } finally {
    await session.disconnect().catch(() => {});
  }
});
