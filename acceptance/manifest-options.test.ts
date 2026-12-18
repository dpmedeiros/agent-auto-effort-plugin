// Acceptance: B10 as far as the test kit can see it. The kit loads the mod by its manifest, so these tests show that
// the plugin is addressed as `auto-effort` and that the manifest's userConfig supplies the defaults (haiku, low, high)
// and accepts exactly the four levels. A value the manifest does not offer reads as the default, as the engine
// documents. The manifest's own fields and `claude plugin validate` are checked by commands, not by this kit.
import { expect, test } from 'claude-code/testing'

import {
  beginJudgedTurn,
  completeTurn,
  expectAppliedLevel,
  expectStepContinuedAt,
  mountBand,
  openRig,
  readBand,
  submitPrompt,
} from './kit'
import type { Effort } from './kit'

const LEVELS: Effort[] = ['low', 'medium', 'high', 'xhigh']
const NOT_OFFERED = ['max', 'ultra']

test('the plugin is addressed by the manifest name auto-effort and draws its band', async ($, on) => {
  const rig = await openRig({ $, on })

  const drawing = await mountBand(rig, { surface: 'terminal' })

  expect((await readBand(drawing)).line, 'the band row belongs to auto-effort').toBeDefined()
  await drawing.unmount()
})

test('with no options set the judge model is haiku and the level range is low to high', async ($, on) => {
  const rig = await openRig({ $, on })
  await beginJudgedTurn(rig, { reply: 'xhigh', turnId: 'turn-1' })

  expect(rig.judgeCalls, 'the judge was asked').toHaveLength(1)
  expect(rig.judgeCalls[0]?.model, 'the manifest default judge model').toBe('haiku')
  await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: 'max' }, 'high')
  await completeTurn(rig, { turnId: 'turn-1' })

  await beginJudgedTurn(rig, { reply: 'low', turnId: 'turn-2' })

  await expectStepContinuedAt(rig, { turnId: 'turn-2', effort: 'max' }, 'low')
})

for (const level of LEVELS) {
  test(`maxEffort accepts ${level}`, { options: { minEffort: 'low', maxEffort: level } }, async ($, on) => {
    await expectAppliedLevel(await openRig({ $, on }),{ reply: 'xhigh', expected: level })
  })

  test(`minEffort accepts ${level}`, { options: { minEffort: level, maxEffort: 'xhigh' } }, async ($, on) => {
    await expectAppliedLevel(await openRig({ $, on }),{ reply: 'low', expected: level })
  })
}

for (const value of NOT_OFFERED) {
  test(`maxEffort ${value} is not offered: the default applies`, { options: { maxEffort: value } }, async ($, on) => {
    await expectAppliedLevel(await openRig({ $, on }),{ reply: 'xhigh', expected: 'high' })
  })

  test(`minEffort ${value} is not offered: the default applies`, { options: { minEffort: value } }, async ($, on) => {
    await expectAppliedLevel(await openRig({ $, on }),{ reply: 'low', expected: 'low' })
  })
}

test('judgeModel takes any model string', { options: { judgeModel: 'claude-haiku-4-5' } }, async ($, on) => {
  const rig = await openRig({ $, on })

  await submitPrompt(rig)

  expect(rig.judgeCalls[0]?.model, 'the configured judge model').toBe('claude-haiku-4-5')
})
