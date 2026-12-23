# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Auto Effort is a plugin for two hosts, Claude Code and Conocidex. A small judge model reads each opening prompt and picks the turn's reasoning effort. `README.md` documents user-facing behavior, settings and limits; update it when they change.

## Commands

There is no build step, package.json or dependency install.

```sh
claude plugin test .                      # Claude Code mod: hooks/*.test.ts and acceptance/
claude plugin validate .                  # Claude Code manifest only
node hooks/conocidex/submit.test.mjs      # Conocidex hook (Node 22.18+ in 22.x, or 24.2+)
```

The two test commands cover different hosts, and neither runs the other's tests. Run both after changing `hooks/judge.ts`.

To run one Conocidex test:

```sh
node --test-name-pattern='bounds' hooks/conocidex/submit.test.mjs
```

`claude plugin test` accepts only a plugin root and has no filter. To run one test file, copy the plugin and delete the other tests from the copy:

```sh
dir=$(mktemp -d) && cp -r .claude-plugin plugin.json hooks acceptance types "$dir" &&
  find "$dir" -name '*.test.ts' ! -name 'toggle-command.test.ts' -delete &&
  claude plugin test "$dir"
```

`evals/judge-eval.mjs` makes paid model calls (up to 18 per run). Get the user's approval and a per-call budget first, then follow `evals/README.md`. Run it when the rubric in `hooks/judge.ts` changes; the test suites use fake judges and can't measure rubric quality.

## Architecture

Each host has its own manifest and entry point:

| | Claude Code | Conocidex |
| --- | --- | --- |
| Manifest | `.claude-plugin/plugin.json` | `plugin.json` (`extensions["com.openai"].hooks`) |
| Hook config | `hooks/hooks.json` | `hooks/conocidex/hooks.json` |
| Entry point | `hooks/register.tsx`, an in-process mod | `submit.sh`, which runs `submit.mjs` as a new process per prompt |
| Judge call | `$.model.complete`, on the user's session | OpenAI Responses API, with `AUTO_EFFORT_OPENAI_API_KEY` |
| Settings | `userConfig` in the manifest | `AUTO_EFFORT_*` environment variables |

Keep the `version` in both manifests equal. `claude plugin validate` checks neither the root `plugin.json` nor version parity, so check those yourself.

`hooks/judge.ts` is the shared core: rubric, reply parsing, clamping, and the token and time limits for the judge call. The host supplies the model call as a `CompleteFn`. Node loads this file directly through type stripping for Conocidex and the evals. Keep it to erasable TypeScript syntax, with no runtime import of `claude-code` and no extensionless runtime imports.

### Claude Code flow

`register.tsx` connects three events through the in-memory `chosen` variable:

1. `prompt.submit` judges the prompt and sets `chosen`. Only non-command prompts a person submits outside a running turn qualify, and only while the mod is on.
2. `turn.step` replaces the effort on main-loop requests. It leaves subagent steps and steps without an effort setting alone.
3. `turn.complete` clears `chosen` for the main loop. A subagent's completion must not clear it.

The band reads separate engine-held atoms (last effort, cache figures, clock), which survive a mod reload; `chosen` does not. Their types are declared in `types/index.d.ts`. The last-effort atom changes only on a successful judgment, so the band can show a level the current turn isn't using. The on/off flag lives in `$.store` and persists across sessions.

### Failure behavior

A failed, slow or invalid judgment never blocks a prompt on either host; the turn runs at the session's effort. Conocidex has one deliberate exception, for startup: `submit.sh` blocks the prompt with an install or reinstall message when Node is missing or incompatible, or when `submit.mjs` can't load. Runtime errors inside `submit.mjs` are swallowed so prompts and credentials stay out of hook logs.

Conocidex reports the levels the active model supports. `submit.mjs` narrows the range to those and skips the model call when fewer than two remain.

### Tests

`hooks/band.test.ts` and `hooks/judge.test.ts` cover pure helpers; `hooks/compact-press.test.ts` uses the acceptance kit to check that pressing Compact returns at once. `acceptance/` drives the whole mod through `claude-code/testing`, and `acceptance/kit.ts` holds the stand-ins for the engine (judge, store, clock, turn loop). Acceptance tests observe only what reaches the engine; keep mod behavior out of the kit.
