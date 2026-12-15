// MessageList (chat-view-split, design.md Q1), without the chat view: a fake
// message view and the fake DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./helpers/load-source.cjs');
const { FakeElement } = require('./helpers/fake-dom.cjs');

class FakeMessageView {
  constructor(message, ctx, actions) {
    this.message = message;
    this.ctx = ctx;
    this.actions = actions;
    this.el = new FakeElement('div', { cls: `message ${message.id}` });
    this.regenerate = false;
    this.calls = [];
  }
  setRegenerate(on) { this.regenerate = on; }
  setStarting(text) { this.calls.push(['setStarting', text]); }
  finish(message) { this.calls.push(['finish', message]); }
  render(items) { this.calls.push(['render', items]); }
  setContext(labels) { this.calls.push(['setContext', labels]); }
  setVerbose(on) { this.calls.push(['setVerbose', on]); }
  layoutContext() { this.calls.push(['layoutContext']); }
  destroy() { this.destroyed = true; }
}

const { MessageList, nextPinned, isNearBottom, FOLLOW_BOTTOM_PX } = loadSource('ui/chat/message-list.ts', {
  obsidian: { Notice: class {} },
  './message-view': { MessageView: FakeMessageView },
});

const msg = (id, role, extra = {}) => ({ id, role, content: id, timestamp: 1, ...extra });

function setup(messages = []) {
  const el = new FakeElement('div');
  const queueEl = el.createDiv({ cls: 'queue' });
  const thread = { id: 't', model: 'auto', messages, created: 0, updated: 0 };
  const calls = { listen: [], insert: [], edit: [], regenerate: [] };
  const list = new MessageList({
    el: () => el,
    queueEl: () => queueEl,
    currentThread: () => thread,
    renderContext: () => ({ ctx: true }),
    listen: (target, type, handler) => { calls.listen.push([target, type]); target.addEventListener(type, handler); },
    insert: (text) => calls.insert.push(text),
    edit: async (m) => { calls.edit.push(m.id); },
    regenerate: async (m) => { calls.regenerate.push(m.id); },
  });
  return { list, el, queueEl, thread, calls };
}

test('message list: the helpers keep their meaning', () => {
  assert.equal(FOLLOW_BOTTOM_PX, 40);
  assert.equal(isNearBottom({ scrollTop: 560, scrollHeight: 1000, clientHeight: 400 }), true);
  assert.equal(nextPinned(true, 600, 1000, { scrollTop: 300, scrollHeight: 1000, clientHeight: 400 }), false);
});

test('message list: a message is inserted above the queued block, which stays last', () => {
  const { list, el, queueEl } = setup();
  list.show(msg('u1', 'user'));
  list.show(msg('a1', 'assistant'));
  assert.deepEqual(el.children.map((c) => c.className), ['message u1', 'message a1', 'queue']);
  assert.equal(el.children.at(-1), queueEl);
});

test('message list: showing a message again destroys its earlier view', () => {
  const { list } = setup();
  list.show(msg('u1', 'user'));
  const first = list.views.get('u1');
  list.show(msg('u1', 'user'));
  assert.equal(first.destroyed, true);
  assert.notEqual(list.views.get('u1'), first);
});

test('message list: renderAll draws the conversation again, the queued block last, and only the regenerable reply offers Regenerate', () => {
  const { list, el, queueEl } = setup([msg('u1', 'user'), msg('a1', 'assistant'), msg('u2', 'user'), msg('a2', 'assistant')]);
  list.renderAll();
  assert.deepEqual(el.children.map((c) => c.className), ['message u1', 'message a1', 'message u2', 'message a2', 'queue']);
  assert.equal(el.children.at(-1), queueEl);
  assert.deepEqual([...list.views].filter(([, v]) => v.regenerate).map(([id]) => id), ['a2']);
  const old = list.views.get('a1');
  list.renderAll();
  assert.equal(old.destroyed, true);
  assert.equal(list.views.size, 4);
});

test('message list: a streaming last reply offers no Regenerate; refreshRegenerate follows the conversation', () => {
  const { list, thread } = setup([msg('u1', 'user'), msg('a1', 'assistant', { streaming: true })]);
  list.renderAll();
  assert.deepEqual([...list.views].filter(([, v]) => v.regenerate), []);
  thread.messages[1].streaming = false;
  list.refreshRegenerate();
  assert.equal(list.views.get('a1').regenerate, true);
});

