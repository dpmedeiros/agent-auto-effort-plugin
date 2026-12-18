# Auto Effort

Auto Effort is a Claude Code mod that picks the reasoning effort for each prompt. A small model reads your prompt and chooses `low`, `medium`, `high` or `xhigh`. The mod applies that level to the turn's requests. A band above the prompt shows the level in force, a countdown for the prompt cache, and a Compact button.

It works only in Claude Code. It uses the mod API, so Codex cannot load it.

## Install

Add the marketplace once, then install the mod:

```sh
claude plugin marketplace add dpmedeiros/agent-plugin-marketplace
claude plugin install auto-effort@agent-plugin-marketplace
```

Run `/reload-plugins` or restart Claude Code. The band appears above the prompt.

## What it does

- **Judge.** Before each prompt you type, the mod asks a small model (`haiku` by default) to rate the prompt with a four-level rubric. It sends only the first 2,000 characters of the prompt and a short rubric. It never sends the conversation.
- **Apply.** Every request of that turn in the main conversation uses the chosen level. Subagent requests, and models that take no effort setting, are left alone. The limits that Claude Code itself sets (an organization cap, `maxEffortLevel`, `CLAUDE_CODE_EFFORT_LEVEL`) still apply.
- **Fail open.** If the judge fails, times out (5 seconds) or answers something other than one level, the turn runs at your session's own effort. The prompt always goes through unchanged.
- **Band.** `effort high · cache 3:42` shows the last level the judge chose and the time left on the prompt cache. `Compact` runs `/compact`. While a turn is running the button explains that it must wait.

The judge runs only for prompts you type or send from a Remote Control client. It skips slash commands, background notifications, scheduled prompts, other sessions' messages and prompts typed while a turn is running.

## Commands and settings

- `/auto-effort on`, `/auto-effort off` and `/auto-effort status` switch the mod and show its state. The choice persists across sessions. When the mod is off it makes no judge calls and draws no band.
- Settings in the plugin's config menu: `minEffort` (default `low`), `maxEffort` (default `high`) and `judgeModel` (default `haiku`). `xhigh` is chosen only when you raise `maxEffort`.

## What leaves your machine

The text of each judged prompt (up to 2,000 characters) goes to the judge model through your own Claude session and credentials. Nothing goes to any other service. The calls are billed to your session and count in its cost.

## Known limits

- **Cost is unmeasured.** Each judged prompt adds one small model call and a short delay before the turn starts. This repository makes no claim that the mod saves money. Measure it on your own work.
- **Cache effect of a changed level: checked once, no miss seen.** In one live session on Claude Sonnet 5.5, with about 120,000 tokens of context and a one-hour cache, the level went from `low` to `high` and back to `low` on consecutive prompts. Each request read the whole earlier conversation from the cache and wrote only its new tokens, and the engine listed no cache-miss cause. That is one session, one model and one change in each direction. Claude Code's mod documentation says a model that takes effort per message leaves the cached prefix alone and that other models pay a cache write for a different level, so check your own model before you rely on this.
- **Queued prompts** typed while a turn runs are not judged and run at your session's effort.
- **An explicit `/effort` choice** looks the same as the default to the mod, so it is replaced. Use `/auto-effort off` to opt out.
- The mod keeps its chosen level in memory. A reload during a turn drops it and that turn finishes at the session's effort.

## Development

The mod ships its tests. From a checkout, run them with the mod folder as the argument:

```sh
claude plugin test .
claude plugin validate .
```

`hooks/*.test.ts` test the pure helpers. `acceptance/` tests the mod's behavior through the engine's own test kit.

## License

Apache License 2.0. See [LICENSE](LICENSE).
