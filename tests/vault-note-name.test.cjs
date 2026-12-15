// The name rules of a new note and its folders (src/core/vault-tools/note-name.ts;
// note-name-check design.md Decisions 1, 3 and 5).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { checkNoteName, suggestName, describeProblem, nameRefusal } = loadSource('core/vault-tools/note-name.ts');

const rule = (name, kind = 'note') => checkNoteName(name, kind)?.rule ?? null;
const none = () => false;

test('a plain name passes, with spaces, dots inside and non-ASCII letters', () => {
  for (const name of ['Plan', 'Plan v2', 'v1.2 notes', 'Über café 🚀', 'console', 'COM10']) {
    assert.equal(checkNoteName(name, 'note'), null, name);
    assert.equal(checkNoteName(name, 'folder'), null, name);
  }
});

test('each refused character is found', () => {
  for (const c of ['*', '"', '\\', '/', '<', '>', ':', '|', '?', '#', '^', '[', ']']) {
    assert.deepEqual(checkNoteName(`a${c}b`, 'note'), { type: 'characters', characters: [c] }, c);
  }
});

test('several characters are named once each, in order of first appearance', () => {
  assert.deepEqual(checkNoteName('Plan: v2?: [x]?', 'note'), { type: 'characters', characters: [':', '?', '[', ']'] });
});

test('a leading dot, a trailing space and a trailing dot', () => {
  assert.equal(rule('.secret'), 'leading dot');
  assert.equal(rule('Plan '), 'trailing space');
  assert.equal(rule('Plan.'), 'trailing dot');
  assert.equal(rule(''), 'empty');
});

test('Windows reserved names, with and without an extension, in any case', () => {
  for (const name of ['CON', 'con', 'PRN', 'Aux', 'nul', 'NUL.md', 'COM1', 'com9', 'LPT1', 'lpt9', 'LPT1.backup']) {
    assert.equal(rule(name), 'reserved', name);
    assert.equal(rule(name, 'folder'), 'reserved', name);
  }
});

test('255 bytes: a note counts its .md, a folder does not', () => {
  assert.equal(rule('x'.repeat(252)), null);
  assert.equal(rule('x'.repeat(253)), 'too long');
  assert.equal(rule('x'.repeat(255), 'folder'), null);
  assert.equal(rule('x'.repeat(256), 'folder'), 'too long');
  assert.equal(rule('é'.repeat(127)), 'too long', 'UTF-8 bytes, not characters: 254 + 3');
  assert.equal(rule('é'.repeat(126)), null);
});

test('the suggestion turns refused characters into spaces, collapses them and trims the ends', () => {
  assert.equal(suggestName('Plan: v2?'), 'Plan v2');
  assert.equal(suggestName('Topic [draft]^1'), 'Topic draft 1');
  assert.equal(suggestName('.secret'), 'secret');
  assert.equal(suggestName('. .a. '), 'a');
  assert.equal(suggestName('Plan.'), 'Plan');
  assert.equal(suggestName('#Plan#'), 'Plan');
});

test('no suggestion for an empty, reserved or too-long result', () => {
  for (const name of ['???', '...', 'con', 'LPT1.backup', '[con]', 'x'.repeat(300)]) assert.equal(suggestName(name), null, name);
});

test('every suggestion passes checkNoteName', () => {
  const names = ['Plan: v2?', '..a..', ' * ', 'a\\b/c', 'x'.repeat(252), 'é'.repeat(200), '.#^.', 'con:', 'a. ', '|||a|||'];
  for (const name of names) {
    for (const kind of ['note', 'folder']) {
      const suggestion = suggestName(name, kind);
      if (suggestion !== null) assert.equal(checkNoteName(suggestion, kind), null, `${kind} ${name}`);
    }
  }
});

test('the refusal clauses say what is wrong and where', () => {
  const say = (name, kind) => describeProblem(name, kind, checkNoteName(name, kind));
  assert.equal(say('Plan: v2?', 'note'), 'the note name `Plan: v2?` holds `:` and `?`, which a note name cannot contain');
  assert.equal(say('Q1:Q2', 'folder'), 'the folder `Q1:Q2` holds `:`, which a folder name cannot contain');
  assert.equal(say('.secret', 'note'), 'the note name `.secret` starts with a dot');
  assert.equal(say('Drafts ', 'folder'), 'the folder `Drafts ` ends with a space');
  assert.equal(say('con', 'note'), 'the note name `con` is a name Windows reserves');
  assert.equal(say('x'.repeat(300), 'note'), 'the note name is longer than 255 bytes; use a shorter name');
});

test('nameRefusal: the note name first, then folders from the root; the link cleans every failing name, existing folders kept', () => {
  assert.equal(nameRefusal(['A?', 'B:', 'C|'], none), 'the note name `C|` holds `|`, which a note name cannot contain. Use [[A/B/C]] instead');
  assert.equal(nameRefusal(['A?', 'B:', 'C'], none), 'the folder `A?` holds `?`, which a folder name cannot contain. Use [[A/B/C]] instead');
  assert.equal(nameRefusal(['Ideas [old]', 'Plan'], (p) => p === 'Ideas [old]'), null);
  assert.equal(nameRefusal(['Ideas [old]', 'a:b'], (p) => p === 'Ideas [old]'), 'the note name `a:b` holds `:`, which a note name cannot contain. Use `Ideas [old]/a b.md` instead');
  assert.equal(nameRefusal(['con', 'a:b'], none), 'the note name `a:b` holds `:`, which a note name cannot contain', 'no link when one name cannot be cleaned');
});

// ── vault-move-note 2.3: a kept name (design.md D12) ──

test('nameRefusal: the name a moved note keeps is not checked; a new name, and folders not there yet, still are', () => {
  assert.equal(nameRefusal(['Projects', 'Topic [draft]'], none, 'Topic [draft]'), null);
  assert.match(nameRefusal(['Projects', 'Topic [other]'], none, 'Topic [draft]'), /holds `\[` and `\]`/);
  assert.match(nameRefusal(['New?', 'Topic [draft]'], none, 'Topic [draft]'), /folder `New\?`/);
  assert.equal(nameRefusal(['Projects', 'Plan: v2?'], (f) => f === 'Projects', 'Plan'), 'the note name `Plan: v2?` holds `:` and `?`, which a note name cannot contain. Use [[Projects/Plan v2]] instead');
});
