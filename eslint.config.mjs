// ESLint flat config. Two jobs:
// 1. Enforce the ADR 0011 dependency rules (docs/architecture.md, Dependency
//    rules) as errors, one block per folder. A new top-level folder under src/
//    needs its own block here.
// 2. General rules: the recommended sets of @eslint/js and typescript-eslint
//    (not type-checked). Today's code passes them unchanged.
import { builtinModules } from 'node:module';
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import folderBoundaries from './eslint-rules/folder-boundaries.mjs';

const architecture = { rules: { 'folder-boundaries': folderBoundaries } };

const SDK = '@microsoft/copilot-sdk';
const sdkBan = {
  paths: [{ name: SDK, message: 'Only src/adapters/sdk/ may use the Copilot SDK (ADR 0011).' }],
  patterns: [{ group: [`${SDK}/*`], message: 'Only src/adapters/sdk/ may use the Copilot SDK (ADR 0011).' }],
};

// Sink libraries stay inside their adapter (ADR 0015).
const sinkLibraryBan = {
  name: 'rotating-file-stream',
  message: 'Only src/adapters/node/ may use rotating-file-stream; core and UI use the LogSink port (ADR 0015).',
};

// Latent's API package stays inside its adapter (ADR 0048).
const LATENT = 'obsidian-latent';
const latentBan = (message) => ({
  paths: [{ name: LATENT, message }],
  patterns: [{ group: [`${LATENT}/*`], message }],
});
const latentCore = latentBan('Only src/adapters/latent/ may use obsidian-latent; define a port in src/core/ (ADR 0048).');
const latentUi = latentBan('Only src/adapters/latent/ may use obsidian-latent; use the SemanticIndex port (ADR 0048).');
const latentAdapters = latentBan('Only the Latent adapter, src/adapters/latent/, may use obsidian-latent (ADR 0048).');

// Bare names of every Node built-in (fs, fs/promises, path, child_process, os, …).
const nodeBuiltins = builtinModules.filter((name) => !name.startsWith('node:') && !name.startsWith('_'));
const coreMessage = 'src/core/ must not depend on outside systems, not even for types (ADR 0011). Define a port instead.';

export default defineConfig(
  {
    ignores: [
      'dist/',
      'main.js',
      'node_modules/',
      'build.js',
      'watch-and-copy.js',
      'tests-integration/',
      'tests/fixtures/',
    ],
  },

  // --- General rules -------------------------------------------------------
  {
    files: ['src/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    // Log through the core logger (ADR 0015), never console.* directly.
    rules: { 'no-console': 'error' },
  },
  {
    // The logger's developer-console sink is the one place that writes to console.
    files: ['src/core/diagnostics/console-sink.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['tests/**/*.cjs'],
    extends: [js.configs.recommended],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
  },
  {
    files: ['eslint.config.mjs', 'eslint-rules/**/*.mjs', 'scripts/**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { sourceType: 'module', globals: globals.node },
  },

  // --- Architecture rules (ADR 0011) ---------------------------------------
  {
    files: ['src/core/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'obsidian', message: coreMessage },
            { name: SDK, message: coreMessage },
            sinkLibraryBan,
            ...latentCore.paths,
            ...nodeBuiltins.map((name) => ({ name, message: coreMessage })),
          ],
          patterns: [{ group: [`${SDK}/*`, '@codemirror/*', 'node:*'], message: coreMessage }, ...latentCore.patterns],
        },
      ],
      // Not covered by no-restricted-imports: import('obsidian').App types,
      // dynamic import() and require(). Core has no use for any of them.
      'no-restricted-syntax': [
        'error',
        { selector: 'TSImportType', message: `Use a static import in src/core/. ${coreMessage}` },
        { selector: 'ImportExpression', message: `No dynamic import() in src/core/. ${coreMessage}` },
        { selector: "CallExpression[callee.name='require']", message: `No require() in src/core/. ${coreMessage}` },
      ],
    },
  },
  {
    files: ['src/adapters/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
    },
  },
  {
    files: ['src/adapters/**/*.ts'],
    ignores: ['src/adapters/latent/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', latentAdapters],
    },
  },
  {
    files: ['src/ui/**/*.ts'],
    plugins: { architecture },
    rules: {
      'architecture/folder-boundaries': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { paths: [...sdkBan.paths, sinkLibraryBan, ...latentUi.paths], patterns: [...sdkBan.patterns, ...latentUi.patterns] },
      ],
    },
  },
  // The chat's Markdown goes to Obsidian's renderer only through the guard (ADR 0051). The base rule, not the
  // TypeScript one: the ui block above sets that one's options, and a second block would replace them.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/ui/chat/safe-render.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'obsidian',
              importNames: ['MarkdownRenderer'],
              message: 'Render chat text only through SafeMarkdown (src/ui/chat/safe-render.ts, ADR 0051); only that module imports MarkdownRenderer.',
            },
          ],
        },
      ],
    },
  },
  // src/main.ts (the composition root) is unrestricted. It is the only .ts file
  // that may sit directly in src/; the folder-boundaries rule also keeps every
  // other folder from importing it.
  {
    files: ['src/*.ts'],
    ignores: ['src/main.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Program',
          message: 'Only src/main.ts may sit directly in src/. Put this file in src/core/ (no outside systems), src/adapters/<system>/ or src/ui/ (ADR 0011).',
        },
      ],
    },
  },
);
