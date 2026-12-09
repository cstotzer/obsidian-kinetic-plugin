// The agent button's name label (agent-picker, design.md Q7): one line with an ellipsis, and hidden in a chat
// view narrower than 320px. The rules live in styles.css only, so this test reads them there.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first top-level rule whose selector is exactly `selector`. */
function rule(selector) {
  const at = css.search(new RegExp(`(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`));
  assert.ok(at >= 0, `no rule for ${selector}`);
  const open = css.indexOf('{', at + 1);
  return css.slice(open + 1, css.indexOf('}', open));
}

test('agent picker label: one line, cut with an ellipsis at 120px (agent-picker Q7)', () => {
  const label = rule('.kinetic-agent-picker-label');
  assert.match(label, /max-width:\s*120px/);
  assert.match(label, /white-space:\s*nowrap/);
  assert.match(label, /overflow:\s*hidden/);
  assert.match(label, /text-overflow:\s*ellipsis/);
});

test('agent picker label: the size container is the model row, not the chat view (fixed-position tooltips)', () => {
  const row = rule('.kinetic-chat-model-row');
  assert.match(row, /container-type:\s*inline-size/);
  assert.match(row, /container-name:\s*kinetic-chat-view/);
  assert.doesNotMatch(rule('.kinetic-chat-view'), /container/, 'a container on the view re-anchors the input tooltips');
});

test('agent picker label: hidden below a 320px chat view, measured on the model row (VERIFY-2, task 6.7)', () => {
  // The model row is 40px narrower than the view: Obsidian's view padding (--size-4-3, 12px) and the input
  // container's (--size-4-2, 8px), on each side. A 320px view is a 280px row.
  const query = css.match(/@container\s+kinetic-chat-view\s*\(max-width:\s*(\d+)px\)\s*\{\s*\.kinetic-agent-picker-label\s*\{([^}]*)\}/);
  assert.ok(query, 'no container query for the label');
  assert.equal(Number(query[1]), 320 - 2 * 12 - 2 * 8);
  assert.match(query[2], /display:\s*none/);
});
