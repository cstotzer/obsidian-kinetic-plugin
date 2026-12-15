// VaultTools (src/core/vault-tools/service.ts; design.md of vault-read-tools,
// Decisions 3 and 8, and of vault-write-toggle, Decision 1): the read tools
// always, the write tools while note changes are on, the live check, the rules.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

const { VaultTools } = loadSource('core/vault-tools/service.ts');
const { ToolRuleRegistry } = loadSource('core/permissions/rules.ts');
const { decide } = loadSource('core/permissions/policy.ts');
const { SessionApprovals } = loadSource('core/permissions/approvals.ts');

function setup(enabled = true) {
  const { logger, entries } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: enabled, vaultToolsFolders: [] };
  const service = new VaultTools({ port: fakeVault({ notes: { 'a.md': 'text' } }), log: logger.forSource('vault-tools'), settings: () => settings });
  return { service, settings, entries };
}

const NAMES = ['vault_read_note', 'vault_list_folder', 'vault_search_notes'];
const WRITE_NAMES = ['vault_create_note', 'vault_edit_note', 'vault_append_note', 'vault_move_note'];

test('tools(): the three read tools with note changes off; all seven, in order, with them on; read live', () => {
  const { service, settings } = setup(false);
  assert.deepEqual(service.tools().map((t) => [t.name, t.access]), NAMES.map((n) => [n, 'read']));
  assert.equal(service.writesEnabled, false);
  settings.vaultWriteToolsEnabled = true;
  assert.deepEqual(service.tools().map((t) => [t.name, t.access]), [...NAMES.map((n) => [n, 'read']), ...WRITE_NAMES.map((n) => [n, 'write'])]);
  assert.equal(service.writesEnabled, true);
  settings.vaultWriteToolsEnabled = false;
  assert.deepEqual(service.tools().map((t) => t.name), NAMES);
  assert.equal(service.writesEnabled, false);
});

test('a read tool keeps working with note changes off and logs no toggle line', async () => {
  const { service, settings, entries } = setup();
  const [read] = service.tools();
  settings.vaultWriteToolsEnabled = false;
  assert.equal((await read.handler({ path: 'a.md' }, { toolCallId: 'c' })).ok, true);
  assert.deepEqual(entries.filter((e) => e.level === 'warn'), []);
});

test('registerRules: one rule per name (read, and write for the write tools), whatever the setting; a second call throws', () => {
  const { service } = setup(false);
  const registry = new ToolRuleRegistry();
  service.registerRules(registry);
  for (const name of NAMES) assert.equal(registry.lookup(name).access, 'read');
  for (const name of WRITE_NAMES) assert.equal(registry.lookup(name).access, 'write');
  assert.throws(() => service.registerRules(registry), /registered already/);
});

test('the policy allows a request for a registered read tool by rule, without a card', () => {
  const { service } = setup();
  const rules = new ToolRuleRegistry();
  service.registerRules(rules);
  for (const name of NAMES) {
    const ask = { requestId: 'r1', kind: 'custom-tool', rawKind: 'custom-tool', toolName: name };
    assert.deepEqual(decide(ask, { kind: 'chat', rules, approvals: new SessionApprovals() }), { type: 'allow', by: 'rule' });
  }
});

test('a permission request for a vault read tool that arrives anyway is allowed by rule, with a tool-permissions line, and opens no card', async () => {
  const { PermissionBroker } = loadSource('core/permissions/broker.ts');
  const { service } = setup();
  const rules = new ToolRuleRegistry();
  service.registerRules(rules);
  const { logger, entries } = recordingLogger();
  const broker = new PermissionBroker({ kind: 'chat', rules, log: logger.forSource('tool-permissions'), now: () => 0 });
  const opened = [];
  broker.subscribe('opened', (e) => opened.push(e));
  const result = await broker.handle({ requestId: 'r1', kind: 'custom-tool', rawKind: 'custom-tool', toolName: 'vault_read_note' });
  assert.deepEqual(result, { type: 'allow', by: 'rule' });
  assert.equal(opened.length, 0);
  assert.ok(entries.some((e) => e.source === 'tool-permissions' && e.level === 'info' && /custom-tool vault_read_note → allowed by rule/.test(e.text)));
});

