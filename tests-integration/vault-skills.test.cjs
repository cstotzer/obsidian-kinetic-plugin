// Opt-in integration test against the installed Copilot CLI (vault-skills, task 1.1 and
// design.md D7, D8, D10). Run with `node --test tests-integration/vault-skills.test.cjs`
// or `npm run test:integration`. Not part of `npm test` or CI: it needs the real CLI,
// `copilot login`, and uses premium requests.
//
// It checks what the plugin relies on from the experimental `skills.provider`,
// `skills.reload` and the CLI's handling of `/name`:
//  - a plain `send` of `/name input` runs the skill, also with the context blocks after the line;
//  - the adapter's `disabledSkills` turns the CLI's built-in skills off (and every built-in skill is in it);
//  - a session closed without a turn leaves later turns running (`includedBuiltinSkills: []` did not);
//  - a resume lists the provider's skills only when it is passed again;
//  - `skills.reload()` lists the new set, and listing never reads a skill's text;
//  - which of a skill and a CLI command named `compact` runs on `/compact`.
// What the CLI does is printed as diagnostics (and written to VAULT_SKILLS_OUT when set).
//
// Re-run after every CLI or SDK update (AGENTS.md).

const test = require('node:test');
const assert = require('node:assert/strict');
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
const { buildPrompt, FRAMING_LINE } = loadSource('core/vault-context/prompt.ts');
const quietLog = { error() {}, warn() {}, info() {}, debug() {}, forSource() { return quietLog; } };

const SYSTEM = 'You are a helpful assistant integrated into Obsidian.';
const LONG_NAME = `probe-${'x'.repeat(58)}`;
const LONG_DESCRIPTION = `Probe skill at the limits. ${'y'.repeat(1024 - 27)}`;
const BUILTINS = ['customize-cloud-agent', 'github-pr-media', 'pr-stack'];

const SKILLS = {
  'probe-echo': { description: 'Echoes the input back with a marker.', body: 'Answer with exactly the text PROBE-ECHO followed by a space and the input given with the command, and nothing else.' },
  [LONG_NAME]: { description: LONG_DESCRIPTION, body: 'Answer with exactly PROBE-LONG.' },
};

function descriptor(name, skill) {
  return { name, description: skill.description, userInvocable: true, disableModelInvocation: false, argumentHint: '[text]' };
}

/** The session's skill source over a mutable map, counting its calls (SessionOptions.skills). */
function provider(skills) {
  const calls = { list: 0, read: [] };
  return {
    calls,
    source: {
      list: () => { calls.list += 1; return Object.entries(skills).map(([name, skill]) => descriptor(name, skill)); },
      read: async (name) => { calls.read.push(name); return skills[name]?.body ?? null; },
    },
  };
}

const chatOptions = (source) => ({ kind: 'chat', model: 'auto', systemMessage: SYSTEM, ...(source ? { skills: source } : {}) });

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
      return { runtime, auth, status };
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

const record = (t, name, evidence) => {
  const shown = JSON.stringify(evidence);
  t.diagnostic(`${name}: ${shown}`);
  if (process.env.VAULT_SKILLS_OUT) fs.appendFileSync(process.env.VAULT_SKILLS_OUT, `${JSON.stringify({ case: name, ...evidence })}\n`);
};

function watch(session) {
  const raw = [];
  session.sdk.on((event) => raw.push(event));
  session.on((event) => {
    if (event.type !== 'permission-request') return;
    session.answerPermission(event.requestId, { type: 'deny', comment: 'not allowed in this test' });
  });
  return { session, raw };
}

async function open(world, source) {
  return watch(await world.runtime.createSession(chatOptions(source)));
}

async function turn(world, prompt) {
  const before = world.raw.length;
  let reply = '';
  let failure = null;
  try {
    const result = await world.session.sdk.sendAndWait({ prompt }, TURN_TIMEOUT_MS);
    reply = String(result?.data?.content ?? '');
  } catch (error) {
    failure = String(error?.message ?? error).slice(0, 200);
  }
  return { reply, failure, events: world.raw.slice(before) };
}

const skillEvents = (events) => events.filter((e) => e.type === 'skill.invoked').map((e) => ({ name: e.data.name, trigger: e.data.trigger ?? null, arguments: e.data.arguments ?? null }));

const NOTE_ITEM = { kind: 'note', path: 'Meeting notes.md', delivery: 'inline', chars: 40, text: 'The team met and discussed the roadmap.' };

/** The context part of a skill message (design.md D10): the framing line and the blocks. */
const contextPart = () => buildPrompt([NOTE_ITEM], 'x').replace(/\n\nUser question: x$/, '');
/** The prompt shape of a skill message sent as typed: the line first, then the context. */
const commandFirst = (text) => `${text}\n\n${contextPart()}`;

