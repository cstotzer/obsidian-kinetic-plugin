// A fake CopilotSession (the core port) for tests of runTurn, the session
// manager and the chat view. `emit(type, data, extra)` takes an SDK-shaped
// event and delivers it through the real adapter mapping (mapSessionEvent),
// as SdkSession does: an unmapped type arrives as `activity`. `emitEvent(e)`
// delivers a core TurnEvent as it is.

const { loadSource } = require('./load-source.cjs');

const { mapSessionEvent } = loadSource('adapters/sdk/session.ts');

let nextId = 0;

function fakeSession({ sendError, todos, id, rewind, reload } = {}) {
  const handlers = new Set();
  const session = {
    id: id ?? `fake-session-${++nextId}`,
    sent: [],
    aborts: 0,
    disconnected: false,
    todoReads: 0,
    /** reloadSkills calls (vault-skills); `reload` (an option) gives what each one resolves or rejects with. */
    reloads: 0,
    /** answerPermission calls as [requestId, answer]; denyOpenPermissions reasons, in order. */
    permissionAnswers: [],
    deniedOpen: [],
    /** rewindTo calls (message-edit): the event ids, in order. */
    rewinds: [],
    /** What rewindTo answers: a RewindAnswer, an Error to reject with, or a function of the event id. Default: success. */
    rewindAnswer: rewind ?? { outcome: 'success', eventsRemoved: 2 },
    /** abort, disconnect, deny and answer calls in the order they happened: 'abort', 'disconnect', 'deny:<reason>', 'answer:<requestId>'. */
    calls: [],
    on(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    async send(options) {
      session.sent.push(options.prompt);
      if (sendError) throw sendError;
      return 'message-id';
    },
    async abort() {
      session.aborts++;
      session.calls.push('abort');
    },
    async disconnect() {
      session.disconnected = true;
      session.calls.push('disconnect');
    },
    answerPermission(requestId, answer) {
      session.permissionAnswers.push([requestId, answer]);
      session.calls.push(`answer:${requestId}`);
    },
    denyOpenPermissions(reason) {
      session.deniedOpen.push(reason);
      session.calls.push(`deny:${reason}`);
    },
    async rewindTo(eventId) {
      session.rewinds.push(eventId);
      session.calls.push(`rewind:${eventId}`);
      const answer = typeof session.rewindAnswer === 'function' ? session.rewindAnswer(eventId) : session.rewindAnswer;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    async reloadSkills() {
      session.reloads++;
      session.calls.push('reload');
      if (reload) await reload(session);
    },
    async readTodos() {
      session.todoReads++;
      if (typeof todos === 'function') return todos();
      return todos ?? [];
    },
    emit(type, data = {}, extra = {}) {
      const event = mapSessionEvent({ type, data, ...extra }, () => 0) ?? { type: 'activity', at: 0 };
      for (const handler of [...handlers]) handler(event);
    },
    emitEvent(event) {
      for (const handler of [...handlers]) handler({ at: 0, ...event });
    },
    get subscriberCount() {
      return handlers.size;
    },
  };
  return session;
}

module.exports = { fakeSession, mapSessionEvent };