// ── Notes Explorer (notes-explorer-agent, task 1.3; ADR 0024) ────────────────

test('agents(): the Notes Explorer with note changes on or off, read live', () => {
  const { NOTES_EXPLORER } = loadSource('core/vault-tools/notes-explorer.ts');
  const { service, settings } = setup(false);
  assert.deepEqual(service.agents().map((a) => [a.name, a.displayName]), [['notes-explorer', 'Notes Explorer']]);
  assert.deepEqual(service.agents().map((a) => a.name), [NOTES_EXPLORER.name]);
  settings.vaultWriteToolsEnabled = true;
  assert.deepEqual(service.agents().map((a) => a.name), [NOTES_EXPLORER.name]);
  settings.vaultWriteToolsEnabled = false;
  assert.equal(service.agents().length, 1);
});

test('the Notes Explorer: exactly the three read tools, all offered by tools(), no write tool', () => {
  const { service } = setup();
  const [agent] = service.agents();
  assert.deepEqual([...agent.tools], NAMES);
  const offered = service.tools().map((t) => t.name);
  for (const name of agent.tools) assert.ok(offered.includes(name), `${name} is a vault tool`);
  for (const name of WRITE_NAMES) assert.ok(!agent.tools.includes(name), `${name} is not given`);
  const access = new Map(service.tools().map((t) => [t.name, t.access]));
  assert.ok(agent.tools.every((name) => access.get(name) === 'read'));
});

test('the Notes Explorer: the prompt ends with the chat\'s note-link guidance, and the description is about notes', () => {
  const { CHAT_NOTE_LINKS_INSTRUCTION } = loadSource('core/chat-session/session-manager.ts');
  const { service } = setup();
  const [agent] = service.agents();
  assert.ok(agent.prompt.endsWith(CHAT_NOTE_LINKS_INSTRUCTION));
  assert.ok(agent.prompt.length > CHAT_NOTE_LINKS_INSTRUCTION.length, 'the prompt has its own text before the guidance');
  assert.match(agent.description, /notes/i);
});

test('canReadNote: a note outside "Allowed folders" is not readable (agent-scopes 1.1)', () => {
  const { logger } = recordingLogger();
  const vault = fakeVault({ notes: { 'Wiki/test/a.md': 'x', 'Projects/b.md': 'y' } });
  const service = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => ({ vaultWriteToolsEnabled: true, vaultToolsFolders: ['Wiki'] }) });
  assert.equal(service.canReadNote('Wiki/test/a.md'), true);
  assert.equal(service.canReadNote('Projects/b.md'), false);
});

// ── Tools per selected agent (agent-scopes 2.3) ──────────────────────────────

function agentService(settings = { vaultWriteToolsEnabled: true, vaultToolsFolders: [] }) {
  const { logger, entries } = recordingLogger();
  const vault = fakeVault({ notes: { 'Wiki/a.md': 'secret text', 'Projects/b.md': 'other text' } });
  const service = new VaultTools({ port: vault, log: logger.forSource('vault-tools'), settings: () => settings });
  return { service, settings, entries };
}
const readerOf = (service, agent) => service.tools(agent).find((t) => t.name === 'vault_read_note');
const readNoteAs = (service, agent, path) => readerOf(service, agent).handler({ path }, { toolCallId: 'c' });

test('tools(agent): two agents get their own refusals; "Chat" and agents without folders get the shared objects', async () => {
  const { service } = agentService();
  const wiki = { name: 'wiki', read: ['Wiki'], write: null };
  const projects = { name: 'projects', read: ['Projects'], write: null };
  assert.match((await readNoteAs(service, wiki, 'Projects/b.md')).forModel, /agent `wiki` reads: `Wiki`/);
  assert.match((await readNoteAs(service, projects, 'Wiki/a.md')).forModel, /agent `projects` reads: `Projects`/);
  const shared = service.tools();
  for (const agent of [undefined, { name: 'plain', read: null, write: null }, { name: 'empty', read: [], write: [] }]) {
    service.tools(agent).forEach((tool, i) => assert.equal(tool, shared[i], `${agent?.name}`));
  }
  assert.notEqual(readerOf(service, wiki), shared[0]);
});

