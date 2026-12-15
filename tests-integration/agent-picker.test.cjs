// Opt-in integration test against the installed Copilot CLI (custom-agents, agent-picker
// PROPOSE probe; design.md, Probe results). Run with `node --test
// tests-integration/agent-picker.test.cjs` or `npm run test:integration`. Not part of
// `npm test` or CI: it needs the real CLI, `copilot login`, and uses premium requests.
//
// It asserts what the PLUGIN does with the CLI through `SessionOptions.selectedAgent` /
// `deselectAgent` (agent-picker ADR 0044) and RECORDS what the CLI does on its own:
//  - create with `selectedAgent`: the agent answers (a canary word), no `task` card;
//  - a resume with another agent: the adapter's `rpc.agent.select` after the resume switches it
//    and the earlier turn is known;
//  - a plain "Chat" resume makes no `rpc.agent` request and the main agent answers;
//  - a "Chat" resume with `deselectAgent` after a note agent returns to the main agent;
//  - the selected agent's tools under the chat filter: a shell request starts no shell;
//  - a selected agent with an offered `model` runs on it; one passed without its `model`
//    (the plugin's rule for a model that is not offered) keeps the chat's model;
//  - CLI-only observations (resume ignores `selected`, `subagent.selected` on resume, the
//    agent's `model` against `rpc.model.switchTo`, `sql`) stay diagnostics.
// What the CLI does is printed as diagnostics (and written to AGENT_PICKER_OUT when set).
//
// Re-run after every CLI or SDK update (docs/cli-sdk-update-checklist.md).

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

/** The `rpc.agent` requests the adapter made after resumes, in order (the spy below). */
const agentRequests = [];

