// A stand-in for Obsidian's Setting and its components, for settings tab tests.
// It records every setting (name, description, heading, visibility) and every
// control (kind, button text and style, dropdown options, value, handler), so
// tests can find them by setting name and drive their handlers.

/** A text input or area: records its event listeners; `fire(type)` runs them. */
function inputEl() {
  const el = {
    style: {},
    rows: 0,
    listeners: {},
    addClass() {},
    addEventListener(type, fn) { (el.listeners[type] ??= []).push(fn); },
    fire(type) { for (const fn of el.listeners[type] ?? []) fn({ type }); },
  };
  return el;
}

function createSettingStub() {
  const settings = [];

  function control(setting, kind) {
    const c = {
      kind,
      setting,
      handler: null,
      value: undefined,
      text: '',
      options: [],
      cta: false,
      warning: false,
      destructive: false,
      disabled: false,
      classes: [],
      inputEl: inputEl(),
      buttonEl: null,
      setValue(v) { c.value = v; return c; },
      getValue() { return c.value; },
      placeholder: '',
      setPlaceholder(p) { c.placeholder = p; return c; },
      onChange(fn) { c.handler = fn; return c; },
      onClick(fn) { c.handler = fn; return c; },
      addOption(value, label) { c.options.push({ value, label }); return c; },
      setButtonText(text) { c.text = text; return c; },
      setCta() { c.cta = true; return c; },
      removeCta() { c.cta = false; return c; },
      setWarning() { c.warning = true; return c; },
      setDestructive() { c.destructive = true; return c; },
      setClass(cls) { c.classes.push(cls); return c; },
      setDisabled(disabled) { c.disabled = disabled; return c; },
    };
    setting.controls.push(c);
    return c;
  }

  class Setting {
    constructor(containerEl) {
      this.containerEl = containerEl;
      this.name = '';
      this.desc = '';
      this.heading = false;
      this.controls = [];
      this.settingEl = { style: {} };
      // The description element: setText sets `desc`; renderers that draw into it add children (see container).
      this.descEl = container(false);
      this.descEl.setText = (t) => { this.desc = t; };
      settings.push(this);
    }
    setName(name) { this.name = name; return this; }
    setDesc(desc) { this.desc = typeof desc === 'string' ? desc : String(desc?.textContent ?? desc); return this; }
    setHeading() { this.heading = true; return this; }
    addToggle(cb) { cb(control(this, 'toggle')); return this; }
    addText(cb) { cb(control(this, 'text')); return this; }
    addTextArea(cb) { cb(control(this, 'textarea')); return this; }
    addDropdown(cb) { cb(control(this, 'dropdown')); return this; }
    addButton(cb) {
      const c = control(this, 'button');
      c.buttonEl = { ownerDocument: Setting.document, style: {} };
      cb(c);
      return this;
    }
  }
  /** The document a button's `buttonEl.ownerDocument` points to (a fake, see fakeDocument). */
  Setting.document = null;

  /**
   * A container element that accepts settings and nested blocks. Blocks made with
   * createDiv/createEl record their class and text in `children`; `empty()` on the
   * tab's own container drops the settings, on a block only its children.
   * `textOf(el)` gives the text of a block and its children, code included.
   */
  function container(isRoot = true) {
    const el = {
      tag: 'div',
      cls: '',
      text: '',
      children: [],
      empty() {
        if (isRoot) settings.length = 0;
        el.children.length = 0;
      },
      createDiv(options = {}) {
        const child = container(false);
        child.tag = 'div';
        child.cls = options.cls ?? '';
        child.text = options.text ?? '';
        el.children.push(child);
        return child;
      },
      createEl(tag, options = {}) {
        const child = el.createDiv(options);
        child.tag = tag;
        return child;
      },
      /** A text node: recorded as a child with tag '#text'. */
      appendText(text) { el.children.push({ tag: '#text', cls: '', text, children: [] }); },
      createSpan(options = {}) { return el.createDiv(options); },
      listeners: {},
      addEventListener(type, fn) { (el.listeners[type] ??= []).push(fn); },
      /** Runs the listeners of `type`, as a click or blur would. */
      fire(type) { for (const fn of el.listeners[type] ?? []) fn({ type, preventDefault() {} }); },
    };
    return el;
  }

  /** The text of a block: its own text, then its children's, as the reader sees it. */
  const textOf = (el) => el.text + el.children.map(textOf).join('');

  /** The settings rendered since the last empty(), optionally only those named `name`. */
  const find = (name) => settings.filter((s) => s.name === name);
  const setting = (name, index = 0) => find(name)[index];
  const button = (text, index = 0) => settings.flatMap((s) => s.controls).filter((c) => c.kind === 'button' && c.text === text)[index];

  return { Setting, settings, container, setting, button, textOf };
}

/** A fake document for Browse: records the file input and lets a test pick a file. */
function fakeDocument(pickedPath) {
  const doc = {
    inputs: [],
    body: { appendChild() {}, removeChild() {} },
    defaultView: { require: (id) => (id === 'electron' ? { webUtils: { getPathForFile: () => pickedPath } } : undefined) },
    createElement() {
      const input = {
        style: {},
        listeners: {},
        files: [{ name: 'copilot' }],
        addEventListener(type, fn) { input.listeners[type] = fn; },
        click() { input.clicked = true; },
      };
      doc.inputs.push(input);
      return input;
    },
  };
  return doc;
}

module.exports = { createSettingStub, fakeDocument, inputEl };
