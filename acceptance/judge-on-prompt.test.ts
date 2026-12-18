// Acceptance: B1 (judge on prompt), B2 (no judge when it must not run), B5 (fail open).
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, PromptOrigin } from 'claude-code'

import {
  OBSERVER,
  completeTurn,
  openRig,
  replyWith,
  runCommand,
  runStep,
  startTurn,
  submitPrompt,
} from './kit'
import type { JudgeReply, PromptOverrides, Rig } from './kit'

const LABELS = ['low', 'medium', 'high', 'xhigh'] as const
const PROMPT_TEXT = 'Refactor the billing-service retries (ticket ZX-4471)'

type Skipped = { name: string; overrides: PromptOverrides }
type FailedJudge = { name: string; reply: JudgeReply }
type Setup = { $: Engine; on: On }

const NON_PERSON_ORIGINS: PromptOrigin[] = [
  { kind: 'task-notification' },
  { kind: 'scheduled-trigger' },
  { kind: 'peer' },
  { kind: 'peer-send-message' },
  { kind: 'projects-relay' },
  { kind: 'coordinator' },
  { kind: 'observer' },
  { kind: 'observer-activity' },
  { kind: 'plugin', name: 'another-mod' },
  { kind: 'plugin', name: 'another-mod', asUser: true },
]

const SKIPPED_PROMPTS: Skipped[] = [
  {
    name: 'a slash command',
    overrides: { text: '/review the diff', command: { name: 'review', args: 'the diff' } },
  },
  { name: 'a meta prompt', overrides: { isMeta: true } },
  { name: 'a prompt typed over a running turn', overrides: { turnId: 'turn-already-running' } },
  ...NON_PERSON_ORIGINS.map(origin => ({
    name: `a prompt from the ${origin.kind} origin${'asUser' in origin ? ' submitted as the user' : ''}`,
    overrides: { origin },
  })),
]

const FAILED_JUDGES: FailedJudge[] = [
  { name: 'the call answers api-error', reply: { kind: 'api-error' } },
  { name: 'the call answers empty-reply', reply: { kind: 'empty-reply' } },
  { name: 'the call is aborted', reply: { kind: 'aborted' } },
  { name: 'the call is refused and rejects', reply: { kind: 'denied' } },
  ...['', 'low or high', 'low high', 'I would pick high.', 'ultra', 'max', 'The answer is: medium'].map(text => ({
    name: `the reply is not a label: "${text}"`,
    reply: { kind: 'text', text } as const,
  })),
]

const JUDGE_OUTCOMES: FailedJudge[] = [
  { name: 'the judge answers high', reply: { kind: 'text', text: 'high' } },
  ...FAILED_JUDGES,
]

function textBetweenDelimiters(prompt: string, text: string): boolean {
  const textAt = prompt.indexOf(text)
  const openAt = prompt.lastIndexOf('<prompt>', textAt)
  const closeAt = prompt.indexOf('</prompt>', textAt + text.length)
  if (textAt < 0 || openAt < 0 || closeAt < 0) {
    return false
  }

  const before = prompt.slice(openAt + '<prompt>'.length, textAt)
  const after = prompt.slice(textAt + text.length, closeAt)

  return before.trim() === '' && after.trim() === ''
}

async function expectPromptSkipped({ $, on, overrides }: Setup & { overrides: PromptOverrides }): Promise<void> {
  const rig = await openRig({ $, on })

  const skipped = await submitPrompt(rig, overrides)

  expect(skipped.forwarded, 'the engine received the prompt the test sent').toMatchObject(overrides)
  expect(skipped.forwarded, 'the prompt continues unchanged').toEqual(skipped.sent)
  expect(rig.judgeCalls, 'the judge is not called').toHaveLength(0)
  await expectStepUnchanged(rig, 'turn-1')

  const control = await submitPrompt(rig)

  expect(control.forwarded, 'a person prompt in the same session continues').toEqual(control.sent)
  expect(rig.judgeCalls, 'a person prompt in the same session is judged').toHaveLength(1)
}

async function expectStepUnchanged(rig: Rig, turnId: string): Promise<void> {
  await startTurn(rig, turnId)
  const step = await runStep(rig, { turnId, effort: 'high' })

  expect(step.forwarded?.effort, 'no effort was chosen, the step keeps the session effort').toBe('high')

  await completeTurn(rig, { turnId })
}

