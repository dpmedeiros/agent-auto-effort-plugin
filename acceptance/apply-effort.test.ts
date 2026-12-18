// Acceptance: B3 (apply the chosen effort), B4 (forget at turn end), B6 (settings).
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, TurnStepInput } from 'claude-code'

import {
  beginJudgedTurn,
  completeTurn,
  expectAppliedLevel,
  expectStepContinuedAt,
  expectStepUntouched,
  openRig,
  runStep,
  startTurn,
  stepChunk,
  stepResult,
  submitPrompt,
} from './kit'
import type { Effort } from './kit'

type Setup = { $: Engine; on: On }
type Replaced = { sessionEffort: TurnStepInput['effort']; reply: string; expected: Effort }
type Clamped = { min?: Effort; max?: Effort; reply: Effort; expected: Effort }
type Decorated = { reply: string; expected: Effort }

const REPLACED: Replaced[] = [
  { sessionEffort: 'medium', reply: 'low', expected: 'low' },
  { sessionEffort: 'high', reply: 'low', expected: 'low' },
  { sessionEffort: 'xhigh', reply: 'low', expected: 'low' },
  { sessionEffort: 'max', reply: 'low', expected: 'low' },
  { sessionEffort: 4096, reply: 'low', expected: 'low' },
  { sessionEffort: 'low', reply: 'high', expected: 'high' },
  { sessionEffort: 'medium', reply: 'high', expected: 'high' },
  { sessionEffort: 'max', reply: 'medium', expected: 'medium' },
]

const DECORATED_REPLIES: Decorated[] = [
  { reply: '  Medium  ', expected: 'medium' },
  { reply: '"high"', expected: 'high' },
  { reply: '`low`', expected: 'low' },
  { reply: 'MEDIUM!', expected: 'medium' },
  { reply: 'high,', expected: 'high' },
  { reply: 'Low.', expected: 'low' },
]

const CLAMPS: Clamped[] = [
  { reply: 'xhigh', expected: 'high' },
  { reply: 'high', expected: 'high' },
  { reply: 'low', expected: 'low' },
  { min: 'medium', max: 'high', reply: 'low', expected: 'medium' },
  { min: 'medium', max: 'high', reply: 'medium', expected: 'medium' },
  { min: 'medium', max: 'high', reply: 'xhigh', expected: 'high' },
  { min: 'low', max: 'xhigh', reply: 'xhigh', expected: 'xhigh' },
  { min: 'xhigh', max: 'xhigh', reply: 'low', expected: 'xhigh' },
  { min: 'low', max: 'low', reply: 'xhigh', expected: 'low' },
  { min: 'xhigh', max: 'medium', reply: 'low', expected: 'medium' },
  { min: 'xhigh', max: 'medium', reply: 'high', expected: 'medium' },
  { min: 'xhigh', max: 'medium', reply: 'xhigh', expected: 'medium' },
  { min: 'high', max: 'low', reply: 'medium', expected: 'low' },
]

type ChoiceEnd = Setup & { reason: 'answer' | 'aborted' | 'error' }

async function expectChoiceEndsWith({ $, on, reason }: ChoiceEnd): Promise<void> {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })
  await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: 'high' }, 'low')

  await completeTurn(rig, { turnId: 'turn-1', reason })

  await startTurn(rig, 'turn-2')
  await expectStepUntouched(rig, { turnId: 'turn-2', effort: 'high' })
}

test('the chosen level replaces the effort of every main-loop step, and nothing else changes', async ($, on) => {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'medium', turnId: 'turn-1' })

  const first = await runStep(rig, { turnId: 'turn-1', index: 0, effort: 'xhigh', messageCount: 3 })
  const second = await runStep(rig, { turnId: 'turn-1', index: 1, effort: 'xhigh', messageCount: 5 })
  const third = await runStep(rig, { turnId: 'turn-1', index: 2, effort: 'xhigh', messageCount: 7 })

  for (const step of [first, second, third]) {
    expect(step.forwarded, 'the step carries the chosen level only').toEqual({ ...step.sent, effort: 'medium' })
    expect(step.chunks, 'the response streams through untouched').toEqual([stepChunk()])
    expect(step.result, 'the chain ends on the engine result').toEqual(stepResult(step.sent))
  }
})

for (const { sessionEffort, reply, expected } of REPLACED) {
  test(`a step at ${sessionEffort} is continued at ${expected} when the judge answers ${reply}`, async ($, on) => {
    const rig = await openRig({ $, on })
    await beginJudgedTurn(rig, { reply, turnId: 'turn-1' })

    expect(rig.judgeCalls, 'the judge was asked').toHaveLength(1)
    await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: sessionEffort }, expected)
  })
}

