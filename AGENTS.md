# AGENTS.md

Guidance for AI coding agents (GitHub Copilot, Claude Code, Codex, …) working in this repository. Keep this file short: it is loaded on every task. Rules for one area live in scoped files (see Scoped rules). Architecture details live in `docs/architecture.md` (overview) and `docs/architecture/` (one file per capability or shared area).

## Project

Kinetic (plugin id `kinetic`) is an Obsidian desktop plugin that runs GitHub Copilot inside the vault. It talks to a locally installed Copilot CLI through `@microsoft/copilot-sdk` (v2; formerly `@github/copilot-sdk`). Desktop only; must work on Windows, macOS and Linux.

## Where things are

| Document | Answers |
|---|---|
| `docs/architecture.md` | How the code is built today: layers, ports, `main.ts`, and an index of the files below |
| `docs/architecture/<area>.md` | The details of one area. Read only the files of the areas the change touches |
| `docs/adr/` | Why: decisions that span capabilities or constrain future changes |
| `openspec/specs/` | What the plugin does, one spec per capability |
| `openspec/config.yaml` | Rules for OpenSpec artifacts |

The product spec (goals, capabilities, build order) and the known-gaps register live outside this repo, in the maintainer's planning folder, and are updated there after each merge. A change does not edit them: it lists the known gaps it fixes, partly fixes or finds in its proposal and `tasks.md`.

## Commands

```bash
npm install              # Install dependencies
npm test                 # node --test "tests/*.test.cjs" (CI: Linux, Windows, macOS)
npm run lint             # ESLint: ADR 0011 dependency rules (errors) + recommended rules (runs in CI)
npm run typecheck        # tsc --noEmit (runs in CI)
npm run test:integration # Opt-in tests against the installed Copilot CLI (needs copilot login; not in CI)
npm run build            # Build + copy to the local dev vault (needs copy-to-obsidian.sh)
npm run build:release    # Production build only (used by CI)
npm run dev              # Watch mode with auto-copy to the vault
```

Local setup: copy `copy-to-obsidian.sh.sample` to `copy-to-obsidian.sh` and set the vault path. Use a dedicated dev vault.

## Scoped rules

Rules for one area live in `.github/instructions/<name>.instructions.md`. Copilot loads a file when it works on a matching path (`applyTo`), Claude Code through the links in `.claude/rules/` (`paths`). Other agents, and any agent that plans a change before it opens the code: read the files of the areas the change touches.

| File | Read it for |
|---|---|
| `build` | `build.js`, `build-patches/`, `package.json`: SDK patches, externals, pinned packages |
| `copilot-runtime` | the SDK adapter, runtime, turns, sessions, context budget, integration tests |
| `vault-tools` | tool permissions, vault tools, reading, writing and moving notes |
| `agent-config` | the Kinetic folder, agent notes, skill notes, the agent picker |
| `latent` | the Latent adapter, semantic search, `vendor/` |
| `chat-ui` | anything in `src/ui/`, chat text and Markdown, slash commands, `styles.css` |
| `settings-and-storage` | settings, the settings tab, migrations, stored conversations |
| `tests` | `tests/`, `tests-integration/` |
| `docs/cli-sdk-update-checklist.md` | an update of the Copilot SDK, the Copilot CLI, Obsidian or Latent |

A new pitfall goes into the file of its area, and into this file only if every task needs it. A check to repeat after an update goes into the checklist. Keep `applyTo` and `paths` the same; a new file needs a link in `.claude/rules/` and a row here.

## Pitfalls for every task

- **Architecture lint:** `eslint.config.mjs` has one rule block per folder (`src/core/`, `src/adapters/`, `src/ui/`). A new top-level folder under `src/` gets no rules until you add a block for it, and a case in `tests/architecture-rules.test.cjs`. A guard block reports any `.ts` file directly in `src/` except `main.ts`, and no folder may import `main.ts`.
- **Logging:** log through `logger.forSource('<capability>')` ([ADR 0015](docs/adr/0015-one-logger-with-named-sources.md)), never `console.*` in `src/` (`npm run lint` enforces `no-console`). Log where errors are translated, and pass errors and objects as details so redaction sees their keys.

## Manual checks in Obsidian

Agents run manual checks themselves. The human only confirms what cannot be checked this way, such as taste and feel.

**UI checks (preferred): click, look, screenshot.** A separate dev Obsidian instance and the Playwright MCP server `obsidian-ui` let the agent use the UI like a user ([docs/ui-checks.md](docs/ui-checks.md) for setup and risks).

