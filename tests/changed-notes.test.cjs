// The Changed notes block and its review host (turn-review, design.md Decision 8, task 4.1), on the fake DOM
// and the real review set over the fake vault.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { FakeElement } = require('./helpers/fake-dom.cjs');
const { fakeVault } = require('./helpers/fake-vault.cjs');
const { fakeNotes } = require('./helpers/fake-notes.cjs');
const { recordingLogger } = require('./helpers/recording-log.cjs');

globalThis.createEl = require('./helpers/fake-dom.cjs').createEl;

const { ChangedNotesView, replyLabel } = loadSource('ui/chat/changed-notes.ts');
const { reviewHostFor } = loadSource('ui/chat/review-host.ts');
const { ReviewSet } = loadSource('core/vault-tools/review.ts');

const L = (...lines) => lines.join('\n');
const DRAFT = L('# Plan', 'Status: draft', 'Goal', '');
const FINAL = L('# Plan', 'Status: final', 'Goal', '');
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve)); };
const text = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.note)).join('');

function setup({ notes = { 'VT/Plan.md': FINAL, 'VT/Other.md': FINAL }, confirm = true, save = async () => {}, choice = 'keep', messages = {} } = {}) {
  const vault = fakeVault({ notes });
  const { logger } = recordingLogger();
  const reviews = new ReviewSet({ port: vault, log: logger.forSource('vault-tools'), onDeclined: () => {} });
  const notices = [];
  const confirms = [];
  const opened = [];
  const saves = [];
  const asked = [];
  const host = reviewHostFor(reviews, {
    save: async (path) => { saves.push(path); await save(path); },
    notify: (parts) => notices.push(text(parts)),
    confirm: async (options) => { confirms.push(options); return confirm; },
    askAboutEdits: async (paths) => { asked.push(paths); return choice; },
    openAt: (path, line, newTab) => opened.push([path, line, newTab]),
    exists: (path) => vault.stat(path) !== null,
    label: (path) => path.split('/').pop().replace(/\.md$/, ''),
  });
  const errors = [];
  const icons = [];
  const scrolled = [];
  const ctx = {
    reply: (turn) => (messages[turn] === undefined ? null : { text: messages[turn], messageId: `m-${turn}` }),
    scrollTo: (messageId) => scrolled.push(messageId),
    setIcon: (el, icon) => { el.icon = icon; icons.push(icon); },
    destructive: (el) => el.addClass('mod-destructive'),
    isModEvent: (event) => !!event?.metaKey,
    notes: fakeNotes(Object.keys(notes)),
    onError: (error) => errors.push(error),
  };
  const conversation = { id: 'c1' };
  const view = new ChangedNotesView(new FakeElement('div'), ctx, host, () => conversation.id);
  reviews.subscribe((id) => { if (id === conversation.id) view.render(); });
  let n = 0;
  const write = (path, { before = DRAFT, after = FINAL, id = 'c1', turn = 't1' } = {}) => {
    const call = `call${++n}`;
    reviews.bind(call, id, turn);
    reviews.add({ id: call, tool: before === null ? 'vault_create_note' : 'vault_edit_note', path, before, after, at: n });
  };
  const rows = () => view.el.findAll('kinetic-changed-notes-row');
  return { vault, reviews, view, host, saves, scrolled, notices, confirms, asked, opened, errors, icons, write, rows, conversation, ctx };
}

test('hidden and empty without a review; a row per note with its label as a link', () => {
  const t = setup();
  assert.ok(t.view.el.classes.has('is-hidden'));
  t.write('VT/Plan.md');
  t.write('VT/Other.md');
  assert.ok(!t.view.el.classes.has('is-hidden'));
  assert.equal(t.view.el.find('kinetic-changed-notes-title').textContent, 'Changed notes');
  assert.equal(t.view.el.find('kinetic-changed-notes-count').textContent, '2');
  assert.deepEqual(t.rows().map((r) => r.find('kinetic-changed-notes-label').textContent), ['Plan', 'Other']);
  assert.equal(t.rows()[0].find('kinetic-changed-notes-label').children[0].getAttribute('data-note-path'), 'VT/Plan.md');
});

