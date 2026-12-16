// An editor over a string: offsets and positions as Obsidian's Editor has them (line, ch), one replaceRange applies one edit.
function fakeEditor(initial, cursorOffset = initial.length, selection = null) {
  let text = initial;
  const edits = [];
  const posToOffset = (pos) => {
    const lines = text.split('\n');
    const line = Math.min(pos.line, lines.length - 1);
    let offset = 0;
    for (let i = 0; i < line; i++) offset += lines[i].length + 1;
    return pos.line > lines.length - 1 ? text.length : offset + Math.min(pos.ch, lines[line].length);
  };
  const offsetToPos = (offset) => {
    const before = text.slice(0, offset).split('\n');
    return { line: before.length - 1, ch: before[before.length - 1].length };
  };
  return {
    edits,
    get text() { return text; },
    getValue: () => text,
    getCursor: (which) => offsetToPos(selection === null ? cursorOffset : which === 'from' ? selection[0] : selection[1]),
    getSelection: () => (selection === null ? '' : text.slice(selection[0], selection[1])),
    cm: { plugin: () => undefined },
    lastLine: () => text.split('\n').length - 1,
    posToOffset,
    offsetToPos,
    replaceRange(insert, from, to) {
      const start = posToOffset(from);
      const end = to === undefined ? start : posToOffset(to);
      edits.push({ insert, start, end });
      text = text.slice(0, start) + insert + text.slice(end);
    },
  };
}

module.exports = { fakeEditor };
