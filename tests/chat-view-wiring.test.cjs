// The chat view wired as Obsidian runs it (chat-view-split, tasks.md 1.1): the
// real onOpen and buildUI on the fake DOM, driven through the built elements
// and the fake chat input's keys, as a user would. The assertions say what the
// chat does, not which class does it, so they hold when the view is split.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { diagnosticsStubs } = require('./helpers/diagnostics-stubs.cjs');
const { activeNoteMocks, activeNoteStub, noteSnapshot } = require('./helpers/active-note-stub.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');
const { chatInputMock, noteLinkCompletionMock } = require('./helpers/fake-chat-input.cjs');
const { fakeChatHost } = require('./helpers/fake-chat-host.cjs');
const { fakeSession: newFakeSession } = require('./helpers/fake-session.cjs');
const { FakeElement, setIcon, createDiv } = require('./helpers/fake-dom.cjs');

// MessageView builds its element with Obsidian's global createDiv.
globalThis.createDiv = createDiv;
// The status line's elapsed timer runs on window timers; unref'd so a turn left open ends the process.
globalThis.window = {
  setTimeout: (fn, ms) => { const handle = setTimeout(fn, ms); handle.unref(); return handle; },
  clearTimeout: (handle) => clearTimeout(handle),
};

/** The menus the view opened (agent-picker): rows with title, icon, checked and the click handler. */
const menus = [];
class Menu {
  constructor() { this.items = []; menus.push(this); }
  addItem(build) {
    const item = {
      title: '', icon: null, checked: false, click: null,
      setTitle(title) { this.title = title; return this; },
      setIcon(icon) { this.icon = icon; return this; },
      setChecked(checked) { this.checked = checked; return this; },
      onClick(handler) { this.click = handler; return this; },
    };
    build(item);
    this.items.push(item);
    return this;
  }
  showAtMouseEvent() { this.shown = true; }
  showAtPosition() { this.shown = true; }
}

const notices = [];
class Notice {
  constructor(message) { notices.push(message); }
}

/** The dialogs the commands open (slash-menu 5.3). */
const dialogs = { history: [], rename: [] };
const diag = diagnosticsStubs();
const inputMock = chatInputMock();
const mocks = {
  ...diag.mocks,
  ...activeNoteMocks,
  './note-link-completion': noteLinkCompletionMock,
  './chat-input': inputMock,
  obsidian: {
    Plugin: class {}, Modal: class {}, Setting: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {}, SuggestModal: class {}, ItemView: class {}, Notice, Menu,
    MarkdownView: class {},
    MarkdownRenderer: { render: async (app, markdown, el) => { el.setText(markdown); } },
    setIcon,
    Keymap: { isModEvent: (event) => (event.button === 1 || event.metaKey ? 'tab' : false) },
    getLinkpath: (linktext) => linktext.split('#')[0],
    Platform: { isWin: false },
  },
  '@microsoft/copilot-sdk': { CopilotClient: class {}, RuntimeConnection: {} },
  fs: { existsSync: () => false, mkdirSync: () => {} },
  '../settings/confirm-modal': { confirmDialog: async () => true },
  './decline-dialog': { askAboutEdits: async () => 'keep' },
  './history-modal': { HistoryModal: class { constructor(app, options) { this.options = options; } open() { dialogs.history.push(this.options); } } },
  './rename-modal': { RenameModal: class { constructor(app, title, onSubmit) { this.title = title; this.onSubmit = onSubmit; } open() { dialogs.rename.push(this.title); } } },
};
const turnRunner = loadSource('core/turn/run-turn.ts', mocks);
mocks['../../core/turn/run-turn'] = turnRunner;
mocks['../../core/chat-session/session-manager'] = loadSource('core/chat-session/session-manager.ts', mocks);
const { CopilotChatView } = loadSource('ui/chat/chat-view.ts', mocks);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 10; i++) await flush(); };
// A conversation's id is Date.now(), so a test waits this long before it makes a second one.
const nextMillisecond = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Every session a test made, through openView or its own runtime. */
const sessions = [];
function fakeSession() {
  const session = newFakeSession();
  sessions.push(session);
  return session;
}

// An open turn holds its inactivity timer and with it the process, so a test that
// fails or forgets to end its turn would stall `node --test` for 300 s. Ending a
// turn sends the next queued message, so this repeats until nothing more is sent.
test.afterEach(async () => {
  const sentCount = () => sessions.reduce((n, s) => n + s.sent.length, 0);
  await settle();
  let sent;
  do {
    sent = sentCount();
    for (const session of sessions) session.emit('session.idle');
    await settle();
  } while (sentCount() > sent);
  sessions.length = 0;
});

/** A chat view opened as Obsidian does: onOpen builds the real DOM on a fake container. */
async function openView({ note = null, vaultTools = null, threads = [], hostValues = {} } = {}) {
  const { logger } = recordingLogger();
  const client = {
    sessions: [],
    async createSession() { const s = fakeSession(); client.sessions.push(s); return s; },
  };
  const runtime = { state: { status: 'ready' }, activity: 0, beginActivity() { return () => {}; }, createSession: () => client.createSession() };
  const activeNote = activeNoteStub(note);
  const opened = [];
  const host = fakeChatHost({
    runtime,
    logger,
    activeNote,
    availableModels: [{ id: 'auto', name: 'Auto' }],
    conversations: { save: async () => {}, saveIndex: async () => {}, recordSession: async () => {}, summaries: () => [] },
    chatData: { threads, currentThreadId: null, autoIncludeContext: true },
    vaultTools,
    ...hostValues,
  });
  const view = new CopilotChatView({}, host);
  const containerEl = new FakeElement('div');
  containerEl.createDiv();
  containerEl.createDiv();
  view.containerEl = containerEl;
  view.app = { workspace: { openLinkText: async (...args) => { opened.push(args); }, trigger() {} }, metadataCache: {}, vault: { adapter: {}, getFileByPath: (path) => ({ path }) } };
  view.registerDomEvent = (el, type, handler) => el.addEventListener(type, handler);
  await view.onOpen();
  const content = containerEl.children[1];
  const input = inputMock.mounted.at(-1);
  return {
    view, client, activeNote, opened, content, input,
    sendButton: content.find('kinetic-chat-send'),
    messages: content.find('kinetic-chat-messages'),
    type(text) { input.text = text; },
    enter() { return input.options.keys.enter(); },
    escape() { return input.options.keys.escape(); },
    /** Ends every turn still open. */
    async finish() {
      for (const session of client.sessions) session.emit('session.idle');
      await settle();
    },
  };
}

