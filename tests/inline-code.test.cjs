// Inline code in settings texts (instruction-notes 6.7, VERIFY-3): text between
// backticks is drawn as <code>, never as literal backticks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { createSettingStub } = require('./helpers/setting-stub.cjs');

const { inlineCodeParts, appendInlineCode } = loadSource('ui/settings/inline-code.ts');

test('the parts between backticks are code; the rest is text', () => {
  assert.deepEqual(inlineCodeParts('`Kinetic/instructions/` does not exist yet.'), [
    { text: 'Kinetic/instructions/', code: true }, { text: ' does not exist yet.', code: false },
  ]);
  assert.deepEqual(inlineCodeParts('Opens `A`, `B`.'), [
    { text: 'Opens ', code: false }, { text: 'A', code: true }, { text: ', ', code: false }, { text: 'B', code: true }, { text: '.', code: false },
  ]);
  assert.deepEqual(inlineCodeParts('no code'), [{ text: 'no code', code: false }]);
});

test('an unpaired backtick stays text', () => {
  assert.deepEqual(inlineCodeParts('a `b` c `d'), [
    { text: 'a ', code: false }, { text: 'b', code: true }, { text: ' c ', code: false }, { text: '`d', code: false },
  ]);
});

test('appendInlineCode draws code parts as <code> and the rest as text nodes', () => {
  const el = createSettingStub().container(false);
  appendInlineCode(el, 'in its `instructions` folder');
  assert.deepEqual(el.children.map((c) => [c.tag, c.text]), [['#text', 'in its '], ['code', 'instructions'], ['#text', ' folder']]);
});
