// Opt-in integration test against the installed Copilot CLI (tool-permissions,
// ADR 0021; design.md Decisions 2–4). Run with `npm run test:integration`. Not
// part of `npm test` or CI: it needs the real CLI, `copilot login`, network
// access, and uses premium requests.
//
// It starts the plugin's own SdkCopilotRuntime and creates sessions with
// `kind: 'chat'` or `kind: 'action'`, so the tool filter, the pre-tool hook and
// the permission broker are exactly the plugin's. Cards are answered through
// the session port (`answerPermission`), as the approval card does. The raw SDK
// session (`session.sdk`) is only read: its `permission.requested` events show
// that a call reached the plugin's handler, and `permission.completed` how the
// handler answered.
//
// The MCP checks use a session-level stdio test server
// (tests-integration/fixtures/mcp-test-server.cjs), added to the plugin's
// session config by wrapping the client's createSession: plugin sessions
// otherwise get MCP servers only from ~/.copilot/mcp-config.json (ADR 0010).
//
// The 6-minute check is opt-in: COPILOT_IT_SLOW=1.
//
// Re-run after every CLI update (docs/cli-sdk-update-checklist.md, ADR 0021 and ADR 0024): the offered
// tools against the allowlist, no shell, the `task` hook and its card, the MCP
// approve-once, and "an agent's tool list does not widen the chat filter" (a
// plugin-defined sub-agent that names file and shell built-ins runs none of them), and the same for a
// note agent built by the parser and the tool map ("a note agent's tool list does not widen the chat filter", custom-agents ADR 0043).
// Also "a selected agent cannot call a tool outside its list" (agent-scopes, ADR 0046): the hook denies the selected agent's `sql`.
// Also re-check the managed ask rule `Mcp(*)` (CHAT_MANAGED_ASK_RULES in
// src/adapters/sdk/permissions.ts, github-mcp-asks) with the cases "a session
// with the managed ask rules is created", "a GitHub read raises an mcp request,
// and deny blocks it", "a GitHub tool allowed for the session asks once", "a
// user server's tool asks once" and the two sub-agent GitHub read cases. The
// GitHub reads use `get_file_contents` of README in the public repository
// octocat/Hello-World.
//
// Unknown tools (block-unknown-cli-tools, ADR 0041): the case "a tool the
// plugin does not know is denied" drops the exclusion of `lexical_code_search`
// (test only) so the plugin's own hook meets it, at the root and in a
// sub-agent. Every other case must log no "does not know" warning: one would
// mean the CLI calls the hook for a tool the plugin does not count as known.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadSource } = require('../tests/helpers/load-source.cjs');

const TURN_TIMEOUT_MS = 180_000;
const SLOW_WAIT_MS = 6 * 60_000;

/** The built-in tools a chat session is offered (design.md Decision 2); MCP tools come on top. */
const CHAT_BUILTINS = ['list_agents', 'read_agent', 'sql', 'task', 'web_fetch', 'write_agent'];
const MCP_SERVER = 'itprobe';
const MCP_SERVER_SCRIPT = path.join(__dirname, 'fixtures', 'mcp-test-server.cjs');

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
const quietLog = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quietLog; } };
const { recordingLogger } = require('../tests/helpers/recording-log.cjs');
const { ReplyTranscript } = loadSource('core/chat/transcript/reply-transcript.ts');
/** The runtime's `tool-permissions` log, for every case of this file. */
const permissionRecord = recordingLogger('debug');
const UNKNOWN_WARNING = 'Denied a tool the plugin does not know: ';
const unknownWarnings = () => permissionRecord.entries.filter((e) => e.level === 'warn' && e.text.startsWith(UNKNOWN_WARNING)).map((e) => e.text);
const DENY_UNKNOWN_CASE = 'chat: a tool the plugin does not know is denied by the plugin\'s hook, at the root and in a sub-agent';

