// editor-actions: the pure parts of running an action (src/core/actions/run.ts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { completedReplyText, isNoResponse, appendedText, actionPrompt, inlineEditAction, actionCommandId, actionCommandIds, actionModel, actionStartedDetails } = loadSource('core/actions/run.ts');

const action = (overrides = {}) => ({ name: 'Summarize', icon: '🍭', system: 'sys', prompt: 'Summarize it.', ...overrides });

test('appendedText: a blank reply gives an empty string', () => {
  assert.equal(appendedText('', 'selection'), '');
  assert.equal(appendedText(' \n\t ', 'selection'), '');
});

test('appendedText: the reply is trimmed and set between line breaks', () => {
  assert.equal(appendedText('  The summary.\n', ''), '\nThe summary.\n');
  assert.equal(appendedText('The summary.', 'selected'), '\nThe summary.\n');
});

test('appendedText: the first occurrence of the selection is removed from the reply (known gap: pinned as it is)', () => {
  assert.equal(appendedText('abc quoted abc', 'abc'), '\nquoted abc\n');
  assert.equal(appendedText('Intro: the selected text, again.', 'the selected text'), '\nIntro: , again.\n');
});

test('actionPrompt: the prompt alone without a selection, the prompt and the selection after a blank line with one', () => {
  assert.equal(actionPrompt(action(), ''), 'Summarize it.');
  assert.equal(actionPrompt(action(), 'Some text'), 'Summarize it.\n\nSome text');
});

test('inlineEditAction: append mode keeps the instruction, the model and the fixed system prompt', () => {
  const result = inlineEditAction('Make it shorter', 'append', 'model-x');
  assert.deepEqual(result, {
    name: 'Inline edit',
    icon: '✏️',
    system: [
      'You are an AI assistant editing text inline. You output RAW CONTENT ONLY.',
      'When outputting code, always wrap it in a fenced Markdown code block with the correct language identifier (e.g. ```python).',
      'NEVER include introductory text, explanations, preamble, or commentary like "Here is..." or "Sure, here\'s...". Output ONLY the raw content that will be inserted directly into the document.',
    ].join('\n'),
    prompt: 'Make it shorter',
    replaceSelection: false,
    model: 'model-x',
  });
});

test('inlineEditAction: replace mode sets replaceSelection', () => {
  const result = inlineEditAction('Rewrite', 'replace', 'auto');
  assert.equal(result.replaceSelection, true);
  assert.equal(result.prompt, 'Rewrite');
  assert.equal(result.model, 'auto');
});

test('actionCommandId: the name in lower case, runs of other characters as one hyphen', () => {
  assert.equal(actionCommandId(action({ name: 'Fix spelling and grammar' })), 'action-fix-spelling-and-grammar');
  assert.equal(actionCommandId(action({ name: 'Summarize' })), 'action-summarize');
  assert.equal(actionCommandId(action({ name: '✨ Make it  pop!!' })), 'action--make-it-pop-');
  assert.equal(actionCommandId(action({ name: 'A/B test (v2)' })), 'action-a-b-test-v2-');
});

// rename-kinetic-runtime Q2: a clashing command id is numbered, so no action replaces another command.
const named = (...names) => names.map((name) => action({ name }));

test('actionCommandIds: without a clash every action keeps its id', () => {
  assert.deepEqual(actionCommandIds(named('Summarize', 'Translate'), new Set(['action-palette'])), ['action-summarize', 'action-translate']);
});

test('actionCommandIds: an id a built-in command has is numbered', () => {
  assert.deepEqual(actionCommandIds(named('Palette', 'PALETTE'), new Set(['action-palette'])), ['action-palette-2', 'action-palette-3']);
});

test('actionCommandIds: actions with the same name get -2, -3, and a taken number is skipped', () => {
  assert.deepEqual(actionCommandIds(named('Summarize', 'Summarize', 'summarize'), new Set()), ['action-summarize', 'action-summarize-2', 'action-summarize-3']);
  assert.deepEqual(actionCommandIds(named('Summarize 2', 'Summarize', 'Summarize'), new Set()), ['action-summarize-2', 'action-summarize', 'action-summarize-3']);
});

