// Opt-in integration test against the installed Copilot CLI (gap-cleanup-2,
// design.md Decisions 7 and 9). Run with `node --test tests-integration/no-response.test.cjs`
// (also part of `npm run test:integration`); needs `copilot login`, uses premium requests.
// Checks the CLI's "no response" case the editor actions recognise by its fields, never its text:
//   - the main agent's assistant.message has empty content before session.error;
//   - session.error has errorType "query" and errorCode "empty_turn" (CLI 1.0.122; older CLIs sent none);
//   - mapSessionEvent carries those fields, and runTurn on an SdkSession gives a result
//     for which isNoResponse is true.
// Re-run it after every CLI or SDK update (docs/cli-sdk-update-checklist.md): a changed errorType or
// errorCode or a dropped empty message brings back "Copilot error: …" in the editor actions.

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
const { runTurn } = loadSource('core/turn/run-turn.ts');
const { isNoResponse } = loadSource('core/actions/run.ts');
const { SdkSession, mapSessionEvent } = loadSource('adapters/sdk/session.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {} };

/** The plugin's action-session handler: every request is denied. */
const denyAll = () => createPermissionHandler(new PermissionBroker({ kind: 'action', rules: new ToolRuleRegistry(), log: quietLog, now: Date.now }), quietLog);

// The case of design.md Decision 9: a system message asking for no output, and a prompt that asks for none.
const SYSTEM = 'You output nothing. Your reply is always completely empty: no words, no punctuation, no whitespace.';
const PROMPT = 'Output nothing at all. Your entire reply must be empty.';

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

test('the CLI\'s no-response failure: an empty message, then session.error "query" with the code "empty_turn"', { skip: skipReason || false, timeout: 5 * 60_000 }, async (t) => {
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

  const newSession = () => client.createSession({
    model: process.env.COPILOT_TEST_MODEL || 'claude-sonnet-5.5',
    events: { streaming: true, includeSubAgentStreamingEvents: false },
    tools: { availableTools: [] },
    permissions: { onRequest: denyAll() },
    workingDirectory: workspaceDirectory,
    systemMessage: { content: SYSTEM },
  });

  // The raw events of one turn, up to session.idle or session.error.
  const events = [];
  const raw = await newSession();
  t.after(() => raw.disconnect().catch(() => {}));
  const rawEnd = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); resolve('timeout'); }, 4 * 60_000);
    const off = raw.on((event) => {
      events.push(event);
      if (event.type === 'session.error') { clearTimeout(timer); off(); resolve(event.type); }
      else if (event.type === 'session.idle') { clearTimeout(timer); off(); resolve(event.type); }
    });
    raw.send({ prompt: PROMPT }).catch((error) => { clearTimeout(timer); off(); reject(error); });
  });
  t.diagnostic(`events: ${events.map((e) => e.type).join(' ')}`);
  assert.equal(rawEnd, 'session.error', 'the case no longer ends in session.error; run again or set COPILOT_TEST_MODEL');
  const errorIndex = events.findIndex((e) => e.type === 'session.error');
  const error = events[errorIndex];
  t.diagnostic(`session.error data: ${JSON.stringify({ ...error.data, stack: undefined })}`);
  const mainMessages = events.slice(0, errorIndex).filter((e) => e.type === 'assistant.message' && !e.agentId);
  assert.ok(mainMessages.length > 0, 'the main agent sent no assistant.message before the error');
  assert.ok(mainMessages.every((e) => (e.data.content ?? '') === ''), 'a message before the error had content');
  assert.equal(error.data.errorType, 'query');
  assert.equal(error.data.errorCode, 'empty_turn');

  const mapped = mapSessionEvent(error, () => 0);
  assert.equal(mapped.type, 'error');
  assert.equal(mapped.errorType, 'query');
  assert.equal(mapped.errorCode, 'empty_turn');

  // The same case through the plugin's own session and turn runner.
  const session = new SdkSession(await newSession(), quietLog);
  t.after(() => session.disconnect().catch(() => {}));
  const result = await runTurn(session, PROMPT);
  t.diagnostic(`runTurn: ${JSON.stringify(result)}`);
  assert.equal(result.status, 'failed');
  assert.equal(result.errorType, 'query');
  assert.equal(result.errorCode, 'empty_turn');
  assert.equal(result.replyEmpty, true);
  assert.equal(isNoResponse(result), true, 'a CLI update changed the no-response case: the editor actions show "Copilot error: …" again');
});