test('each row button has its aria-label and its icon, and Decline and Decline all use the destructive style', () => {
  const t = setup();
  t.write('VT/Plan.md');
  const [accept, decline] = t.rows()[0].findAll('clickable-icon');
  assert.equal(accept.getAttribute('aria-label'), "Accept this reply's changes in Plan");
  assert.equal(decline.getAttribute('aria-label'), "Decline this reply's changes in Plan");
  assert.deepEqual([accept.icon, decline.icon], ['check', 'x']);
  assert.ok(!accept.classes.has('mod-destructive'));
  assert.ok(decline.classes.has('mod-destructive'));
  const buttons = t.view.el.find('kinetic-changed-notes-footer').children;
  assert.deepEqual(buttons.map((b) => b.textContent), ['Accept all', 'Decline all']);
  assert.ok(!buttons[0].classes.has('mod-destructive'));
  assert.ok(buttons[1].classes.has('mod-destructive'));
});

test('Accept closes the review and leaves the note', () => {
  const t = setup();
  t.write('VT/Plan.md');
  t.rows()[0].findAll('clickable-icon')[0].click();
  assert.equal(t.rows().length, 0);
  assert.ok(t.view.el.classes.has('is-hidden'));
  assert.equal(t.vault.textOf('VT/Plan.md'), FINAL);
});

test('Decline reverts the note without a dialog and shows one notice; the row goes', async () => {
  const t = setup();
  t.write('VT/Plan.md');
  t.rows()[0].findAll('clickable-icon')[1].click();
  await settle();
  assert.equal(t.confirms.length, 0);
  assert.equal(t.vault.textOf('VT/Plan.md'), DRAFT);
  assert.deepEqual(t.notices, ["Declined the agent's changes in VT/Plan.md."]);
  assert.equal(t.rows().length, 0);
});

test('a refused decline keeps its row and says why', async () => {
  const t = setup({ notes: { 'VT/New.md': 'hi' } });
  t.write('VT/New.md', { before: null, after: 'hi' });
  t.vault.setText('VT/New.md', 'hi typed');
  t.rows()[0].findAll('clickable-icon')[1].click();
  await settle();
  assert.equal(t.rows().length, 1);
  assert.deepEqual(t.notices, ['VT/New.md was created by the agent and you edited it; not moved to the trash.']);
});

test('Decline all asks first; Cancel changes nothing; OK declines every note with one summary notice', async () => {
  const cancelled = setup({ confirm: false });
  cancelled.write('VT/Plan.md');
  cancelled.write('VT/Other.md');
  cancelled.view.el.find('kinetic-changed-notes-footer').children[1].click();
  await settle();
  assert.equal(cancelled.confirms.length, 1);
  assert.deepEqual(cancelled.confirms[0], {
    title: 'Decline all agent changes?',
    message: "Reverts the agent's changes in 2 notes. Your own edits stay. Notes the agent created go to the trash.",
    confirmText: 'Decline all',
  });
  assert.equal(cancelled.rows().length, 2);
  assert.equal(cancelled.vault.textOf('VT/Plan.md'), FINAL);
  assert.deepEqual(cancelled.notices, []);

  const ok = setup();
  ok.write('VT/Plan.md');
  ok.write('VT/Other.md');
  ok.view.el.find('kinetic-changed-notes-footer').children[1].click();
  await settle();
  assert.equal(ok.rows().length, 0);
  assert.equal(ok.vault.textOf('VT/Other.md'), DRAFT);
  assert.deepEqual(ok.notices, ["Declined the agent's changes in 2 notes."]);
});

test('Accept all closes every review without a dialog or a notice', () => {
  const t = setup();
  t.write('VT/Plan.md');
  t.write('VT/Other.md');
  t.view.el.find('kinetic-changed-notes-footer').children[0].click();
  assert.equal(t.rows().length, 0);
  assert.equal(t.confirms.length, 0);
  assert.deepEqual(t.notices, []);
});

test('two views of one conversation both update on a review event', async () => {
  const t = setup();
  const second = new ChangedNotesView(new FakeElement('div'), t.ctx, t.host, () => 'c1');
  t.reviews.subscribe((id) => { if (id === 'c1') second.render(); });
  t.write('VT/Plan.md');
  assert.equal(second.el.findAll('kinetic-changed-notes-row').length, 1);
  t.rows()[0].findAll('clickable-icon')[1].click();
  await settle();
  assert.equal(second.el.findAll('kinetic-changed-notes-row').length, 0);
  assert.equal(t.rows().length, 0);
});