- **Loop:** `npm run dev:obsidian -- status` (if not running: `-- start`; if the dev vault is open in the normal Obsidian, ask the human to close it) → `npm run build` → `npm run dev:obsidian -- reload` → `browser_snapshot` → click through the change (`browser_click`, `browser_type`, `browser_press_key`) → `browser_take_screenshot` with `filename: ".ui-checks/<change>-<step>.png"` at each state that matters, and look at it → `browser_console_messages` for errors.
- **A click times out** ("waiting for element to be visible, enabled and stable"): the window is hidden or minimized; run `npm run dev:obsidian -- show` and retry.
- **Reload** only with `dev:obsidian -- reload`. Never disable and enable the plugin to reload it; that once crashed Obsidian.
- **Don't** navigate, open new tabs or close the window with the MCP tools. `browser_evaluate` follows the `eval` rule below.
- The Obsidian CLI talks to the normal Obsidian, not to the dev instance. While the dev instance runs, use the loop above, not `obsidian eval` or `obsidian plugin:reload`.
- `npm run dev:obsidian -- stop` when the checks are done.

**Without the dev instance:** the official Obsidian CLI (`obsidian`, Obsidian 1.12+, enabled in Settings → General → Command line interface) against the running dev vault. It covers state, logs and the DOM; its screenshots can be stale.

- **Dev vault only.** The dev vault is the one `copy-to-obsidian.sh` copies into. Before any check, confirm the open vault is the dev vault (e.g. `obsidian eval code="app.vault.getName()"`); if it is not, stop and ask. Never run checks against another vault.
- **Loop:** `npm run build` → `obsidian plugin:reload id=kinetic` → act (`obsidian eval code="…"`, commands) → verify (`obsidian dev:errors`, `obsidian dev:console level=error`, `obsidian dev:screenshot path=…`, DOM queries through `eval`).
- **`eval` runs arbitrary code inside Obsidian.** Use it to drive the plugin's UI and read state; never to change settings, delete files or touch files outside the dev vault.
- **Behaviour of the Copilot CLI itself** (e.g. which tools ask for permission) is checked with the opt-in integration tests (`npm run test:integration`, needs the installed CLI and `copilot login`), not through Obsidian.
- Record what was checked and how in the change's `tasks.md`, so the check can be repeated.

## Workflow (OpenSpec)

- Plan and build changes with OpenSpec; use the skills (`openspec-propose`, `openspec-apply-change`, `openspec-verify-change`, `openspec-archive-change`, `openspec-explore`) rather than editing specs ad hoc.
- Specs live in `openspec/specs/<capability>/spec.md`, named exactly as in the product spec.
- Before archiving a change, run the verify workflow (`openspec-verify-change`), and again after every fix. Archive only when it reports no critical issues and every warning is fixed or accepted by the human.
- Agents fix critical issues and warnings themselves (code and tests, or the artifacts via `openspec-update-change` when the spec or design was wrong). Only the human accepts a warning without a fix; record it with its reason in `tasks.md`.
- A decision in a change's `design.md` that affects more than one capability or constrains future changes becomes an ADR in `docs/adr/`; `design.md` links to it.
- Place code per the target architecture (`docs/architecture.md`, ADR 0011): `src/core/` imports nothing from Obsidian, the SDK, CodeMirror or Node; outside systems live in `src/adapters/`; Obsidian UI in `src/ui/`; `main.ts` wires them. `npm run lint` enforces these rules (`eslint.config.mjs`). Move existing code into this structure when a change touches it.
- When a change alters structure, update the area's file in `docs/architecture/` in the same change, and `docs/architecture.md` when layers, ports or `main.ts` change. One sentence or bullet per line.
- Before refactoring code that baseline requirements cover, add tests for the requirements it touches against the current code, then move the code.

## Releases

CI (`.github/workflows/ci.yml`) checks every pull request: version checks, lint, type check, build, dependency review and the tests on Linux, Windows and macOS (keep tests free of OS-specific paths and line endings). `CI / result` sums them up and must be green before a merge. Node comes from `.nvmrc`.

Pull requests that bump `@microsoft/copilot-sdk` or `obsidian` also get a risk comment from Claude (`.github/workflows/bump-review.yml`). It is advice: act on it, but it does not replace the integration tests.

BRAT pre-releases first (`x.y.z-beta.N`), community plugin list later. **Every release-worthy PR bumps the version semantically** (pre-1.0: a feature raises the minor, a fix the patch) in `package.json`, `package-lock.json`, `manifest.json` and `versions.json`, on its own branch, as the last commit before the PR, and reports the new version; the change's ARCHIVE does it, not APPLY or VERIFY. A BRAT beta (`x.y.z-beta.N`, the next stable version plus `-beta.N`) is cut from the branch **before** the bump with the Release workflow; a fix found after the bump reverts the bump, is fixed, gets the next beta and is bumped again. `main` only ever carries a stable version (`0.0.0` until the first one); a beta's version lives only in the released `manifest.json`. Merging a bump into `main` creates a draft release that the maintainer publishes. Release-worthy means it changes what ships (the built `main.js`, `styles.css`, `manifest.json`) or a production dependency; tests, CI, docs, specs and dev dependencies alone get no bump and no beta. What counts, how to cut a beta, hotfixes and the repository settings: `docs/ci-and-releases.md`.
