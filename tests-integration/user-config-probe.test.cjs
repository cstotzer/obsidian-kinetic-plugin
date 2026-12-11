// Opt-in probe against the installed Copilot CLI (vault-agents, pick 2; design.md,
// Evidence: the probe). Run with `node --test tests-integration/user-config-probe.test.cjs`
// (or `npm run test:integration`). Not part of `npm test` or CI: it needs the real
// CLI and `copilot login`. It sends no prompt, so it uses no premium request.
//
// It answers: does an agent in `~/.copilot/agents/` or a skill in
// `~/.copilot/skills/` reach a chat session the plugin creates (the plugin's own
// session config through SdkCopilotRuntime, plugin-owned working directory)?
// It also records the CLI's built-in sub-agents, which agent notes must not clash with.
//
// It writes one uniquely named agent file and one skill folder into the user's
// `~/.copilot/` for the length of the case and removes them afterwards, also on a
// failure. Nothing else in `~/.copilot/` is touched.
//
// Set PROBE_OUT=<file> to write the evidence as JSON.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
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
const { NOTES_EXPLORER } = skipReason ? {} : loadSource('core/vault-tools/notes-explorer.ts');
const { CHAT_HIDDEN_BUILTIN_AGENTS } = skipReason ? {} : loadSource('core/chat-session/session-manager.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quietLog; } };

test('probe: do ~/.copilot agents and skills reach a plugin chat session?', { skip: skipReason || false, timeout: 5 * 60_000 }, async (t) => {
  const token = crypto.randomBytes(4).toString('hex');
  const agentName = `kinetic-probe-${token}`;
  const skillName = `kinetic-probe-skill-${token}`;
  const home = path.join(os.homedir(), '.copilot');
  const agentFile = path.join(home, 'agents', `${agentName}.agent.md`);
  const skillDir = path.join(home, 'skills', skillName);
  const createdAgentsDir = !fs.existsSync(path.join(home, 'agents'));
  const createdSkillsDir = !fs.existsSync(path.join(home, 'skills'));

  const workingDirectory = getWorkspaceDirectory({ pluginId: require('../manifest.json').id, platform: process.platform, env: process.env, homedir: os.homedir() });
  fs.mkdirSync(workingDirectory, { recursive: true });
  const runtime = new SdkCopilotRuntime(quietLog, process.platform);
  try {
    fs.mkdirSync(path.dirname(agentFile), { recursive: true });
    fs.writeFileSync(agentFile, `---\nname: ${agentName}\ndescription: "Probe agent of the Kinetic plugin's integration tests."\ntools: ["view"]\n---\n\nYou are a probe. Answer with the word PROBE.\n`);
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), `---\nname: ${skillName}\ndescription: "Probe skill of the Kinetic plugin's integration tests."\n---\n\nSay PROBE.\n`);

    await runtime.start({ cliPath, env: cliEnvironment(), workingDirectory, logLevel: 'error' });
    const auth = await runtime.getAuthStatus();
    if (!auth.signedIn) {
      t.skip('Copilot CLI is not signed in (run copilot login)');
      return;
    }
    const status = await runtime.getStatus();
    const session = await runtime.createSession({
      kind: 'chat', model: 'auto', systemMessage: 'You are a helpful assistant integrated into Obsidian.',
      agents: [NOTES_EXPLORER], hiddenBuiltinAgents: CHAT_HIDDEN_BUILTIN_AGENTS,
    });
    try {
      const all = (await session.sdk.rpc.agent.list({ includeBuiltInAgents: true })).agents;
      const custom = (await session.sdk.rpc.agent.list({})).agents;
      let skills = null;
      let skillsError = null;
      try {
        skills = (await session.sdk.rpc.skills.list()).skills;
      } catch (error) {
        skillsError = String(error?.message ?? error);
      }
      const evidence = {
        cliVersion: status.version,
        protocolVersion: status.protocolVersion,
        agents: all.map((a) => ({ name: a.name, source: a.source ?? null })),
        customAgents: custom.map((a) => a.name),
        userAgentReached: all.some((a) => a.name === agentName),
        skills: skills ? skills.map((s) => ({ name: s.name, source: s.source ?? null, enabled: s.enabled ?? null })) : null,
        skillsError,
        userSkillReached: skills ? skills.some((s) => s.name === skillName) : null,
      };
      const shown = JSON.stringify(evidence).replaceAll(token, '<token>');
      t.diagnostic(shown);
      if (process.env.PROBE_OUT) fs.writeFileSync(process.env.PROBE_OUT, `${shown}\n`);
      assert.ok(all.some((a) => a.name === NOTES_EXPLORER.name), 'the Notes Explorer is not listed');
      // vault-skills: a plugin chat session offers none of the CLI's built-in skills (listed, if at all, as disabled).
      assert.ok(skills, `the session's skills could not be listed: ${skillsError}`);
      for (const s of skills.filter((s) => s.source === 'builtin' || ['customize-cloud-agent', 'github-pr-media', 'pr-stack'].includes(s.name))) {
        assert.equal(s.enabled, false, `built-in skill ${s.name} reaches a plugin chat session`);
      }
    } finally {
      await session.disconnect().catch(() => {});
    }
  } finally {
    await runtime.stop().catch(() => {});
    fs.rmSync(agentFile, { force: true });
    fs.rmSync(skillDir, { recursive: true, force: true });
    if (createdAgentsDir) fs.rmSync(path.join(home, 'agents'), { recursive: true, force: true });
    if (createdSkillsDir) fs.rmSync(path.join(home, 'skills'), { recursive: true, force: true });
  }
});
