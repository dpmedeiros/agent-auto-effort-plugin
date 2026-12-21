#!/bin/sh

# The messages passed here are fixed strings that need no JSON escaping.
block_prompt() {
  printf '{"decision":"block","reason":"%s","systemMessage":"%s"}\n' "$1" "$1"
}

# Verify the features the hook needs before passing the prompt on stdin.
if ! ready=$(node --input-type=module --eval '
  if (import.meta.main && process.features.typescript) {
    process.stdout.write("ready")
  }
' </dev/null 2>/dev/null) || [ "$ready" != ready ]; then
  block_prompt 'Auto Effort needs a working Node.js runtime. Install Node.js 22.18+ (22.x) or 24.2+ and put node on PATH before launching Conocidex.'
  exit 0
fi

# A module can fail to load before submit.mjs starts. Keep diagnostics out of hook output.
if ! output=$(node "${0%/*}/submit.mjs" 2>/dev/null); then
  block_prompt 'Auto Effort could not start. Reinstall the Auto Effort plugin and check that a supported Node.js release is on PATH.'
  exit 0
fi

if [ -n "$output" ]; then
  printf '%s\n' "$output"
fi
