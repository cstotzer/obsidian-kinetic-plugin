// Opt-in integration test against the installed Copilot CLI (conversation-delete,
// ADR 0027). Run with `npm run test:integration`. Not part of `npm test` or CI:
// it needs the real CLI, `copilot login`, network access, and uses premium requests.
//
// It checks what the plugin's session cleanup relies on: deleting a session the
// CLI has removes it (a resume then rejects), and deleting an id the CLI does
// not have is reported as 'gone' by the plugin's SDK adapter.
//
// Re-run after every CLI or SDK update (docs/cli-sdk-update-checklist.md).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadSource } = require('../tests/helpers/load-source.cjs');

function findCli() {
  if (process.env.COPILOT_CLI_PATH) return fs.existsSync(process.env.COPILOT_CLI_PATH) ? process.env.COPILOT_CLI_PATH : null;
  for (const candidate of ['/opt/homebrew/bin/copilot', '/usr/local/bin/copilot']) if (fs.existsSync(candidate)) return candidate;
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['copilot'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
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
const skipReason = !sdk ? '@microsoft/copilot-sdk is not installed (run npm install)' : !cliPath ? 'Copilot CLI not found (install it or set COPILOT_CLI_PATH)' : null;

const { getWorkspaceDirectory } = loadSource('adapters/node/workspace-directory.ts');
const { SdkCopilotRuntime } = skipReason ? {} : loadSource('adapters/sdk/copilot-runtime.ts');
const { chatSystemMessage } = loadSource('core/chat-session/session-manager.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quietLog; } };
const chatOptions = () => ({ kind: 'chat', model: 'auto', systemMessage: chatSystemMessage(false), tools: [], agents: [], hiddenBuiltinAgents: ['explore'] });

test('conversation-delete: deleting chat sessions against the installed CLI', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
  fs.mkdirSync(workingDirectory, { recursive: true });
  const runtime = new SdkCopilotRuntime(quietLog, process.platform);
  await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
  t.after(() => runtime.stop().catch(() => {}));
  if (!(await runtime.getAuthStatus()).signedIn) {
    t.skip('Copilot CLI is not signed in (run copilot login)');
    return;
  }
  const status = await runtime.getStatus();
  t.diagnostic(`CLI ${status.version}, protocol ${status.protocolVersion}`);

  await t.test('a session with a turn is deleted; a resume of it then rejects', async () => {
    const session = await runtime.createSession(chatOptions());
    const id = session.id;
    await session.sdk.sendAndWait({ prompt: 'Reply with only: OK' }, 180_000);
    await session.disconnect();
    assert.equal(await runtime.deleteSession(id), 'deleted');
    await assert.rejects(runtime.resumeSession(id, chatOptions()), (error) => {
      t.diagnostic(`resume after delete: ${error instanceof Error ? error.message : String(error)}`);
      return true;
    });
  });

  await t.test('an unknown id is gone', async () => {
    const unknown = crypto.randomUUID();
    let raw = null;
    try {
      await runtime.client.deleteSession(unknown);
    } catch (error) {
      raw = error instanceof Error ? error.message : String(error);
    }
    t.diagnostic(`raw CLI answer for an unknown id: ${raw ?? 'no error'}`);
    assert.equal(await runtime.deleteSession(unknown), 'gone');
  });

  await t.test('a session that was never used is deleted too', async () => {
    const session = await runtime.createSession(chatOptions());
    await session.disconnect();
    const result = await runtime.deleteSession(session.id);
    t.diagnostic(`unused session: ${result}`);
    assert.ok(result === 'deleted' || result === 'gone');
  });
});
