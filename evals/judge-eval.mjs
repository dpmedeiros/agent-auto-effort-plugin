import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { buildRubricPrompt, parseEffort } from '../hooks/judge.ts'

const TRIALS = 3
const MINIMUM_PASSES = 2
const cases = JSON.parse(readFileSync(new URL('judge-cases.json', import.meta.url), 'utf8'))
const [judge, ...args] = process.argv.slice(2)

if (!judge) {
  console.error('Usage: node evals/judge-eval.mjs JUDGE_COMMAND [JUDGE_ARGUMENT ...]')
  process.exit(2)
}

const results = []
for (const testCase of cases) {
  const trials = []
  for (let index = 0; index < TRIALS; index += 1) {
    const run = spawnSync(judge, args, {
      input: buildRubricPrompt(testCase.prompt),
      encoding: 'utf8',
      timeout: 90_000,
      maxBuffer: 1024 * 1024,
    })
    if (run.error || run.status !== 0) {
      trials.push({
        status: 'incomplete',
        error: run.error?.code ?? (run.stderr?.trim() || `judge exited ${run.status}`),
      })
      break
    }
    const observed = parseEffort(run.stdout)
    trials.push({
      status: observed === testCase.expected ? 'pass' : 'fail',
      observed: observed ?? null,
      reply: run.stdout.trim(),
    })
  }

  const passes = trials.filter(trial => trial.status === 'pass').length
  const complete = trials.length === TRIALS && trials.every(trial => trial.status !== 'incomplete')
  results.push({
    id: testCase.id,
    expected: testCase.expected,
    status: complete ? (passes >= MINIMUM_PASSES ? 'pass' : 'fail') : 'incomplete',
    passes,
    trials,
  })
  if (!complete) break
}

console.log(JSON.stringify({ trialsPerCase: TRIALS, minimumPasses: MINIMUM_PASSES, results }, null, 2))
process.exitCode = results.some(result => result.status === 'incomplete') ? 2
  : results.some(result => result.status === 'fail') ? 1 : 0
