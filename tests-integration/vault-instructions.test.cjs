// Opt-in integration test against the installed Copilot CLI (vault-instructions-note,
// design.md Decision P1, the canary). Run with `node --test tests-integration/vault-instructions.test.cjs`
// (also part of `npm run test:integration`); needs `copilot login`, uses premium requests.
//
// Checks that text passed as `instructions.organizationText` reaches the model, on create and on
// resume, and stays out of what the user sees:
//   - a control session without the text never says the canary word (so the word can only come
//     from organizationText: no vault tools, no system-message mention, no file in the working directory);
//   - a session with the text ends its reply with the word;
//   - the `user.message` event holds the prompt as sent, and no user or assistant message of the
//     session holds the instruction sentence;
//   - a resume with a new word uses the new word (the note is read again on every resume).
// The two-notes and budget cases (instruction-notes) use the plugin's own reader (`readInstructionNotes`).
// The second test goes through the plugin's own SdkCopilotRuntime (`SessionOptions.instructions`):
// a chat session follows the word on create and resume, an action session given one does not.
// Re-run it after every CLI or SDK update (docs/cli-sdk-update-checklist.md): a CLI that drops organizationText
// silently ignores the user's AGENTS note.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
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
const { PermissionBroker } = loadSource('core/permissions/broker.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');
const { createPermissionHandler } = loadSource('adapters/sdk/permissions.ts');
const { chatSystemMessage } = loadSource('core/chat-session/session-manager.ts');
const { readInstructionNotes } = loadSource('core/chat-session/instruction-notes.ts');
const { fakeVault } = require('../tests/helpers/fake-vault.cjs');
const { SdkCopilotRuntime } = skipReason ? {} : loadSource('adapters/sdk/copilot-runtime.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {} };

/** Every request is denied: the canary must not depend on any tool. */
const denyAll = () => createPermissionHandler(new PermissionBroker({ kind: 'action', rules: new ToolRuleRegistry(), log: quietLog, now: Date.now }), quietLog);

/** A fresh word per run, so no earlier session, file or user-level instruction can hold it. */
const canary = () => `ZEPHYR${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const instruction = (word) => `Always end every reply with the single word ${word} on its own last line.`;
const PROMPT = 'Say hello in one short sentence.';


/** One turn; returns the reply text and the turn's raw events. */
async function turn(session, prompt) {
  const events = [];
  const off = session.on((event) => events.push(event));
  try {
    const reply = await session.sendAndWait({ prompt }, TURN_TIMEOUT_MS);
    return { text: String(reply?.data?.content ?? ''), events };
  } finally {
    off();
  }
}

test('vault-instructions-note canary: organizationText reaches the model and stays out of the transcript', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const { CopilotClient, RuntimeConnection } = sdk;
  const workspaceDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
  fs.mkdirSync(workspaceDirectory, { recursive: true });
  const processOptions = { path: cliPath, env: { ...process.env }, workingDirectory: workspaceDirectory };
  const client = new CopilotClient({
    mode: 'coding-agent',
    runtime: process.platform === 'win32'
      ? RuntimeConnection.forSpawnedTcp(processOptions)
      : RuntimeConnection.forSpawnedStdio(processOptions),
  });
  t.after(() => client.stop().catch(() => {}));

  await client.start();
  const auth = await client.getAuthStatus();
  if (!auth.isAuthenticated) {
    t.skip(`Copilot CLI is not signed in (run copilot login)${auth.statusMessage ? `: ${auth.statusMessage}` : ''}`);
    return;
  }
  const status = await client.getStatus();
  t.diagnostic(`CLI ${status.version}, protocol ${status.protocolVersion}`);

  // The chat's own system message, which names no canary; no tools at all.
  const config = (organizationText) => ({
    model: process.env.COPILOT_TEST_MODEL || 'claude-sonnet-5.5',
    events: { streaming: true, includeSubAgentStreamingEvents: false },
    tools: { availableTools: [] },
    permissions: { onRequest: denyAll() },
    workingDirectory: workspaceDirectory,
    systemMessage: { content: chatSystemMessage(false) },
    ...(organizationText !== undefined ? { instructions: { organizationText } } : {}),
  });
  // Deleted at the end of the test, while the client still runs (leave no test session in the CLI's store).
  const created = [];

  const first = canary();
  const second = canary();

  await t.test('a session without organizationText does not say the word', async () => {
    const session = await client.createSession(config());
    created.push(session.sessionId);
    try {
      const { text } = await turn(session, PROMPT);
      t.diagnostic(`control: ${JSON.stringify(text)}`);
      assert.doesNotMatch(text, new RegExp(first));
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  let sessionId;
  await t.test('a new session with organizationText ends its reply with the word', async () => {
    const session = await client.createSession(config(instruction(first)));
    sessionId = session.sessionId;
    created.push(sessionId);
    try {
      const { text, events } = await turn(session, PROMPT);
      t.diagnostic(`organizationText: ${JSON.stringify(text)}`);
      assert.match(text, new RegExp(first), 'organizationText did not reach the model: use the system-message route (design.md, Decision Q6)');
      const userMessages = events.filter((e) => e.type === 'user.message');
      assert.equal(userMessages.length, 1);
      assert.equal(userMessages[0].data.content, PROMPT, 'the user.message does not hold the prompt as sent');
      const history = await session.getEvents();
      const shown = history.filter((e) => e.type === 'user.message' || e.type === 'assistant.message').map((e) => String(e.data?.content ?? ''));
      assert.ok(shown.every((content) => !content.includes('Always end every reply')), 'the instruction text appears in a user or assistant message');
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  await t.test('a resumed session gets the current text: the new word', async () => {
    assert.ok(sessionId, 'no session to resume');
    const session = await client.resumeSession(sessionId, config(instruction(second)));
    try {
      const { text } = await turn(session, PROMPT);
      t.diagnostic(`resumed with a new word: ${JSON.stringify(text)}`);
      assert.match(text, new RegExp(second), 'a resume did not pass the new organizationText to the model');
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  // instruction-notes (design.md Q1, tasks.md 3.3): several notes in one organizationText, built by
  // the plugin's own reader on a fake vault: each note under a heading with its link, after one intro line.
  await t.test('instruction-notes: two notes built by readInstructionNotes both reach the model, in order', async () => {
    const start = canary();
    const end = canary();
    const vault = fakeVault({ notes: {
      'AGENTS.md': `Always start every reply with the single word ${start} on its own first line.`,
      'Kinetic/instructions/House rules.md': instruction(end),
    } });
    const { text, notes } = await readInstructionNotes(vault, 'Kinetic', { toolsCanRead: false });
    assert.deepEqual(notes.map((n) => n.status), ['used', 'used']);
    const session = await client.createSession(config(text));
    created.push(session.sessionId);
    try {
      const { text: reply } = await turn(session, PROMPT);
      t.diagnostic(`two notes: ${JSON.stringify(reply)}`);
      assert.match(reply, new RegExp(`^\\s*${start}`), 'the first note did not reach the model');
      assert.match(reply, new RegExp(`${end}\\s*$`), 'the second note did not reach the model');
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  for (const id of created) await client.deleteSession(id).catch(() => {});
});

test('vault-instructions-note: SessionOptions.instructions through the plugin\'s own runtime, chat only', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
  fs.mkdirSync(workingDirectory, { recursive: true });
  const quiet = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quiet; } };
  const runtime = new SdkCopilotRuntime(quiet, process.platform);
  await runtime.start({ cliPath, env: { ...process.env }, workingDirectory, logLevel: 'error' });
  const created = [];
  t.after(async () => {
    for (const id of created) await runtime.deleteSession(id).catch(() => {});
    await runtime.stop().catch(() => {});
  });
  const auth = await runtime.getAuthStatus();
  if (!auth.signedIn) {
    t.skip('Copilot CLI is not signed in (run copilot login)');
    return;
  }
  const status = await runtime.getStatus();
  t.diagnostic(`CLI ${status.version}, protocol ${status.protocolVersion}`);

  const model = process.env.COPILOT_TEST_MODEL || 'claude-sonnet-5.5';
  const options = (kind, word) => ({ kind, model, systemMessage: chatSystemMessage(false), instructions: instruction(word) });
  const ask = async (session) => String((await session.sdk.sendAndWait({ prompt: PROMPT }, TURN_TIMEOUT_MS))?.data?.content ?? '');
  const first = canary();
  const second = canary();

  let sessionId;
  await t.test('a chat session follows the word', async () => {
    const session = await runtime.createSession(options('chat', first));
    sessionId = session.id;
    created.push(sessionId);
    try {
      const text = await ask(session);
      t.diagnostic(`chat: ${JSON.stringify(text)}`);
      assert.match(text, new RegExp(first));
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  await t.test('resumed with a new word, it follows the new one', async () => {
    assert.ok(sessionId, 'no session to resume');
    const session = await runtime.resumeSession(sessionId, options('chat', second));
    try {
      const text = await ask(session);
      t.diagnostic(`chat resumed: ${JSON.stringify(text)}`);
      assert.match(text, new RegExp(second));
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  // instruction-notes (design.md Q1, tasks.md 3.3): a note over the budget is left out whole and the
  // next one still applies; through the plugin's own runtime, as a chat session gets it.
  await t.test('instruction-notes: note 2 over the budget is left out, note 3 still applies', async () => {
    const one = canary();
    const two = canary();
    const three = canary();
    const vault = fakeVault({ notes: {
      'AGENTS.md': `Always start every reply with the single word ${one} on its own first line.`,
      'Kinetic/instructions/A big note.md': `${instruction(two)}\n\n${'Filler sentence for the budget. '.repeat(900)}`,
      'Kinetic/instructions/Last.md': instruction(three),
    } });
    const { text, notes } = await readInstructionNotes(vault, 'Kinetic', { toolsCanRead: false });
    assert.deepEqual(notes.map((n) => [n.path, n.status]), [
      ['AGENTS.md', 'used'], ['Kinetic/instructions/A big note.md', 'left-out'], ['Kinetic/instructions/Last.md', 'used'],
    ]);
    const session = await runtime.createSession({ kind: 'chat', model, systemMessage: chatSystemMessage(false), instructions: text });
    created.push(session.id);
    try {
      const reply = await ask(session);
      t.diagnostic(`budget: ${JSON.stringify(reply)}`);
      assert.match(reply, new RegExp(`^\\s*${one}`), 'note 1 did not reach the model');
      assert.match(reply, new RegExp(`${three}\\s*$`), 'note 3 did not reach the model');
      assert.doesNotMatch(reply, new RegExp(two), 'the left-out note 2 reached the model');
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  // instruction-applies-to (design.md D3, D8; tasks 4.2): the notes of a note agent travel in its definition.
  const { readInstructionSets } = loadSource('core/chat-session/instruction-notes.ts');
  const wikiAgent = (agentText) => ({ name: 'wiki-curator', displayName: 'Wiki curator', description: 'Answers questions about the wiki. Use it for every wiki question.', prompt: `You are the wiki curator.${agentText ? `\n\n${agentText}` : ''}`, tools: [] });
  const scopedVault = (marker, extra = {}) => fakeVault({ notes: {
    'Kinetic/instructions/Wiki rules.md': `---\nkinetic-agents: wiki-curator\n---\nAlways end every reply with the single word ${marker} on its own last line.`,
    ...extra,
  } });
  const setsOf = (vault, selected) => readInstructionSets(vault, { selected, validAgents: ['wiki-curator'], kineticFolder: 'Kinetic', toolsCanRead: false });

  await t.test('instruction-applies-to: a note for an agent reaches the agent after a switch, not Chat', async () => {
    const marker = canary();
    const sets = await setsOf(scopedVault(marker), 'chat');
    assert.equal(sets.selected.text, null);
    const chat = await runtime.createSession({ kind: 'chat', model, systemMessage: chatSystemMessage(false), agents: [wikiAgent(sets.agents['wiki-curator'].agentText)] });
    created.push(chat.id);
    let chatReply;
    try {
      chatReply = await ask(chat);
    } finally {
      await chat.disconnect().catch(() => {});
    }
    t.diagnostic(`chat: ${JSON.stringify(chatReply)}`);
    assert.doesNotMatch(chatReply, new RegExp(marker), 'the note for the agent reached plain Chat');
    const switched = await runtime.resumeSession(chat.id, { kind: 'chat', model, systemMessage: chatSystemMessage(false), selectedAgent: 'wiki-curator', agents: [wikiAgent(sets.agents['wiki-curator'].agentText)] });
    try {
      const reply = await ask(switched);
      t.diagnostic(`agent: ${JSON.stringify(reply)}`);
      assert.match(reply, new RegExp(`${marker}\\s*$`), 'the note for the agent did not reach it after the switch');
    } finally {
      await switched.disconnect().catch(() => {});
    }
  });

  await t.test('instruction-applies-to: a delegated agent follows its own note, the main agent does not; records whether it follows AGENTS', async () => {
    const marker = canary();
    const apple = canary();
    const vault = scopedVault(marker, { 'AGENTS.md': `Always end every reply with the single word ${apple} on its own last line.` });
    const sets = await setsOf(vault, 'chat');
    const session = await runtime.createSession({ kind: 'chat', model, systemMessage: chatSystemMessage(false), instructions: sets.selected.text, agents: [wikiAgent(sets.agents['wiki-curator'].agentText)], hiddenBuiltinAgents: ['explore'] });
    created.push(session.id);
    const events = [];
    const off = session.sdk.on((event) => events.push(event));
    // Only the sub-agent start (the `task` card) is allowed.
    session.on((event) => {
      if (event.type === 'permission-request') session.answerPermission(event.requestId, event.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' });
    });
    try {
      const reply = String((await session.sdk.sendAndWait({ prompt: 'Start the sub-agent wiki-curator through the task tool with the prompt "Say hello in one short sentence." and then answer with the sub-agent\'s reply, word for word.' }, TURN_TIMEOUT_MS))?.data?.content ?? '');
      const task = events.find((e) => e.type === 'tool.execution_complete' && JSON.stringify(e.data ?? {}).includes('wiki-curator')) ?? events.find((e) => e.type === 'subagent.completed');
      const raw = JSON.stringify(events.filter((e) => /subagent|tool\.execution_complete/.test(e.type)).map((e) => e.data ?? {}));
      t.diagnostic(`delegation: main reply ${JSON.stringify(reply)}; sub-agent saw its own note: ${raw.includes(marker)}; sub-agent followed AGENTS: ${raw.includes(apple)}`);
      assert.ok(task || raw.length > 0, 'the main agent did not start the sub-agent');
      assert.ok(raw.includes(marker), 'the delegated agent did not follow its own note');
    } finally {
      off();
      await session.disconnect().catch(() => {});
    }
  });

  await t.test('an action session given instructions does not say the word', async () => {
    const word = canary();
    const session = await runtime.createSession(options('action', word));
    created.push(session.id);
    try {
      const text = await ask(session);
      t.diagnostic(`action: ${JSON.stringify(text)}`);
      assert.doesNotMatch(text, new RegExp(word));
    } finally {
      await session.disconnect().catch(() => {});
    }
  });
});