test('another conversation\'s reviews do not show', () => {
  const t = setup();
  t.write('VT/Plan.md', { id: 'other-conv' });
  assert.equal(t.rows().length, 0);
});

test('a click on a row opens the note at its first change; a created note at the top; a modifier asks for a new tab', async () => {
  const t = setup({ notes: { 'VT/Plan.md': L('new', ...FINAL.split('\n')), 'VT/New.md': 'hi' } });
  t.write('VT/Plan.md');
  t.write('VT/New.md', { before: null, after: 'hi' });
  const [plan, created] = t.rows().map((r) => r.find('kinetic-changed-notes-label').children[0]);
  plan.dispatch('click', { preventDefault() {} });
  await settle();
  created.dispatch('click', { preventDefault() {}, metaKey: true });
  await settle();
  assert.deepEqual(t.opened, [['VT/Plan.md', 2, false], ['VT/New.md', null, true]]);
});

test('a click on a note that is gone says so and opens nothing', async () => {
  const t = setup();
  t.write('VT/Plan.md');
  const link = t.rows()[0].find('kinetic-changed-notes-label').children[0];
  t.vault.remove('VT/Plan.md');
  link.dispatch('click', { preventDefault() {} });
  await settle();
  assert.deepEqual(t.opened, []);
  assert.deepEqual(t.notices, ['Note not found: Plan']);
});

test('leaving accepts the reviews with one notice, only when there were some', () => {
  const t = setup();
  t.host.leave('c1', 'switch');
  assert.deepEqual(t.notices, []);
  t.write('VT/Plan.md');
  t.write('VT/Other.md');
  t.host.leave('c1', 'switch');
  assert.deepEqual(t.notices, ["Accepted the agent's changes in 2 notes."]);
  t.write('VT/Plan.md');
  t.host.leave('c1', 'delete');
  assert.deepEqual(t.notices.slice(1), ["Accepted the agent's changes in VT/Plan.md."]);
});

test('an action that throws goes to onError and not to the page', async () => {
  const t = setup();
  t.write('VT/Plan.md');
  t.vault.failWrite = new Error('x');
  t.reviews.decline = () => Promise.reject(new Error('boom'));
  const host = reviewHostFor(t.reviews, { save: async () => {}, notify() {}, confirm: async () => true, askAboutEdits: async () => 'keep', openAt() {}, exists: () => true, label: (p) => p });
  const view = new ChangedNotesView(new FakeElement('div'), t.ctx, host, () => 'c1');
  view.el.findAll('kinetic-changed-notes-row')[0].findAll('clickable-icon')[1].click();
  await settle();
  assert.equal(t.errors.length, 1);
});

// ── change-highlights 4.2: a decline saves the note's editors first ──

test('Decline saves the note first; a failing save shows the notice, declines nothing and keeps the row', async () => {
  const order = [];
  const t = setup({ save: async (path) => { order.push(['save', path, t.vault.textOf(path) === FINAL]); } });
  t.write('VT/Plan.md');
  t.rows()[0].findAll('clickable-icon')[1].click();
  await settle();
  assert.deepEqual(order, [['save', 'VT/Plan.md', true]], 'saved while the note still held the agent\'s text');
  assert.equal(t.vault.textOf('VT/Plan.md'), DRAFT);

  const failing = setup({ save: async () => { throw new Error('disk full'); } });
  failing.write('VT/Plan.md');
  failing.rows()[0].findAll('clickable-icon')[1].click();
  await settle();
  assert.equal(failing.vault.textOf('VT/Plan.md'), FINAL);
  assert.equal(failing.rows().length, 1);
  assert.deepEqual(failing.notices, ['Could not save VT/Plan.md before declining. Nothing was declined.']);
});

test('Decline all saves each note before the check; a note that cannot be saved is skipped', async () => {
  const events = [];
  const t = setup({ save: async (path) => { events.push(`save ${path}`); if (path === 'VT/Other.md') throw new Error('no'); } });
  const original = t.vault.transform.bind(t.vault);
  t.vault.transform = (path, fn) => { events.push(`transform ${path}`); return original(path, fn); };
  t.write('VT/Plan.md');
  t.write('VT/Other.md');
  t.view.el.find('kinetic-changed-notes-footer').children[1].click();
  await settle();
  // Every note is saved before the edited-note check and the dialog (change-sets D3).
  assert.deepEqual(events, ['save VT/Plan.md', 'save VT/Other.md', 'transform VT/Plan.md']);
  assert.equal(t.vault.textOf('VT/Plan.md'), DRAFT);
  assert.equal(t.vault.textOf('VT/Other.md'), FINAL);
  assert.equal(t.rows().length, 1);
  assert.deepEqual(t.notices, ['Could not save VT/Other.md before declining. Nothing was declined.', "Declined the agent's changes in 1 note. 1 note was not declined; see Changed notes."]);
});