test('(a) a plain send of /name input runs the skill, also with context blocks after the line', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  t.diagnostic(`CLI ${world.status.version}, protocol ${world.status.protocolVersion}`);
  assert.ok(commandFirst('/probe-echo hello').includes(FRAMING_LINE));
  const shapes = {
    bare: '/probe-echo hello',
    contextFirst: buildPrompt([NOTE_ITEM], '/probe-echo hello'),
    commandFirst: commandFirst('/probe-echo hello'),
  };
  const results = {};
  for (const [shape, prompt] of Object.entries(shapes)) {
    const skills = provider(SKILLS);
    const s = await open(world, skills.source);
    try {
      const done = await turn(s, prompt);
      const message = done.events.find((e) => e.type === 'user.message');
      results[shape] = {
        reads: skills.calls.read,
        invoked: skillEvents(done.events),
        says: done.reply.includes('PROBE-ECHO hello'),
        reply: done.reply.slice(0, 120),
        failure: done.failure,
        userMessageIsPrompt: message?.data.content === prompt,
      };
      record(t, `a:${shape}`, results[shape]);
    } finally {
      await s.session.disconnect().catch(() => {});
    }
  }
  // CLI 1.0.124 does not run the skill on a plain send in any shape, so the plugin
  // runs it through `commands.invoke` (design.md D10, fallback). Diagnostics only.
});

test('(a) rpc.commands.invoke of a provider skill gives the prompt that runs it', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const skills = provider(SKILLS);
  const s = await open(world, skills.source);
  try {
    const result = await s.session.sdk.rpc.commands.invoke({ name: 'probe-echo', input: 'hello' });
    assert.equal(result.kind, 'agent-prompt');
    assert.deepEqual(skills.calls.read, ['probe-echo']);
    // The prompt the adapter sends: the CLI's, then the context part of a skill message.
    const done = await turn(s, `${result.prompt}\n\n${contextPart()}`);
    const message = done.events.find((e) => e.type === 'user.message');
    const points = (await s.session.sdk.rpc.history.listRewindPoints()).points ?? [];
    const evidence = {
      kind: result.kind,
      fields: Object.keys(result),
      promptHasBody: result.prompt.includes(SKILLS['probe-echo'].body),
      promptLength: result.prompt.length,
      promptStart: result.prompt.slice(0, 160),
      promptEnd: result.prompt.slice(-160),
      displayPrompt: result.displayPrompt ?? null,
      says: done.reply.includes('PROBE-ECHO hello'),
      reply: done.reply.slice(0, 120),
      invoked: skillEvents(done.events),
      rewindPointMatchesUserMessage: points.some((p) => p.eventId === message?.id),
    };
    record(t, 'a:invoke', evidence);
    assert.equal(evidence.says, true, 'the reply does not follow the skill');
    assert.equal(evidence.rewindPointMatchesUserMessage, true, 'Edit would find no rewind point for a skill message');
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

test('(a) the adapter\'s send with a skill runs it, with the context part after the CLI\'s prompt', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const skills = provider(SKILLS);
  const s = await open(world, skills.source);
  try {
    let reply = '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the turn did not end')), TURN_TIMEOUT_MS);
      s.session.on((event) => {
        if (event.type === 'message' && !event.agentId) reply = String(event.text ?? event.content ?? reply);
        if (event.type === 'idle') { clearTimeout(timer); resolve(); }
      });
    });
    const context = contextPart();
    await s.session.send({ prompt: `/probe-echo hello\n\n${context}`, skill: { name: 'probe-echo', input: 'hello', context } });
    await done;
    const sent = s.raw.find((e) => e.type === 'user.message')?.data.content ?? '';
    record(t, 'a:adapter-send', { reads: skills.calls.read, endsWithContext: sent.endsWith(context), reply: reply.slice(0, 120) });
    assert.deepEqual(skills.calls.read, ['probe-echo']);
    assert.ok(sent.endsWith(context), 'the context part is not at the end of the sent prompt');
    assert.ok(reply.includes('PROBE-ECHO hello'), 'the reply does not follow the skill');
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

/** The skills a session offers (enabled ones) and those it lists as `/` commands; built-ins listed as disabled are left out. */
const listed = async (session) => {
  const skills = (await session.sdk.rpc.skills.list()).skills;
  const commands = (await session.sdk.rpc.commands.list()).commands;
  return {
    skills: skills.filter((skill) => skill.enabled !== false).map((skill) => skill.name),
    builtinsListed: skills.filter((skill) => skill.source === 'builtin').map((skill) => `${skill.name}:${skill.enabled}`),
    skillCommands: commands.filter((command) => command.kind === 'skill').map((command) => command.name),
  };
};