test('message list: a forced scroll goes to the end and pins; an unforced one follows only near the end', () => {
  const { list, el } = setup();
  el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 100;
  list.pinned = false;
  list.scrollToBottom();
  assert.equal(el.scrollTop, 100, 'a user who scrolled up stays');
  assert.equal(list.pinned, false);
  assert.equal(list.nearBottom(), false);
  list.scrollToBottom(true);
  assert.equal(el.scrollTop, 1000);
  assert.equal(list.pinned, true);
  assert.equal(list.nearBottom(), true);
});

test('message list: updateMessageContent starts or finishes the reply and follows the end; an unknown id does nothing', () => {
  const { list, thread, el } = setup([msg('u1', 'user'), msg('a1', 'assistant')]);
  list.renderAll();
  el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 600;
  list.updateMessageContent('a1', 'Copilot is starting…');
  list.updateMessageContent('a1', 'done', false);
  list.updateMessageContent('nope', 'x');
  assert.deepEqual(list.views.get('a1').calls, [['setStarting', 'Copilot is starting…'], ['finish', thread.messages[1]]]);
  assert.equal(el.scrollTop, 1000);
});

test('message list: renderReply, setContext and setVerbose reach the message views', () => {
  const { list } = setup([msg('u1', 'user'), msg('a1', 'assistant')]);
  list.renderAll();
  list.renderReply('a1', ['item']);
  list.setContext('u1', ['label']);
  list.setVerbose(true);
  assert.deepEqual(list.views.get('a1').calls, [['render', ['item']], ['setVerbose', true]]);
  assert.deepEqual(list.views.get('u1').calls, [['setContext', ['label']], ['setVerbose', true]]);
});

test('message list: the view\'s actions go to the deps', () => {
  const { list, calls } = setup();
  const view = list.renderMessage(msg('a1', 'assistant'));
  view.actions.insert('text');
  view.actions.edit(msg('u1', 'user'));
  view.actions.regenerate(msg('a1', 'assistant'));
  assert.deepEqual([calls.insert, calls.edit, calls.regenerate], [['text'], ['u1'], ['a1']]);
});

test('message list: attach listens to scroll; detach and destroy end the observer and the views', () => {
  const observers = [];
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class { constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = 0; observers.push(this); } observe(e) { this.observed.push(e); } disconnect() { this.disconnected++; } };
  try {
    const { list, el, calls } = setup([msg('u1', 'user'), msg('a1', 'assistant')]);
    list.attach(el);
    assert.deepEqual(calls.listen.map(([, type]) => type), ['scroll']);
    list.renderAll();
    assert.deepEqual(observers[0].observed.map((e) => e.className), ['message u1', 'message a1'], 'replies are watched too');
    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 0;
    observers[0].cb([{ target: list.views.get('u1').el }]);
    assert.equal(el.scrollTop, 1000);
    assert.deepEqual(list.views.get('u1').calls.filter((c) => c[0] === 'layoutContext').length, 1);
    const view = list.views.get('u1');
    list.detach();
    assert.equal(list.resize, null);
    assert.ok(observers[0].disconnected >= 1);
    list.destroy();
    assert.equal(view.destroyed, true);
    assert.equal(list.views.size, 0);
  } finally {
    globalThis.ResizeObserver = original;
  }
});

// A stub ResizeObserver that records observe/unobserve and lets the test fire the callback.
function withObserver(fn) {
  const observers = [];
  const original = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.observed = []; this.unobserved = []; this.disconnected = 0; observers.push(this); }
    observe(e) { this.observed.push(e); }
    unobserve(e) { this.unobserved.push(e); }
    disconnect() { this.disconnected++; }
    fire(entries) { this.cb(entries); }
  };
  try { fn(observers); } finally { globalThis.ResizeObserver = original; }
}

test('message list: a shown user message is observed; growth while pinned scrolls to the end, after a scroll up it does not', () => {
  withObserver((observers) => {
    const { list, el } = setup();
    list.attach(el);
    list.show(msg('u1', 'user'));
    const userEl = list.views.get('u1').el;
    assert.deepEqual(observers[0].observed, [userEl]);
    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 0;
    observers[0].fire([{ target: userEl }]);
    assert.equal(el.scrollTop, 1000, 'pinned: follows the growth');
    el.scrollTop = 100;
    list.pinned = false;
    observers[0].fire([{ target: userEl }]);
    assert.equal(el.scrollTop, 100, 'a user who scrolled up stays');
  });
});