// ── change-sets 3.1: a reply's Accept and Decline, and the dialog for edited notes ──

const IDEAS = 'VT/Ideas.md';
const PLAN = 'VT/Plan.md';
const OTHER = 'VT/Other.md';
const CHECKED = L('# Plan', 'Status: final (checked)', 'Goal', '');

/** A world with a reply that edited Plan and Other (or created Ideas). */
function replyWorld(options = {}) {
  const t = setup({ notes: { [PLAN]: FINAL, [OTHER]: FINAL, [IDEAS]: 'ideas\n' }, ...options });
  return t;
}

test('a group accept closes the reply without a dialog and leaves the notes', () => {
  const t = replyWorld();
  t.write(PLAN);
  t.write(OTHER);
  t.host.acceptReply('c1', 't1');
  assert.deepEqual(t.host.groups('c1'), []);
  assert.equal(t.vault.textOf(PLAN), FINAL);
  assert.equal(t.confirms.length + t.asked.length, 0);
});

test('a group decline asks like Decline all, with the created sentence only for a created note, and shows one notice', async () => {
  const plain = replyWorld();
  plain.write(PLAN);
  plain.write(OTHER);
  await plain.host.declineReply('c1', 't1');
  assert.deepEqual(plain.confirms, [{ title: "Decline this reply's changes?", message: "Reverts the agent's changes from this reply in 2 notes. Your own edits stay.", confirmText: 'Decline reply' }]);
  assert.equal(plain.vault.textOf(PLAN), DRAFT);
  assert.deepEqual(plain.notices, ["Declined this reply's changes in 2 notes."]);
  assert.equal(plain.asked.length, 0);

  const created = replyWorld();
  created.write(PLAN);
  created.write(IDEAS, { before: null, after: 'ideas\n' });
  await created.host.declineReply('c1', 't1');
  assert.equal(created.confirms[0].message, "Reverts the agent's changes from this reply in 2 notes. Your own edits stay. Notes this reply created go to the trash.");
  assert.equal(created.vault.stat(IDEAS), null);
  assert.deepEqual(created.notices, ["Declined this reply's changes in 2 notes. Moved VT/Ideas.md to the trash."]);
});

test('cancelling a reply\'s decline changes nothing', async () => {
  const t = replyWorld({ confirm: false });
  t.write(PLAN);
  await t.host.declineReply('c1', 't1');
  assert.equal(t.vault.textOf(PLAN), FINAL);
  assert.deepEqual(t.notices, []);
  assert.equal(t.host.groups('c1').length, 1);
});

test('a decline of an edited note asks once; Keep keeps the line, Overwrite takes it back, Cancel changes nothing', async () => {
  for (const [choice, expected, notice] of [
    ['keep', CHECKED, "Declined this reply's changes in 2 notes. Kept your edits in VT/Plan.md."],
    ['overwrite', DRAFT, "Declined this reply's changes in 2 notes. Overwrote your edits in VT/Plan.md."],
    ['cancel', CHECKED, null],
  ]) {
    const t = replyWorld({ choice });
    t.write(PLAN);
    t.write(OTHER);
    t.vault.setText(PLAN, CHECKED);
    await t.host.declineReply('c1', 't1');
    assert.deepEqual(t.asked, [[PLAN]], choice);
    assert.equal(t.confirms.length, 0, 'no second dialog');
    assert.equal(t.vault.textOf(PLAN), expected, choice);
    assert.deepEqual(t.notices, notice ? [notice] : [], choice);
    assert.equal(t.vault.textOf(OTHER), choice === 'cancel' ? FINAL : DRAFT, choice);
  }
});