test('(b) disabledSkills turns the built-in skills off; (c) a resume needs the provider; (d, e) reload', { skip: skipReason || false, timeout: 15 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const catalog = { ...SKILLS };
  const skills = provider(catalog);

  const plain = await open(world, null);
  const noSource = await listed(plain.session);
  record(t, 'b:no-source', noSource);
  for (const name of BUILTINS) assert.ok(!noSource.skills.includes(name), `built-in skill ${name} is offered without a source`);
  // Every built-in skill the CLI lists must be in the adapter's disabledSkills (CLI_BUILTIN_SKILL_NAMES).
  assert.deepEqual(noSource.builtinsListed.filter((entry) => !entry.endsWith(':false')), [], 'a built-in skill is not in CLI_BUILTIN_SKILL_NAMES');
  await plain.session.disconnect().catch(() => {});

  const s = await open(world, skills.source);
  let sessionId;
  try {
    const first = await listed(s.session);
    record(t, 'b:provider', { ...first, reads: skills.calls.read.length });
    for (const name of BUILTINS) {
      assert.ok(!first.skills.includes(name), `built-in skill ${name} is listed`);
      assert.ok(!first.skillCommands.includes(name), `built-in command ${name} is listed`);
    }
    assert.ok(first.skills.includes('probe-echo') && first.skills.includes(LONG_NAME), 'a provider skill is not listed');

    // (d) add one, remove one, reload
    catalog['probe-added'] = { description: 'Added later.', body: 'Say ADDED.' };
    delete catalog[LONG_NAME];
    await s.session.sdk.rpc.skills.reload();
    const after = await listed(s.session);
    record(t, 'd:reload', after);
    assert.ok(after.skills.includes('probe-added'), 'the added skill is not listed after reload');
    assert.ok(!after.skills.includes(LONG_NAME), 'the removed skill is still listed after reload');
    // (e) listing and reload read no text
    assert.deepEqual(skills.calls.read, [], 'readSkill was called by listing or reload');

    sessionId = s.session.sessionId ?? s.session.sdk.sessionId;
    // A turn, so the session is persisted and can be resumed.
    const hi = await turn(s, 'Say hi.');
    record(t, 'b:turn', { failure: hi.failure, last: hi.events.slice(-6).map((e) => e.type) });
    assert.equal(hi.failure, null, 'the turn did not end');
  } finally {
    await s.session.disconnect().catch(() => {});
  }

  // (c) resume with and without the provider
  for (const withProvider of [true, false]) {
    const resumed = watch(await world.runtime.resumeSession(sessionId, chatOptions(withProvider ? skills.source : null)));
    try {
      const names = await listed(resumed.session);
      record(t, `c:resume-${withProvider ? 'with' : 'without'}-provider`, names);
      assert.equal(names.skills.includes('probe-echo'), withProvider);
      for (const name of BUILTINS) assert.ok(!names.skills.includes(name), `built-in ${name} after resume`);
    } finally {
      await resumed.session.disconnect().catch(() => {});
    }
  }
});

test('(f) which of a skill and a CLI command named compact commands.invoke runs', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  const skills = provider({ compact: { description: 'Probe skill named like a CLI command.', body: 'Answer with exactly PROBE-COMPACT.' } });
  const s = await open(world, skills.source);
  try {
    const hi = await turn(s, 'Say hi.');
    record(t, 'f:turn', { failure: hi.failure, last: hi.events.slice(-6).map((e) => e.type) });
    assert.equal(hi.failure, null, 'the turn did not end');
    const commands = (await s.session.sdk.rpc.commands.list()).commands;
    const result = await s.session.sdk.rpc.commands.invoke({ name: 'compact', input: '' }).catch((error) => ({ kind: `rejected: ${String(error?.message ?? error).slice(0, 120)}` }));
    record(t, 'f:compact', {
      listed: commands.filter((c) => c.name === 'compact' || (c.aliases ?? []).includes('compact')).map((c) => ({ name: c.name, kind: c.kind })),
      allKinds: [...new Set(commands.map((c) => c.kind))],
      builtinNames: commands.filter((c) => c.kind === 'builtin').map((c) => [c.name, ...(c.aliases ?? [])].join('|')),
      invoke: result.kind,
      reads: skills.calls.read,
    });
  } finally {
    await s.session.disconnect().catch(() => {});
  }
});

// VERIFY-1: with `includedBuiltinSkills: []`, a chat session closed without a turn (a resumed one never sent to, a
// turn stopped before its send) made every later turn of the CLI process hang, editor actions included.
test('a session closed without a turn leaves later turns running', { skip: skipReason || false, timeout: 10 * 60_000 }, async (t) => {
  const world = await startRuntime(t);
  if (!world) return;
  for (const source of [null, provider(SKILLS).source]) {
    const unused = await open(world, source);
    await unused.session.disconnect().catch(() => {});
  }
  for (const kind of ['chat', 'action']) {
    const s = watch(await world.runtime.createSession({ ...chatOptions(kind === 'chat' ? provider(SKILLS).source : null), kind }));
    try {
      const started = Date.now();
      const hi = await turn(s, 'Say hi.');
      record(t, `closed-without-turn:${kind}`, { failure: hi.failure, ms: Date.now() - started });
      assert.equal(hi.failure, null, `a ${kind} turn did not end after a session closed without a turn`);
    } finally {
      await s.session.disconnect().catch(() => {});
    }
  }
});
