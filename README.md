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

- **`effort <level>`** shows the last successful judge choice. Before the first successful judgment it reads `effort —`. Failed judge calls and prompts that skip judging leave the displayed choice in place. The current request can run at the session's own effort.
- **`cache m:ss`** is the time left on the prompt cache, counting down each second. It never rolls over into hours. It reads `cache cold` once the cache has expired or when the engine reports none.
- **`Compact`** compacts the conversation, as `/compact` does. Compaction is refused while a turn is running, so the button then shows "Wait for the turn to finish, then press Compact." If the engine skips the compaction, it shows "Compact skipped: <reason>".

The band is hidden while the engine is showing a survey and when the mod is off (`/auto-effort off`).

## The cache countdown

The countdown uses Claude Code's reported cache expiry. While the conversation prefix is cached, the next request may reuse it at the cache-read rate. Once the cache expires, the next request can incur a cache write. Compacting can shorten the next cache write. Compacting a warm conversation discards its existing cached prefix.

## Commands and settings

- `/auto-effort on`, `/auto-effort off` and `/auto-effort status` switch the mod and show its state. The choice persists across sessions. When the mod is off it makes no judge calls and draws no band.
- Settings in the plugin's config menu: `minEffort` (default `low`), `maxEffort` (default `high`) and `judgeModel` (default `haiku`). `xhigh` is chosen only when you raise `maxEffort`.

## What leaves your machine

The text of each judged prompt (up to 2,000 characters) goes to the judge model through your own Claude session and credentials. Nothing goes to any other service. The calls are billed to your session and count in its cost.

## Known limits

- Each judgment adds one model call and a short delay. Total cost savings remain unmeasured.
- In one Claude Sonnet 5.5 session, the cache stayed warm through a change from `low` to `high` and back. Cache behavior can vary by model.
- An explicit `/effort` setting can be replaced by the judge. Use `/auto-effort off` to keep control of the session effort.
- Reloading the mod during a turn clears its in-memory effort choice. The turn then uses the session effort.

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