test('a note row\'s decline asks only when the note was edited, and only that note', async () => {
  const t = replyWorld({ choice: 'overwrite' });
  t.write(PLAN);
  t.write(OTHER);
  await t.host.decline('c1', OTHER, 't1');
  assert.equal(t.asked.length + t.confirms.length, 0);
  t.vault.setText(PLAN, CHECKED);
  await t.host.decline('c1', PLAN, 't1');
  assert.deepEqual(t.asked, [[PLAN]]);
  assert.equal(t.vault.textOf(PLAN), DRAFT);
  assert.deepEqual(t.notices.slice(-1), ["Declined the agent's changes in VT/Plan.md; overwrote your edits."]);
});

test('a row acts on that reply\'s changes only', () => {
  const t = replyWorld();
  t.write(PLAN);
  t.reviews.bind('later', 'c1', 't2');
  t.reviews.add({ id: 'later', tool: 'vault_edit_note', path: PLAN, before: FINAL, after: `${FINAL}more`, at: 99 });
  t.host.accept('c1', PLAN, 't1');
  assert.deepEqual(t.host.groups('c1').map((g) => g.turn), ['t2']);
});

test('Decline all with an edited note shows the edits dialog and no second one', async () => {
  const t = replyWorld({ choice: 'overwrite' });
  t.write(PLAN);
  t.write(OTHER);
  t.vault.setText(PLAN, CHECKED);
  await t.host.declineAll('c1');
  assert.deepEqual(t.asked, [[PLAN]]);
  assert.equal(t.confirms.length, 0);
  assert.equal(t.vault.textOf(PLAN), DRAFT);
  assert.deepEqual(t.notices, ["Declined the agent's changes in 2 notes. Overwrote your edits in 1 note."]);
});

test('a note that cannot be saved is skipped in a reply decline, and its save notice shows', async () => {
  const t = replyWorld({ save: async (path) => { if (path === OTHER) throw new Error('no'); } });
  t.write(PLAN);
  t.write(OTHER);
  await t.host.declineReply('c1', 't1');
  assert.equal(t.vault.textOf(PLAN), DRAFT);
  assert.equal(t.vault.textOf(OTHER), FINAL);
  assert.deepEqual(t.notices, ['Could not save VT/Other.md before declining. Nothing was declined.', "Declined this reply's changes in 1 note. 1 note was not declined; see Changed notes."]);
});

// ── change-sets 3.2: the grouped block ──

const groupEls = (t) => t.view.el.findAll('kinetic-changed-notes-group');
const labelOf = (group) => group.find('kinetic-changed-notes-group-label').textContent;
const rowNames = (group) => group.findAll('kinetic-changed-notes-row').map((r) => r.find('kinetic-changed-notes-label').textContent);

test('two replies draw two groups headed by their messages, a shared note in both, the count of notes', () => {
  const t = setup({ notes: { 'VT/Plan.md': FINAL, 'VT/Log.md': FINAL }, messages: { t1: 'Ingest the March notes', t2: 'Fix the links' } });
  t.write('VT/Plan.md', { turn: 't1' });
  t.write('VT/Plan.md', { turn: 't2', before: FINAL, after: `${FINAL}more` });
  t.write('VT/Log.md', { turn: 't2' });
  const groups = groupEls(t);
  assert.equal(groups.length, 2);
  assert.match(labelOf(groups[0]), /^Ingest the March notes · /);
  assert.match(labelOf(groups[1]), /^Fix the links · /);
  assert.deepEqual(groups.map(rowNames), [['Plan'], ['Plan', 'Log']]);
  assert.equal(t.view.el.find('kinetic-changed-notes-count').textContent, '2');
  const header = groups[0].find('kinetic-changed-notes-group-header');
  assert.deepEqual(header.findAll('clickable-icon').map((b) => b.getAttribute('aria-label')), [
    `Accept the agent's changes from "Ingest the March notes"`,
    `Decline the agent's changes from "Ingest the March notes"`,
  ]);
  assert.ok(header.findAll('clickable-icon')[1].classes.has('mod-destructive'));
  header.find('kinetic-changed-notes-group-label').click();
  assert.deepEqual(t.scrolled, ['m-t1']);
});