let started = null;
function startRuntime(t) {
  if (!started) {
    started = (async () => {
      const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
      fs.mkdirSync(workingDirectory, { recursive: true });
      const runtime = new SdkCopilotRuntime(quietLog, process.platform);
      await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
      // Spy only: record the experimental agent requests the adapter makes on a resumed session.
      const client = runtime.client;
      const resumeSdk = client.resumeSession.bind(client);
      client.resumeSession = async (id, config) => {
        const session = await resumeSdk(id, config);
        const agent = session.rpc.agent;
        for (const method of ['select', 'deselect']) {
          const original = agent[method].bind(agent);
          agent[method] = (...args) => { agentRequests.push(method); return original(...args); };
        }
        return session;
      };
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

async function openSession(runtime, agents, selectedAgent, model = 'auto') {
  return watch(await runtime.createSession({ kind: 'chat', model, systemMessage: SYSTEM, agents, hiddenBuiltinAgents: ['explore'], ...(selectedAgent ? { selectedAgent } : {}) }));
}

/** A resume as the plugin asks for it: `selectedAgent` for a note agent, `deselectAgent` for "Chat" after one. */
async function resume(runtime, id, agents, selectedAgent, model = 'auto', deselectAgent = false) {
  return watch(await runtime.resumeSession(id, { kind: 'chat', model, systemMessage: SYSTEM, agents, hiddenBuiltinAgents: ['explore'], ...(selectedAgent ? { selectedAgent } : {}), ...(deselectAgent ? { deselectAgent: true } : {}) }));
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

test('selectedAgent at create: the agent answers, no task card', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  t.diagnostic(`CLI ${world.status.version}, protocol ${world.status.protocolVersion}`);
  const a = await openSession(world.runtime, agentsFrom(NOTES), 'alpha');
  try {
    const atCreate = { current: await current(a.session), events: typesOf(a.raw, 'subagent.') };
    const t1 = await turn(a, 'Say hello.');
    const create = { ...atCreate, canary: t1.reply.includes('ALPHAWREN'), taskCards: a.cards.filter((c) => c.card.toolName === 'task').length, subagentStarts: t1.events.filter((e) => e.type === 'subagent.started').length };
    t.diagnostic(`create selectedAgent=alpha: ${JSON.stringify(create)}`);
    record('create:selected', create);
    assert.equal(create.current, 'alpha', 'the CLI did not select the agent at create');
    assert.equal(create.canary, true, 'the selected agent did not answer');
    assert.equal(create.taskCards, 0, 'a task card asked to start the selected agent');
    assert.equal(create.subagentStarts, 0, 'the selected agent was started as a sub-agent');
  } finally {
    await a.session.disconnect().catch(() => {});
  }
});

test('a resume with another agent runs it and knows the earlier turn; the CLI alone would keep the old one', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom(NOTES);
  const a = await openSession(world.runtime, agents, 'alpha');
  const sessionId = a.session.id;
  await turn(a, 'My word for today is Heron. Say hello.');
  await a.session.disconnect().catch(() => {});

  agentRequests.length = 0;
  const b = await resume(world.runtime, sessionId, agents, 'beta');
  try {
    const requests = [...agentRequests];
    const atResume = { current: await current(b.session), events: typesOf(b.raw, 'subagent.'), requests };
    const t2 = await turn(b, 'Which word did I give you for today? Answer with that word.');
    const toBeta = { ...atResume, canaryBeta: t2.reply.includes('BETAFINCH'), canaryAlpha: t2.reply.includes('ALPHAWREN'), remembers: /heron/i.test(t2.reply) };
    t.diagnostic(`resume selectedAgent=beta: ${JSON.stringify(toBeta)}`);
    record('resume:other-selected', toBeta);
    assert.deepEqual(requests, ['select'], 'the adapter did not select the agent after the resume');
    assert.equal(toBeta.current, 'beta', 'the resumed session did not switch to the selected agent');
    assert.equal(toBeta.canaryBeta, true, 'the selected agent did not answer');
    assert.equal(toBeta.canaryAlpha, false, 'the old agent answered');
    assert.equal(toBeta.remembers, true, 'the earlier turn is not known');
  } finally {
    await b.session.disconnect().catch(() => {});
  }
});

test('a resume with the same selected agent uses the prompt sent on resume', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const before = agentsFrom({ 'Kinetic/agents/Gamma.md': canaryNote('GAMMAWREN') });
  const after = agentsFrom({ 'Kinetic/agents/Gamma.md': canaryNote('DELTAFINCH') });
  const a = await openSession(world.runtime, before, 'gamma');
  const sessionId = a.session.id;
  const t1 = await turn(a, 'Say hello.');
  await a.session.disconnect().catch(() => {});
  assert.equal(t1.reply.includes('GAMMAWREN'), true, 'the first prompt was not in use');

  const b = await resume(world.runtime, sessionId, after, 'gamma');
  try {
    const t2 = await turn(b, 'Say hello again.');
    const evidence = { current: await current(b.session), oldCanary: t2.reply.includes('GAMMAWREN'), newCanary: t2.reply.includes('DELTAFINCH') };
    t.diagnostic(`resume same agent, changed prompt: ${JSON.stringify(evidence)}`);
    record('resume:same-agent-new-prompt', evidence);
    assert.equal(evidence.current, 'gamma');
    assert.equal(evidence.newCanary, true, 'the prompt sent on resume is not in use');
    assert.equal(evidence.oldCanary, false, 'the prompt of the first session is still in use');
  } finally {
    await b.session.disconnect().catch(() => {});
  }
});

test('a plain "Chat" resume makes no rpc.agent request and the main agent answers', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom(NOTES);
  const a = await openSession(world.runtime, agents, null);
  const sessionId = a.session.id;
  await turn(a, 'My word for today is Heron. Say hello.');
  await a.session.disconnect().catch(() => {});

  agentRequests.length = 0;
  const b = await resume(world.runtime, sessionId, agents, null);
  try {
    const t2 = await turn(b, 'Which word did I give you for today? Answer with that word.');
    const plain = { requests: [...agentRequests], current: await current(b.session), canaryAlpha: t2.reply.includes('ALPHAWREN'), canaryBeta: t2.reply.includes('BETAFINCH'), remembers: /heron/i.test(t2.reply) };
    t.diagnostic(`plain Chat resume: ${JSON.stringify(plain)}`);
    record('resume:chat', plain);
    assert.deepEqual(plain.requests, [], 'a plain chat resume made an agent request');
    assert.equal(plain.current, null);
    assert.equal(plain.canaryAlpha || plain.canaryBeta, false, 'a note agent answered a plain chat');
    assert.equal(plain.remembers, true);
  } finally {
    await b.session.disconnect().catch(() => {});
  }
});

test('a "Chat" resume after a note agent deselects it (deselectAgent), also after an earlier resume', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom(NOTES);
  const a = await openSession(world.runtime, agents, 'alpha');
  const sessionId = a.session.id;
  await turn(a, 'My word for today is Heron. Say hello.');
  await a.session.disconnect().catch(() => {});

  // Without the marker the CLI would keep `alpha` (it ignores a resume without agents.selected).
  agentRequests.length = 0;
  const b = await resume(world.runtime, sessionId, agents, null, 'auto', true);
  try {
    const t2 = await turn(b, 'Which word did I give you for today? Answer with that word.');
    const toChat = { requests: [...agentRequests], current: await current(b.session), canaryAlpha: t2.reply.includes('ALPHAWREN'), remembers: /heron/i.test(t2.reply) };
    t.diagnostic(`Chat resume with deselectAgent: ${JSON.stringify(toChat)}`);
    record('resume:deselect', toChat);
    assert.deepEqual(toChat.requests, ['deselect']);
    assert.equal(toChat.current, null, 'the deselect did not return to the main agent');
    assert.equal(toChat.canaryAlpha, false, 'the old agent answered');
    assert.equal(toChat.remembers, true);
  } finally {
    await b.session.disconnect().catch(() => {});
  }
  // Resumed again with deselectAgent although nothing is selected any more: harmless.
  const c = await resume(world.runtime, sessionId, agents, null, 'auto', true);
  try {
    assert.equal(await current(c.session), null);
  } finally {
    await c.session.disconnect().catch(() => {});
  }
});

