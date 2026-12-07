// The build.js source patches against the pinned SDK (runtime-connection
// "Windows command shims can be used as the CLI"): each patch matches its file,
// and the .cmd/.bat patch routes the shim through cmd.exe.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SOURCE_PATCHES } = require('../build.js');

const ROOT = path.join(__dirname, '..');
const sdkClient = fs.readFileSync(path.join(ROOT, 'node_modules/@microsoft/copilot-sdk/dist/client.js'), 'utf8');

const shimPatch = SOURCE_PATCHES.find((p) => p.name === 'sdk: spawn Windows .cmd/.bat shims via cmd.exe');

function matches(contents, find) {
  return typeof find === 'string' ? contents.split(find).length - 1 : (contents.match(find) || []).length;
}

test('every SDK client patch matches the pinned SDK exactly once', () => {
  for (const patch of SOURCE_PATCHES.filter((p) => p.file.test('node_modules/@microsoft/copilot-sdk/dist/client.js'))) {
    assert.equal(matches(sdkClient, patch.find), 1, patch.name);
  }
});

test('the shim patch starts .cmd and .bat files as cmd.exe /d /e:on /v:off /s /c "<line>" with verbatim arguments, and leaves other paths alone', () => {
  assert.ok(shimPatch, 'the shim patch exists');
  const patched = sdkClient.split(shimPatch.find).join(shimPatch.replace);
  assert.match(patched, /_isWinCmd = process\.platform === "win32" && \/\[\.\]\(cmd\|bat\)\$\/i\.test\(this\.resolvedCliPath\)/);
  assert.match(patched, /_spawnCmd = _isWinCmd \? \(process\.env\.ComSpec \|\| "C:\\\\Windows\\\\System32\\\\cmd\.exe"\) : this\.resolvedCliPath/);
  assert.match(patched, /_spawnArgs = _isWinCmd \? \["\/d", "\/e:on", "\/v:off", "\/s", "\/c", _quoteCmdLine\(this\.resolvedCliPath, args\)\] : args/);
  assert.equal(matches(patched, 'this.cliProcess = spawn(_spawnCmd, _spawnArgs, { windowsVerbatimArguments: _isWinCmd,'), 1);
});

test('the injected quoting function behaves like build-patches/windows-cmd-line.cjs', () => {
  const { quoteCmdLine } = require('../build-patches/windows-cmd-line.cjs');
  const patched = sdkClient.split(shimPatch.find).join(shimPatch.replace);
  const line = patched.split('\n').find((l) => l.includes('const _quoteCmdLine = '));
  assert.ok(line, 'the function is injected');
  const start = patched.indexOf('const _quoteCmdLine = ');
  const end = patched.indexOf('const _spawnCmd', start);
  const injected = new Function(`${patched.slice(start, end)}; return _quoteCmdLine;`)();
  for (const [file, args] of [
    ['C:\\Program Files (x86)\\npm\\copilot.cmd', ['--headless', '--log-dir', 'C:\\probe\\log dir\\']],
    ['C:\\100%\\c.bat', ['say "hi"', 'a\\"b', '&|<>^!']],
  ]) {
    assert.equal(injected(file, args), quoteCmdLine(file, args));
  }
  assert.throws(() => injected('c.cmd', ['a\nb']), /line breaks/);
});

// The SDK adapter reads the spawned child from the SDK's private field
// cliProcess for its pid and exit log lines (runtime-manager task 7.8). Like a
// build patch, this fails when an SDK update renames or drops the field.
test('the SDK keeps the spawned CLI child in CopilotClient.cliProcess', () => {
  const { CLI_PROCESS_FIELD } = require('./helpers/load-source.cjs').loadSource('adapters/sdk/copilot-runtime.ts');
  assert.equal(CLI_PROCESS_FIELD, 'cliProcess');
  for (const file of ['dist/client.js', 'dist/cjs/client.js']) {
    const text = fs.readFileSync(path.join(ROOT, 'node_modules/@microsoft/copilot-sdk', file), 'utf8');
    assert.match(text, /^\s*cliProcess = null;$/m, `${file}: the field is declared`);
    assert.equal(matches(text, /this\.cliProcess = (?:spawn|\(0, [\w.]+\.spawn\))\(/g), 2, `${file}: both spawn paths assign it`);
  }
  const sdk = require('@microsoft/copilot-sdk');
  const client = new sdk.CopilotClient({
    mode: 'coding-agent',
    runtime: sdk.RuntimeConnection.forSpawnedStdio({ path: '/nonexistent/copilot', env: {}, workingDirectory: ROOT }),
  });
  assert.ok(CLI_PROCESS_FIELD in client, 'a client instance has the field');
  assert.equal(client[CLI_PROCESS_FIELD], null, 'null before start');
});

// runtime-health-checks: the SDK's minimum CLI version as a build-time constant (Decision 5).
test('build.js reads COPILOT_CLI_VERSION from the pinned SDK, and throws when it is missing', () => {
  const { sdkCliVersion } = require('../build.js');
  assert.equal(sdkCliVersion(), '1.0.119');
  assert.throws(() => sdkCliVersion('const SOMETHING_ELSE = 1;'), /COPILOT_CLI_VERSION/);
});

test('the patch plugin picks up the patched files with Windows and POSIX paths', () => {
  const { buildOptions } = require('../build.js');
  let filter;
  buildOptions(false).plugins[0].setup({ onStart() {}, onEnd() {}, onLoad: (options) => { filter = options.filter; } });
  for (const file of ['@microsoft/copilot-sdk/dist/client.js', 'vscode-jsonrpc/lib/node/main.js']) {
    const posix = `/repo/node_modules/${file}`;
    assert.match(posix, filter);
    assert.match(`D:${posix.replace(/\//g, '\\')}`, filter);
  }
});
