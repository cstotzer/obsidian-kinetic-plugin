// A ChatViewHost (src/ui/chat/chat-view-host.ts) for tests that build a chat view
// without a plugin. `fakeChatHost(values)` takes the backing values under the names
// the plugin's members had before the host existed (runtime, logger, activeNote,
// canReadNote, safeMarkdown, notePaths (the vault's note paths, for the name index), availableModels, vaultTools, customAgents, skills, instructionNotes, previewInstructionNotes, conversations, chatData, settingsStore,
// messagesRemoved, refreshChatTitles, deleteConversation, conversationShownElsewhere,
// reportConversationSaveFailure). Every function reads `host.values` per call, so a
// test changes what the view sees with `chat.host.values.X = v`, as it changed
// `chat.plugin.X = v` before.
const { recordingLogger } = require('./recording-log.cjs');
const { storeWith } = require('./settings-store.cjs');
const { loadSource } = require('./load-source.cjs');

const { NoteNameIndex } = loadSource('core/notes/note-identity.ts');
const { NotePicker } = loadSource('core/notes/note-picker.ts');

/** An `InstructionChanges` the test drives: `markers` per thread, `changed(thread)` notifies a thread's listeners, `batch()` the batch ones. */
function fakeInstructionChanges() {
  const markers = new Map();
  const listeners = new Set();
  const batchListeners = new Set();
  return {
    markers,
    begin() {},
    end() {},
    changesOf: (threadId) => markers.get(threadId) ?? new Map(),
    onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    onBatch: (listener) => { batchListeners.add(listener); return () => batchListeners.delete(listener); },
    changed(threadId, map) { markers.set(threadId, map); for (const l of [...listeners]) l(threadId); },
    batch() { for (const l of [...batchListeners]) l(); },
    dispose() {},
  };
}

function fakeChatHost(values = {}) {
  const sharedChanges = fakeInstructionChanges();
  const backing = {
    runtime: null,
    logger: null,
    activeNote: null,
    canReadNote: () => true,
    noteInScope: () => true,
    notePaths: [],
    availableModels: [],
    vaultTools: null,
    instructionNotes: async () => ({ text: null, notes: [], used: 0 }),
    previewInstructionNotes: async () => ({ text: null, notes: [], used: 0 }),
    instructionChanges: () => sharedChanges,
    customAgents: null,
    skills: null,
    conversations: {},
    chatData: { threads: [], currentThreadId: null, autoIncludeContext: false },
    settingsStore: null,
    messagesRemoved: () => {},
    refreshChatTitles: () => {},
    deleteConversation: async () => true,
    conversationShownElsewhere: () => false,
    reportConversationSaveFailure: () => {},
    ...values,
  };
  // Lazy defaults: built on first use, so a test that passes its own never pays for them.
  const logger = () => (backing.logger ??= recordingLogger().logger);
  const noteNames = () => (backing.noteNames ??= new NoteNameIndex(() => backing.notePaths, logger().forSource('chat-session')));
  // Lazy: a picker over the host's note paths, every note in scope (`values.notePicker` replaces it).
  const notePicker = () => (backing.notePicker ??= new NotePicker({
    notes: () => noteNames().notes(),
    inScope: (path) => backing.noteInScope(path),
    identity: (path, subpath) => noteNames().identity(path, subpath),
    pathsIgnoringCase: (path) => noteNames().pathsIgnoringCase(path),
    resolveLink: () => null,
    headingsOf: () => [],
    prepareFuzzy: (query) => (text) => (text.toLowerCase().includes(query.toLowerCase()) ? { score: 0, matches: [] } : null),
    log: logger().forSource('chat-session'),
  }));
  const settings = () => (backing.settingsStore ??= storeWith({}));
  return {
    values: backing,
    chatData: () => backing.chatData,
    conversations: () => backing.conversations,
    runtime: () => backing.runtime,
    activeNote: () => backing.activeNote,
    models: () => backing.availableModels ?? [],
    vaultTools: () => backing.vaultTools,
    instructionSets: async (request) => ({ selected: await backing.instructionNotes(request), agents: {} }),
    previewInstructionNotes: (agent) => backing.previewInstructionNotes(agent),
    instructionChanges: () => backing.instructionChanges(),
    customAgents: () => backing.customAgents,
    skills: () => backing.skills,
    // The guard the chat renders through (safe-reply-rendering): by default it puts the text in the element; `values.safeMarkdown` replaces it.
    safeMarkdown: () => (backing.safeMarkdown ??= { render: async ({ markdown, el }) => { el.setText(markdown); } }),
    log: (source) => logger().forSource(source),
    chatSession: () => settings().get('chatSession'),
    onVaultToolsChange: (listener) => settings().subscribe('vaultTools', () => listener()),
    canReadNote: (path) => backing.canReadNote(path),
    noteInScope: (path) => backing.noteInScope(path),
    noteNames: () => noteNames(),
    notePicker: () => notePicker(),
    deleteConversation: (id) => backing.deleteConversation(id),
    conversationShownElsewhere: (id, view) => backing.conversationShownElsewhere(id, view),
    messagesRemoved: (id, options) => backing.messagesRemoved(id, options),
    refreshChatTitles: () => backing.refreshChatTitles(),
    reportConversationSaveFailure: () => backing.reportConversationSaveFailure(),
  };
}

module.exports = { fakeChatHost };
