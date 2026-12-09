// ObsidianVault (src/adapters/obsidian/vault.ts; design.md of vault-read-tools,
// Decision 2) on a stub of Obsidian's vault, metadata cache and helpers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { normalizePath, fakeParseYaml } = require('./helpers/fake-vault.cjs');

class TAbstractFile { constructor(path) { this.path = path; this.name = path.split('/').pop(); } }
class TFile extends TAbstractFile { constructor(path) { super(path); this.extension = path.includes('.') ? path.split('.').pop() : ''; } }
class TFolder extends TAbstractFile { constructor(path) { super(path); this.children = []; } }

const searched = [];
const fuzzied = [];
const resolved = [];
const obsidian = {
  TFile,
  TFolder,
  normalizePath,
  getAllTags: (cache) => [...(cache.frontmatterTags ?? []), ...(cache.tags ?? []).map((t) => t.tag)],
  // The stub's subpath: `#Heading` finds a heading of the cache; `#^id` is a block; anything else nothing.
  resolveSubpath: (cache, subpath) => {
    const wanted = subpath.slice(1);
    if (wanted.startsWith('^')) return { type: 'block', block: { id: wanted.slice(1) }, list: undefined, start: {}, end: {} };
    const headings = cache.headings ?? [];
    const at = headings.findIndex((h) => h.heading === wanted);
    if (at === -1) return null;
    return { type: 'heading', current: headings[at], next: headings[at + 1] ?? null, start: {}, end: null };
  },
  // Where the frontmatter ends, as Obsidian answers: 0 without a leading `---` block.
  getFrontMatterInfo: (content) => {
    const block = /^---\r?\n((?:[\s\S]*?\r?\n)?)---[ \t]*(?:\r?\n|$)/.exec(content);
    return { exists: block !== null, frontmatter: block ? block[1].replace(/\r?\n$/, '') : '', contentStart: block ? block[0].length : 0 };
  },
  // Obsidian's parseYaml: null for an empty text, a throw on an error, any value otherwise (a scalar line stays a string).
  parseYaml: (text) => {
    if (text.trim() === '') return null;
    if (/^\s*[A-Za-z]+\s*$/.test(text)) return text.trim();
    if (/^\s*-\s/.test(text)) return ['a'];
    return fakeParseYaml(text);
  },
  prepareFuzzySearch: (query) => {
    fuzzied.push(query);
    return (text) => (text.includes(query) ? { score: -2, matches: [[text.indexOf(query), text.indexOf(query) + query.length]] } : null);
  },
  prepareSimpleSearch: (query) => {
    searched.push(query);
    return (text) => (text.includes(query) ? { score: -1, matches: [[text.indexOf(query), text.indexOf(query) + query.length]] } : null);
  },
};
const { ObsidianVault } = loadSource('adapters/obsidian/vault.ts', { obsidian });

function app({ twin = false } = {}) {
  const root = new TFolder('/');
  const files = new Map();
  const add = (parent, entry) => { parent.children.push(entry); files.set(entry.path, entry); return entry; };
  const vt = add(root, new TFolder('VT'));
  add(vt, new TFile('VT/Plan.md'));
  add(vt, new TFile('VT/image.png'));
  add(vt, new TFolder('VT/Deep'));
  add(vt, new TFile('VT/Upper.MD'));
  add(root, new TFile('Top.md'));
  if (twin) {
    add(root, new TFile('Other/Plan.md'));
    add(root, new TFile('Attachments/photo.png'));
  }
  const texts = { 'VT/Plan.md': 'the plan', 'Top.md': 'top' };
  const headings = [
    { heading: 'Plan', level: 1, position: { start: { line: 0 } } },
    { heading: 'Goals', level: 2, position: { start: { line: 11 } } },
    { heading: 'Risks', level: 2, position: { start: { line: 30 } } },
  ];
  return {
    vault: {
      configDir: '.obsidian',
      getRoot: () => root,
      getAbstractFileByPath: (path) => files.get(path) ?? null,
      cachedRead: async (file) => texts[file.path],
      // Obsidian's own call lists lower-case `md` only; `getFiles()` lists every file.
      getMarkdownFiles: () => [...files.values()].filter((f) => f instanceof TFile && f.extension === 'md'),
      getFiles: () => [...files.values()].filter((f) => f instanceof TFile),
    },
    metadataCache: {
      getFileCache: (file) => (file.path === 'VT/Plan.md' ? { frontmatterTags: ['#project/alpha'], tags: [{ tag: '#todo' }], headings } : null),
      getFirstLinkpathDest: (linkpath, source) => {
        resolved.push([linkpath, source]);
        return { Plan: files.get('VT/Plan.md'), 'photo.png': files.get('Attachments/photo.png'), 'Plan.md': files.get('VT/Plan.md') }[linkpath] ?? null;
      },
    },
  };
}

test('stat: note, folder, other file, root and nothing', () => {
  const vault = new ObsidianVault(app());
  assert.deepEqual(vault.stat('VT/Plan.md'), { type: 'note' });
  assert.deepEqual(vault.stat('VT/Upper.MD'), { type: 'note' });
  assert.deepEqual(vault.stat('VT'), { type: 'folder' });
  assert.deepEqual(vault.stat(''), { type: 'folder' });
  assert.deepEqual(vault.stat('VT/image.png'), { type: 'file' });
  assert.equal(vault.stat('Missing.md'), null);
  assert.equal(vault.configDir, '.obsidian');
});

