# Evaluate the effort judge

The cases test whether the rubric picks a useful effort level from the work the user requested.
They cover quick lookups, a single-file change, debugging across components and a migration
with unsettled design choices. A short request can still require high effort. Words in a label
being edited do not determine the effort.

Run with Node.js 24 or later and an authenticated Claude Code account. Set an approved
per-call budget first. The first run uses up to 18 calls and prints the individual results.
Redirect the report to a new file outside the checkout.

```sh
node evals/judge-eval.mjs claude --print --model haiku --tools '' \
  --no-session-persistence --safe-mode --restricted \
  --max-budget-usd "$per_call_budget" > "$report"
```

The runner sends the production rubric to the judge command on standard input. The command
must return only the model's response on standard output and start a fresh session for each call.
The runner uses the mod's parser and scores raw levels before applying the user's effort limits.
Each case needs at least two correct labels in three completed trials. A failed model call leaves
the suite incomplete. Keep the cases and host settings fixed when comparing rubric versions.

The CLI trial measures the rubric using the named model. It does not measure the mod's five-second
completion window, token budget, hook dispatch or cache behavior. Run `claude plugin test .` to
verify the mod's behavior with the engine's test doubles.