async function expectJudgeFailsOpen({ $, on, reply }: Setup & { reply: JudgeReply }): Promise<void> {
  const rig = await openRig({ $, on })
  rig.judgeReply = reply

  const failed = await submitPrompt(rig, { text: 'Add a retry to the uploader' })

  expect(rig.judgeCalls, 'the judge was asked').toHaveLength(1)
  expect(failed.forwarded, 'the prompt proceeds unchanged').toEqual(failed.sent)
  expect(failed.result, 'the prompt is not dropped').not.toHaveProperty('drop')
  expect(['returned', 'passed'], "the mod's hook settled without throwing").toContain(failed.modOutcome)
  await expectStepUnchanged(rig, 'turn-1')

  replyWith(rig, 'low')
  await submitPrompt(rig, { text: 'Now rename the uploader' })
  await startTurn(rig, 'turn-2')
  const recovered = await runStep(rig, { turnId: 'turn-2', effort: 'high' })

  expect(recovered.forwarded?.effort, 'the next prompt is judged and applied normally').toBe('low')
}

test('a typed prompt is judged by one model call that finishes before the prompt continues', async ($, on) => {
  const rig = await openRig({ $, on })

  const outcome = await submitPrompt(rig, { text: PROMPT_TEXT })

  expect(rig.judgeCalls, 'one judge call').toHaveLength(1)
  expect(rig.log, 'the judge answered before the prompt continued').toEqual(['judge', 'submit'])
  expect(outcome.forwarded, 'the prompt continued').toBeDefined()
})

test('the judge is asked on haiku, capped at 16 tokens and 5 seconds, with the text as data', async ($, on) => {
  const rig = await openRig({ $, on })

  await submitPrompt(rig, { text: PROMPT_TEXT })

  const request = rig.judgeCalls[0]
  expect(request?.model, 'the manifest default judge model').toBe('haiku')
  expect(request?.maxTokens, 'the token cap').toBe(16)
  expect(request?.timeoutMs, 'the time limit').toBe(5000)
  expect(textBetweenDelimiters(request?.prompt ?? '', PROMPT_TEXT), 'the text sits inside <prompt></prompt>').toBe(true)
  for (const label of LABELS) {
    expect(request?.prompt, `the rubric names ${label}`).toContain(label)
  }
})

test('only the first 2000 characters of a long prompt reach the judge; the prompt is not cut', async ($, on) => {
  const rig = await openRig({ $, on })
  const text = `${'a'.repeat(1999)}bc`

  const outcome = await submitPrompt(rig, { text })

  expect(rig.judgeCalls, 'the judge is called once').toHaveLength(1)
  expect(rig.judgeCalls[0]?.prompt, 'the 2000th character is included').toContain(`${'a'.repeat(1999)}b`)
  expect(rig.judgeCalls[0]?.prompt, 'the 2001st character is not').not.toContain(`${'a'.repeat(1999)}bc`)
  expect(outcome.forwarded?.text, 'the prompt that continues is whole').toBe(text)
})

for (const { name, reply } of JUDGE_OUTCOMES) {
  test(`${name}: the prompt continues with the same text, context, attachments and origin`, async ($, on) => {
    const rig = await openRig({ $, on })
    rig.judgeReply = reply
    const context = ['<file>a.ts</file>', 'second context block']
    const attachments = [{ type: 'image', mediaType: 'image/png' }] as const

    const outcome = await submitPrompt(rig, { text: PROMPT_TEXT, context, attachments })

    expect(rig.judgeCalls, 'the judge was asked').toHaveLength(1)
    expect(outcome.forwarded, 'the engine received the event unchanged').toEqual(outcome.sent)
    expect(outcome.result, 'the chain answers what the engine answered').toEqual({ text: PROMPT_TEXT, context })
    expect(outcome.result).not.toHaveProperty('drop')
  })
}

for (const { name, overrides } of SKIPPED_PROMPTS) {
  test(`${name} is not judged and chooses no effort`, async ($, on) => {
    await expectPromptSkipped({ $, on, overrides })
  })
}

test('a prompt typed while the mod is switched off is not judged and chooses no effort', async ($, on) => {
  const rig = await openRig({ $, on })
  await runCommand(rig, { command: 'auto-effort', args: 'off' })

  const typed = await submitPrompt(rig)

  expect(typed.forwarded, 'the prompt continues unchanged').toEqual(typed.sent)
  expect(rig.judgeCalls, 'the judge is not called while off').toHaveLength(0)
  await expectStepUnchanged(rig, 'turn-1')

  await runCommand(rig, { command: 'auto-effort', args: 'on' })
  await submitPrompt(rig)

  expect(rig.judgeCalls, 'switched on again, the same prompt is judged').toHaveLength(1)
})

for (const { name, reply } of FAILED_JUDGES) {
  test(`${name}: the prompt proceeds and the turn keeps the session effort`, { plugins: [OBSERVER] }, async ($, on) => {
    await expectJudgeFailsOpen({ $, on, reply })
  })
}
