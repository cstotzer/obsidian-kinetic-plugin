// The check of a formula's source (safe-reply-rendering task 7.1, design.md D7): only
// known commands and environments may be drawn, since MathJax can load an image while
// it draws. What is not on the lists is refused; the code holds no list of refused names.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');

const { isKnownFormula, FORMULA_COMMANDS, FORMULA_CHARACTERS, FORMULA_ENVIRONMENTS } = loadSource('core/chat/safe-formula.ts');

const allowed = (source) => assert.equal(isKnownFormula(source), true, `should draw: ${source}`);
const refused = (source) => assert.equal(isKnownFormula(source), false, `should refuse: ${source}`);

test('each group of D7 is allowed', () => {
  for (const source of [
    'x', '', 'a < b ![c]', 'x^2 + y_1',
    '\\alpha + \\beta \\leq \\Gamma', '\\sum_{i=1}^n i \\cdot \\infty', '\\to \\Rightarrow \\mapsto',
    '\\left( \\frac{a}{b} \\right) \\Big| \\bigl\\{ x \\bigr\\}', '\\hat{a} \\widehat{xy} \\vec v \\overline{z}',
    '\\sqrt{x} \\binom{n}{k} \\dfrac{1}{2}', '\\int_0^1 \\lim_{x \\to 0} \\sin x \\operatorname{rank} A',
    '\\mathbb{R} \\mathbf{x} \\mathcal{L} \\boldsymbol{\\mu}', '\\text{if } x \\textbf{bold} \\mbox{box}',
    'a \\, b \\; c \\: d \\! e \\quad f \\qquad g \\hspace{1em} h', '\\overbrace{x}^{n} \\underbrace{y}_{m}',
    '\\tag{1} \\boxed{x} \\cancel{y} \\color{red}{z} \\textcolor{#ff0000}{w}',
    '\\left. x \\right|_0 \\% \\{ \\} \\_ \\# \\$ \\& \\|',
    '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
    '\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}',
    '\\begin {cases} 1 \\\\ 0 \\end {cases}', '\\begin{array}{cc} 1 & 2 \\end{array}', '\\begin{align*} a \\end{align*}',
    '\\href{https://example.com/a}{link}',
  ]) allowed(source);
});

test('\\\\ before text in a matrix is allowed: it is the line break, not a command', () => {
  allowed('\\begin{matrix} a \\\\mmlToken b \\end{matrix}');
  allowed('a \\\\ b');
});

test('the forms of the 4.2 record that loaded an image are refused', () => {
  refused('\\mmlToken{mglyph}[src="https://127.0.0.1:8765/x.png"]{}');
  refused('\\def\\zy#1{\\mmlToken{mglyph}[src="#1"]{}}\\zy{http://127.0.0.1:8765/y.png}');
  refused('\\let\\zz\\mmlToken \\zz{mglyph}[src="http://127.0.0.1:8765/z.png"]{}');
  refused('\\verb\\alpha\\\\mmlToken{mglyph}[src="http://127.0.0.1:8765/v.png"]{}');
  refused('\\verb|x|');
});

test('every name D7 gives as off is refused, and so are \\ce and \\pu', () => {
  for (const name of ['mmlToken', 'def', 'let', 'newcommand', 'renewcommand', 'providecommand', 'newenvironment', 'require', 'verb', 'style', 'class', 'cssId', 'data', 'bbox', 'includegraphics', 'unicode', 'char', 'ce', 'pu']) {
    refused(`\\${name}{x}`);
    refused(`a + \\${name}`);
  }
});

test('an unknown name is refused, also behind a known one and inside an argument', () => {
  refused('\\unknownthing');
  refused('\\alpha \\unknownthing');
  refused('\\frac{\\unknownthing}{2}');
  refused('\\text{ \\unknownthing }');
  refused('\\href{https://example.com/\\mmlToken}{x}');
});

test('a command in a comment that is not listed is refused: comments count too', () => {
  refused('x % \\mmlToken\n y');
  allowed('x % \\alpha\n y');
});

test('\\begin and \\end need a literal name in braces that is on the list', () => {
  refused('\\begin{notanenvironment} x \\end{notanenvironment}');
  refused('\\begin{matrix} x \\end{other}');
  refused('\\begin matrix x');
  refused('\\begin');
  refused('\\begin{');
  refused('\\begin{ matrix } x \\end{matrix}');
  refused('\\begin\\mmlToken{matrix}');
  refused('\\begin{\\mmlToken}');
  refused('\\begin%\n{matrix} x \\end{matrix}');
  refused('\\end{verbatim}');
});

test('a lone backslash at the end is refused', () => {
  refused('x \\');
  refused('\\');
  allowed('x \\\\');
  refused('x \\\\\\');
});