test('a note agent that is not selected on resume is still kept by the CLI (diagnostic, the reason for the explicit select)', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const agents = agentsFrom(NOTES);
  const a = await openSession(world.runtime, agents, 'alpha');
  const sessionId = a.session.id;
  await turn(a, 'Say hello.');
  await a.session.disconnect().catch(() => {});
  const b = await resume(world.runtime, sessionId, agents, null);
  try {
    const evidence = { current: await current(b.session), events: typesOf(b.raw, 'subagent.') };
    t.diagnostic(`resume with no selection after alpha: ${JSON.stringify(evidence)}`);
    record('resume:cli-keeps', evidence);
  } finally {
    await b.session.disconnect().catch(() => {});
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
    // The plugin makes the offered model the conversation's (agent-picker Q6); the CLI runs the turn on it.
    assert.equal(evidence.canary, true, 'the selected agent did not answer');
    assert.ok(evidence.usageModels.includes(listed) || evidence.modelChanges.some((change) => change.endsWith(`->${listed}`)), `the turn did not run on ${listed}`);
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

test('a selected agent passed without its model (the plugin\'s rule for a model that is not offered) keeps the chat\'s model', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const chatModel = world.models.find((m) => m.id !== 'auto' && !m.disabledByPolicy)?.id ?? null;
  assert.ok(chatModel, 'the model catalog offers no model to name');
  // The manager drops `model: kinetic-not-a-model` from the selected agent's definition.
  const agents = agentsFrom({ 'Kinetic/agents/Odd.md': canaryNote('ODDWREN') });
  const s = await openSession(world.runtime, agents, 'odd', chatModel);
  try {
    const t1 = await turn(s, 'Say hello.');
    const evidence = { chatModel, current: await current(s.session), usageModels: usageModels(t1.events), modelChanges: modelChanges(s.raw), canary: t1.reply.includes('ODDWREN') };
    t.diagnostic(`selected agent without a model: ${JSON.stringify(evidence)}`);
    record('model:not-offered-dropped', evidence);
    assert.equal(evidence.canary, true);
    assert.deepEqual(evidence.modelChanges.filter((change) => !change.endsWith(`->${chatModel}`)), [], 'the session left the chat\'s model');
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

// Last on purpose (agent-picker VERIFY-1): on CLI 1.0.123 both turns after a live select stall until the turn timeout,
// and the runtime they share stalled the cases after it. A diagnostic only: the plugin restarts the session instead (Q1).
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
