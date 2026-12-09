// A real SettingsStore with the plugin's sections on in-memory data, for tests
// that need a plugin or chat view with settings but not a data file.
const { loadSource } = require('./load-source.cjs');

const { SettingsStore } = loadSource('core/settings/store.ts');
const sections = {
  runtime: loadSource('core/runtime/settings.ts').runtimeSection,
  chatSession: loadSource('core/chat-session/settings.ts').chatSessionSection,
  kineticFolder: loadSource('core/kinetic-folder/settings.ts').kineticFolderSection,
  vaultTools: loadSource('core/vault-tools/settings.ts').vaultToolsSection,
  actions: loadSource('core/actions/settings.ts').actionsSection,
  chat: loadSource('core/chat/settings.ts').chatSection,
  diagnostics: loadSource('core/diagnostics/settings.ts').diagnosticsSection,
};

/** Storage that keeps the data in memory; `writes` counts saves. */
function memoryStorage(initial = null) {
  const storage = {
    data: structuredClone(initial),
    writes: 0,
    async load() { return structuredClone(storage.data); },
    async save(data) { storage.data = structuredClone(data); storage.writes++; },
  };
  return storage;
}

/** A store loaded from `data` (the saved data, as in data.json). */
function storeWith(data = null) {
  const storage = memoryStorage(data);
  return new SettingsStore(storage, sections, { data: structuredClone(data) });
}

module.exports = { storeWith, memoryStorage, sections };