test('wiring: Enter sends, the button reads Stop, and a completed turn restores Send', async () => {
  const ui = await openView();
  assert.equal(ui.sendButton.ownText, 'Send');
  ui.type('hello');
  ui.enter();
  await settle();
  assert.equal(ui.client.sessions.length, 1);
  assert.equal(ui.sendButton.ownText, 'Stop');
  assert.equal(ui.input.text, '');
  ui.client.sessions[0].emit('session.idle');
  await settle();
  assert.equal(ui.sendButton.ownText, 'Send');
});

test('wiring: Escape stops the turn with the notice and the button waits for the CLI', async () => {
  notices.length = 0;
  const ui = await openView();
  ui.type('hello');
  ui.enter();
  await settle();
  ui.escape();
  assert.ok(notices.includes('Request aborted'));
  assert.equal(ui.sendButton.disabled, true);
  ui.client.sessions[0].emit('session.idle');
  await settle();
  assert.equal(ui.sendButton.disabled, false);
  assert.equal(ui.sendButton.ownText, 'Send');
});

test('wiring: Enter during a turn queues, and Edit puts the text back in the input', async () => {
  const ui = await openView();
  ui.type('one');
  ui.enter();
  await settle();
  ui.type('two');
  ui.enter();
  await settle();
  assert.equal(ui.client.sessions.length, 1);
  const block = ui.messages.find('kinetic-queued-message');
  assert.ok(block, 'the queued block is shown');
  assert.ok(block.find('kinetic-queued-text').ownText.includes('two'));
  ui.messages.find('kinetic-queued-edit').click();
  assert.equal(ui.input.text, 'two');
  assert.equal(ui.messages.findAll('kinetic-queued-message').length, 0);
  await ui.finish();
});

test('wiring: after a turn that did not complete, Play sends the held message', async () => {
  const ui = await openView();
  ui.type('one');
  ui.enter();
  await settle();
  ui.type('two');
  ui.enter();
  await settle();
  ui.escape();
  ui.client.sessions[0].emit('session.idle');
  await settle();
  assert.ok(ui.messages.find('is-held'), 'the queued message is held');
  const sent = ui.client.sessions.reduce((n, s) => n + s.sent.length, 0);
  assert.equal(sent, 1, 'nothing more was sent');
  ui.messages.find('kinetic-queued-play').click();
  await settle();
  assert.equal(ui.client.sessions.reduce((n, s) => n + s.sent.length, 0), 2);
  assert.ok(ui.client.sessions.at(-1).sent.at(-1).includes('two'));
  await ui.finish();
});

test('wiring: the toolbar\'s New conversation shows an empty conversation', async () => {
  notices.length = 0;
  const ui = await openView();
  ui.type('hello');
  ui.enter();
  await settle();
  ui.client.sessions[0].emit('session.idle');
  await settle();
  assert.equal(ui.view.settings.threads[0].messages.length, 2);
  const before = ui.view.settings.threads.length;
  await nextMillisecond();
  ui.content.find('clickable-icon').click();
  await settle();
  assert.ok(notices.includes('New conversation started'));
  assert.equal(ui.view.settings.threads.length, before + 1);
  assert.equal(ui.view.settings.threads.at(-1).messages.length, 0);
});

test('wiring: the chip of the active note shows and its × removes it', async () => {
  const ui = await openView({ note: noteSnapshot() });
  const row = ui.content.find('kinetic-context-row');
  assert.equal(row.findAll('kinetic-context-chip').length, 1);
  row.find('kinetic-context-remove').click();
  assert.equal(row.findAll('kinetic-context-chip').filter((c) => !c.classes.has('is-restore')).length, 0);
  assert.equal(row.findAll('is-restore').length, 1, 'the restore chip is shown');
  row.find('kinetic-context-add').click();
  assert.equal(row.findAll('kinetic-context-chip').filter((c) => !c.classes.has('is-restore')).length, 1);
});

test('wiring: a click on a note link in the messages opens it', async () => {
  const ui = await openView();
  const link = new FakeElement('a', { cls: 'internal-link', attr: { 'data-href': 'Plan' } });
  ui.messages.appendChild(link);
  let prevented = 0;
  ui.messages.dispatch('click', { target: link, preventDefault() { prevented++; } });
  await settle();
  assert.equal(prevented, 1);
  assert.deepEqual(ui.opened, [['Plan', '', false]]);
});

