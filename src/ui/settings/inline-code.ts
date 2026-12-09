// Settings texts write inline code between backticks, as design.md does (instruction-notes
// 6.7, VERIFY-3): "`Kinetic/instructions/` does not exist yet.". A plain setText would show
// the backticks; appendInlineCode draws the text between them as <code> instead.

/** The text's parts: those between backticks are code. An unpaired backtick stays text. */
export function inlineCodeParts(text: string): { text: string; code: boolean }[] {
  const pieces = text.split('`');
  // An even piece count means an unpaired backtick: its last piece is text, backtick included.
  const tail = pieces.length % 2 === 0 ? `\`${pieces.pop() ?? ''}` : null;
  const parts = pieces.map((piece, i) => ({ text: piece, code: i % 2 === 1 }));
  if (tail !== null) parts.push({ text: tail, code: false });
  return parts.filter((part) => part.text !== '');
}

/** Appends `text` to `el`, with the parts between backticks as <code>. */
export function appendInlineCode(el: HTMLElement, text: string): void {
  for (const part of inlineCodeParts(text)) {
    if (part.code) el.createEl('code', { text: part.text });
    else el.appendText(part.text);
  }
}
