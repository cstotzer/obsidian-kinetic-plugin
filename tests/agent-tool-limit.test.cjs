// AgentToolLimit (src/core/permissions/agent-tools.ts; agent-scopes 4.2, ADR 0046): the selected agent's list is
// exact; one warn line per tool and session, then debug; no arguments.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { AgentToolLimit } = loadSource('core/permissions/agent-tools.ts');
const { agentToolDeniedFeedback } = loadSource('core/permissions/feedback.ts');

function setup(tools) {
  const { logger, entries } = recordingLogger('debug');
  return { limit: new AgentToolLimit({ agent: 'wiki-curator', tools, log: logger.forSource('tool-permissions') }), entries };
}

test('listed tools are allowed; every other name is outside, nothing is always on', () => {
  const { limit } = setup(['vault_read_note', 'web_fetch']);
  assert.equal(limit.check('vault_read_note'), 'allowed');
  assert.equal(limit.check('web_fetch'), 'allowed');
  for (const name of ['sql', 'update_todo', 'task', 'github-mcp-server-get_file_contents']) assert.equal(limit.check(name), 'outside-agent', name);
});

test('sql is allowed for an agent whose mapped list holds it (todo)', () => {
  assert.equal(setup(['sql']).limit.check('sql'), 'allowed');
});

test('one warn line per tool and session, debug on repeats, names only', () => {
  const { limit, entries } = setup(['vault_read_note']);
  limit.check('sql');
  limit.check('sql');
  limit.check('task');
  assert.deepEqual(entries.map((e) => [e.source, e.level, e.text]), [
    ['tool-permissions', 'warn', 'Denied a tool outside the selected agent\'s list: sql (agent wiki-curator)'],
    ['tool-permissions', 'debug', 'Denied a tool outside the selected agent\'s list: sql (agent wiki-curator)'],
    ['tool-permissions', 'warn', 'Denied a tool outside the selected agent\'s list: task (agent wiki-curator)'],
  ]);
});

test('allows() logs nothing; the feedback names the tool and the agent', () => {
  const { limit, entries } = setup([]);
  assert.equal(limit.allows('sql'), false);
  assert.deepEqual(entries, []);
  assert.equal(agentToolDeniedFeedback('sql', 'wiki-curator'), '`sql` is not one of the selected agent `wiki-curator`\'s tools in this plugin.');
});

test('skill is allowed outside any list, with no warning (skill-tool: kinetic-skills limits it)', () => {
  for (const tools of [[], ['vault_read_note']]) {
    const { limit, entries } = setup(tools);
    assert.equal(limit.allows('skill'), true);
    assert.equal(limit.check('skill'), 'allowed');
    assert.deepEqual(entries, []);
  }
});