test('tools(agent): a setting change applies to the next call on the same set; canReadNote ignores the agent', async () => {
  const { service, settings } = agentService({ vaultWriteToolsEnabled: true, vaultToolsFolders: ['Wiki'] });
  const reader = readerOf(service, { name: 'wiki', read: ['Wiki', 'Projects'], write: null });
  const read = (path) => reader.handler({ path }, { toolCallId: 'c' });
  assert.equal((await read('Projects/b.md')).reason, 'refused: allowed');
  settings.vaultToolsFolders = ['Wiki', 'Projects'];
  assert.equal((await read('Projects/b.md')).ok, true);
  assert.equal(service.canReadNote('Projects/b.md'), true);
});

test('tools(agent): log lines are exact and hold no note text; ignored entries are logged once per changed result', async () => {
  const { service, settings, entries } = agentService({ vaultWriteToolsEnabled: true, vaultToolsFolders: ['Wiki'] });
  const reader = readerOf(service, { name: 'wiki', read: ['Wiki', 'Archive'], write: null });
  const read = (path) => reader.handler({ path }, { toolCallId: 'c' });
  await read('Wiki/a.md');
  await read('Wiki/a.md');
  const ignored = () => entries.filter((e) => e.text.startsWith('Agent folders ignored'));
  assert.deepEqual(ignored().map((e) => [e.source, e.level, e.text]), [['vault-tools', 'debug', 'Agent folders ignored {"agent":"wiki","field":"kinetic-read","entry":"Archive","reason":"outside the allowed folders"}']]);
  settings.vaultToolsFolders = ['Archive'];
  await read('Wiki/a.md');
  assert.equal(ignored().length, 2, 'now Wiki is ignored too: a changed result');
  settings.vaultToolsFolders = ['Wiki', 'Projects'];
  entries.length = 0;
  await read('Projects/b.md');
  const warn = entries.filter((e) => e.level === 'warn');
  assert.deepEqual(warn.map((e) => [e.source, e.text]), [['vault-tools', 'Path refused (agent read): vault_read_note Projects/b.md (agent wiki)']]);
  assert.doesNotMatch(entries.map((e) => e.text).join('\n'), /secret text|other text/);
});

// ── agentFolders (agent-folders-hint 2.1) ────────────────────────────────────
test('agentFolders(entries): the effective folders as the tools check them, ignored entries left out, read live', () => {
  const { service, settings } = agentService({ vaultWriteToolsEnabled: true, vaultToolsFolders: ['Wiki'] });
  const entries = { name: 'wiki', read: ['Wiki', 'Archive'], write: ['Wiki/pages'] };
  const folders = service.agentFolders(entries);
  assert.deepEqual([folders.name, folders.read, folders.write], ['wiki', ['Wiki'], ['Wiki/pages']]);
  settings.vaultToolsFolders = ['Archive'];
  assert.deepEqual(service.agentFolders(entries).read, ['Archive']);
  assert.deepEqual([service.agentFolders({ name: 'none', read: null, write: null }).read, service.agentFolders({ name: 'none', read: null, write: null }).write], [null, null]);
});

// ── semantic-tools 1.2: the semantic index and the recent writes in the context ──

test('the shared set and an agent\'s narrowed set read the semantic index getter and the journal live', () => {
  const { logger } = recordingLogger();
  let index = null;
  const contexts = [];
  class Spy extends VaultTools {
    build(ctx) {
      contexts.push(ctx);
      return super.build(ctx);
    }
  }
  const service = new Spy({
    port: fakeVault({ notes: { 'Wiki/a.md': 'x' } }),
    log: logger.forSource('vault-tools'),
    settings: () => ({ vaultWriteToolsEnabled: true, vaultToolsFolders: [] }),
    semanticIndex: () => index,
  });
  service.tools({ name: 'wiki', read: ['Wiki'], write: null });
  assert.equal(contexts.length, 2);
  index = { marker: true };
  service.journal.record({ id: 'c', tool: 'vault_create_note', path: 'Wiki/b.md', before: null, after: 'y' });
  for (const ctx of contexts) {
    assert.equal(ctx.semantic(), index);
    assert.deepEqual(ctx.recentWrites(), ['Wiki/b.md']);
  }
});

// ── search scopes (agent-search-scopes 1.3) ──────────────────────────────────

