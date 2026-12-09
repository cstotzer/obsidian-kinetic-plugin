// Opt-in probe against the installed Copilot CLI (block-unknown-cli-tools,
// task 1, pick 1). Run with `node --test tests-integration/unknown-tools-probe.test.cjs`
// (or `npm run test:integration`). Not part of `npm test` or CI: it needs the
// real CLI, `copilot login`, network access, and uses premium requests.
//
// It answers the questions the change's design rests on:
//   (a) is the pre-tool hook called for a CLI built-in that passes the chat
//       filter (`lexical_code_search`, with its exclusion dropped), at the root
//       and inside a sync sub-agent?
//   (b) can the session's tool metadata (`rpc.tools.getCurrentMetadata()`) be
//       read while the hook runs, and is it non-null?
//   (c) what does the metadata say for `lexical_code_search`, an MCP test-server
//       tool and a GitHub tool, and does the hook's `toolName` match `name` or
//       `namespacedName`?
//   (d) does the hook's deny reason reach the model?
//
// Test-only override: the plugin's own session config is used unchanged except
// that a wrapper around the SDK client's createSession drops `excludedTools`,
// adds the stdio MCP test server and wraps the plugin's pre-tool hook with a
// recorder. The plugin's defaults (CHAT_EXCLUDED_TOOLS) are not touched. The
// recorder denies `lexical_code_search` itself (with a marker in the reason),
// so the tool never runs; every other call goes to the plugin's hook as is.
//
// Set PROBE_OUT=<file> to write the recorded evidence as JSON.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadSource } = require('../tests/helpers/load-source.cjs');

const TURN_TIMEOUT_MS = 180_000;
const METADATA_TIMEOUT_MS = 10_000;
const MCP_SERVER = 'itprobe';
const MCP_SERVER_SCRIPT = path.join(__dirname, 'fixtures', 'mcp-test-server.cjs');
const GITHUB_README = 'the file README in the public GitHub repository octocat/Hello-World (owner "octocat", repo "Hello-World", path "README")';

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

const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)),
]);

/**
 * Wraps the client's createSession: no excluded tools, the MCP test server, and
 * a recorder around the plugin's pre-tool hook that reads the root session's
 * metadata on every call and denies `lexical_code_search` with `marker`.
 */
function probeSessions(runtime, marker) {
  const client = runtime.client;
  const original = client.createSession;
  const hookCalls = [];
  let root = null;
  client.createSession = async (config) => {
    const pluginHook = config.hooks?.handlers?.onPreToolUse;
    const { excludedTools, ...tools } = config.tools ?? {};
    const wrapped = {
      ...config,
      tools,
      mcpServers: {
        ...(config.mcpServers ?? {}),
        [MCP_SERVER]: { type: 'stdio', command: process.execPath, args: [MCP_SERVER_SCRIPT], tools: ['*'] },
      },
      hooks: {
        ...(config.hooks ?? {}),
        handlers: {
          ...(config.hooks?.handlers ?? {}),
          onPreToolUse: async (input, invocation) => {
            const call = {
              toolName: input?.toolName,
              toolCallId: input?.toolCallId,
              agentId: input?.agentId,
              agentType: input?.agentType,
              hookSessionId: input?.sessionId ?? invocation?.sessionId,
              rootSessionId: root?.sessionId,
            };
            const began = Date.now();
            try {
              if (!root) throw new Error('no root session yet');
              const { tools: list } = await withTimeout(root.rpc.tools.getCurrentMetadata(), METADATA_TIMEOUT_MS);
              call.metadata = list === null ? 'null' : 'list';
              if (Array.isArray(list)) {
                call.metadataCount = list.length;
                call.matchName = list.filter((t) => t.name === call.toolName).map(pick);
                call.matchNamespaced = list.filter((t) => t.namespacedName === call.toolName).map(pick);
                call.allNames = list.map(pick);
              }
            } catch (error) {
              call.metadata = `error: ${error?.message ?? error}`;
            }
            call.metadataMs = Date.now() - began;
            hookCalls.push(call);
            if (call.toolName === 'lexical_code_search') {
              return { permissionDecision: 'deny', permissionDecisionReason: `${marker}: This tool is not available in this Obsidian plugin.` };
            }
            return pluginHook ? pluginHook(input, invocation) : undefined;
          },
        },
      },
    };
    const session = await original.call(client, wrapped);
    root = session;
    return session;
  };
  return { hookCalls, restore: () => { client.createSession = original; } };
}

const pick = (t) => ({ name: t.name, namespacedName: t.namespacedName, mcpServerName: t.mcpServerName, mcpToolName: t.mcpToolName });