test('a created note is marked; a reply without a message is named by its time and has no click', () => {
  const t = setup({ notes: { 'VT/Plan.md': FINAL, 'VT/New.md': 'hi' } });
  t.write('VT/New.md', { before: null, after: 'hi' });
  t.write('VT/Plan.md');
  const [group] = groupEls(t);
  assert.match(labelOf(group), /^Reply at /);
  const label = group.find('kinetic-changed-notes-group-label');
  assert.ok(!label.classes.has('kinetic-changed-notes-group-link'));
  label.click();
  assert.deepEqual(t.scrolled, []);
  const marks = group.findAll('kinetic-changed-notes-row').map((r) => r.find('kinetic-changed-notes-created'));
  assert.equal(marks[0].getAttribute('aria-label'), 'Created by the agent in this reply');
  assert.equal(marks[0].icon, 'file-plus');
  assert.ok(!marks[1]);
  const [accept] = group.find('kinetic-changed-notes-group-header').findAll('clickable-icon');
  assert.match(accept.getAttribute('aria-label'), /^Accept the agent's changes from "Reply at /);
});

test('the block is hidden once the last group goes', () => {
  const t = setup();
  t.write('VT/Plan.md');
  groupEls(t)[0].find('kinetic-changed-notes-group-header').findAll('clickable-icon')[0].click();
  assert.equal(groupEls(t).length, 0);
  assert.ok(t.view.el.classes.has('is-hidden'));
});

test('replyLabel takes the first non-empty line, collapses whitespace, cuts at 48 characters and dates an older reply', () => {
  const now = new Date(2026, 11, 12, 15, 0).getTime();
  const today = new Date(2026, 11, 12, 14, 32).getTime();
  const time = new Date(today).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  assert.equal(replyLabel('\n\n  Fix\t the   links \nmore', today, now), `Fix the links · ${time}`);
  assert.equal(replyLabel('x'.repeat(60), today, now), `${'x'.repeat(48)}… · ${time}`);
  assert.equal(replyLabel('x'.repeat(48), today, now), `${'x'.repeat(48)} · ${time}`);
  assert.equal(replyLabel(null, today, now), `Reply at ${time}`);
  assert.equal(replyLabel('  ', today, now), `Reply at ${time}`);
  const yesterday = new Date(2026, 11, 11, 14, 32).getTime();
  assert.equal(replyLabel('Hi', yesterday, now), `Hi · ${new Date(yesterday).toLocaleDateString()} ${new Date(yesterday).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
});

// ── vault-move-note 4.1: a move in the rows and the dialogs (design.md D12) ──

function moveWorld() {
  const t = setup({ notes: { 'Projects/Plan.md': FINAL, 'VT/Other.md': FINAL } });
  const move = (from, to, { turn = 't1' } = {}) => {
    const call = `mv${from}`;
    t.reviews.bind(call, 'c1', turn);
    t.reviews.renamed(from, to);
    t.reviews.add({ kind: 'move', id: call, tool: 'vault_move_note', from, to, at: 50 });
  };
  return { ...t, move };
}

test('a moved note\'s row says where it was moved from, in muted text, without .md; a created or unmoved note has none', () => {
  const t = moveWorld();
  t.move('Inbox/Plan.md', 'Projects/Plan.md');
  t.write('VT/Other.md');
  const byLabel = (label) => t.rows().find((r) => r.find('kinetic-changed-notes-label').textContent === label);
  const [plan, other] = [byLabel('Plan'), byLabel('Other')];
  assert.equal(plan.find('kinetic-changed-notes-moved').textContent, 'moved from Inbox/Plan');
  assert.equal(other.find('kinetic-changed-notes-moved'), null);
});

test('the dialogs of a reply and of all say that moved notes go back, only when a note was moved', async () => {
  const moved = moveWorld();
  moved.move('Inbox/Plan.md', 'Projects/Plan.md');
  await moved.host.declineReply('c1', 't1');
  assert.equal(moved.confirms[0].message, "Reverts the agent's changes from this reply in 1 note. Your own edits stay. Notes this reply moved go back.");

  const all = moveWorld();
  all.move('Inbox/Plan.md', 'Projects/Plan.md');
  all.write('VT/Other.md');
  all.view.el.find('kinetic-changed-notes-footer').children[1].click();
  await settle();
  assert.equal(all.confirms[0].message, "Reverts the agent's changes in 2 notes. Your own edits stay. Notes the agent created go to the trash. Notes the agent moved go back.");

  const plain = moveWorld();
  plain.write('VT/Other.md');
  await plain.host.declineReply('c1', 't1');
  assert.ok(!plain.confirms[0].message.includes('moved go back'));
});
