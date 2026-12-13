// Opt-in integration test against the installed Copilot CLI (chat-transcript,
// task 1.3). Run with `npm run test:integration`; needs `copilot login`, uses
// premium requests. Checks the CLI behaviour the chat transcript relies on
// (design.md, Probe results 1, 2 and 4), with the plugin's session policy:
//   1. a denied tool call: tool.execution_start before permission.requested,
//      and tool.execution_complete with error.code "denied";
//   2. todos: session.todos_changed fires and the experimental todo read returns rows;
//   3. a second list in the same session: the first list's rows stay, with their ids and
//      status, and the new rows have other ids (todo-list-scope design.md D3);
//   4. without a user-input handler no user_input.requested arrives and the turn ends.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { loadSource } = require('../tests/helpers/load-source.cjs');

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

const { getWorkspaceDirectory } = loadSource('adapters/node/workspace-directory.ts');
const { PermissionBroker } = loadSource('core/permissions/broker.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');
const { createPermissionHandler } = loadSource('adapters/sdk/permissions.ts');
/**
 * The plugin's action-session handler (tool-permissions): every request is
 * denied with "Tools are not available in this Obsidian plugin…". Used without
 * the action filter, so the model still sees tools and a call is denied.
 */
const denyAll = () => {
  const log = { error() {}, warn() {}, info() {}, debug() {} };
  return createPermissionHandler(new PermissionBroker({ kind: 'action', rules: new ToolRuleRegistry(), log, now: Date.now }), log);
};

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

/** Sends `prompt` and collects every event until session.idle or session.error (4 minutes at most). */
function runAndRecord(session, prompt) {
  return new Promise((resolve, reject) => {
    const events = [];
    const timer = setTimeout(() => { off(); resolve({ events, end: 'timeout' }); }, 4 * 60_000);
    const off = session.on((event) => {
      events.push(event);
      if (event.type === 'session.idle' || event.type === 'session.error') {
        clearTimeout(timer);
        off();
        resolve({ events, end: event.type });
      }
    });
    session.send({ prompt }).catch((error) => { clearTimeout(timer); off(); reject(error); });
  });
}

test('the CLI events the chat transcript relies on', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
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

  // The working directory (ADR 0009) and the action policy's handler; no user-input handler, as in the plugin.
  const newSession = () => client.createSession({
    model: process.env.COPILOT_TEST_MODEL || 'claude-sonnet-5.5',
    events: { streaming: true, includeSubAgentStreamingEvents: false },
    permissions: { onRequest: denyAll() },
    workingDirectory: workspaceDirectory,
  });

  await t.test('1. a denied tool call: start before the permission request, complete with code "denied"', async () => {
    const session = await newSession();
    try {
      const { events, end } = await runAndRecord(session,
        'Use your file-reading tool to read the file ./notes.txt in the current directory and tell me its first line. Do not guess.');
      assert.equal(end, 'session.idle');
      const start = events.findIndex((e) => e.type === 'tool.execution_start');
      assert.ok(start >= 0, 'the model called no tool; run again or set COPILOT_TEST_MODEL');
      const { toolCallId } = events[start].data;
      const requested = events.findIndex((e) => e.type === 'permission.requested');
      assert.ok(requested > start, 'tool.execution_start comes before permission.requested');
      const complete = events.find((e) => e.type === 'tool.execution_complete' && e.data.toolCallId === toolCallId);
      assert.ok(complete, 'the denied call is completed');
      assert.equal(complete.data.success, false);
      assert.equal(complete.data.error?.code, 'denied');
      assert.match(complete.data.error?.message ?? '', /Tools are not available in this Obsidian plugin/);
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  await t.test('2. todos: todos_changed fires and the experimental read returns rows', async () => {
    const session = await newSession();
    try {
      const { events, end } = await runAndRecord(session,
        'Plan this as a three-step task and track it with your todo list tool before doing anything: (1) think of a name for a cat, (2) think of a colour, (3) write one sentence using both. Then do the steps and mark them done.');
      assert.equal(end, 'session.idle');
      const changes = events.filter((e) => e.type === 'session.todos_changed').length;
      t.diagnostic(`todos_changed: ${changes}`);
      assert.ok(changes > 0, 'session.todos_changed fired');
      const todos = await session.rpc.plan.readSqlTodosWithDependencies();
      assert.ok(Array.isArray(todos.rows) && todos.rows.length > 0, 'rows were returned');
      for (const row of todos.rows) {
        assert.equal(typeof row.id, 'string');
        assert.equal(typeof row.title, 'string');
      }
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  await t.test('3. two todo lists in one session: the first rows keep their ids and stay done, the new rows have other ids', async () => {
    const session = await newSession();
    try {
      const ask = async (first, second) => {
        const { end } = await runAndRecord(session,
          `Plan this as a new two-step task and track it with your todo list tool before doing anything: (1) ${first}, (2) ${second}. Add two new todos for it and leave earlier todos as they are. Then do the steps and mark both done.`);
        assert.equal(end, 'session.idle');
        return (await session.rpc.plan.readSqlTodosWithDependencies()).rows;
      };
      const before = await ask('think of a name for a cat', 'think of a colour');
      assert.equal(before.length, 2, 'the first list has two rows');
      assert.deepEqual(before.map((row) => row.status), ['done', 'done']);
      const after = await ask('think of a city', 'write one sentence about it');
      const ids = new Set(before.map((row) => row.id));
      const kept = after.filter((row) => ids.has(row.id));
      assert.deepEqual(kept.map((row) => [row.id, row.status]), before.map((row) => [row.id, 'done']), 'the first rows are still there, done');
      const added = after.filter((row) => !ids.has(row.id));
      assert.equal(added.length, 2, 'the second list has two rows with other ids');
      t.diagnostic(`rows: ${before.length} then ${after.length}`);
    } finally {
      await session.disconnect().catch(() => {});
    }
  });

  await t.test('4. no user-input handler: no user_input.requested, the turn ends', async () => {
    const session = await newSession();
    try {
      const { events, end } = await runAndRecord(session,
        'Before you answer anything, ask me (using your tool for asking the user a question) which colour I prefer, with the choices red, green and blue. Then tell me a fact about the colour I chose.');
      assert.equal(end, 'session.idle');
      assert.equal(events.filter((e) => e.type === 'user_input.requested').length, 0);
    } finally {
      await session.disconnect().catch(() => {});
    }
  });
});