test('wiring: a note link in a todo item opens the note, a middle click in a new tab, and the todo list triggers the hover preview (note-link-replies 4.2)', async () => {
  const ui = await openView();
  ui.view.todoList.render([{ id: 't1', title: 'Update `Plan.md`', status: 'pending' }]);
  const todoEl = ui.content.find('kinetic-todo-list');
  const link = todoEl.querySelector('a.internal-link');
  assert.ok(link, 'the title shows the path as a link');
  assert.equal(link.getAttribute('data-note-path'), 'Plan.md');
  let prevented = 0;
  todoEl.dispatch('click', { target: link, preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  assert.deepEqual(ui.opened, [['Plan.md', '', false]]);
  todoEl.dispatch('auxclick', { target: link, button: 1, preventDefault() {} });
  assert.deepEqual(ui.opened.at(-1), ['Plan.md', '', 'tab']);
  const before = ui.opened.length;
  todoEl.dispatch('auxclick', { target: link, button: 2, preventDefault() {} });
  assert.equal(ui.opened.length, before, 'only the middle button opens');
});

test('wiring: the chips\' note links open the note like the messages\' links; the restore chip\'s link opens without restoring (note-link-display)', async () => {
  const ui = await openView({ note: noteSnapshot() });
  const row = ui.content.find('kinetic-context-row');
  const link = row.find('kinetic-context-label').querySelector('a.internal-link');
  assert.equal(link.getAttribute('data-note-path'), 'Plan.md');
  row.dispatch('click', { target: link });
  assert.deepEqual(ui.opened, [['Plan.md', '', false]]);
  row.find('kinetic-context-remove').click();
  const restoreLink = row.find('is-restore').querySelector('a.internal-link');
  row.dispatch('click', { target: restoreLink });
  assert.equal(ui.opened.length, 2);
  assert.equal(row.findAll('is-restore').length, 1, 'a click on the link does not restore');
  row.find('kinetic-context-add').click();
  assert.equal(row.findAll('is-restore').length, 0);
});

test('the input is mounted with the note picker and the auto-pair reader (note-link-input)', async () => {
  const chat = await openView();
  const { completion, autoPair } = chat.input.options;
  assert.equal(typeof completion.picker.notes, 'function');
  assert.equal(typeof completion.picker.headings, 'function');
  assert.equal(typeof completion.picker.insertText, 'function');
  assert.ok(completion.log, 'the chat-session log');
  assert.equal(autoPair(), true);
  await chat.finish();
});

// ── turn-review: the Changed notes block (design.md Decision 8) and leaving (Decision 9), tasks 4.1 and 4.2 ──

const { fakeVault } = require('./helpers/fake-vault.cjs');
const { ReviewSet } = loadSource('core/vault-tools/review.ts');

function reviewWorld() {
  const vault = fakeVault({ notes: { 'VT/Plan.md': 'Status: final' } });
  const { logger } = recordingLogger();
  const reviews = new ReviewSet({ port: vault, log: logger.forSource('vault-tools') });
  const vaultTools = { tools: () => [], agents: () => [], writesEnabled: false, reviews, declinedNotes: { take: () => null, putBack() {} } };
  let n = 0;
  const write = (conversation, path = 'VT/Plan.md') => {
    const id = `call${++n}`;
    reviews.bind(id, conversation, 't1');
    reviews.add({ id, tool: 'vault_edit_note', path, before: 'Status: draft', after: 'Status: final', at: n });
  };
  return { vault, reviews, vaultTools, write };
}
const thread = (id) => ({ id, model: 'auto', messages: [{ id: `${id}-m`, role: 'user', content: 'hi', timestamp: 1 }], created: 1, updated: 1 });

test('wiring: the Changed notes block sits between the status line and the input, is hidden without a review, and follows the shown conversation\'s reviews', async () => {
  const world = reviewWorld();
  const ui = await openView({ vaultTools: world.vaultTools });
  const block = ui.content.find('kinetic-changed-notes');
  const children = ui.content.children;
  assert.ok(children.indexOf(block) > children.indexOf(ui.content.find('kinetic-status-line') ?? children[children.indexOf(block) - 1]), 'after the status line');
  assert.equal(children.indexOf(block), children.indexOf(ui.content.find('kinetic-chat-input-container')) - 1, 'right above the input');
  assert.ok(block.classes.has('is-hidden'));
  const id = ui.view.run.currentThreadId;
  world.write('some-other-conversation');
  assert.ok(block.classes.has('is-hidden'), 'another conversation\'s review does not show');
  world.write(id);
  assert.ok(!block.classes.has('is-hidden'));
  assert.equal(block.findAll('kinetic-changed-notes-row').length, 1);
  block.find('clickable-icon').click(); // Accept
  assert.ok(block.classes.has('is-hidden'));
  await ui.finish();
});

test('wiring: a click on a row opens the note at its first change', async () => {
  const world = reviewWorld();
  const ui = await openView({ vaultTools: world.vaultTools });
  world.write(ui.view.run.currentThreadId);
  const link = ui.content.find('kinetic-changed-notes').find('kinetic-changed-notes-label').children[0];
  link.dispatch('click', { preventDefault() {} });
  await settle();
  assert.equal(ui.opened.length, 1);
  assert.deepEqual(ui.opened[0].slice(0, 2), ['VT/Plan.md', '']);
  await ui.finish();
});

test('wiring: switching conversations accepts the reviews with one notice; a second view showing it keeps them; closing the view does not accept; delete always accepts', async () => {
  const world = reviewWorld();
  const threads = [thread('a'), thread('b')];
  const ui = await openView({ vaultTools: world.vaultTools, threads, hostValues: { conversationShownElsewhere: () => false } });
  ui.view.conversations.show(threads[0]);
  notices.length = 0;
  world.write('a');
  ui.view.conversations.switchTo('b');
  assert.equal(world.reviews.openCount, 0);
  assert.deepEqual(notices.filter((n) => typeof n !== 'string' || n.startsWith('Accepted')).length, 1);

  // A second view still shows it: the reviews stay open and the other view lists them.
  ui.view.host.values.conversationShownElsewhere = () => true;
  world.write('b');
  ui.view.conversations.switchTo('a');
  assert.equal(world.reviews.openCount, 1);

  // New conversation: accepted when no other view shows it.
  ui.view.host.values.conversationShownElsewhere = () => false;
  ui.view.conversations.show(threads[1]);
  ui.view.conversations.createNew();
  assert.equal(world.reviews.openCount, 0);

  // Closing the view keeps the reviews (a quit cannot be told apart).
  world.write('b');
  await ui.view.onClose();
  assert.equal(world.reviews.openCount, 1);

  // Deleting accepts, also while another view shows it.
  ui.view.host.values.conversationShownElsewhere = () => true;
  await ui.view.conversations.deleting('b');
  assert.equal(world.reviews.openCount, 0);
});

// ── note-link-input-pills 4.3: links in the input ──

test('wiring: the input is mounted with the note resolver for its links', async () => {
  const ui = await openView();
  assert.equal(typeof ui.input.options.links.notes.resolveNote, 'function');
  assert.equal(typeof ui.input.options.links.notes.noteInScope, 'function');
});

test('wiring: a click on a link in the input row opens it, Cmd-click or a middle click a new tab, a right click nothing', async () => {
  const ui = await openView();
  const row = ui.content.find('kinetic-chat-input-row');
  const link = new FakeElement('a', { cls: 'internal-link kinetic-input-note-link', attr: { 'data-href': 'Projects/Plan', 'data-note-path': 'Projects/Plan.md' } });
  row.appendChild(link);
  let prevented = 0;
  row.dispatch('click', { target: link, preventDefault() { prevented++; } });
  assert.equal(prevented, 1);
  assert.deepEqual(ui.opened, [['Projects/Plan.md', '', false]]);
  row.dispatch('click', { target: link, metaKey: true, preventDefault() {} });
  row.dispatch('auxclick', { target: link, button: 1, preventDefault() {} });
  assert.equal(ui.opened.length, 3);
  row.dispatch('auxclick', { target: link, button: 2, preventDefault() {} });
  assert.equal(ui.opened.length, 3, 'a right click opens nothing');
});

test('wiring: a click beside a link is not prevented; the hover over a link triggers the preview', async () => {
  const ui = await openView();
  const row = ui.content.find('kinetic-chat-input-row');
  const other = row.createDiv({ cls: 'cm-line' });
  let prevented = 0;
  row.dispatch('click', { target: other, preventDefault() { prevented++; } });
  assert.equal(prevented, 0);
  assert.deepEqual(ui.opened, []);
  const triggered = [];
  ui.view.app.workspace.trigger = (...args) => triggered.push(args);
  const link = row.createEl('a', { cls: 'internal-link kinetic-input-note-link', attr: { 'data-href': 'Plan' } });
  row.dispatch('mouseover', { target: link });
  assert.equal(triggered.length, 1);
  assert.equal(triggered[0][1].linktext, 'Plan');
});

test('wiring: a press on a link in the input is prevented for the left and middle button, not elsewhere', async () => {
  const ui = await openView();
  const row = ui.content.find('kinetic-chat-input-row');
  const link = row.createEl('a', { cls: 'internal-link kinetic-input-note-link', attr: { 'data-href': 'Plan' } });
  const other = row.createDiv({ cls: 'cm-line' });
  const count = (target, button) => { let n = 0; row.dispatch('mousedown', { target, button, preventDefault() { n++; } }); return n; };
  assert.equal(count(link, 0), 1);
  assert.equal(count(link, 1), 1);
  assert.equal(count(link, 2), 0);
  assert.equal(count(other, 0), 0);
});

// ── slash-menu 5.3: the plugin's commands in the view ──

test('wiring: /new while a turn runs cancels it as the button does and the new conversation is empty', async () => {
  notices.length = 0;
  const ui = await openView();
  ui.type('hello');
  ui.enter();
  await settle();
  const before = ui.view.settings.threads.length;
  assert.equal(ui.sendButton.ownText, 'Stop');
  await nextMillisecond();
  ui.type('/new');
  ui.enter();
  await settle();
  assert.ok(notices.includes('New conversation started'));
  assert.equal(ui.view.settings.threads.length, before + 1);
  assert.deepEqual(ui.view.conversations.current().messages, []);
  assert.equal(ui.input.text, '');
  await ui.finish();
});

test('wiring: /history opens the conversation picker; /rename opens the dialog with the title', async () => {
  dialogs.history.length = 0;
  dialogs.rename.length = 0;
  const ui = await openView();
  ui.type('/history');
  ui.enter();
  await settle();
  assert.equal(dialogs.history.length, 1);
  ui.type('/rename');
  ui.enter();
  await settle();
  assert.deepEqual(dialogs.rename, ['New conversation']);
});

test('wiring: /rename Q4 plan renames the conversation and tells every view; nothing is sent', async () => {
  const renames = [];
  let refreshed = 0;
  const ui = await openView({ hostValues: {
    conversations: { save: async () => {}, saveIndex: async () => {}, recordSession: async () => {}, summaries: () => [], rename: async (id, name) => { renames.push([id, name]); return true; } },
    refreshChatTitles: () => { refreshed++; },
  } });
  ui.type('/rename Q4 plan');
  ui.enter();
  await settle();
  assert.deepEqual(renames, [[ui.view.conversations.current().id, 'Q4 plan']]);
  assert.equal(refreshed, 1);
  assert.equal(ui.client.sessions.length, 0, 'no message was sent');
  assert.equal(ui.input.text, '');
});

test('wiring: /help shows a saved command block, never sent; the input is mounted with the command menu', async () => {
  const saved = [];
  const ui = await openView({ hostValues: {
    conversations: { save: async (id) => { saved.push(id); }, saveIndex: async () => {}, recordSession: async () => {}, summaries: () => [] },
  } });
  ui.type('/help');
  ui.enter();
  await settle();
  const block = ui.messages.find('kinetic-command-block-header');
  assert.ok(block);
  assert.equal(block.find('kinetic-transcript-name').textContent, '/help');
  assert.equal(ui.view.conversations.current().messages.length, 1);
  assert.equal(ui.view.conversations.current().messages[0].role, 'system');
  assert.ok(saved.includes(ui.view.conversations.current().id));
  assert.equal(ui.client.sessions.length, 0);
  const menu = ui.input.options.commands;
  assert.deepEqual(menu.registry.list().map((c) => c.name).sort(), ['agent', 'help', 'history', 'new', 'rename']);
  assert.deepEqual(menu.state(), { busy: false, hasConversation: true });
});

// ── instruction-notes: the notice for notes left out over the budget ──

test('wiring: left-out instruction notes show one notice with each note as a link, size and budget; none left out shows none', async () => {
  const parts = [];
  globalThis.createFragment = () => ({ appendText: (text) => parts.push(text), appendChild: (el) => parts.push(el) });
  globalThis.createEl = require('./helpers/fake-dom.cjs').createEl;
  for (const leftOut of [false, true]) {
    notices.length = 0;
    parts.length = 0;
    const notes = [{ path: 'AGENTS.md', size: 1, status: 'used' }, ...(leftOut ? [{ path: 'Kinetic/instructions/A.md', size: 30000, status: 'left-out' }] : [])];
    const instructions = { text: 'x', notes, used: 300 };
    const ui = await openView({ hostValues: { instructionNotes: async () => instructions, notePaths: ['AGENTS.md', 'Kinetic/instructions/A.md'] } });
    ui.type('hello');
    ui.enter();
    await settle();
    ui.type('again');
    ui.enter();
    await ui.finish();
    await ui.finish();
    // The other notices are plain strings; the one with a note link is a fragment.
    assert.equal(notices.filter((n) => typeof n !== 'string').length, leftOut ? 1 : 0, `left out: ${leftOut}`);
    if (!leftOut) continue;
    const [before, link, after] = parts;
    assert.equal(parts.length, 3);
    assert.equal(before, "Left out of this conversation's instructions, over the budget of 24,000 characters: ");
    assert.equal(link.getAttribute('data-note-path'), 'Kinetic/instructions/A.md');
    assert.equal(after, ' (30,000 characters).');
  }
});

// ── instruction-notes: the "Instructions:" row ──

const notesOf = (...entries) => ({ text: 'x', notes: entries.map(([path, size, status = 'used']) => ({ path, size, status })), used: 1 });
const rowOf = (ui) => ui.content.find('kinetic-instructions-row');
const rowLinks = (ui) => rowOf(ui).findAll('kinetic-instructions-note').map((n) => n.querySelector('a').textContent);

test('wiring: the row sits under the toolbar and shows the preview without a session; no notes hides it', async () => {
  const ui = await openView({ hostValues: { previewInstructionNotes: async () => notesOf(['AGENTS.md', 5], ['Kinetic/instructions/House rules.md', 9]), notePaths: ['AGENTS.md', 'Kinetic/instructions/House rules.md'] } });
  await settle();
  assert.equal(ui.content.children.indexOf(rowOf(ui)), 1);
  assert.deepEqual(rowLinks(ui), ['AGENTS', 'House rules']);
  const none = await openView();
  await settle();
  assert.ok(rowOf(none).classes.has('is-hidden'));
});

test('wiring: the preview is read on open, on a watcher batch and on a settings change, not on a redraw; a click on a row link opens the note', async () => {
  let reads = 0;
  let current = notesOf(['AGENTS.md', 5]);
  const ui = await openView({ hostValues: { previewInstructionNotes: async () => { reads++; return current; }, notePaths: ['AGENTS.md', 'Kinetic/instructions/New.md'] } });
  await settle();
  assert.equal(reads, 1);
  current = notesOf(['AGENTS.md', 5], ['Kinetic/instructions/New.md', 3]);
  ui.view.host.instructionChanges().batch();
  await settle();
  assert.equal(reads, 2);
  assert.deepEqual(rowLinks(ui), ['AGENTS', 'New']);
  rowOf(ui).dispatch('click', { target: rowOf(ui).findAll('kinetic-instructions-note')[0].querySelector('a') });
  assert.deepEqual(ui.opened, [['AGENTS.md', '', false]]);
});

test('wiring: a conversation switch reads the preview again; an open session shows its own notes with markers and no read', async () => {
  let reads = 0;
  const session = notesOf(['AGENTS.md', 5], ['Kinetic/instructions/House rules.md', 9]);
  const ui = await openView({ hostValues: { instructionNotes: async () => session, previewInstructionNotes: async () => { reads++; return notesOf(['AGENTS.md', 5]); }, notePaths: ['AGENTS.md', 'Kinetic/instructions/House rules.md'] } });
  await settle();
  assert.deepEqual(rowLinks(ui), ['AGENTS']);
  ui.type('hello');
  ui.enter();
  await settle();
  const before = reads;
  assert.deepEqual(rowLinks(ui), ['AGENTS', 'House rules']);
  assert.equal(rowOf(ui).findAll('kinetic-instructions-changed').length, 0);
  const thread = ui.view.host.chatData().currentThreadId;
  ui.view.host.instructionChanges().changed(thread, new Map([['Kinetic/instructions/House rules.md', 'changed']]));
  await settle();
  assert.equal(rowOf(ui).findAll('kinetic-instructions-changed').length, 1);
  assert.equal(reads, before);
  await nextMillisecond();
  ui.view.conversations.createNew();
  await settle();
  assert.ok(reads > before);
  assert.equal(rowOf(ui).findAll('kinetic-instructions-changed').length, 0);
});

// ── custom-agents (vault-agents 4.2): the host's agents reach the session manager ──

test('wiring: a new session gets the Notes Explorer, then the valid agent notes limited to the session\'s tools, after the agent notes settled', async () => {
  const options = [];
  const sessions = [];
  const order = [];
  const { logger } = recordingLogger();
  const readTool = { name: 'vault_read_note', access: 'read' };
  const explorer = { name: 'notes-explorer', displayName: 'Notes Explorer', description: 'd', prompt: 'p', tools: ['vault_read_note'] };
  const writer = { name: 'writer', displayName: 'Writer', description: 'd', prompt: 'p', tools: ['vault_read_note', 'vault_create_note', 'web_fetch'] };
  const vaultTools = { ...reviewWorld().vaultTools, tools: () => [readTool], agents: () => [explorer] };
  const runtime = {
    state: { status: 'ready' }, beginActivity: () => () => {},
    createSession: async (sessionOptions) => { order.push('create'); options.push(sessionOptions); const session = fakeSession(); sessions.push(session); return session; },
  };
  const ui = await openView({
    vaultTools,
    hostValues: {
      runtime, logger,
      customAgents: { agents: () => { order.push('agents'); return [writer]; }, settled: async () => { order.push('settled'); return { invalid: 2 }; }, builtinTools: new Set(['web_fetch', 'task']), snapshot: () => ({ all: [], valid: [], invalid: [] }), onChange: () => () => {} },
    },
  });
  ui.type('hello');
  await ui.enter();
  await settle();
  assert.deepEqual(order, ['settled', 'agents', 'create']);
  assert.deepEqual(options[0].agents.map((a) => [a.name, [...a.tools]]), [['notes-explorer', ['vault_read_note']], ['writer', ['vault_read_note', 'web_fetch']]]);
  for (const session of sessions) session.emit('session.idle');
  await ui.finish();
});

test('wiring: without agent notes the session gets the Notes Explorer as before, with its tools unchanged', async () => {
  const options = [];
  const { logger } = recordingLogger();
  const explorer = { name: 'notes-explorer', displayName: 'Notes Explorer', description: 'd', prompt: 'p', tools: ['vault_read_note', 'vault_list_folder'] };
  const vaultTools = { ...reviewWorld().vaultTools, agents: () => [explorer] };
  const sessions = [];
  const runtime = { state: { status: 'ready' }, beginActivity: () => () => {}, createSession: async (sessionOptions) => { options.push(sessionOptions); const session = fakeSession(); sessions.push(session); return session; } };
  const ui = await openView({ vaultTools, hostValues: { runtime, logger } });
  ui.type('hello');
  await ui.enter();
  await settle();
  assert.deepEqual(options[0].agents, [explorer]);
  for (const session of sessions) session.emit('session.idle');
  await ui.finish();
});


// ── agent-picker 4.1: the agent button, its menu and the locked model select ───────────────
const noteAgent = (name, displayName, extra = {}) => ({ status: 'valid', path: `Kinetic/agents/${displayName}.md`, title: displayName, definition: { name, displayName, description: 'd', prompt: 'p', tools: ['vault_read_note'], ...extra }, dropped: [], warnings: [] });

async function pickerView({ valid = [noteAgent('researcher', 'Researcher'), noteAgent('reviewer', 'Reviewer', { model: 'gpt-5' }), noteAgent('odd', 'Odd', { model: 'not-a-model' })], invalid = [{ status: 'invalid', path: 'Kinetic/agents/Draft.md', title: 'Draft', reason: { kind: 'no-tools' } }], withMessages = false, hostExtra = {} } = {}) {
  const state = { valid, invalid };
  const listeners = new Set();
  const saved = [];
  const closed = [];
  const { logger, entries } = recordingLogger();
  const runtime = { state: { status: 'ready' }, beginActivity: () => () => {}, createSession: async () => { const s = fakeSession(); runtime.sessions.push(s); return s; }, sessions: [] };
  const ui = await openView({
    hostValues: {
      ...hostExtra,
      logger,
      runtime,
      availableModels: [{ id: 'auto', name: 'Auto' }, { id: 'gpt-5', name: 'GPT-5' }],
      conversations: { save: async (id) => { saved.push(id); }, saveIndex: async () => {}, recordSession: async () => {}, summaries: () => [] },
      customAgents: {
        agents: () => state.valid.map((n) => n.definition), settled: async () => ({ invalid: state.invalid.length }), builtinTools: new Set(['task']),
        snapshot: () => ({ all: [...state.valid, ...state.invalid], valid: state.valid, invalid: state.invalid }),
        onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      },
    },
  });
  const thread = ui.view.conversations.current();
  if (withMessages) thread.messages.push({ id: 'm1', role: 'user', content: 'hi', timestamp: 1 }, { id: 'm2', role: 'assistant', content: 'yo', timestamp: 2 });
  const origClose = ui.view.sessionManager.closeSession.bind(ui.view.sessionManager);
  ui.view.sessionManager.closeSession = (id, ...rest) => { closed.push(id); return origClose(id, ...rest); };
  const button = ui.content.find('kinetic-agent-picker');
  const select = ui.content.find('kinetic-model-select');
  return {
    ...ui, state, saved, closed, entries, thread, button, select, runtime,
    changed() { for (const l of [...listeners]) l(); },
    openMenu() { menus.length = 0; button.dispatch('click', {}); return menus.at(-1); },
    pick(title) { const menu = this.openMenu(); menu.items.find((i) => i.title === title).click(); },
  };
}

test('agent picker: the button sits left of the model select and shows "Agent: Chat" with the Chat glyph (agent-picker 4.1)', async () => {
  const ui = await pickerView();
  const row = ui.button.parentElement;
  assert.equal(row, ui.select.parentElement);
  assert.ok(row.children.indexOf(ui.button) < row.children.indexOf(ui.select), 'left of the model select');
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Chat');
  assert.equal(ui.button.getAttribute('title'), 'Agent: Chat');
  assert.equal(ui.button.icon, 'message-square');
});

test('agent picker: the menu lists Chat (checked) first, then the valid agents, never an invalid note (agent-picker 4.1)', async () => {
  const ui = await pickerView();
  const menu = ui.openMenu();
  assert.equal(menu.shown, true);
  assert.deepEqual(menu.items.map((i) => [i.title, i.checked, i.icon]), [['Chat', true, 'message-square'], ['Researcher', false, 'bot'], ['Reviewer', false, 'bot'], ['Odd', false, 'bot']]);
});

test('agent picker: picking an agent in a conversation with messages closes the session, saves, shows the line and moves the check (agent-picker 4.1)', async () => {
  const ui = await pickerView({ withMessages: true });
  ui.pick('Researcher');
  assert.equal(ui.thread.agent, 'researcher');
  assert.deepEqual(ui.closed, [ui.thread.id]);
  assert.ok(ui.saved.includes(ui.thread.id));
  assert.equal(ui.thread.messages.at(-1).content, 'Agent: Researcher');
  assert.equal(ui.thread.messages.at(-1).items[0].kind, 'agent');
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Researcher');
  assert.equal(ui.button.icon, 'bot');
  const rows = ui.openMenu().items;
  assert.deepEqual(rows.filter((i) => i.checked).map((i) => i.title), ['Researcher']);
  const shown = ui.messages.findAll('kinetic-agent-switch');
  assert.equal(shown.length, 1);
  assert.ok(shown[0].textContent.includes('Agent: Researcher'));
  assert.equal(ui.entries.filter((e) => e.source === 'custom-agents' && e.text.startsWith('Agent selected')).length, 1);
});

test('agent picker: an empty conversation adds no line; selecting the checked agent changes nothing (agent-picker 4.1)', async () => {
  const ui = await pickerView();
  ui.pick('Researcher');
  assert.deepEqual(ui.thread.messages, []);
  assert.equal(ui.thread.agent, 'researcher');
  ui.closed.length = 0;
  ui.pick('Researcher');
  assert.deepEqual(ui.closed, [], 'no close for the same agent');
});

test('agent picker: an agent with an offered model sets it and locks the model select; Chat unlocks it and keeps the model (agent-picker 4.1)', async () => {
  const ui = await pickerView({ withMessages: true });
  ui.pick('Reviewer');
  assert.equal(ui.thread.model, 'gpt-5');
  assert.equal(ui.select.value, 'gpt-5');
  assert.equal(ui.select.disabled, true);
  assert.ok(ui.select.hasClass('kinetic-model-locked'));
  assert.equal(ui.select.getAttribute('title'), 'Model set by the agent Reviewer');
  ui.pick('Chat');
  assert.equal(ui.select.disabled, false);
  assert.ok(!ui.select.hasClass('kinetic-model-locked'));
  assert.equal(ui.select.getAttribute('title'), null);
  assert.equal(ui.select.value, 'gpt-5', 'still shows the agent\'s model');
  assert.equal(ui.thread.model, 'gpt-5');
  ui.pick('Researcher');
  assert.equal(ui.select.disabled, false, 'an agent without a model leaves it free');
});

test('agent picker: an agent whose model is not offered leaves the select free, keeps the model and says so once (agent-picker 4.1)', async () => {
  notices.length = 0;
  const ui = await pickerView({ withMessages: true });
  ui.pick('Odd');
  assert.equal(ui.thread.model, 'auto');
  assert.equal(ui.select.disabled, false);
  assert.deepEqual(notices.filter((n) => n.includes('not-a-model')), ['not-a-model is not offered; this conversation keeps Auto.']);
});

test('agent picker: the button and the menu are disabled while a turn runs and back after it (agent-picker 4.1)', async () => {
  const ui = await pickerView();
  ui.type('hello');
  ui.enter();
  await settle();
  assert.equal(ui.button.disabled, true);
  const before = menus.length;
  ui.button.dispatch('click', {});
  assert.equal(menus.length, before, 'no menu while a turn runs');
  for (const session of ui.runtime.sessions) session.emit('session.idle');
  await settle();
  assert.equal(ui.button.disabled, false);
});

test('agent picker: another conversation shows its own agent; the registry\'s change event redraws the menu (agent-picker 4.1)', async () => {
  const ui = await pickerView({ withMessages: true });
  ui.pick('Researcher');
  await nextMillisecond();
  ui.view.conversations.createNew();
  const second = ui.view.conversations.current();
  assert.notEqual(second.id, ui.thread.id);
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Chat');
  ui.state.valid = ui.state.valid.filter((n) => n.definition.name !== 'odd');
  ui.changed();
  assert.deepEqual(ui.openMenu().items.map((i) => i.title), ['Chat', 'Researcher', 'Reviewer']);
});

test('agent picker: a selected agent that is gone falls back at the next message with one notice, saved, and the button shows Chat (agent-picker 4.1)', async () => {
  notices.length = 0;
  const ui = await pickerView({ withMessages: true });
  ui.pick('Researcher');
  ui.saved.length = 0;
  ui.state.valid = ui.state.valid.filter((n) => n.definition.name !== 'researcher');
  ui.type('again');
  ui.enter();
  await settle();
  assert.deepEqual(notices.filter((n) => n.includes('no longer available')), ['Researcher is no longer available. This conversation now uses Chat.']);
  assert.equal('agent' in ui.thread, false);
  assert.ok(ui.saved.includes(ui.thread.id));
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Chat');
  assert.ok(ui.entries.some((e) => e.source === 'custom-agents' && e.level === 'warn' && e.text.startsWith('Selected agent falls back to Chat')));
  for (const session of ui.runtime.sessions) session.emit('session.idle');
  await settle();
});

test('agent picker: the button shows the display name beside the icon, kept through a switch, the fallback, a rename, the disabled state and another conversation (agent-picker 4.1, Q7)', async () => {
  const label = (ui) => ui.button.findAll('kinetic-agent-picker-label').map((l) => l.textContent);
  const ui = await pickerView({ withMessages: true });
  assert.deepEqual(label(ui), ['Chat']);
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Chat', 'tooltip and accessible name unchanged');
  ui.pick('Researcher');
  assert.deepEqual(label(ui), ['Researcher']);
  assert.equal(ui.button.getAttribute('title'), 'Agent: Researcher');
  // a rename through the registry
  ui.state.valid = ui.state.valid.map((n) => (n.definition.name === 'researcher' ? noteAgent('researcher', 'Scholar') : n));
  ui.changed();
  assert.deepEqual(label(ui), ['Scholar']);
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Scholar');
  // the disabled button keeps it during a turn
  ui.type('hello');
  ui.enter();
  await settle();
  assert.equal(ui.button.disabled, true);
  assert.deepEqual(label(ui), ['Scholar']);
  for (const session of ui.runtime.sessions) session.emit('session.idle');
  await settle();
  // the fallback shows Chat
  ui.state.valid = ui.state.valid.filter((n) => n.definition.name !== 'researcher');
  await ui.view.sessionManager.closeSession(ui.thread.id); // the fallback is decided when the next session starts
  ui.type('again');
  ui.enter();
  await settle();
  assert.deepEqual(label(ui), ['Chat']);
  for (const session of ui.runtime.sessions) session.emit('session.idle');
  await settle();
  // another conversation shows its own
  ui.pick('Reviewer');
  await nextMillisecond();
  ui.view.conversations.createNew();
  assert.deepEqual(label(ui), ['Chat']);
});

test('agent picker: the agent line renders after a reload of the conversation (agent-picker 4.1)', async () => {
  const line = { id: 'a1', role: 'system', content: 'Agent: Researcher', timestamp: 3, items: [{ kind: 'agent', id: 'a1', from: 'chat', to: 'researcher', toLabel: 'Researcher', at: 3 }] };
  const ui = await pickerView({ withMessages: true });
  ui.thread.messages.push(line);
  ui.view.messageList.renderAll();
  const shown = ui.messages.findAll('kinetic-agent-switch');
  assert.equal(shown.length, 1);
  assert.equal(shown[0].find('kinetic-transcript-dot').icon, 'bot');
});


test('agent picker: /agent <name> selects like the menu, /agent alone opens the menu, an unknown name keeps the text (agent-picker 5.2)', async () => {
  notices.length = 0;
  const ui = await pickerView({ withMessages: true });
  ui.type('/agent Reviewer');
  await ui.enter();
  await settle();
  assert.equal(ui.thread.agent, 'reviewer');
  assert.equal(ui.thread.model, 'gpt-5');
  assert.equal(ui.input.text, '', 'the command cleared the input');
  assert.equal(ui.button.getAttribute('aria-label'), 'Agent: Reviewer');
  assert.equal(ui.thread.messages.at(-1).items[0].kind, 'agent');
  ui.type('/agent chat');
  await ui.enter();
  await settle();
  assert.equal('agent' in ui.thread, false);
  menus.length = 0;
  ui.type('/agent');
  await ui.enter();
  await settle();
  assert.equal(menus.length, 1);
  assert.deepEqual(menus[0].items.map((i) => i.title), ['Chat', 'Researcher', 'Reviewer', 'Odd']);
  ui.type('/agent nobody');
  await ui.enter();
  await settle();
  assert.ok(notices.includes('There is no agent `nobody`.'));
  assert.equal(ui.input.text, '/agent nobody', 'the text stays');
});

test('wiring: the view asks the vault tools for the selected agent\'s folders (agent-scopes 3.1)', async () => {
  const asked = [];
  const curator = { ...noteAgent('curator', 'Curator'), folders: { read: ['Wiki'], write: null } };
  const vaultTools = { ...reviewWorld().vaultTools, tools: (agent) => { asked.push(agent); return []; }, agentFolders: (entries) => ({ name: entries.name, read: null, write: null, ignored: [] }) };
  let session = null;
  const runtime = { state: { status: 'ready' }, beginActivity: () => () => {}, createSession: async () => { session = fakeSession(); return session; } };
  const ui = await openView({
    vaultTools,
    hostValues: {
      runtime,
      customAgents: {
        agents: () => [curator.definition], settled: async () => ({ invalid: 0 }), builtinTools: new Set(),
        snapshot: () => ({ all: [curator], valid: [curator], invalid: [] }), onChange: () => () => {},
      },
    },
  });
  ui.view.conversations.current().agent = 'curator';
  ui.type('hello');
  ui.enter();
  await settle();
  assert.deepEqual(asked, [{ name: 'curator', read: ['Wiki'], write: null }]);
  session.emit('session.idle');
  await settle();
});

test('wiring: the selected agent is told its folders through the vault tools (agent-folders-hint 2.1)', async () => {
  const asked = [];
  const curator = { ...noteAgent('curator', 'Curator'), folders: { read: ['Wiki'], write: null } };
  const vaultTools = { ...reviewWorld().vaultTools, tools: () => [], agentFolders: (entries) => { asked.push(entries); return { name: entries.name, read: ['Wiki'], write: null, ignored: [] }; } };
  let session = null;
  let options = null;
  const runtime = { state: { status: 'ready' }, beginActivity: () => () => {}, createSession: async (sessionOptions) => { options = sessionOptions; session = fakeSession(); return session; } };
  const ui = await openView({
    vaultTools,
    hostValues: {
      runtime,
      customAgents: {
        agents: () => [curator.definition], settled: async () => ({ invalid: 0 }), builtinTools: new Set(),
        snapshot: () => ({ all: [curator], valid: [curator], invalid: [] }), onChange: () => () => {},
      },
    },
  });
  ui.view.conversations.current().agent = 'curator';
  ui.type('hello');
  ui.enter();
  await settle();
  assert.deepEqual(asked, [{ name: 'curator', read: ['Wiki'], write: null }]);
  assert.match(options.agents.find((a) => a.name === 'curator').prompt, /\n\nYour folders: you read notes only in `Wiki`\. /);
  session.emit('session.idle');
  await settle();
});

// ── vault-skills: the `/` menu's skills ──
test('wiring: the menu lists the shown conversation agent\'s skills, follows changes and an agent switch; one is sent as typed', async () => {
  const listeners = new Set();
  const skillOf = (name) => ({ status: 'valid', path: `Kinetic/skills/${name}.md`, title: name, name, displayTitle: name, description: name, userInvocable: true, disableModelInvocation: false, warnings: [] });
  const registry = {
    names: ['lint-links', 'wiki-ingest'],
    snapshot() { return { valid: this.names.map(skillOf) }; },
    read: async () => null,
    settled: async () => {},
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
  const curator = { status: 'valid', path: 'Kinetic/agents/curator.md', title: 'Curator', skills: ['wiki-ingest'], definition: { name: 'curator', displayName: 'Curator', description: 'd', prompt: 'p', tools: [] }, dropped: [], warnings: [] };
  const agents = { snapshot: () => ({ all: [curator], valid: [curator], invalid: [] }), onChange: () => () => {}, settled: async () => ({ invalid: 0 }) };
  const ui = await openView({ hostValues: { skills: registry, customAgents: agents } });
  const menu = ui.input.options.commands;
  const listed = () => menu.registry.list().filter((c) => c.source === 'skills').map((c) => c.name);
  assert.deepEqual(listed(), ['lint-links', 'wiki-ingest']);
  registry.names = ['added', 'lint-links', 'wiki-ingest'];
  for (const listener of [...listeners]) listener();
  assert.deepEqual(listed(), ['added', 'lint-links', 'wiki-ingest']);
  ui.type('/agent Curator');
  ui.enter();
  await settle();
  assert.deepEqual(listed(), ['wiki-ingest']);
  ui.type('/wiki-ingest now');
  ui.enter();
  await settle();
  assert.equal(ui.view.conversations.current().messages.filter((m) => m.role === 'user').at(-1).content, '/wiki-ingest now');
  ui.type('/agent Chat');
  await ui.finish();
  ui.enter();
  await settle();
  assert.deepEqual(listed(), ['added', 'lint-links', 'wiki-ingest']);
  await ui.view.onClose();
});

test('wiring: a group\'s header is labelled from the message whose user-turn id is the group\'s turn, and scrolls to it (change-sets 3.3)', async () => {
  const world = reviewWorld();
  const ui = await openView({ vaultTools: world.vaultTools });
  const id = ui.view.run.currentThreadId;
  const current = ui.view.conversations.current();
  current.messages.push({ id: 'msg-1', role: 'user', content: 'Ingest the March notes', timestamp: 1, cli: { sessionId: 's', eventId: 't1' } });
  world.write(id);
  const block = ui.content.find('kinetic-changed-notes');
  const label = block.find('kinetic-changed-notes-group-label');
  assert.match(label.textContent, /^Ingest the March notes · /);
  const scrolled = [];
  ui.view.messageList.scrollTo = (messageId) => scrolled.push(messageId);
  label.click();
  assert.deepEqual(scrolled, ['msg-1']);
  await ui.finish();
});

test('wiring (safe-reply-rendering): every Markdown the chat renders goes through the guard, with the item and the resolver', async () => {
  const calls = [];
  const safeMarkdown = { render: async (args) => { calls.push({ id: args.info.id, final: args.info.final, markdown: args.markdown, component: args.component, hasNotes: !!args.notes, hasLog: !!args.log }); args.el.setText(args.markdown); } };
  const ui = await openView({ hostValues: { safeMarkdown } });
  ui.type('look ![a](https://example.com/a.png)');
  ui.enter();
  await settle();
  const user = calls.find((call) => call.markdown.includes('![a]'));
  assert.ok(user, 'the user message went through the guard');
  assert.equal(user.final, true);
  assert.equal(user.component, ui.view);
  assert.ok(user.hasNotes && user.hasLog);
  ui.client.sessions[0].emit('assistant.message_delta', { messageId: 'm', deltaContent: 'Reply ![b](https://example.com/b.png)' });
  await settle();
  ui.client.sessions[0].emit('assistant.message', { messageId: 'm', content: 'Reply ![b](https://example.com/b.png)' });
  ui.client.sessions[0].emit('session.idle');
  await settle();
  const reply = calls.filter((call) => call.markdown.includes('Reply ![b]'));
  assert.ok(reply.length > 0, 'the reply went through the guard');
  assert.ok(reply.some((call) => call.final), 'the whole reply is a final render');
  assert.ok(calls.every((call) => call.id && call.hasLog));
});

test('wiring (safe-reply-rendering): when the guard rejects, the user message shows as plain text and the chat keeps working', async () => {
  const safeMarkdown = { render: async ({ el }) => { el.empty(); throw new Error('guard failed'); } };
  const ui = await openView({ hostValues: { safeMarkdown } });
  ui.type('see ![a](https://example.com/a.png) and [[Plan]]');
  ui.enter();
  await settle();
  const bubble = ui.messages.find('kinetic-md-plain');
  assert.ok(bubble, 'plain text');
  assert.ok(bubble.textContent.includes('![a](https://example.com/a.png)'));
  assert.equal(ui.client.sessions.length, 1, 'the message was sent');
  await ui.finish();
});

test('instruction-applies-to: the row\'s preview is read for the selected agent, again after a pick, and a stored agent that is gone reads Chat', async () => {
  const asked = [];
  const ui = await pickerView({ hostExtra: { previewInstructionNotes: async (agent) => { asked.push(agent); return notesOf(['AGENTS.md', 5], ...(agent === 'researcher' ? [['Kinetic/instructions/Wiki rules.md', 9]] : [])); }, notePaths: ['AGENTS.md', 'Kinetic/instructions/Wiki rules.md'] } });
  await settle();
  assert.equal(asked.at(-1), 'chat');
  assert.deepEqual(rowLinks(ui), ['AGENTS']);
  ui.pick('Researcher');
  await settle();
  assert.equal(asked.at(-1), 'researcher');
  assert.deepEqual(rowLinks(ui), ['AGENTS', 'Wiki rules']);
  ui.pick('Chat');
  await settle();
  assert.equal(asked.at(-1), 'chat');
  assert.deepEqual(rowLinks(ui), ['AGENTS']);
  ui.thread.agent = 'gone';
  ui.changed();
  await settle();
  assert.equal(asked.at(-1), 'chat');
});