test('frontmatter: no block, a YAML map, an empty block, and an error or a non-map with the raw block (custom-agents 2.1)', () => {
  const vault = new ObsidianVault(app());
  assert.deepEqual(vault.frontmatter('Just text'), { found: false });
  assert.deepEqual(vault.frontmatter('---\nname: Writer\ntools: [read, edit]\n---\nBody'), { found: true, data: { name: 'Writer', tools: ['read', 'edit'] } });
  assert.deepEqual(vault.frontmatter('---\n---\nBody'), { found: true, data: {} });
  assert.deepEqual(vault.frontmatter('---\ndescription: ok\ntools: [read\n---\nBody'), { found: true, error: true, raw: 'description: ok\ntools: [read' });
  assert.deepEqual(vault.frontmatter('---\njust a scalar\n---\nBody'), { found: true, error: true, raw: 'just a scalar' });
  assert.deepEqual(vault.frontmatter('---\n- a\n---\nBody'), { found: true, error: true, raw: '- a' });
  assert.deepEqual(vault.frontmatter('---\nname: Open\nNo closing line'), { found: false }, 'an unclosed block is no frontmatter');
});

test('listFolder: subfolders and Markdown notes only, as full paths; null for a note or nothing', () => {
  const vault = new ObsidianVault(app());
  assert.deepEqual(vault.listFolder('VT'), { folders: ['VT/Deep'], notes: ['VT/Plan.md', 'VT/Upper.MD'] });
  assert.deepEqual(vault.listFolder(''), { folders: ['VT'], notes: ['Top.md'] });
  assert.equal(vault.listFolder('VT/Plan.md'), null);
  assert.equal(vault.listFolder('Nope'), null);
});

test('readNote reads through the cache; notes() lists Markdown files; a non-note rejects', async () => {
  const vault = new ObsidianVault(app());
  assert.equal(await vault.readNote('VT/Plan.md'), 'the plan');
  await assert.rejects(vault.readNote('VT/image.png'), /Not a note/);
  assert.deepEqual(vault.notes().sort(), ['Top.md', 'VT/Plan.md', 'VT/Upper.MD']);
});

test('tagsOf goes through getAllTags; a note without a cache has none', () => {
  const vault = new ObsidianVault(app());
  assert.deepEqual(vault.tagsOf('VT/Plan.md'), ['#project/alpha', '#todo']);
  assert.deepEqual(vault.tagsOf('Top.md'), []);
  assert.deepEqual(vault.tagsOf('Missing.md'), []);
});

test('normalize is normalizePath; prepareSearch wraps prepareSimpleSearch', () => {
  const vault = new ObsidianVault(app());
  assert.equal(vault.normalize('a\\b//c.md'), 'a/b/c.md');
  const match = vault.prepareSearch('plan');
  assert.deepEqual(searched, ['plan']);
  assert.deepEqual(match('the plan'), { score: -1, matches: [[4, 8]] });
  assert.equal(match('nothing'), null);
});

test('prepareFuzzy wraps prepareFuzzySearch (note-link-input)', () => {
  const vault = new ObsidianVault(app());
  const match = vault.prepareFuzzy('pla');
  assert.deepEqual(fuzzied, ['pla']);
  assert.deepEqual(match('the plan'), { score: -2, matches: [[4, 7]] });
  assert.equal(match('nothing'), null);
});

// ── Links (note-link-tools 2.2) ──

test('resolveLink asks getFirstLinkpathDest from the root and lists every Markdown note the name fits', () => {
  const vault = new ObsidianVault(app({ twin: true }));
  assert.deepEqual(vault.resolveLink('Plan'), { path: 'VT/Plan.md', matches: ['VT/Plan.md', 'Other/Plan.md'] });
  assert.deepEqual(resolved.at(-1), ['Plan', '']);
  assert.deepEqual(vault.resolveLink('Plan.md'), { path: 'VT/Plan.md', matches: ['VT/Plan.md', 'Other/Plan.md'] });
  assert.deepEqual(vault.resolveLink('photo.png'), { path: 'Attachments/photo.png', matches: [] });
  assert.equal(vault.resolveLink('Missing'), null);
});

test('headingSection maps resolveSubpath to 1-based lines; null without a file, a cache, a heading, or for a block', () => {
  const vault = new ObsidianVault(app({ twin: true }));
  assert.deepEqual(vault.headingSection('VT/Plan.md', 'Goals'), { startLine: 12, endLine: 30 });
  assert.deepEqual(vault.headingSection('VT/Plan.md', 'Risks'), { startLine: 31, endLine: null });
  assert.equal(vault.headingSection('VT/Plan.md', 'Budget'), null);
  assert.equal(vault.headingSection('VT/Plan.md', '^abc'), null, 'a block result is not a section');
  assert.equal(vault.headingSection('Top.md', 'Goals'), null, 'no cache');
  assert.equal(vault.headingSection('Missing.md', 'Goals'), null);
});

test('headingsOf gives text and level from the cache; none without a file or a cache', () => {
  const vault = new ObsidianVault(app({ twin: true }));
  assert.deepEqual(vault.headingsOf('VT/Plan.md'), [{ text: 'Plan', level: 1 }, { text: 'Goals', level: 2 }, { text: 'Risks', level: 2 }]);
  assert.deepEqual(vault.headingsOf('Top.md'), []);
  assert.deepEqual(vault.headingsOf('Missing.md'), []);
});

test('withoutFrontmatter: the text after the frontmatter; a note without it is unchanged (vault-instructions-note)', () => {
  const vault = new ObsidianVault(app());
  assert.equal(vault.withoutFrontmatter('---\ntags: [config]\n---\nBe brief.\n'), 'Be brief.\n');
  assert.equal(vault.withoutFrontmatter('Be brief.\n---\nNot frontmatter.'), 'Be brief.\n---\nNot frontmatter.');
});