test('message list: a reply is observed; its growth while pinned scrolls to the end, after a scroll up it does not', () => {
  withObserver((observers) => {
    const { list, el } = setup();
    list.attach(el);
    list.show(msg('u1', 'user'));
    list.show(msg('a1', 'assistant'));
    const replyEl = list.views.get('a1').el;
    assert.ok(observers[0].observed.includes(replyEl));
    el.scrollHeight = 1000; el.clientHeight = 400; el.scrollTop = 0;
    observers[0].fire([{ target: replyEl }]);
    assert.equal(el.scrollTop, 1000, 'an embed that loads late keeps the pinned view at the end');
    el.scrollTop = 100;
    list.pinned = false;
    observers[0].fire([{ target: replyEl }]);
    assert.equal(el.scrollTop, 100, 'a user who scrolled up is not pulled down');
  });
});

test('message list: renderAll observes the replies again after the disconnect and a later callback scrolls to the end', () => {
  withObserver((observers) => {
    const { list, el } = setup([msg('u1', 'user'), msg('a1', 'assistant')]);
    list.attach(el);
    list.renderAll();
    assert.equal(observers[0].disconnected, 1);
    assert.deepEqual(observers[0].observed.map((e) => e.className), ['message u1', 'message a1']);
    el.scrollHeight = 1500; el.clientHeight = 400; el.scrollTop = 0;
    observers[0].fire([{ target: list.views.get('a1').el }]);
    assert.equal(el.scrollTop, 1500);
  });
});

test('message list: showing a message again unobserves the old element', () => {
  withObserver((observers) => {
    const { list, el } = setup();
    list.attach(el);
    list.show(msg('a1', 'assistant'));
    const first = list.views.get('a1').el;
    list.show(msg('a1', 'assistant'));
    assert.deepEqual(observers[0].unobserved, [first]);
    assert.equal(observers[0].observed.length, 2);
  });
});

test('message list: a callback holding only a reply lays out no context; one holding a user message does, for that message only', () => {
  withObserver((observers) => {
    const { list, el } = setup();
    list.attach(el);
    list.show(msg('u1', 'user'));
    list.show(msg('u2', 'user'));
    list.show(msg('a1', 'assistant'));
    const layouts = (id) => list.views.get(id).calls.filter((c) => c[0] === 'layoutContext').length;
    observers[0].fire([{ target: list.views.get('a1').el }]);
    assert.deepEqual(['u1', 'u2', 'a1'].map(layouts), [0, 0, 0]);
    observers[0].fire([{ target: list.views.get('u2').el }]);
    assert.deepEqual(['u1', 'u2', 'a1'].map(layouts), [0, 1, 0]);
  });
});

test('message list: the list\'s own scroll to the end of a shorter conversation does not unpin it, also when an embed grows it before the scroll event (gap-cleanup-2 verify, task 2.2)', () => {
  withObserver((observers) => {
    const { list, el, thread } = setup([msg('u1', 'user'), msg('a1', 'assistant')]);
    list.attach(el);
    // A long conversation, scrolled to its end.
    el.scrollHeight = 23000; el.clientHeight = 600; el.scrollTop = 22400;
    el.dispatch('scroll');
    assert.equal(list.pinned, true);
    // Another, shorter conversation is drawn: renderAll scrolls to its end.
    thread.messages = [msg('u2', 'user'), msg('a2', 'assistant')];
    el.scrollHeight = 700;
    list.renderAll();
    assert.equal(el.scrollTop, 700);
    // A note embed grows the reply before the scroll event of that scroll arrives.
    el.scrollHeight = 1900;
    el.dispatch('scroll');
    assert.equal(list.pinned, true, 'the list\'s own scroll is not a move up');
    observers[0].fire([{ target: list.views.get('a2').el }]);
    assert.equal(el.scrollTop, 1900, 'the late growth is followed to the end');
    // A real scroll up still unpins.
    el.scrollTop = 500;
    el.dispatch('scroll');
    assert.equal(list.pinned, false);
  });
});

test('message list: scrollTo brings a shown message\'s element to the top and ignores a missing id (change-sets 3.3)', () => {
  const { list } = setup();
  list.show(msg('u1', 'user'));
  const calls = [];
  list.views.get('u1').el.scrollIntoView = (options) => calls.push(options);
  list.scrollTo('u1');
  list.scrollTo('gone');
  assert.deepEqual(calls, [{ block: 'start' }]);
});