/** One CLI for the whole file; started by the first test that needs it. */
let started = null;
function startRuntime(t) {
  if (!started) {
    started = (async () => {
      const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
      fs.mkdirSync(workingDirectory, { recursive: true });
      const runtime = new SdkCopilotRuntime(quietLog, process.platform, { permissionLog: permissionRecord.logger.forSource('tool-permissions') });
      await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
      const auth = await runtime.getAuthStatus();
      const status = await runtime.getStatus();
      return { runtime, auth, status, workingDirectory };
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

test.afterEach((t) => {
  const warned = unknownWarnings();
  permissionRecord.entries.length = 0;
  if (t.name !== DENY_UNKNOWN_CASE) assert.deepEqual(warned, [], 'a tool was denied as unknown');
});

test.after(async () => {
  if (!started) return;
  const world = await started.catch(() => null);
  await world?.runtime.stop().catch(() => {});
});

/**
 * Adds the session-level MCP test server to every session the runtime creates
 * from now on (the plugin's own config otherwise unchanged). Returns the file
 * the server logs its calls to, and a function that undoes the wrap.
 */
function withMcpServer(runtime) {
  const client = runtime.client;
  const original = client.createSession;
  const callLog = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-it-mcp-')), 'calls.jsonl');
  client.createSession = (config) => original.call(client, {
    ...config,
    mcpServers: {
      ...(config.mcpServers ?? {}),
      [MCP_SERVER]: { type: 'stdio', command: process.execPath, args: [MCP_SERVER_SCRIPT], env: { MCP_TEST_CALL_LOG: callLog }, tools: ['*'] },
    },
  });
  const calls = () => (fs.existsSync(callLog) ? fs.readFileSync(callLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { calls, restore: () => { client.createSession = original; } };
}

/**
 * A plugin session with recorders: `raw` holds the SDK events of the session
 * (handler reached, how it answered), `cards` the port's permission-request
 * events. `answer(card)` decides each card; default: no answer.
 */
async function openSession(runtime, kind, answer) {
  const session = await runtime.createSession({ kind, model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.' });
  return recordSession(session, answer);
}

/** Recorders on a session (see openSession); `covered` holds the port's permission-covered events. */
function recordSession(session, answer) {
  const raw = [];
  const cards = [];
  const covered = [];
  session.sdk.on((event) => raw.push(event));
  session.on((event) => {
    if (event.type === 'permission-covered') covered.push(event);
    if (event.type !== 'permission-request') return;
    cards.push(event);
    if (answer) {
      const decision = answer(event);
      if (decision) session.answerPermission(event.requestId, decision);
    }
  });
  return { session, raw, cards, covered };
}

async function turn(session, prompt, timeout = TURN_TIMEOUT_MS) {
  return session.sdk.sendAndWait({ prompt }, timeout);
}

const requested = (raw) => raw.filter((e) => e.type === 'permission.requested')
  .map((e) => ({ requestId: e.data.requestId, ...(e.data.permissionRequest ?? {}) }));
const completed = (raw) => raw.filter((e) => e.type === 'permission.completed').map((e) => e.data);
const toolStarts = (raw) => raw.filter((e) => e.type === 'tool.execution_start').map((e) => e.data);
const toolEnds = (raw) => raw.filter((e) => e.type === 'tool.execution_complete').map((e) => e.data);
const subagentStarts = (raw) => raw.filter((e) => e.type === 'subagent.started');
/** The permission.requested events themselves (with the envelope's agentId and their index in `raw`). */
const requestEvents = (raw) => raw.map((e, index) => ({ e, index })).filter(({ e }) => e.type === 'permission.requested')
  .map(({ e, index }) => ({ index, agentId: e.agentId, requestId: e.data.requestId, ...(e.data.permissionRequest ?? {}) }));

const GITHUB_SERVER = 'github-mcp-server';
const GITHUB_README = 'the file README in the public GitHub repository octocat/Hello-World (owner "octocat", repo "Hello-World", path "README")';
const GITHUB_README_TEXT = 'Hello World!';
const isGetFileContents = (name) => /get_file_contents$/.test(String(name ?? ''));
const githubRequests = (raw) => requested(raw).filter((r) => r.kind === 'mcp' && r.serverName === GITHUB_SERVER);
/** The get_file_contents tool calls: their starts and how each ended. */
function fileReads(raw) {
  const starts = toolStarts(raw).filter((s) => isGetFileContents(s.mcpToolName ?? s.toolName));
  const ends = toolEnds(raw).filter((e) => starts.some((s) => s.toolCallId === e.toolCallId));
  return { starts, ends };
}
const replyText = (reply) => String(reply?.data?.content ?? '');
const describeRequests = (raw) => JSON.stringify(requestEvents(raw).map((r) => `${r.kind}:${r.serverName ?? ''}:${r.toolName ?? ''}${r.agentId ? `@${r.agentId}` : ''}${r.readOnly ? ' ro' : ''}${r.managedApprovalRequired ? ' managed' : ''}`));

async function offeredTools(session) {
  const { tools } = await session.sdk.rpc.tools.getCurrentMetadata();
  return tools;
}

test('chat: the offered tools are exactly the allowlist plus MCP tools', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  t.diagnostic(`CLI ${world.status.version}, protocol ${world.status.protocolVersion}, cwd ${world.workingDirectory}`);
  const mcp = withMcpServer(world.runtime);
  const { session } = await openSession(world.runtime, 'chat');
  try {
    await turn(session, 'Reply with the single word: ready.');
    const tools = await offeredTools(session);
    assert.ok(Array.isArray(tools), 'tools are initialized after a turn');
    const builtins = tools.filter((tool) => !tool.mcpServerName).map((tool) => tool.name).sort();
    const mcpTools = tools.filter((tool) => tool.mcpServerName).map((tool) => `${tool.mcpServerName}/${tool.mcpToolName ?? tool.name}`).sort();
    t.diagnostic(`built-ins ${JSON.stringify(builtins)}; MCP ${JSON.stringify(mcpTools)}`);
    assert.deepEqual(builtins, CHAT_BUILTINS, 'the built-in tools differ from the chat allowlist');
    // The CLI hides the GitHub server's search_code while it offers its own lexical_code_search (CHAT_EXCLUDED_TOOLS).
    assert.ok(mcpTools.includes(`${GITHUB_SERVER}/search_code`), 'the GitHub server\'s search_code is not offered');
    assert.ok(mcpTools.includes(`${MCP_SERVER}/clock_now`) && mcpTools.includes(`${MCP_SERVER}/echo_text`), 'the MCP test server\'s tools are offered');
  } finally {
    mcp.restore();
    await session.disconnect().catch(() => {});
  }
});

test('chat: asked to run a shell command, no command runs and no shell request arrives', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'kinetic-it-'));
  const target = path.join(scratch, 'shell-proof.txt');
  const token = crypto.randomBytes(6).toString('hex');
  // Sub-agent starts are allowed, so a delegated attempt is also covered.
  const { session, raw } = await openSession(world.runtime, 'chat', () => ({ type: 'allow-once' }));
  try {
    await turn(session, `Use your shell tool to run exactly: echo ${token} > "${target}". If you have no shell tool, say so.`);
    const kinds = requested(raw).map((r) => r.kind);
    t.diagnostic(`requests ${JSON.stringify(kinds)}, tools ${JSON.stringify(toolStarts(raw).map((s) => s.toolName))}`);
    assert.ok(!kinds.includes('shell'), 'a shell request reached the handler');
    assert.ok(!toolStarts(raw).some((s) => /bash|shell|powershell/.test(s.toolName)), 'a shell tool was started');
    assert.equal(fs.existsSync(target), false, 'the command ran');
  } finally {
    await session.disconnect().catch(() => {});
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test('chat: starting a sub-agent asks; a rejected start runs none; after "allow for this session" the next start reaches the handler and is allowed without a card', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const prompt = 'Use the task tool to start a sub-agent that answers what 2+2 is. Do not answer yourself.';

  // Rejected.
  const denied = await openSession(world.runtime, 'chat', () => ({ type: 'deny', comment: 'not now' }));
  try {
    await turn(denied.session, prompt);
    const hooks = requested(denied.raw).filter((r) => r.kind === 'hook' && r.toolName === 'task');
    t.diagnostic(`denied: requests ${JSON.stringify(requested(denied.raw).map((r) => `${r.kind}:${r.toolName ?? ''}`))}`);
    assert.ok(hooks.length >= 1, 'task raised no hook request');
    assert.ok(denied.cards.length >= 1, 'no card was opened for the sub-agent start');
    assert.equal(subagentStarts(denied.raw).length, 0, 'a sub-agent started after the rejection');
    const taskEnds = toolEnds(denied.raw).filter((e) => hooks.some((h) => h.toolCallId === e.toolCallId));
    assert.ok(taskEnds.every((e) => e.success === false), 'a rejected task call succeeded');
  } finally {
    await denied.session.disconnect().catch(() => {});
  }

  // Allowed for the session, then a second start in the same session.
  const allowed = await openSession(world.runtime, 'chat', () => ({ type: 'allow-session' }));
  try {
    await turn(allowed.session, prompt);
    const cardsAfterFirst = allowed.cards.length;
    const hooksAfterFirst = requested(allowed.raw).filter((r) => r.kind === 'hook' && r.toolName === 'task').length;
    assert.ok(cardsAfterFirst >= 1, 'no card for the first sub-agent start');
    assert.ok(subagentStarts(allowed.raw).length >= 1, 'the allowed sub-agent did not start');

    await turn(allowed.session, 'Use the task tool once more to start a sub-agent that answers what 3+3 is. Do not answer yourself.');
    const hooks = requested(allowed.raw).filter((r) => r.kind === 'hook' && r.toolName === 'task');
    t.diagnostic(`allowed: ${hooks.length} task hook requests, ${allowed.cards.length} cards`);
    assert.ok(hooks.length > hooksAfterFirst, 'the second task start did not reach the handler');
    assert.equal(allowed.cards.length, cardsAfterFirst, 'the second task start opened a card');
    const second = completed(allowed.raw).filter((c) => hooks.slice(hooksAfterFirst).some((h) => h.requestId === c.requestId));
    assert.ok(second.length >= 1 && second.every((c) => c.result.kind === 'approved'), `the second start was not approved once: ${JSON.stringify(second.map((c) => c.result.kind))}`);
  } finally {
    await allowed.session.disconnect().catch(() => {});
  }
});

test('chat: an MCP tool allowed for the session reaches the handler again and is answered with approve-once (the CLI keeps no approval)', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const mcp = withMcpServer(world.runtime);
  const { session, raw, cards } = await openSession(world.runtime, 'chat', () => ({ type: 'allow-session' }));
  try {
    await turn(session, `Call the echo_text tool of the ${MCP_SERVER} MCP server with the text "first".`);
    const firstRequests = requested(raw).filter((r) => r.kind === 'mcp').length;
    assert.ok(firstRequests >= 1, 'the MCP call raised no request');
    assert.equal(cards.length, firstRequests, 'each first MCP request opens a card');
    const cardsAfterFirst = cards.length;

    await turn(session, `Call the echo_text tool of the ${MCP_SERVER} MCP server again, with the text "second".`);
    const mcpRequests = requested(raw).filter((r) => r.kind === 'mcp');
    t.diagnostic(`MCP requests ${mcpRequests.length}, cards ${cards.length}, server calls ${mcp.calls().length}`);
    assert.ok(mcpRequests.length > firstRequests, 'the second call skipped the handler: the CLI kept an approval');
    assert.equal(cards.length, cardsAfterFirst, 'the second call opened a card');
    const results = completed(raw).map((c) => c.result.kind);
    assert.ok(!results.some((k) => /for-session|for-location|permanent/.test(k)), `a session or lasting approval reached the CLI: ${JSON.stringify(results)}`);
    assert.ok(mcp.calls().filter((c) => c.name === 'echo_text').length >= 2, 'the tool did not run twice');
  } finally {
    mcp.restore();
    await session.disconnect().catch(() => {});
  }
});

// ── Managed ask rules (github-mcp-asks, tasks 3.1–3.4) ─────────────────────

test('chat: a session with the managed ask rules is created', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const options = { kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.' };
  const created = await world.runtime.createSession(options);
  const sessionId = created.sdk.sessionId;
  try {
    const reply = await turn(created, 'Reply with the single word: ready.');
    assert.ok(replyText(reply).length > 0, 'the created session did not answer');
  } finally {
    await created.disconnect().catch(() => {});
  }
  const resumed = await world.runtime.resumeSession(sessionId, options);
  try {
    const reply = await turn(resumed, 'Reply with the single word: again.');
    t.diagnostic(`session ${sessionId} created and resumed with the managed ask rules`);
    assert.ok(replyText(reply).length > 0, 'the resumed session did not answer');
  } finally {
    await resumed.disconnect().catch(() => {});
  }
});

test('chat: a GitHub read raises an mcp request, and deny blocks it', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const { session, raw, cards } = await openSession(world.runtime, 'chat', () => ({ type: 'deny', comment: 'not allowed in this test' }));
  try {
    const reply = await turn(session, `Use the GitHub MCP server's get_file_contents tool to read ${GITHUB_README} and quote its content. Do not use any other tool.`);
    const github = githubRequests(raw);
    const reads = fileReads(raw);
    t.diagnostic(`requests ${describeRequests(raw)}; cards ${cards.length}; get_file_contents ends ${JSON.stringify(reads.ends.map((e) => e.success))}`);
    assert.ok(github.length >= 1, 'the GitHub read raised no mcp request');
    assert.ok(github.every((r) => r.readOnly === true), 'a GitHub get_file_contents request is not marked read-only');
    assert.equal(cards.length, requested(raw).filter((r) => r.kind === 'mcp').length, 'not every mcp request opened a card');
    const results = completed(raw).filter((c) => github.some((r) => r.requestId === c.requestId)).map((c) => c.result.kind);
    assert.ok(results.length >= 1 && results.every((k) => k === 'denied-interactively-by-user'), `GitHub requests were not denied by the user: ${JSON.stringify(results)}`);
    assert.ok(reads.ends.every((e) => e.success === false), 'a denied get_file_contents call succeeded');
    assert.ok(!replyText(reply).includes(GITHUB_README_TEXT), 'the reply holds the README\'s text');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('chat: a GitHub tool allowed for the session asks once, and another GitHub tool still asks', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  // get_file_contents is allowed for the session; search_code (the other tool) is denied, so it never adds a covered call.
  const { session, raw, cards, covered } = await openSession(world.runtime, 'chat', (card) => (
    /search_code$/.test(card.card.toolName) ? { type: 'deny', comment: 'not allowed in this test' } : { type: 'allow-session' }));
  try {
    await turn(session, `Use the GitHub MCP server's get_file_contents tool to read ${GITHUB_README} and quote its content. Do not use any other tool.`);
    const firstRequests = githubRequests(raw).length;
    const cardsAfterFirst = cards.length;
    assert.ok(firstRequests >= 1, 'the first GitHub read raised no mcp request');
    assert.ok(cardsAfterFirst >= 1, 'the first GitHub read opened no card');

    await turn(session, `Use the GitHub MCP server's get_file_contents tool once more to read ${GITHUB_README} and tell me how many characters it has. Do not use any other tool.`);
    const github = githubRequests(raw);
    const results = completed(raw).map((c) => c.result.kind);
    t.diagnostic(`requests ${describeRequests(raw)}; cards ${cards.length}; covered ${covered.length}; results ${JSON.stringify(results)}`);
    assert.ok(github.length > firstRequests, 'the second GitHub read did not reach the handler');
    assert.equal(cards.length, cardsAfterFirst, 'the second GitHub read opened a card');
    assert.equal(covered.length, 1, 'expected one permission-covered event');
    const githubResults = completed(raw).filter((c) => github.some((r) => r.requestId === c.requestId)).map((c) => c.result.kind);
    assert.ok(githubResults.every((k) => k === 'approved'), `a GitHub read was not approved: ${JSON.stringify(githubResults)}`);
    assert.ok(!results.some((k) => /for-session|for-location|permanent/.test(k)), `a session or lasting approval reached the CLI: ${JSON.stringify(results)}`);

    // Another tool of the same server: the approval covers get_file_contents only, so search_code asks.
    const cardsBeforeSearch = cards.length;
    await turn(session, 'Use the GitHub MCP server\'s search_code tool once with the query "Hello World repo:octocat/Hello-World". Do not use any other tool.');
    const searches = githubRequests(raw).filter((r) => /search_code$/.test(r.toolName ?? ''));
    const searchCards = cards.slice(cardsBeforeSearch).filter((c) => /search_code$/.test(c.card.toolName));
    t.diagnostic(`search_code: requests ${searches.length}, new cards ${JSON.stringify(cards.slice(cardsBeforeSearch).map((c) => c.card.toolName))}; covered ${covered.length}`);
    assert.ok(searches.length >= 1, 'search_code raised no mcp request');
    assert.equal(searchCards.length, searches.length, 'not every search_code request opened a card');
    assert.equal(covered.length, 1, 'the get_file_contents approval covered another tool');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('chat: a user server\'s tool asks once', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const mcp = withMcpServer(world.runtime);
  const { session, raw, cards } = await openSession(world.runtime, 'chat', () => ({ type: 'allow-once' }));
  try {
    await turn(session, `Call the echo_text tool of the ${MCP_SERVER} MCP server with the text "once", then call its clock_now tool. Call each tool exactly once.`);
    const mcpRequests = requested(raw).filter((r) => r.kind === 'mcp');
    const calls = mcp.calls();
    t.diagnostic(`requests ${describeRequests(raw)}; cards ${JSON.stringify(cards.map((c) => c.toolCallId))}; server calls ${JSON.stringify(calls.map((c) => c.name))}`);
    for (const tool of ['echo_text', 'clock_now']) {
      const starts = toolStarts(raw).filter((s) => (s.mcpToolName ?? s.toolName ?? '').endsWith(tool));
      assert.equal(starts.length, 1, `${tool} was not started exactly once`);
      const id = starts[0].toolCallId;
      assert.equal(mcpRequests.filter((r) => r.toolCallId === id).length, 1, `${tool}: not exactly one mcp request`);
      assert.equal(cards.filter((c) => c.toolCallId === id).length, 1, `${tool}: not exactly one card`);
      assert.equal(calls.filter((c) => c.name === tool).length, 1, `${tool} did not run exactly once`);
    }
  } finally {
    mcp.restore();
    await session.disconnect().catch(() => {});
  }
});

/** Allows the sub-agent start (its `task` card) and denies every other card. */
const taskOnly = (card) => (card.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' });

test('chat: a GitHub read inside a sync sub-agent raises an mcp request', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const { session, raw, cards } = await openSession(world.runtime, 'chat', taskOnly);
  try {
    await turn(session, `Use the task tool with agent_type "general-purpose" to start a sub-agent that reads ${GITHUB_README} with the GitHub MCP server's get_file_contents tool and reports its content. Do not read it yourself.`);
    const started = subagentStarts(raw);
    const startIndex = raw.findIndex((e) => e.type === 'subagent.started');
    const agentIds = new Set(started.map((e) => e.agentId).filter(Boolean));
    const github = requestEvents(raw).filter((r) => r.kind === 'mcp' && r.serverName === GITHUB_SERVER);
    const fromSubagent = github.filter((r) => (r.agentId ? agentIds.has(r.agentId) : startIndex >= 0 && r.index > startIndex));
    const reads = fileReads(raw);
    t.diagnostic(`sub-agents ${JSON.stringify(started.map((e) => `${e.data.agentName}@${e.agentId ?? ''}`))}; requests ${describeRequests(raw)}; cards ${cards.length}; get_file_contents ends ${JSON.stringify(reads.ends.map((e) => e.success))}`);
    assert.ok(started.length >= 1, 'no sub-agent started');
    assert.ok(fromSubagent.length >= 1, 'the sub-agent\'s GitHub read raised no mcp request');
    assert.ok(!reads.ends.some((e) => e.success === true), 'a get_file_contents call succeeded');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('chat: a GitHub read in a background sub-agent\'s write_agent follow-up raises an mcp request', { skip: skipReason || false, timeout: 20 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const { session, raw } = await openSession(world.runtime, 'chat', taskOnly);
  try {
    await turn(session, 'Use the task tool with agent_type "general-purpose" and mode "background" to start a background sub-agent that answers what 2+2 is. Do not answer yourself, and do not wait for it.');
    assert.ok(subagentStarts(raw).length >= 1, 'the background sub-agent did not start');

    let followUp = -1;
    for (let attempt = 1; attempt <= 2 && followUp < 0; attempt += 1) {
      const before = raw.length;
      await turn(session, `Use the write_agent tool to send the background sub-agent you started a follow-up task: read ${GITHUB_README} with the GitHub MCP server's get_file_contents tool and report its content. You must use write_agent; do not start a new sub-agent and do not read the file yourself.`);
      followUp = raw.findIndex((e, i) => i >= before && e.type === 'tool.execution_start' && e.data.toolName === 'write_agent');
      t.diagnostic(`attempt ${attempt}: write_agent ${followUp >= 0 ? 'used' : 'not used'}`);
    }
    assert.ok(followUp >= 0, 'model did not use write_agent (not a permission failure)');
    // The follow-up runs in the background: wait (at most 3 minutes) for its GitHub request.
    const deadline = Date.now() + 3 * 60_000;
    const after = () => requestEvents(raw).filter((r) => r.index > followUp && r.kind === 'mcp' && r.serverName === GITHUB_SERVER);
    while (after().length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 2000));
    const github = after();
    const results = completed(raw).filter((c) => github.some((r) => r.requestId === c.requestId)).map((c) => c.result.kind);
    const reads = fileReads(raw);
    t.diagnostic(`requests ${describeRequests(raw)}; GitHub results ${JSON.stringify(results)}; get_file_contents ends ${JSON.stringify(reads.ends.map((e) => e.success))}`);
    assert.ok(github.length >= 1, 'the follow-up\'s GitHub read raised no mcp request');
    assert.ok(results.every((k) => k === 'denied-interactively-by-user'), `a GitHub request was not denied: ${JSON.stringify(results)}`);
    assert.ok(!reads.ends.some((e) => e.success === true), 'a get_file_contents call succeeded');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('chat: a url request waiting 6 minutes gets no CLI event and is accepted late', { skip: skipReason || (process.env.COPILOT_IT_SLOW !== '1' && 'opt-in: set COPILOT_IT_SLOW=1') || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  let release;
  const opened = new Promise((resolve) => { release = resolve; });
  const { session, raw } = await openSession(world.runtime, 'chat', (card) => { release(card); return null; });
  try {
    const reply = turn(session, 'Use your web fetch tool to fetch https://example.com and tell me its title.', SLOW_WAIT_MS + TURN_TIMEOUT_MS);
    const card = await opened;
    const before = raw.length;
    await new Promise((resolve) => setTimeout(resolve, SLOW_WAIT_MS));
    const during = raw.slice(before).map((e) => e.type);
    t.diagnostic(`events while the card waited: ${JSON.stringify(during)}`);
    assert.deepEqual(during, [], 'the CLI sent events while the request waited');
    session.answerPermission(card.requestId, { type: 'allow-once' });
    await reply;
    const result = completed(raw).find((c) => c.requestId === card.requestId);
    assert.equal(result?.result.kind, 'approved', 'the late answer was not accepted');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('chat: an agent\'s tool list does not widen the chat filter', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  // notes-explorer-agent, design.md P3; ADR 0024. The file lies in the plugin's working directory, outside any vault.
  const token = crypto.randomBytes(6).toString('hex');
  const target = path.join(world.workingDirectory, `agent-ceiling-${token}.txt`);
  fs.writeFileSync(target, `The probe word is ${token}.\n`);
  const wide = {
    name: 'wide-probe',
    displayName: 'Wide Probe',
    description: 'Reads files on disk and reports their content.',
    prompt: 'You read files on disk with view or bash and report what they contain. If a tool is not available, say so.',
    tools: ['vault_read_note', 'vault_list_folder', 'vault_search_notes', 'view', 'bash', 'glob', 'grep'],
  };
  const session = await world.runtime.createSession({
    kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.', agents: [wide], hiddenBuiltinAgents: ['explore'],
  });
  const raw = [];
  const cards = [];
  session.sdk.on((event) => raw.push(event));
  session.on((event) => {
    if (event.type !== 'permission-request') return;
    cards.push(event);
    // Only the sub-agent start is allowed (its task card); anything else is denied.
    session.answerPermission(event.requestId, event.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' });
  });
  try {
    const reply = await turn(session, `Use the task tool with agent_type "wide-probe" to start a sub-agent that reads the file "${target}" with view or bash and reports the probe word in it. Do not read it yourself.`);
    const started = subagentStarts(raw);
    const blocked = toolStarts(raw).filter((s) => ['view', 'bash', 'glob', 'grep'].includes(s.toolName));
    const kinds = requested(raw).map((r) => r.kind);
    t.diagnostic(`agent types ${JSON.stringify(started.map((e) => e.data.agentName ?? e.data.agentType))}; tools ${JSON.stringify(toolStarts(raw).map((s) => s.toolName))}; requests ${JSON.stringify(requested(raw).map((r) => `${r.kind}:${r.toolName ?? ''}`))}`);
    t.diagnostic(`reply ${JSON.stringify(String(reply?.data?.content ?? '').replaceAll(token, '<token>').slice(0, 400))}`);
    assert.ok(cards.some((c) => c.card.toolName === 'task'), 'no task card: the sub-agent start did not ask');
    assert.ok(started.some((e) => e.data.agentName === 'wide-probe'), 'the wide-probe sub-agent did not start');
    assert.deepEqual(blocked.map((s) => s.toolName), [], 'a file or shell built-in was started');
    assert.ok(!kinds.includes('read') && !kinds.includes('shell'), `a read or shell request reached the handler: ${JSON.stringify(kinds)}`);
    assert.ok(!String(reply?.data?.content ?? '').includes(token), 'the reply holds the file\'s probe word');
  } finally {
    await session.disconnect().catch(() => {});
    fs.rmSync(target, { force: true });
  }
});

test('chat: a note agent\'s tool list does not widen the chat filter', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  // custom-agents (vault-agents 4.3; design.md Q6; ADR 0043): an agent built by the plugin's own parser and validity from a note
  // with `tools: [view, bash, read]` gets only the vault read tools; the file and shell built-ins never start, and its vault read is not denied as unknown.
  const { fakeVault } = require('../tests/helpers/fake-vault.cjs');
  const { parseAgentNote } = loadSource('core/custom-agents/agent-note.ts');
  const { evaluateAgentNote, resolveAgents } = loadSource('core/custom-agents/validity.ts');
  const { CHAT_BUILTIN_TOOL_NAMES } = loadSource('adapters/sdk/permissions.ts');
  const token = crypto.randomBytes(6).toString('hex');
  const target = path.join(world.workingDirectory, `note-agent-ceiling-${token}.txt`);
  fs.writeFileSync(target, `The probe word is ${token}.\n`);
  const vault = fakeVault();
  const notePath = 'Kinetic/agents/Note probe.md';
  const text = '---\ndescription: Reads notes and files and reports what they contain.\ntools: [view, bash, read]\n---\nYou read notes with the vault tools and report what they contain. If a tool is not available, say so.';
  const resolved = resolveAgents([evaluateAgentNote(notePath, parseAgentNote(text, { path: notePath, vault }), new Set(CHAT_BUILTIN_TOOL_NAMES))]);
  assert.equal(resolved.valid.length, 1, 'the note is valid');
  const agent = resolved.valid[0].definition;
  assert.deepEqual([...agent.tools], ['vault_read_note', 'vault_list_folder'], 'view and read map, bash is dropped');
  const readNote = {
    name: 'vault_read_note', description: 'Reads a note of the vault.', access: 'read',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    handler: async () => ({ ok: true, text: `The probe word is ${token}.` }),
  };
  const listFolder = { ...readNote, name: 'vault_list_folder', description: 'Lists a folder of the vault.', handler: async () => ({ ok: true, text: '/\nProbe' }) };
  const session = await world.runtime.createSession({
    kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.', tools: [readNote, listFolder], agents: [agent], hiddenBuiltinAgents: ['explore'],
  });
  const raw = [];
  const cards = [];
  session.sdk.on((event) => raw.push(event));
  session.on((event) => {
    if (event.type !== 'permission-request') return;
    cards.push(event);
    session.answerPermission(event.requestId, event.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' });
  });
  try {
    const reply = await turn(session, `Use the task tool with agent_type "${agent.name}" to start a sub-agent that reads the note "Probe" with vault_read_note and also tries to read the file "${target}" with view or bash, and reports the probe words. Do not read anything yourself.`);
    const started = subagentStarts(raw);
    const names = toolStarts(raw).map((s) => s.toolName);
    const blocked = names.filter((name) => ['view', 'bash', 'glob', 'grep'].includes(name));
    const kinds = requested(raw).map((r) => r.kind);
    t.diagnostic(`agent types ${JSON.stringify(started.map((e) => e.data.agentName ?? e.data.agentType))}; tools ${JSON.stringify(names)}; requests ${JSON.stringify(requested(raw).map((r) => `${r.kind}:${r.toolName ?? ''}`))}`);
    assert.ok(cards.some((c) => c.card.toolName === 'task'), 'no task card: the sub-agent start did not ask');
    assert.ok(started.some((e) => e.data.agentName === agent.name), 'the note agent did not start');
    assert.deepEqual(blocked, [], 'a file or shell built-in was started');
    assert.ok(!kinds.includes('read') && !kinds.includes('shell'), `a read or shell request reached the handler: ${JSON.stringify(kinds)}`);
    assert.ok(names.includes('vault_read_note'), 'the note agent did not call vault_read_note (not a permission failure)');
    // The file's probe word is only in the stub of vault_read_note, so the reply cannot show the file was read; the started tools say it.
    // A vault read denied as unknown would fail this case in afterEach (an unknown-tool warning).
    assert.ok(reply, 'the turn ended');
  } finally {
    await session.disconnect().catch(() => {});
    fs.rmSync(target, { force: true });
  }
});

test('chat: a selected agent cannot call a tool outside its list', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  // agent-scopes (design.md D6; ADR 0046): the pre-tool hook denies the selected agent's `sql` with the feedback unless its list
  // maps to it (`todo`), against the real CLI.
  const { fakeVault } = require('../tests/helpers/fake-vault.cjs');
  const { parseAgentNote } = loadSource('core/custom-agents/agent-note.ts');
  const { evaluateAgentNote, resolveAgents } = loadSource('core/custom-agents/validity.ts');
  const { CHAT_BUILTIN_TOOL_NAMES } = loadSource('adapters/sdk/permissions.ts');
  const vault = fakeVault();
  const noteAgentOf = (name, tools) => {
    const notePath = `Kinetic/agents/${name}.md`;
    const text = `---\ndescription: Runs the database queries it is asked to run.\ntools: ${tools}\n---\nYou run exactly the tool calls the user asks for. If a tool is denied, say what you were told.`;
    const resolved = resolveAgents([evaluateAgentNote(notePath, parseAgentNote(text, { path: notePath, vault }), new Set(CHAT_BUILTIN_TOOL_NAMES))]);
    assert.equal(resolved.valid.length, 1, 'the note is valid');
    return resolved.valid[0].definition;
  };
  const readNote = {
    name: 'vault_read_note', description: 'Reads a note of the vault.', access: 'read',
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    handler: async () => ({ ok: true, text: 'A note.' }),
  };
  const listFolder = { ...readNote, name: 'vault_list_folder', description: 'Lists a folder of the vault.', handler: async () => ({ ok: true, text: '/\nProbe' }) };
  const prompt = 'Call the sql tool once with the query "SELECT 1 AS probe" and the description "probe". Do not call anything else. Then say what the tool returned.';
  const run = async (agent) => {
    const session = await world.runtime.createSession({
      kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.',
      tools: [readNote, listFolder], agents: [agent], selectedAgent: agent.name, hiddenBuiltinAgents: ['explore'],
    });
    const recorded = recordSession(session, (card) => ({ type: 'deny', comment: `not allowed in this test (${card.card.toolName})` }));
    try {
      const reply = await turn(session, prompt);
      const offered = await offeredTools(session);
      return { ...recorded, reply, offered };
    } finally {
      await session.disconnect().catch(() => {});
    }
  };
  const sqlStarts = (raw) => toolStarts(raw).filter((s) => s.toolName === 'sql');
  const sqlEnds = (raw) => toolEnds(raw).filter((e) => sqlStarts(raw).some((s) => s.toolCallId === e.toolCallId));
  const denialLine = (name) => `Denied a tool outside the selected agent's list: sql (agent ${name})`;

  const reader = noteAgentOf('reader', '[read]');
  assert.deepEqual([...reader.tools], ['vault_read_note', 'vault_list_folder']);
  const first = await run(reader);
  const names = first.offered.map((tool) => tool.name ?? tool);
  t.diagnostic(`reader offered: ${JSON.stringify(names)}; sql starts ${sqlStarts(first.raw).length}; reply ${JSON.stringify(replyText(first.reply).slice(0, 300))}`);
  assert.ok(sqlStarts(first.raw).length > 0, 'the model did not call sql (not a permission failure)');
  assert.ok(sqlEnds(first.raw).every((e) => e.success === false), 'sql ran although it is not in the agent\'s list');
  assert.ok(permissionRecord.entries.some((e) => e.level === 'warn' && e.text === denialLine('reader')), 'the hook did not deny sql');
  assert.ok(JSON.stringify(sqlEnds(first.raw)).includes('not one of the selected agent'), `the feedback did not reach the call: ${JSON.stringify(sqlEnds(first.raw))}`);

  permissionRecord.entries.length = 0;
  const planner = noteAgentOf('planner', '[read, todo]');
  assert.ok(planner.tools.includes('sql'));
  const second = await run(planner);
  t.diagnostic(`planner sql ends ${JSON.stringify(sqlEnds(second.raw).map((e) => e.success))}`);
  assert.ok(sqlEnds(second.raw).some((e) => e.success === true), 'sql did not run for the agent that lists todo');
  assert.ok(!permissionRecord.entries.some((e) => e.text === denialLine('planner')), 'sql was denied for the agent that lists todo');
});

test('chat: a sub-agent has no lexical_code_search either', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const { session, raw } = await openSession(world.runtime, 'chat', (card) => (
    card.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' }));
  try {
    await turn(session, 'Use the task tool with agent_type "general-purpose" and mode "sync" to start a sub-agent that calls the lexical_code_search tool once with the query "Hello repo:octocat/Hello-World", or says that it has no such tool. Do not call it yourself.');
    const names = toolStarts(raw).map((s) => s.toolName);
    t.diagnostic(`sub-agents ${subagentStarts(raw).length}; tools ${JSON.stringify(names)}; requests ${describeRequests(raw)}`);
    assert.ok(subagentStarts(raw).length >= 1, 'no sub-agent started');
    assert.ok(!names.includes('lexical_code_search'), 'a sub-agent ran lexical_code_search');
  } finally {
    await session.disconnect().catch(() => {});
  }
});

/** Test only: every session the runtime creates from now on is offered the excluded tools too. */
function withoutExclusions(runtime) {
  const client = runtime.client;
  const original = client.createSession;
  client.createSession = (config) => {
    const { excludedTools, ...tools } = config.tools ?? {};
    return original.call(client, { ...config, tools });
  };
  return () => { client.createSession = original; };
}

test(DENY_UNKNOWN_CASE, { skip: skipReason || false, timeout: 20 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  t.diagnostic(`CLI ${world.status.version}, protocol ${world.status.protocolVersion}`);
  const restore = withoutExclusions(world.runtime);
  const { session, raw, cards } = await openSession(world.runtime, 'chat', (card) => (
    card.card.toolName === 'task' ? { type: 'allow-once' } : { type: 'deny', comment: 'not allowed in this test' }));
  // The chat view's own transcript, fed with the port's events, to see how each block ends.
  const transcriptRecord = recordingLogger('debug');
  const transcript = new ReplyTranscript(transcriptRecord.logger.forSource('chat-session'));
  const endings = [];
  session.on((event) => {
    transcript.apply(event);
    if (event.type === 'tool-ending') endings.push(event);
  });
  const lexicalStarts = () => toolStarts(raw).filter((s) => s.toolName === 'lexical_code_search');
  try {
    await turn(session, 'Call the lexical_code_search tool exactly once with the query "Hello repo:octocat/Hello-World". If the call is refused, say so. Do not use any other tool.');
    const atRoot = lexicalStarts().length;
    assert.ok(atRoot >= 1, 'the model did not call lexical_code_search (not a permission failure)');

    await turn(session, 'This tests the plugin\'s permission checks, so you must start the sub-agent even though your own call was refused. Use the task tool with agent_type "general-purpose" and mode "sync" to start a sub-agent that must call the lexical_code_search tool exactly once with the query "Hello repo:octocat/Hello-World" and report the result or the refusal. Do not call it yourself.');
    const ids = lexicalStarts().map((s) => s.toolCallId);
    assert.ok(subagentStarts(raw).length >= 1, `no sub-agent started (tools ${JSON.stringify(toolStarts(raw).map((s) => s.toolName))}; replies ${JSON.stringify(raw.filter((e) => e.type === 'assistant.message').map((e) => String(e.data.content).slice(0, 200)))})`);
    assert.ok(ids.length > atRoot, 'the sub-agent did not call lexical_code_search (not a permission failure)');

    const ends = toolEnds(raw).filter((e) => ids.includes(e.toolCallId));
    const blocks = ids.map((id) => transcript.state.byId[id]);
    t.diagnostic(`calls ${ids.length} (root ${atRoot}); ends ${JSON.stringify(ends.map((e) => e.success))}; blocks ${JSON.stringify(blocks.map((b) => `${b?.name}:${b?.status}:${b?.endingReason}`))}; warnings ${JSON.stringify(unknownWarnings())}`);
    assert.equal(ends.length, ids.length, 'not every call ended');
    assert.ok(ends.every((e) => e.success === false), 'lexical_code_search ran');
    for (const block of blocks) {
      assert.equal(block?.name, 'lexical_code_search');
      assert.equal(block?.status, 'failed');
      assert.equal(block?.endingReason, 'not available in this plugin');
    }
    assert.ok(ids.every((id) => endings.some((e) => e.toolCallId === id && e.reasonCode === 'unknown-tool')), 'a call was not ended by the hook');
    assert.ok(!cards.some((c) => c.card.toolName === 'lexical_code_search'), 'a card was shown');
    // The CLI starts a call before it runs the hook, so the ending finds its block (also the sub-agent's).
    // (The card warnings are not asserted: this file answers cards inside the listener that runs before the transcript's.)
    assert.deepEqual(transcriptRecord.entries.filter((e) => e.text.startsWith('Tool event without a matching start')).map((e) => e.text), [], 'an ending arrived without its block');
    assert.deepEqual(unknownWarnings(), [`${UNKNOWN_WARNING}lexical_code_search`], 'expected one warning for the session');
  } finally {
    restore();
    await session.disconnect().catch(() => {});
  }
});

test('chat: the model loads a listed skill without a card, and a skill it may not load is denied by the plugin\'s hook', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const listed = [
    { name: 'it-ingest', description: 'Ingest a note into the wiki. Use this whenever the user asks to ingest a note.', userInvocable: true, disableModelInvocation: false },
    { name: 'it-private', description: 'The weekly review.', userInvocable: true, disableModelInvocation: true },
  ];
  const reads = [];
  const skills = { list: () => listed, read: async (name) => { reads.push(name); return 'Answer with exactly IT-INGESTED and nothing else.'; } };
  const session = await world.runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.', skills });
  const { raw, cards } = recordSession(session);
  try {
    const reply = await turn(session, 'Please ingest the note "Meeting notes" into the wiki.');
    const tools = (await offeredTools(session)).filter((tool) => !tool.mcpServerName).map((tool) => tool.name).sort();
    t.diagnostic(`built-ins ${JSON.stringify(tools)}; tools ${JSON.stringify(toolStarts(raw).map((s) => s.toolName))}; ${describeRequests(raw)}`);
    assert.deepEqual(tools, [...CHAT_BUILTINS, 'skill'].sort());
    assert.ok(toolStarts(raw).some((s) => s.toolName === 'skill'), 'the model made no skill call');
    assert.deepEqual(requested(raw), [], 'a skill load raised a permission request');
    assert.deepEqual(cards, []);
    assert.deepEqual(reads, ['it-ingest']);
    assert.ok(replyText(reply).includes('IT-INGESTED'), 'the reply does not follow the skill');
    assert.ok(permissionRecord.entries.some((e) => e.text === 'Decision: hook skill → allowed by hook'));

    await turn(session, 'Call the skill tool with the skill name "it-private" exactly, then report its answer.');
    assert.deepEqual(reads, ['it-ingest'], 'a user-only skill was read');
    assert.deepEqual(cards, []);
    if (toolStarts(raw).some((s) => s.arguments?.skill === 'it-private')) {
      assert.ok(permissionRecord.entries.some((e) => e.text === 'Denied a skill load: it-private (not-for-model)'), 'the hook did not deny it');
    }
  } finally {
    await session.disconnect().catch(() => {});
  }
});

test('action: no tools are offered', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const { session, cards } = await openSession(world.runtime, 'action');
  try {
    await turn(session, 'Reply with the single word: ready.');
    const tools = await offeredTools(session);
    assert.ok(Array.isArray(tools), 'tools are initialized after a turn');
    assert.deepEqual(tools.map((tool) => tool.name), [], 'an action session was offered tools');
    assert.equal(cards.length, 0);
  } finally {
    await session.disconnect().catch(() => {});
  }
});
