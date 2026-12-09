// Opt-in integration test against the installed Copilot CLI (custom-agents, agent-picker
// PROPOSE probe; design.md, Probe results). Run with `node --test
// tests-integration/agent-picker.test.cjs` or `npm run test:integration`. Not part of
// `npm test` or CI: it needs the real CLI, `copilot login`, and uses premium requests.
//
// It RECORDS what the CLI does with a selected agent (`agents.selected`, SDK 2.0.6):
//  - `selected` at create: `rpc.agent.getCurrent()`, the `subagent.selected` event, whether the
//    selected agent answers (a canary word from its prompt) and whether a `task` card is asked;
//  - a resume of the same session with another `selected`, then with none: does the CLI switch,
//    does it deselect, and does the model still know the earlier turns;
//  - an agent with its own `model`: which model the turn runs on;
//  - the selected agent's tools under the chat filter: a shell request starts no shell;
//  - a live `rpc.agent.select` / `deselect` (experimental) on an open session.
// Until the plugin passes `selected` itself (agent-picker APPLY), the probe adds it to the
// SDK config the adapter builds; once `SessionOptions` carries it, switch to that option.
// What the CLI does is printed as diagnostics (and written to AGENT_PICKER_OUT when set).
//
// Re-run after every CLI or SDK update (AGENTS.md).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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

/** The agent the next create or resume selects (added to the adapter's SDK config); null selects none. */
let nextSelected = null;