for (const { reply, expected } of DECORATED_REPLIES) {
  test(`a judge reply of "${reply}" is read as ${expected}`, async ($, on) => {
    await expectAppliedLevel(await openRig({ $, on }), { reply, expected })
  })
}

test('a step in a subagent loop passes through unchanged and does not disturb the main loop choice', async ($, on) => {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })

  await expectStepContinuedAt(rig, { turnId: 'turn-1', index: 0, effort: 'high' }, 'low')
  await expectStepUntouched(rig, { turnId: 'agent-turn-1', index: 0, agentId: 'agent-1', effort: 'high' })
  await expectStepContinuedAt(rig, { turnId: 'turn-1', index: 1, effort: 'high' }, 'low')
})

test('a step with no effort passes through unchanged and gains none', async ($, on) => {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })

  const bare = await runStep(rig, { turnId: 'turn-1', index: 0 })

  expect(bare.forwarded, 'the step passed through unchanged').toEqual(bare.sent)
  expect(bare.forwarded?.effort, 'no effort was added').toBeUndefined()
  await expectStepContinuedAt(rig, { turnId: 'turn-1', index: 1, effort: 'high' }, 'low')
})

test('every step passes through unchanged until a prompt has been judged', async ($, on) => {
  const rig = await openRig({ $, on })
  await startTurn(rig, 'turn-0')

  await expectStepUntouched(rig, { turnId: 'turn-0', effort: 'high' })
  await completeTurn(rig, { turnId: 'turn-0' })

  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })
  await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: 'high' }, 'low')
})

test('the choice ends with the main loop turn.complete, not with a subagent turn.complete', async ($, on) => {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })
  await expectStepContinuedAt(rig, { turnId: 'turn-1', index: 0, effort: 'high' }, 'low')

  const subagent = await completeTurn(rig, { turnId: 'agent-turn-1', agentId: 'agent-1' })

  expect(subagent.forwarded, 'the subagent completion reached the engine unchanged').toEqual(subagent.sent)
  await expectStepContinuedAt(rig, { turnId: 'turn-1', index: 1, effort: 'high' }, 'low')

  const main = await completeTurn(rig, { turnId: 'turn-1' })

  expect(main.forwarded, 'the main completion reached the engine unchanged').toEqual(main.sent)
  expect(main.result, 'the chain ends on the engine result').toEqual({ text: 'engine closed turn-1' })
  await startTurn(rig, 'turn-2')
  await expectStepUntouched(rig, { turnId: 'turn-2', effort: 'high' })
})

test('a new judged prompt chooses again after an earlier choice was forgotten', async ($, on) => {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })
  await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: 'high' }, 'low')
  await completeTurn(rig, { turnId: 'turn-1' })

  await beginJudgedTurn(rig, { reply: 'medium', turnId: 'turn-2' })

  await expectStepContinuedAt(rig, { turnId: 'turn-2', effort: 'high' }, 'medium')
})

for (const reason of ['answer', 'aborted', 'error'] as const) {
  test(`a turn that ends by ${reason} forgets the choice for the next turn`, async ($, on) => {
    await expectChoiceEndsWith({ $, on, reason })
  })
}

for (const { min, max, reply, expected } of CLAMPS) {
  const options = { ...(min === undefined ? {} : { minEffort: min }), ...(max === undefined ? {} : { maxEffort: max }) }

  test(
    `with min ${min ?? 'default'} and max ${max ?? 'default'} a judge answer of ${reply} is applied as ${expected}`,
    { options },
    async ($, on) => {
      await expectAppliedLevel(await openRig({ $, on }), { reply, expected })
    },
  )
}

test('the judge is asked on options.judgeModel', { options: { judgeModel: 'sonnet' } }, async ($, on) => {
  const rig = await openRig({ $, on })

  await submitPrompt(rig)

  expect(rig.judgeCalls, 'one judge call').toHaveLength(1)
  expect(rig.judgeCalls[0]?.model, 'the configured judge model').toBe('sonnet')
})

test(
  'all three options together decide the model asked and the level applied across two prompts',
  { options: { judgeModel: 'sonnet', minEffort: 'medium', maxEffort: 'xhigh' } },
  async ($, on) => {
    const rig = await openRig({ $, on })
    await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-1' })
    await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: 'max' }, 'medium')
    await completeTurn(rig, { turnId: 'turn-1' })

    await beginJudgedTurn(rig, { reply: 'xhigh', turnId: 'turn-2' })

    await expectStepContinuedAt(rig, { turnId: 'turn-2', effort: 'max' }, 'xhigh')
    const models = rig.judgeCalls.map(call => call.model)

    expect(models, 'both judge calls used the configured model').toEqual(['sonnet', 'sonnet'])
  },
)