test('actionCommandIds: the set of taken ids is not changed', () => {
  const taken = new Set(['action-palette']);
  actionCommandIds(named('Palette'), taken);
  assert.deepEqual([...taken], ['action-palette']);
});

test('actionModel: the action\'s own model, else the default', () => {
  assert.equal(actionModel(action({ model: 'gpt-x' }), 'auto'), 'gpt-x');
  assert.equal(actionModel(action({ model: '' }), 'auto'), 'auto');
  assert.equal(actionModel(action(), 'auto'), 'auto');
});

test('actionStartedDetails: the name and the model, and whether the action chose it; no text of the note or the prompt', () => {
  assert.deepEqual(actionStartedDetails(action({ model: 'gpt-x' }), 'auto'), { action: 'Summarize', model: 'gpt-x', ownModel: true });
  assert.deepEqual(actionStartedDetails(action(), 'auto'), { action: 'Summarize', model: 'auto', ownModel: false });
});

test('completedReplyText: the trimmed text of a completed reply, \'\' when it is empty, null for any other status', () => {
  assert.equal(completedReplyText({ status: 'completed', text: '  Better text.\n' }), 'Better text.');
  assert.equal(completedReplyText({ status: 'completed', text: ' \n\t ' }), '');
  assert.equal(completedReplyText({ status: 'completed', text: '' }), '');
  for (const status of ['failed', 'inactive', 'cancelled']) assert.equal(completedReplyText({ status, text: 'partial' }), null, status);
  assert.equal(completedReplyText(null), null);
});

test('completedReplyText: the answer without commentary wins over the full text, also when it is empty', () => {
  assert.equal(completedReplyText({ status: 'completed', text: 'I will look. Better.', answer: ' Better.' }), 'Better.');
  assert.equal(completedReplyText({ status: 'completed', text: 'I will look.', answer: '' }), '');
  assert.equal(completedReplyText({ status: 'cancelled', text: 'partial', answer: 'partial' }), null);
});

// gap-cleanup-2 task 4.3: isNoResponse matches the CLI's fields, never its text.
test('isNoResponse: a failed turn with errorType "query", no errorCode or empty_turn, and an empty reply', () => {
  const base = { status: 'failed', text: '', errorType: 'query', replyEmpty: true };
  assert.equal(isNoResponse(base), true);
  assert.equal(isNoResponse({ ...base, error: 'any text at all' }), true, 'the message text is not read');
  assert.equal(isNoResponse({ ...base, errorCode: 'empty_turn' }), true, 'CLI 1.0.122 adds the code empty_turn');
  assert.equal(isNoResponse({ ...base, errorCode: 'empty_turn', replyEmpty: undefined }), false);
  assert.equal(isNoResponse({ ...base, errorCode: 'empty_turn', errorType: 'rate_limit' }), false);
});

test('isNoResponse: every other combination is false', () => {
  const base = { status: 'failed', text: '', errorType: 'query', replyEmpty: true };
  assert.equal(isNoResponse({ ...base, status: 'completed' }), false);
  assert.equal(isNoResponse({ ...base, status: 'inactive' }), false);
  assert.equal(isNoResponse({ ...base, status: 'cancelled' }), false);
  assert.equal(isNoResponse({ ...base, errorType: 'rate_limit' }), false);
  assert.equal(isNoResponse({ ...base, errorType: undefined }), false);
  assert.equal(isNoResponse({ ...base, errorCode: 'E1' }), false);
  assert.equal(isNoResponse({ ...base, replyEmpty: undefined }), false);
  assert.equal(isNoResponse({ ...base, runtimeLost: true }), false);
  assert.equal(isNoResponse(null), false);
  assert.equal(isNoResponse(undefined), false);
  assert.equal(isNoResponse({ status: 'failed', text: '', error: 'No response was returned. Send your message again to retry.' }), false, 'the CLI\'s wording alone is not enough');
});
