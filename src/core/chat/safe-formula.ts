// Which formulas the chat may draw (safe-reply-rendering, design.md D7, ADR 0051).
//
// MathJax can load an image while it draws (`\mmlToken{mglyph}[src="…"]`), before anything can check the
// drawing. So the source is checked first, and only a source made of known commands and environments is
// given to MathJax; any other shows as its source.
//
// The scan reads the source left to right as MathJax does: after a backslash a run of ASCII letters (any
// case), else one character. Every name must be on the list, and so must every single character. A command
// goes on the list only if it defines nothing, loads nothing, reads its argument as ordinary TeX, and takes no
// attribute, style, class or id. `\href` is the one exception with an address: its link is not loaded.
// When in doubt a command is left off: its formula then shows as source. There is no list of refused
// commands (ADR 0051, point 6): what is not here is refused.

const words = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/).filter((name) => name.length > 0));

/** Letters, symbols and operators: Greek, relations, arrows, delimiters and the like. */
const SYMBOLS = words(`
  alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa varkappa lambda mu nu xi pi varpi
  rho varrho sigma varsigma tau upsilon phi varphi chi psi omega
  Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega digamma
  aleph beth gimel daleth hbar hslash ell wp Re Im partial nabla infty emptyset varnothing imath jmath prime
  backprime forall exists nexists neg lnot top bot angle measuredangle sphericalangle triangle square Box Diamond
  lozenge blacksquare blacktriangle sharp flat natural clubsuit diamondsuit heartsuit spadesuit surd checkmark
  complement eth mho circledR circledS dag ddag S P copyright
  ldots cdots vdots ddots dots dotsc dotsb dotsm dotsi dotso ldotp cdotp colon
  pm mp times div cdot ast star circ bullet cap cup uplus sqcap sqcup vee wedge lor land setminus smallsetminus
  wr diamond bigtriangleup bigtriangledown triangleleft triangleright oplus ominus otimes oslash odot bigcirc
  dagger ddagger amalg
  leq le geq ge neq ne ll gg equiv sim simeq approx cong propto subset supset subseteq supseteq sqsubset
  sqsupset sqsubseteq sqsupseteq in ni notin owns vdash dashv models perp parallel mid nmid nparallel asymp
  doteq prec succ preceq succeq lneq gneq lesssim gtrsim subsetneq supsetneq nsubseteq nsupseteq nleq ngeq
  nless ngtr therefore because smile frown bowtie Join ncong nsim
  leftarrow rightarrow leftrightarrow Leftarrow Rightarrow Leftrightarrow uparrow downarrow updownarrow Uparrow
  Downarrow Updownarrow mapsto longmapsto longrightarrow longleftarrow longleftrightarrow Longrightarrow
  Longleftarrow Longleftrightarrow implies impliedby iff to gets hookrightarrow hookleftarrow rightharpoonup
  rightharpoondown leftharpoonup leftharpoondown rightleftharpoons leadsto nearrow searrow swarrow nwarrow
  rightsquigarrow leftrightsquigarrow twoheadrightarrow twoheadleftarrow rightarrowtail leftarrowtail
  nrightarrow nleftarrow nRightarrow nLeftarrow nleftrightarrow nLeftrightarrow
  langle rangle lbrace rbrace lbrack rbrack lvert rvert lVert rVert lceil rceil lfloor rfloor vert Vert backslash
  ulcorner urcorner llcorner lrcorner
  sum prod coprod int iint iiint oint smallint bigcup bigcap bigvee bigwedge bigoplus bigotimes bigodot biguplus
  bigsqcup lim limsup liminf max min sup inf arg det dim ker gcd deg hom exp log ln lg Pr
  sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan
  limits nolimits displaylimits mod bmod pmod pod
`);

/** Structure: accents, fractions, roots, sizes, fonts, text, spacing, braces, boxes, colours, line breaks. */
const LAYOUT = words(`
  hat tilde bar vec dot ddot dddot acute grave breve check mathring widehat widetilde overline underline
  overrightarrow overleftarrow overleftrightarrow underrightarrow underleftarrow underleftrightarrow not
  frac dfrac tfrac cfrac over atop choose binom dbinom tbinom sqrt
  overset underset stackrel substack xrightarrow xleftarrow xRightarrow xLeftarrow xleftrightarrow
  xLeftrightarrow xmapsto
  overbrace underbrace
  left right middle big Big bigg Bigg bigl Bigl biggl Biggl bigr Bigr biggr Biggr bigm Bigm biggm Biggm
  mathbf mathit mathrm mathsf mathtt mathcal mathscr mathbb mathfrak mathnormal boldsymbol bm pmb bf it rm sf tt
  cal Bbb frak mathbin mathrel mathop mathord mathopen mathclose mathpunct mathinner
  displaystyle textstyle scriptstyle scriptscriptstyle mathstrut
  text textbf textit textrm textsf texttt textnormal textup textmd mbox hbox fbox
  operatorname
  quad qquad enspace thinspace medspace thickspace negthinspace negmedspace negthickspace space
  hspace kern mkern mskip hskip phantom vphantom hphantom smash mathllap mathrlap mathclap
  tag notag nonumber boxed cancel bcancel xcancel cancelto
  color textcolor colorbox fcolorbox
  cr hline hdashline newline
`);

/** The one command that takes an address. A link in a formula is not loaded and no plugin is given it (D4). */
const WITH_ADDRESS = words('href');

/** `begin` and `end` take a literal name from this list. */
const ENVIRONMENTS = words(`
  matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix cases rcases dcases array subarray
  aligned alignedat align alignat flalign gather gathered split multline equation
  align* alignat* flalign* gather* multline* equation*
`);

/** A single character after a backslash: separators, spacing, escaped signs, accents and the line break. */
const CHARACTERS = new Set([',', ';', ':', '!', '>', ' ', '{', '}', '|', '\\', '%', '&', '#', '$', '_', '/', '-', "'", '`', '^', '"', '~', '=', '.']);

export const FORMULA_COMMANDS: ReadonlySet<string> = new Set([...SYMBOLS, ...LAYOUT, ...WITH_ADDRESS, 'begin', 'end']);
export const FORMULA_CHARACTERS: ReadonlySet<string> = CHARACTERS;
export const FORMULA_ENVIRONMENTS: ReadonlySet<string> = ENVIRONMENTS;

const LETTER = /[A-Za-z]/;
const ENVIRONMENT_NAME = /^\s*\{([A-Za-z]+\*?)\}/;

/**
 * Whether the source holds only known commands and environments, so it may be drawn. Pure: it reads the
 * string and nothing else.
 */
export function isKnownFormula(source: string): boolean {
  let i = 0;
  while (i < source.length) {
    if (source[i] !== '\\') {
      i++;
      continue;
    }
    i++;
    // A backslash at the end of the source.
    if (i >= source.length) return false;
    if (!LETTER.test(source[i])) {
      // One character, whatever it is (MathJax takes one code unit; an unknown one is refused).
      if (!CHARACTERS.has(source[i])) return false;
      i++;
      continue;
    }
    let end = i;
    while (end < source.length && LETTER.test(source[end])) end++;
    const name = source.slice(i, end);
    i = end;
    if (!FORMULA_COMMANDS.has(name)) return false;
    if (name === 'begin' || name === 'end') {
      const match = ENVIRONMENT_NAME.exec(source.slice(i));
      if (!match || !ENVIRONMENTS.has(match[1])) return false;
      i += match[0].length;
    }
  }
  return true;
}