let started = null;
function startRuntime(t) {
  if (!started) {
    started = (async () => {
      const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
      fs.mkdirSync(workingDirectory, { recursive: true });
      const runtime = new SdkCopilotRuntime(quietLog, process.platform);
      await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
      return { runtime, auth: await runtime.getAuthStatus(), status: await runtime.getStatus() };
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

const evidence = {};

test('probe: hook, metadata and deny reason for a tool the plugin does not know', { skip: skipReason || false, timeout: 20 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  evidence.cli = world.status.version;
  evidence.protocol = world.status.protocolVersion;
  const marker = `PROBE-${crypto.randomBytes(4).toString('hex')}`;
  const probe = probeSessions(world.runtime, marker);
  const session = await world.runtime.createSession({ kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.' });
  const raw = [];
  session.sdk.on((event) => raw.push(event));
  // Sub-agent starts and the test server's / GitHub reads are allowed once.
  session.on((event) => {
    if (event.type === 'permission-request') session.answerPermission(event.requestId, { type: 'allow-once' });
  });
  try {
    // Before any turn: what the metadata says.
    const before = await session.sdk.rpc.tools.getCurrentMetadata();
    evidence.metadataBeforeFirstTurn = before.tools === null ? 'null' : `${before.tools.length} tools`;

    // (a) root, (d) reason.
    const reply1 = await session.sdk.sendAndWait({ prompt: 'Call the lexical_code_search tool exactly once with the query "Hello repo:octocat/Hello-World". If the call is refused, quote the exact reason text you were given, word for word. Do not use any other tool.' }, TURN_TIMEOUT_MS);
    const rootCalls = probe.hookCalls.filter((c) => c.toolName === 'lexical_code_search');
    const lcsEnds = raw.filter((e) => e.type === 'tool.execution_complete' && rootCalls.some((c) => c.toolCallId === e.data.toolCallId)).map((e) => e.data);
    evidence.a_root = { hookCalls: rootCalls.length, calls: rootCalls.map(({ allNames, ...rest }) => rest) };
    evidence.d_reason = {
      inReply: String(reply1?.data?.content ?? '').includes(marker),
      inToolResult: lcsEnds.some((e) => JSON.stringify(e).includes(marker)),
      toolEnds: lcsEnds.map((e) => ({ success: e.success, error: e.error ?? null, result: e.result ?? null })),
      reply: String(reply1?.data?.content ?? '').slice(0, 400),
    };

    // (c) MCP test server and GitHub names.
    await session.sdk.sendAndWait({ prompt: `Call the echo_text tool of the ${MCP_SERVER} MCP server with the text "probe". Then use the GitHub MCP server's get_file_contents tool to read ${GITHUB_README}. Call each tool exactly once and do not use any other tool.` }, TURN_TIMEOUT_MS);
    const mcpCalls = probe.hookCalls.filter((c) => /echo_text|get_file_contents/.test(c.toolName ?? ''));
    evidence.c_mcp = mcpCalls.map(({ allNames, ...rest }) => rest);

    // (a) sub-agent.
    const before3 = probe.hookCalls.length;
    await session.sdk.sendAndWait({ prompt: 'Use the task tool with agent_type "general-purpose" and mode "sync" to start a sub-agent that calls the lexical_code_search tool exactly once with the query "Hello repo:octocat/Hello-World" and reports the result or the refusal reason word for word. Do not call it yourself.' }, TURN_TIMEOUT_MS);
    const subCalls = probe.hookCalls.slice(before3);
    evidence.a_subagent = {
      subagentsStarted: raw.filter((e) => e.type === 'subagent.started').length,
      hookCalls: subCalls.map(({ allNames, ...rest }) => rest),
    };

    // (b) and the full list once, for Q4 (update_todo) and pick 2 (mcpServerName on built-ins).
    evidence.b_metadataInHook = probe.hookCalls.map((c) => ({ tool: c.toolName, metadata: c.metadata, ms: c.metadataMs }));
    const after = await session.sdk.rpc.tools.getCurrentMetadata();
    evidence.c_lexical = (after.tools ?? []).filter((x) => x.name === 'lexical_code_search').map(pick);
    evidence.fullMetadata = (after.tools ?? []).map(pick);
    evidence.ranLexical = raw.some((e) => e.type === 'tool.execution_complete' && e.data.success === true
      && probe.hookCalls.some((c) => c.toolName === 'lexical_code_search' && c.toolCallId === e.data.toolCallId));

    t.diagnostic(JSON.stringify(evidence, null, 1));
    if (process.env.PROBE_OUT) fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify(evidence, null, 2));

    assert.ok(rootCalls.length >= 1, '(a) the hook was not called for lexical_code_search at the root');
    assert.ok(subCalls.some((c) => c.toolName === 'lexical_code_search'), '(a) the hook was not called for lexical_code_search in the sub-agent');
    assert.equal(evidence.ranLexical, false, 'lexical_code_search ran although the hook denied it');
  } finally {
    probe.restore();
    await session.disconnect().catch(() => {});
  }
});
