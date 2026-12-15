// A minimal fake of the DOM elements Obsidian extends (createDiv, createEl,
// setText, addClass, …), enough for renderer and chat view tests without a
// browser. Elements form a tree; `find`/`findAll` search it by class or text.
// Text nodes (FakeText) live in the same child list; an element's own text
// (`ownText`) becomes a leading text node when `childNodes` is first read.
// `closest`/`querySelectorAll`/`matches` take simple selectors: `tag`,
// `.cls`, `[attr]`, `[attr=value]`, combined, and comma lists.

class FakeText {
  constructor(text = '') {
    this.nodeType = 3;
    this.data = String(text);
    this.parentElement = null;
    this.classes = new Set();
    this.children = [];
  }
  get textContent() { return this.data; }
  set textContent(value) { this.data = String(value); }
  set nodeValue(value) { this.data = String(value); }
  get previousSibling() {
    if (!this.parentElement) return null;
    const list = this.parentElement.children;
    return list[list.indexOf(this) - 1] ?? null;
  }
  get ownText() { return this.data; }
  get nodeValue() { return this.data; }
  get ownerDocument() { return fakeDocument; }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); }
  replaceWith(el) {
    const parent = this.parentElement;
    if (!parent) return;
    parent.insertBefore(el, this);
    parent.removeChild(this);
  }
  all() { return [this]; }
}

class FakeElement {
  constructor(tag = 'div', options = {}) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.classes = new Set();
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.cssProps = {};
    this.ownText = '';
    this.disabled = false;
    this.value = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.icon = null;
    this.nodeType = 1;
    applyOptions(this, options);
  }

  /** Child nodes, text included; the element's own text becomes a leading text node. */
  get childNodes() {
    if (this.ownText) {
      const node = new FakeText(this.ownText);
      node.parentElement = this;
      this.children.unshift(node);
      this.ownText = '';
    }
    return this.children;
  }
  get ownerDocument() { return fakeDocument; }
  get innerText() { return this.textContent; }
  appendText(text) { this.appendChild(new FakeText(text)); }
  matches(selector) { return selector.split(',').some((one) => matchesSimple(this, one.trim())); }
  closest(selector) {
    for (let el = this; el; el = el.parentElement) if (el.matches(selector)) return el;
    return null;
  }
  /** Elements below this one (not itself) that match, depth first. */
  querySelectorAll(selector) { return this.all().slice(1).filter((el) => el.nodeType === 1 && el.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }

  get textContent() {
    return this.ownText + this.children.map((c) => c.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    this.ownText = value == null ? '' : String(value);
  }

  get className() { return [...this.classes].join(' '); }
  /** A select's options (the option children). */
  get options() { return this.children.filter((c) => c.tagName === 'OPTION'); }
  get isConnected() { return true; }
  get firstChild() { return this.children[0] ?? null; }
  get previousSibling() {
    if (!this.parentElement) return null;
    const list = this.parentElement.children;
    return list[list.indexOf(this) - 1] ?? null;
  }
  getAttributeNames() { return Object.keys(this.attributes); }
  get nextSibling() {
    if (!this.parentElement) return null;
    const list = this.parentElement.children;
    return list[list.indexOf(this) + 1] ?? null;
  }

  createEl(tag, options = {}, callback) {
    const el = new FakeElement(tag, typeof options === 'string' ? { cls: options } : options);
    this.appendChild(el);
    if (callback) callback(el);
    return el;
  }
  createDiv(options = {}) { return this.createEl('div', options); }
  createSpan(options = {}) { return this.createEl('span', options); }

  appendChild(el) {
    if (el.parentElement) el.parentElement.removeChild(el);
    el.parentElement = this;
    this.children.push(el);
    return el;
  }
  insertBefore(el, ref) {
    if (!ref) return this.appendChild(el);
    if (el.parentElement) el.parentElement.removeChild(el);
    el.parentElement = this;
    this.children.splice(this.children.indexOf(ref), 0, el);
    return el;
  }
  removeChild(el) {
    const i = this.children.indexOf(el);
    if (i >= 0) this.children.splice(i, 1);
    el.parentElement = null;
    return el;
  }
  remove() { if (this.parentElement) this.parentElement.removeChild(this); }
  replaceWith(el) {
    const parent = this.parentElement;
    if (!parent) return;
    parent.insertBefore(el, this);
    parent.removeChild(this);
  }
  empty() { this.children = []; this.ownText = ''; }
  setText(text) { this.textContent = text; }
  addClass(...cls) { for (const c of cls) this.classes.add(c); }
  removeClass(...cls) { for (const c of cls) this.classes.delete(c); }
  toggleClass(cls, on) { if (on) this.classes.add(cls); else this.classes.delete(cls); }
  hasClass(cls) { return this.classes.has(cls); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  hasAttribute(name) { return name in this.attributes; }
  removeAttribute(name) { delete this.attributes[name]; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; }
  setAttr(name, value) { this.setAttribute(name, value); }
  setCssProps(props) { Object.assign(this.cssProps, props); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] ?? []) fn({ preventDefault() {}, stopPropagation() {}, ...event });
  }
  click() { this.dispatch('click'); }
  /** Records the element as focused (FakeElement.focused); no blur events. */
  focus() { FakeElement.focused = this; }

  /** Every element below (and including) this one, depth first. */
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  /** Every element below and including this one, without text nodes. */
  elements() { return this.all().filter((n) => n.nodeType === 1); }
  findAll(cls) { return this.all().filter((el) => el.classes.has(cls)); }
  find(cls) { return this.findAll(cls)[0] ?? null; }
  findText(text) { return this.all().filter((el) => el.ownText.includes(text)); }
}