test('tools(agent): an agent with only search scopes gets an own set; "Chat" and agents with neither get the shared set', () => {
  const { service } = agentService();
  const shared = service.tools();
  const scopedAgent = { name: 'curator', read: null, write: null, search: ['wiki pages'] };
  const own = service.tools(scopedAgent);
  own.forEach((tool, i) => assert.notEqual(tool, shared[i], tool.name));
  assert.deepEqual(own.map((t) => t.name), shared.map((t) => t.name));
  for (const agent of [undefined, { name: 'plain', read: null, write: null }, { name: 'none', read: null, write: null, search: null }, { name: 'empty', read: [], write: [], search: [] }]) {
    service.tools(agent).forEach((tool, i) => assert.equal(tool, shared[i], `${agent?.name}`));
  }
});

// ── the related-notes tool (semantic-related-tools 3.1, 3.2) ─────────────────

const RELATED = 'vault_related_notes';
const WITH_RELATED = [...NAMES, RELATED];

/** A service whose semantic index reports `status`; null: no index yet. */
function latentService(status, { writes = true } = {}) {
  const { logger } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: writes, vaultToolsFolders: [] };
  const state = { status };
  const service = new VaultTools({
    port: fakeVault({ notes: { 'Wiki/a.md': 'x' } }),
    log: logger.forSource('vault-tools'),
    settings: () => settings,
    semanticIndex: () => (state.status === null ? null : { status: () => state.status }),
  });
  return { service, state };
}
const readyStatus = { available: true, apiVersion: '1.0', state: 'ready', semantic: true, partial: false, counts: { notes: 1, sections: 1 } };
const namesOf = (tools) => tools.map((t) => t.name);

test('tools(): the related-notes tool while Latent is installed: indexing and a failed status included', () => {
  for (const status of [readyStatus, { ...readyStatus, state: 'indexing' }, { ...readyStatus, state: 'starting' }, { available: false, reason: 'failed' }]) {
    const { service } = latentService(status);
    assert.deepEqual(namesOf(service.tools()), [...WITH_RELATED, ...WRITE_NAMES], status.state ?? status.reason);
    assert.equal(service.tools().find((t) => t.name === RELATED).access, 'read');
  }
});

test('tools(): no related-notes tool without Latent; the other tools are unchanged', () => {
  for (const status of [null, { available: false, reason: 'absent' }, { available: false, reason: 'unloaded' }]) {
    assert.deepEqual(namesOf(latentService(status).service.tools()), [...NAMES, ...WRITE_NAMES]);
  }
});

test('tools(agent): a per-agent set has the tool exactly while Latent is installed; with note changes off too', () => {
  const agent = { name: 'wiki', read: ['Wiki'], write: null };
  const { service, state } = latentService(readyStatus, { writes: false });
  assert.deepEqual(namesOf(service.tools(agent)), WITH_RELATED);
  assert.deepEqual(namesOf(service.tools()), WITH_RELATED);
  state.status = { available: false, reason: 'absent' };
  assert.deepEqual(namesOf(service.tools(agent)), NAMES);
});

test('agents(): the Notes Explorer with and without Latent', () => {
  const { service, state } = latentService(readyStatus);
  const [withRelated] = service.agents();
  assert.deepEqual([...withRelated.tools], WITH_RELATED);
  assert.ok(withRelated.prompt.includes(RELATED));
  state.status = { available: false, reason: 'absent' };
  const [without] = service.agents();
  assert.deepEqual([...without.tools], NAMES);
  assert.ok(!without.prompt.includes(RELATED));
  assert.equal(without.name, withRelated.name);
});

test('registerRules: the related-notes tool has one read rule whatever Latent says', () => {
  const registry = new ToolRuleRegistry();
  latentService(null).service.registerRules(registry);
  assert.equal(registry.lookup(RELATED).access, 'read');
});

test('a session that offers the tool knows it (the pre-tool hook), one without Latent does not', () => {
  const { chatStaticToolNames } = loadSource('adapters/sdk/permissions.ts');
  assert.ok(chatStaticToolNames(namesOf(latentService(readyStatus).service.tools())).has(RELATED));
  assert.ok(!chatStaticToolNames(namesOf(latentService({ available: false, reason: 'absent' }).service.tools())).has(RELATED));
});
