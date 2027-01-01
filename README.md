# Auto Effort

Auto Effort chooses how much reasoning a turn needs. A small judge model reads the opening prompt and chooses `low`, `medium`, `high`, or `xhigh`. Both hosts keep the session's effort when a judge call fails or returns an invalid label.

## Install

### Claude Code

In Claude Code, add the marketplace once and install the mod.

```sh
claude plugin marketplace add dpmedeiros/agent-plugin-marketplace
claude plugin install auto-effort@agent-plugin-marketplace
```

Run `/reload-plugins` or restart Claude Code. The band appears above the prompt.

Auto Effort needs Claude Code 2.1.333 or later. That release added the prompt-cache figures the band's countdown reads. The minimum comes from Claude Code's changelog. No older release was tested.

### Conocidex

Use a build from the [Conocidex branch](https://github.com/dpmedeiros/codex/tree/conocidex) that supports the Auto Effort prompt hook. Install Node.js 22.18 or later in the 22.x line, or Node.js 24.2 or later, and make sure `node` is on the `PATH` used to launch Conocidex. Add the marketplace once and install the plugin.

```sh
conocidex plugin marketplace add dpmedeiros/agent-plugin-marketplace
conocidex plugin add auto-effort@agent-plugin-marketplace
```

Set `AUTO_EFFORT_OPENAI_API_KEY` in the environment you launch Conocidex from. Use an OpenAI API key with access to the judge model. Open `/hooks` and review and trust Auto Effort's `UserPromptSubmit` hook. Upgrades may require trusting the updated hook in the same menu.

The hook sends the rubric and up to 2,000 characters of the opening prompt to the OpenAI Responses API. The separate API key opts in to that request and its billing. The hook picks from the levels the active model advertises. It skips slash commands and prompts for ineligible turns. Older builds leave the session effort in effect.

Set `AUTO_EFFORT_JUDGE_MODEL` to override the default judge (`gpt-5.6-luna`). Choose a Responses API model that supports `reasoning.effort: none`. Set `AUTO_EFFORT_MIN` and `AUTO_EFFORT_MAX` to bound the choice. They default to `low` and `high`. A single eligible level needs no model call. Clear `AUTO_EFFORT_OPENAI_API_KEY` before launching Conocidex to skip judging, or disable the hook in `/hooks` to turn it off entirely.

The enabled, trusted hook stops the prompt if Node.js is missing or incompatible, even without an API key. Install a supported Node.js release, relaunch Conocidex, and submit the prompt again. If the hook reports that Auto Effort could not start with a supported Node.js release, reinstall the plugin and review its hook in `/hooks` before retrying.

## Claude Code behavior

- **Judge.** Before each prompt you type, the mod asks a small model (`haiku` by default) to rate the prompt with a four-level rubric. It sends only the first 2,000 characters of the prompt and a short rubric. It never sends the conversation.
- **Apply.** Every request of that turn in the main conversation uses the chosen level. Subagent requests, and models that take no effort setting, are left alone. The limits that Claude Code itself sets (an organization cap, `maxEffortLevel`, `CLAUDE_CODE_EFFORT_LEVEL`) still apply.
- **Fail open.** If the judge fails, times out (5 seconds) or answers something other than one level, the turn runs at your session's own effort. The prompt always goes through unchanged.
- **Band.** A line above the prompt shows the last level the judge chose, the time left on the prompt cache and a Compact button. See [The band](#the-band).

The judge runs only for prompts you type or send from a Remote Control client. It skips slash commands, background notifications, scheduled prompts, other sessions' messages and prompts typed while a turn is running.

### The band

One dim line above the prompt box, with a `Compact` button on the same row:

```
effort high · cache 3:42   [Compact]
```

- **`effort <level>`** shows the last successful judge choice. Before the first successful judgment it reads `effort —`. Failed judge calls and prompts that skip judging leave the displayed choice in place. The current request can run at the session's own effort.
- **`cache m:ss`** is the time left on the prompt cache, counting down each second. It never rolls over into hours. It reads `cache cold` once the cache has expired or when the engine reports none.
- **`Compact`** compacts the conversation, as `/compact` does. Compaction is refused while a turn is running, so the button then shows "Wait for the turn to finish, then press Compact." If the engine skips the compaction, it shows "Compact skipped: <reason>".

The band is hidden while the engine is showing a survey and when the mod is off (`/auto-effort off`).

### The cache countdown

The countdown uses Claude Code's reported cache expiry. While the conversation prefix is cached, the next request may reuse it at the cache-read rate. Once the cache expires, the next request can incur a cache write. Compacting can shorten the next cache write. Compacting a warm conversation discards its existing cached prefix.

### Commands and settings

- `/auto-effort on`, `/auto-effort off` and `/auto-effort status` switch the mod and show its state. The choice persists across sessions. When the mod is off it makes no judge calls and draws no band.
- Settings in the plugin's config menu: `minEffort` (default `low`), `maxEffort` (default `high`) and `judgeModel` (default `haiku`). `xhigh` is chosen only when you raise `maxEffort`.

### What leaves your machine

The text of each judged prompt (up to 2,000 characters) goes to the judge model through your own Claude session and credentials. Nothing goes to any other service. The calls are billed to your session and count in its cost.

### Known limits

- Each judgment adds one model call and a short delay. Total cost savings remain unmeasured.
- In one Claude Sonnet 5.5 session, the cache stayed warm through a change from `low` to `high` and back. Cache behavior can vary by model.
- An explicit `/effort` setting can be replaced by the judge. Use `/auto-effort off` to keep control of the session effort.
- Reloading the mod during a turn clears its in-memory effort choice. The turn then uses the session effort.

## Development

Run the host tests from a checkout of the plugin.

```sh
claude plugin test .
claude plugin validate .
node hooks/conocidex/submit.test.mjs
```

`hooks/*.test.ts` test the pure helpers. `acceptance/` tests the mod's behavior through the engine's own test kit. The [effort judge evals](evals/README.md)
check the model's effort choices on synthetic requests.

## License

Apache License 2.0. See [LICENSE](LICENSE).