function applyOptions(el, options) {
  if (!options) return;
  const cls = options.cls;
  if (Array.isArray(cls)) cls.forEach((c) => c.split(' ').filter(Boolean).forEach((x) => el.classes.add(x)));
  else if (cls) cls.split(' ').filter(Boolean).forEach((x) => el.classes.add(x));
  if (options.text !== undefined) el.ownText = String(options.text);
  if (options.attr) for (const [k, v] of Object.entries(options.attr)) el.attributes[k] = String(v);
  if (options.title) el.attributes.title = options.title;
}

const SIMPLE = /^([a-z][a-z0-9-]*)?((?:\.[\w-]+)*)((?:\[[\w-]+(?:=[^\]]*)?\])*)$/i;

function matchesSimple(el, selector) {
  const m = SIMPLE.exec(selector);
  if (!m) throw new Error(`fake-dom: unsupported selector '${selector}'`);
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  for (const cls of (m[2] ?? '').split('.').filter(Boolean)) if (!el.classes.has(cls)) return false;
  for (const [, name, value] of (m[3] ?? '').matchAll(/\[([\w-]+)(?:=([^\]]*))?\]/g)) {
    const actual = el.getAttribute(name);
    if (actual === null) return false;
    if (value !== undefined && actual !== value.replace(/^["']|["']$/g, '')) return false;
  }
  return true;
}

const fakeDocument = {
  createTextNode: (text) => new FakeText(text),
  createElement: (tag) => new FakeElement(tag),
  get activeElement() { return FakeElement.focused; },
};

/** `setIcon` stand-in: records the icon name on the element. */
function setIcon(el, icon) { el.icon = icon; }

/** A div outside any tree, like Obsidian's global `createDiv`. */
const createDiv = (options) => new FakeElement('div', options);

FakeElement.focused = null;

/** A detached element, like Obsidian's global `createEl`. */
const createEl = (tag, options) => new FakeElement(tag, typeof options === 'string' ? { cls: options } : options);
const createSpan = (options) => new FakeElement('span', options);

// Obsidian's global `createEl`: the plugin's note links are built with it (note-link-display).
globalThis.createEl ??= createEl;

module.exports = { FakeElement, FakeText, setIcon, createDiv, createEl, createSpan, fakeDocument };
