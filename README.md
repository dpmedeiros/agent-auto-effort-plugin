# Auto Effort

**Claude Code only.** Auto Effort uses Claude Code’s mod API to set reasoning effort and draw its status display above the prompt. Codex’s hook loader rejects the `modules` configuration that registers the mod.

Auto Effort picks the reasoning effort for each prompt. A small model reads your prompt and chooses `low`, `medium`, `high` or `xhigh`. The mod applies that level to the turn's requests. A band above the prompt shows the level in force, a countdown for the prompt cache, and a Compact button.

## Install

In Claude Code, add the marketplace once and install the mod.

```sh
claude plugin marketplace add dpmedeiros/agent-plugin-marketplace
claude plugin install auto-effort@agent-plugin-marketplace
```

Run `/reload-plugins` or restart Claude Code. The band appears above the prompt.

## What it does

- **Judge.** Before each prompt you type, the mod asks a small model (`haiku` by default) to rate the prompt with a four-level rubric. It sends only the first 2,000 characters of the prompt and a short rubric. It never sends the conversation.
- **Apply.** Every request of that turn in the main conversation uses the chosen level. Subagent requests, and models that take no effort setting, are left alone. The limits that Claude Code itself sets (an organization cap, `maxEffortLevel`, `CLAUDE_CODE_EFFORT_LEVEL`) still apply.
- **Fail open.** If the judge fails, times out (5 seconds) or answers something other than one level, the turn runs at your session's own effort. The prompt always goes through unchanged.
- **Band.** A line above the prompt shows the last level the judge chose, the time left on the prompt cache and a Compact button. See [The band](#the-band).

The judge runs only for prompts you type or send from a Remote Control client. It skips slash commands, background notifications, scheduled prompts, other sessions' messages and prompts typed while a turn is running.

## The band

One dim line above the prompt box, with a `Compact` button on the same row:

```
effort high · cache 3:42   [Compact]
```

- **`effort <level>`** is the level the judge chose for your latest judged prompt. It reads `effort —` before any prompt has been judged, and after a failed judge call. It is the last choice, not a reading of the live request, so a prompt queued during a turn (which is not judged) leaves the previous level on display.
- **`cache m:ss`** is the time left on the prompt cache, counting down each second. It never rolls over into hours. It reads `cache cold` once the cache has expired or when the engine reports none.
- **`Compact`** compacts the conversation, as `/compact` does. Compaction is refused while a turn is running, so the button then shows "Wait for the turn to finish, then press Compact." If the engine skips the compaction, it shows "Compact skipped: <reason>".

The band is hidden while the engine is showing a survey and when the mod is off (`/auto-effort off`).

## The cache countdown

Claude Code sends the whole conversation with every request. The API caches that prefix, so a request that finds it cached pays the cheaper cache-read rate for the cached part and the normal input rate only for the new tokens. The cache expires after a time to live if nothing uses it, and a request that reads it pushes the expiry out again.

The band's `cache m:ss` is the time left until that expiry, taken from the engine's own prompt-cache report. `cache cold` means the cached prefix is gone.

- **Warm.** The next prompt pays the read rate on the cached conversation. In the one session I measured (about 120,000 tokens of context), each prompt read about 120,000 tokens from the cache and wrote between 15 and 1,130 new ones.
- **Cold.** The next prompt re-sends the whole conversation and pays the cache-write rate on all of it. Writes cost more than ordinary input and reads cost much less. See Anthropic's pricing page for the current multipliers, which this repository does not restate. The cost grows with the size of the conversation.
- **Compact.** When the band says `cold`, the next prompt rewrites the conversation anyway, so compacting first makes that rewrite smaller. Compacting while the cache is warm discards a cache you are still getting the discount on.

The countdown shows which price band your next prompt will land in. It does not change what the mod does. The mod's own effect on the cache is under Known limits.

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

`hooks/*.test.ts` test the pure helpers. `acceptance/` tests the mod's behavior through the engine's own test kit. The [effort judge evals](evals/README.md)
check the model's effort choices on synthetic requests.

## License

Apache License 2.0. See [LICENSE](LICENSE).