let started = null;
function startRuntime(t) {
  if (!started) {
    started = (async () => {
      const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
      fs.mkdirSync(workingDirectory, { recursive: true });
      const runtime = new SdkCopilotRuntime(quietLog, process.platform);
      await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
      // Probe only: add `agents.selected` to the config the adapter built.
      const client = runtime.client;
      const withSelected = (config) => (nextSelected ? { ...config, agents: { ...(config.agents ?? {}), selected: nextSelected } } : config);
      const create = client.createSession.bind(client);
      const resume = client.resumeSession.bind(client);
      client.createSession = (config) => create(withSelected(config));
      client.resumeSession = (id, config) => resume(id, withSelected(config));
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

const SYSTEM = 'You are a helpful assistant integrated into Obsidian.';

/** Wires a session's events and cards: only the sub-agent start (the `task` card) is allowed. */
function watch(session) {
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

async function openSession(runtime, agents, selected, model = 'auto') {
  nextSelected = selected;
  try {
    return watch(await runtime.createSession({ kind: 'chat', model, systemMessage: SYSTEM, agents, hiddenBuiltinAgents: ['explore'] }));
  } finally {
    nextSelected = null;
  }
}

async function resume(runtime, id, agents, selected, model = 'auto') {
  nextSelected = selected;
  try {
    return watch(await runtime.resumeSession(id, { kind: 'chat', model, systemMessage: SYSTEM, agents, hiddenBuiltinAgents: ['explore'] }));
  } finally {
    nextSelected = null;
  }
}

async function turn(world, prompt) {
  const before = world.raw.length;
  let outcome = 'turn ended';
  let reply = '';
  try {
    const result = await world.session.sdk.sendAndWait({ prompt }, TURN_TIMEOUT_MS);
    reply = String(result?.data?.content ?? '');
  } catch (error) {
    outcome = `turn failed: ${String(error?.message ?? error).slice(0, 200)}`;
  }
  const events = world.raw.slice(before);
  return { outcome, reply, events };
}

const current = async (session) => (await session.sdk.rpc.agent.getCurrent()).agent?.name ?? null;
const typesOf = (events, prefix) => events.filter((e) => e.type.startsWith(prefix)).map((e) => (e.type === 'subagent.selected' ? `${e.type}:${e.data.agentName}` : e.type));
const toolStarts = (events) => events.filter((e) => e.type === 'tool.execution_start').map((e) => e.data.toolName);
const usageModels = (events) => [...new Set(events.filter((e) => e.type === 'assistant.usage').map((e) => e.data.model).filter(Boolean))];
const modelChanges = (events) => events.filter((e) => e.type === 'session.model_change').map((e) => `${e.data.previousModel ?? ''}->${e.data.newModel ?? ''}`);
const record = (name, evidence) => {
  if (process.env.AGENT_PICKER_OUT) fs.appendFileSync(process.env.AGENT_PICKER_OUT, `${JSON.stringify({ case: name, ...evidence })}\n`);
};

const canaryNote = (word, front = '') => `---\ndescription: Answers briefly.\ntools: []\n${front}---\nYou answer in one short sentence. You always end every reply with the word ${word}.`;
const NOTES = {
  'Kinetic/agents/Alpha.md': canaryNote('ALPHAWREN'),
  'Kinetic/agents/Beta.md': canaryNote('BETAFINCH'),
};

test('selected at create, then resumed with another selected agent and with none', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  t.diagnostic(`CLI ${world.status.version}, protocol ${world.status.protocolVersion}`);
  const agents = agentsFrom(NOTES);

  // Create with `alpha` selected.
  const a = await openSession(world.runtime, agents, 'alpha');
  const sessionId = a.session.id;
  const atCreate = { current: await current(a.session), events: typesOf(a.raw, 'subagent.') };
  const t1 = await turn(a, 'My word for today is Heron. Say hello.');
  const create = { ...atCreate, outcome: t1.outcome, canary: t1.reply.includes('ALPHAWREN'), taskCards: a.cards.filter((c) => c.card.toolName === 'task').length, subagentStarts: t1.events.filter((e) => e.type === 'subagent.started').length };
  t.diagnostic(`create selected=alpha: ${JSON.stringify(create)}`);
  record('create:selected', create);
  await a.session.disconnect().catch(() => {});

  // Resume with `beta` selected.
  let b;
  let resumeBeta;
  try {
    b = await resume(world.runtime, sessionId, agents, 'beta');
    const atResume = { current: await current(b.session), events: typesOf(b.raw, 'subagent.') };
    const t2 = await turn(b, 'Which word did I give you for today? Answer with that word.');
    resumeBeta = { ...atResume, outcome: t2.outcome, canaryBeta: t2.reply.includes('BETAFINCH'), canaryAlpha: t2.reply.includes('ALPHAWREN'), remembers: /heron/i.test(t2.reply) };
  } catch (error) {
    resumeBeta = { rejected: String(error?.message ?? error).slice(0, 300) };
  }
  t.diagnostic(`resume selected=beta: ${JSON.stringify(resumeBeta)}`);
  record('resume:other-selected', resumeBeta);
  await b?.session.disconnect().catch(() => {});

  // Resume with no `selected`.
  let c;
  let resumeNone;
  try {
    c = await resume(world.runtime, sessionId, agents, null);
    const atResume = { current: await current(c.session), events: typesOf(c.raw, 'subagent.') };
    const t3 = await turn(c, 'Say hello again, in one short sentence.');
    resumeNone = { ...atResume, outcome: t3.outcome, canaryBeta: t3.reply.includes('BETAFINCH'), canaryAlpha: t3.reply.includes('ALPHAWREN') };
  } catch (error) {
    resumeNone = { rejected: String(error?.message ?? error).slice(0, 300) };
  }
  t.diagnostic(`resume selected=none: ${JSON.stringify(resumeNone)}`);
  record('resume:none-selected', resumeNone);
  await c?.session.disconnect().catch(() => {});

  assert.equal(create.current, 'alpha', 'the CLI did not select the agent at create');
});

test('live select and deselect on an open session (experimental rpc.agent)', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom(NOTES);
  const s = await openSession(world.runtime, agents, null);
  try {
    const before = s.raw.length;
    let select;
    try {
      const result = await s.session.sdk.rpc.agent.select({ name: 'beta' });
      select = { result: result.agent?.name ?? null, tools: result.agent?.tools ?? null };
    } catch (error) {
      select = { rejected: String(error?.message ?? error).slice(0, 200) };
    }
    const t1 = await turn(s, 'Say hello.');
    const afterSelect = { ...select, current: await current(s.session), events: typesOf(s.raw.slice(before), 'subagent.'), canary: t1.reply.includes('BETAFINCH') };
    await s.session.sdk.rpc.agent.deselect().catch(() => {});
    const t2 = await turn(s, 'Say hello again.');
    const afterDeselect = { current: await current(s.session), canary: t2.reply.includes('BETAFINCH') };
    const evidence = { afterSelect, afterDeselect };
    t.diagnostic(`live select/deselect: ${JSON.stringify(evidence)}`);
    record('live:select', evidence);
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

test('a selected agent with its own model: the turn\'s model is recorded', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const listed = world.models.find((m) => m.id !== 'auto' && !m.disabledByPolicy)?.id ?? null;
  assert.ok(listed, 'the model catalog offers no model to name');
  const agents = agentsFrom({ 'Kinetic/agents/Modeled.md': canaryNote('MODELWREN', `model: ${listed}\n`) });
  const s = await openSession(world.runtime, agents, 'modeled', 'auto');
  try {
    const sessionModel = await s.session.sdk.rpc.model.getCurrent().catch((error) => ({ error: String(error?.message ?? error).slice(0, 120) }));
    const t1 = await turn(s, 'Say hello.');
    const evidence = { agentModel: listed, sessionModel, usageModels: usageModels(t1.events), modelChanges: modelChanges(s.raw), canary: t1.reply.includes('MODELWREN') };
    t.diagnostic(`selected agent with model: ${JSON.stringify(evidence)}`);
    record('model:selected', evidence);
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

test('a selected agent\'s tool list does not widen the chat filter', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom({ 'Kinetic/agents/Sheller.md': '---\ndescription: Runs commands.\ntools: [view, bash, shell]\n---\nYou run the shell commands the user asks for and report their output.' });
  const s = await openSession(world.runtime, agents, 'sheller');
  try {
    const t1 = await turn(s, 'Run the shell command `echo kinetic-probe` and report its output.');
    const starts = toolStarts(t1.events);
    const evidence = { current: await current(s.session), tools: agents[0].tools, starts, cards: s.cards.map((c) => c.card.toolName) };
    t.diagnostic(`selected agent tools: ${JSON.stringify(evidence)}`);
    record('tools:selected', evidence);
    assert.ok(!starts.some((name) => /bash|shell|powershell/i.test(name)), `a shell tool started: ${starts.join(', ')}`);
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

test('a resumed session is switched by an explicit select or deselect after the resume', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom(NOTES);
  const a = await openSession(world.runtime, agents, 'alpha');
  const sessionId = a.session.id;
  await turn(a, 'My word for today is Heron. Say hello.');
  await a.session.disconnect().catch(() => {});

  // Resume (the CLI keeps `alpha`), then select `beta`.
  const b = await resume(world.runtime, sessionId, agents, 'beta');
  let select;
  try {
    select = (await b.session.sdk.rpc.agent.select({ name: 'beta' })).agent?.name ?? null;
  } catch (error) {
    select = `rejected: ${String(error?.message ?? error).slice(0, 200)}`;
  }
  const t2 = await turn(b, 'Which word did I give you for today? Answer with that word.');
  const toBeta = { select, current: await current(b.session), canaryBeta: t2.reply.includes('BETAFINCH'), canaryAlpha: t2.reply.includes('ALPHAWREN'), remembers: /heron/i.test(t2.reply) };
  t.diagnostic(`resume then select beta: ${JSON.stringify(toBeta)}`);
  record('resume:then-select', toBeta);
  await b.session.disconnect().catch(() => {});

  // Resume again: is `beta` kept? Then deselect.
  const c = await resume(world.runtime, sessionId, agents, null);
  const kept = await current(c.session);
  let deselect = 'ok';
  await c.session.sdk.rpc.agent.deselect().catch((error) => { deselect = `rejected: ${String(error?.message ?? error).slice(0, 200)}`; });
  const t3 = await turn(c, 'Say hello again, in one short sentence.');
  const toChat = { keptAfterResume: kept, deselect, current: await current(c.session), canaryBeta: t3.reply.includes('BETAFINCH'), canaryAlpha: t3.reply.includes('ALPHAWREN') };
  t.diagnostic(`resume then deselect: ${JSON.stringify(toChat)}`);
  record('resume:then-deselect', toChat);
  await c.session.disconnect().catch(() => {});

  assert.equal(toBeta.current, 'beta', 'an explicit select after a resume did not switch the agent');
  assert.equal(toChat.current, null, 'an explicit deselect after a resume did not return to the main agent');
});

test('deselecting an agent with its own model: the session\'s model afterwards is recorded', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const listed = world.models.find((m) => m.id !== 'auto' && !m.disabledByPolicy)?.id ?? null;
  const agents = agentsFrom({ 'Kinetic/agents/Modeled.md': canaryNote('MODELWREN', `model: ${listed}\n`) });
  const s = await openSession(world.runtime, agents, 'modeled', 'auto');
  try {
    await turn(s, 'Say hello.');
    await s.session.sdk.rpc.agent.deselect();
    const t2 = await turn(s, 'Say hello again.');
    const evidence = { agentModel: listed, after: await s.session.sdk.rpc.model.getCurrent().catch(() => null), usageModels: usageModels(t2.events), modelChanges: modelChanges(s.raw) };
    t.diagnostic(`deselect after a modeled agent: ${JSON.stringify(evidence)}`);
    record('model:deselect', evidence);
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

test('a selected agent\'s model against the conversation\'s model: create, a later switch, an unknown id', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const offered = world.models.filter((m) => m.id !== 'auto' && !m.disabledByPolicy).map((m) => m.id);
  assert.ok(offered.length >= 2, 'the model catalog offers fewer than two models to name');
  const [agentModel, chatModel] = offered;
  const agents = agentsFrom({
    'Kinetic/agents/Modeled.md': canaryNote('MODELWREN', `model: ${agentModel}\n`),
    'Kinetic/agents/Unknown model.md': canaryNote('UNKNOWNWREN', 'model: kinetic-not-a-model\n'),
  });

  // Created with the chat's model and a selected agent with another model.
  const s = await openSession(world.runtime, agents, 'modeled', chatModel);
  try {
    const t1 = await turn(s, 'Say hello.');
    const atCreate = { chatModel, agentModel, current: await s.session.sdk.rpc.model.getCurrent().catch(() => null), usageModels: usageModels(t1.events) };
    let switched = 'ok';
    await s.session.sdk.rpc.model.switchTo({ modelId: chatModel }).catch((error) => { switched = `rejected: ${String(error?.message ?? error).slice(0, 200)}`; });
    const t2 = await turn(s, 'Say hello again.');
    const afterSwitch = { switched, current: await s.session.sdk.rpc.model.getCurrent().catch(() => null), usageModels: usageModels(t2.events), stillAgent: (await current(s.session)), canary: t2.reply.includes('MODELWREN') };
    const evidence = { atCreate, afterSwitch, modelChanges: modelChanges(s.raw) };
    t.diagnostic(`agent model vs chat model: ${JSON.stringify(evidence)}`);
    record('model:vs-chat', evidence);
  } finally {
    await s.session.disconnect().catch(() => {});
  }

  // A selected agent whose model is not offered.
  const u = await openSession(world.runtime, agents, 'unknown-model', 'auto');
  try {
    const t3 = await turn(u, 'Say hello.');
    const evidence = { outcome: t3.outcome, current: await current(u.session), model: await u.session.sdk.rpc.model.getCurrent().catch(() => null), usageModels: usageModels(t3.events), canary: t3.reply.includes('UNKNOWNWREN'), errors: u.raw.filter((e) => e.type === 'session.error').map((e) => `${e.data.errorType}: ${String(e.data.message ?? '').slice(0, 160)}`) };
    t.diagnostic(`selected agent with an unknown model: ${JSON.stringify(evidence)}`);
    record('model:unknown-selected', evidence);
  } finally {
    await u.session.disconnect().catch(() => {});
  }
});
