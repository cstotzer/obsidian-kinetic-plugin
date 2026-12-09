// A VaultToolContext (src/core/vault-tools/context.ts) on the fake vault, with
// a recording `vault-tools` log, live settings and a manual clock. `enabled`
// is "Agents can change notes" (`vaultWriteToolsEnabled`).
const { recordingLogger } = require('./recording-log.cjs');
const { fakeVault } = require('./fake-vault.cjs');

function vaultToolContext({ vault = fakeVault(), enabled = true, folders = [], writable = [], now = 0, kinetic = 'Kinetic' } = {}) {
  const { logger, entries } = recordingLogger();
  const settings = { vaultWriteToolsEnabled: enabled, vaultToolsFolders: folders, vaultWritableFolders: writable };
  const clock = { now };
  const settingsKinetic = { value: kinetic };
  const ctx = {
    port: vault,
    log: logger.forSource('vault-tools'),
    settings: () => settings,
    kineticFolder: () => settingsKinetic.value,
    now: () => clock.now,
    yields: 0,
    yieldNow: async () => { ctx.yields++; },
  };
  return { ctx, vault, settings, kinetic: settingsKinetic, clock, entries, logText: () => entries.map((e) => e.text).join('\n') };
}

module.exports = { vaultToolContext };