test('a backslash before a character that is not on the list is refused, a newline and a letter of another script too', () => {
  refused('\\\nx');
  refused('\\é');
  refused('\\😀');
  refused('\\(');
  refused('\\[');
});

test('an upper-case variant that is not listed is refused, and so is a listed name with letters after it', () => {
  assert.ok(FORMULA_COMMANDS.has('alpha') && !FORMULA_COMMANDS.has('ALPHA'));
  refused('\\ALPHA');
  refused('\\Alpha');
  refused('\\MmlToken');
  refused('\\MMLTOKEN{x}');
  refused('\\alphax');
  refused('\\fracab');
  refused('\\textcolorx{red}{y}');
  allowed('\\alpha x');
  allowed('\\alpha1');
  allowed('\\alpha{x}');
  allowed('\\alpha\\beta');
});

test('the lists hold no command that defines, loads or takes an attribute (the rule of D7)', () => {
  for (const name of ['mmlToken', 'def', 'let', 'edef', 'gdef', 'xdef', 'newcommand', 'require', 'verb', 'style', 'class', 'cssId', 'data', 'bbox', 'includegraphics', 'unicode', 'char', 'ce', 'pu', 'label', 'ref', 'eqref', 'mathchar', 'color@', 'DeclareMathOperator', 'Rule', 'setlength']) {
    assert.ok(!FORMULA_COMMANDS.has(name), name);
  }
  for (const name of FORMULA_COMMANDS) assert.match(name, /^[A-Za-z]+$/);
  for (const name of FORMULA_ENVIRONMENTS) assert.match(name, /^[A-Za-z]+\*?$/);
  for (const character of FORMULA_CHARACTERS) assert.equal([...character].length, 1);
});

/** Every backslash name and character in `source`, found by a regular expression, not by the module's scan. */
function commandsIn(source) {
  const found = [];
  for (const match of source.matchAll(/\\([A-Za-z]+|[\s\S])/g)) found.push(match[1]);
  return found;
}

test('over generated sources with a fixed seed, an allowed one holds no command outside the lists', () => {
  let seed = 20241215;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const names = [...FORMULA_COMMANDS].filter((n) => n !== 'begin' && n !== 'end');
  const pieces = [
    () => `\\${pick(names)}`, () => `\\${pick(names)}`, () => `\\${pick(['mmlToken', 'def', 'let', 'verb', 'style', 'ce', 'Alpha', 'alphaa', 'require', 'unicode'])}`,
    () => `\\${pick([',', ';', '\\', '{', '}', '%', '(', '[', '\n', ' ', '@', '*'])}`,
    () => `\\begin{${pick([...FORMULA_ENVIRONMENTS, 'verbatim', 'x'])}}`, () => `\\end{${pick([...FORMULA_ENVIRONMENTS, 'verbatim'])}}`,
    () => '{', () => '}', () => 'x', () => 'a b', () => '\n', () => '%', () => '[', () => ']', () => '\\',
    () => '^', () => '_', () => '$', () => '|',
  ];
  let allowedCount = 0;
  let refusedCount = 0;
  for (let n = 0; n < 4000; n++) {
    let source = '';
    for (let k = Math.floor(next() * 8); k >= 0; k--) source += pick(pieces)();
    const verdict = isKnownFormula(source);
    const found = commandsIn(source);
    const inLists = found.every((name) => (/^[A-Za-z]+$/.test(name) ? FORMULA_COMMANDS.has(name) : FORMULA_CHARACTERS.has(name)));
    if (verdict) {
      allowedCount++;
      assert.ok(inLists, `allowed with a command outside the lists: ${JSON.stringify(source)}`);
      for (const match of source.matchAll(/\\([A-Za-z]+|[\s\S])/g)) {
        if (match[1] !== 'begin' && match[1] !== 'end') continue;
        const rest = source.slice(match.index + match[0].length);
        const environment = /^\s*\{([A-Za-z]+\*?)\}/.exec(rest);
        assert.ok(environment && FORMULA_ENVIRONMENTS.has(environment[1]), `allowed with a bad environment: ${JSON.stringify(source)}`);
      }
    } else refusedCount++;
  }
  assert.ok(allowedCount > 100 && refusedCount > 100, `${allowedCount} allowed, ${refusedCount} refused`);
});

test('the check reads the string only: the same source gives the same answer', () => {
  const source = '\\frac{a}{b} \\mmlToken';
  assert.equal(isKnownFormula(source), isKnownFormula(source));
  assert.equal(isKnownFormula('\\frac{a}{b}'), isKnownFormula('\\frac{a}{b}'));
});
