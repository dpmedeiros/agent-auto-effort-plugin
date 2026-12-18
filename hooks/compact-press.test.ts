// A compaction takes tens of seconds and a press hook gets ten, so pressing Compact must start the compaction
// and answer at once, then toast the outcome when the compaction ends.
import { expect, test } from 'claude-code/testing'

import { createRig, mountBand, readBand, startSession } from '../acceptance/kit'
import type { Rig } from '../acceptance/kit'

const SKIP_REASON = 'Nothing to compact yet'
const PRESS_BUDGET_MS = 1000
const TOAST_BUDGET_MS = 1000
const POLL_MS = 10

type PendingCompaction = { skipWith: (reason: string) => void; ends: Promise<string> }

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function pendingCompaction(): PendingCompaction {
  let skipWith: (reason: string) => void = () => {}
  const ends = new Promise<string>(resolve => {
    skipWith = resolve
  })

  return { skipWith, ends }
}

async function isAnsweredWithin(ms: number, press: Promise<void>): Promise<boolean> {
  return Promise.race([press.then(() => true), sleep(ms).then(() => false)])
}

// The rig records a toast only after the engine has carried it through its hooks, and nothing announces that,
// so the toast list is polled, with a deadline, until it is no longer empty.
async function waitForToast(rig: Rig, ms: number): Promise<void> {
  const deadline = Date.now() + ms

  while (rig.toasts.length === 0 && Date.now() < deadline) {
    await sleep(POLL_MS)
  }
}

test('Compact answers the press while compaction is pending, then toasts the skip reason', async ($, on) => {
  const compaction = pendingCompaction()
  on('session.compact', async () => ({ skip: await compaction.ends }))
  const rig = createRig({ $, on })
  await startSession(rig)
  const drawing = await mountBand(rig, { surface: 'terminal', props: { isWorking: true } })
  const { button } = await readBand(drawing)
  expect(button?.key, 'a Compact button with a key is drawn').toBeDefined()

  const press = drawing.press({ key: button?.key ?? '' })

  try {
    const isAnswered = await isAnsweredWithin(PRESS_BUDGET_MS, press)

    expect(isAnswered, 'the press is answered while compaction is pending').toBe(true)
    expect(rig.toasts, 'nothing is toasted while compaction is pending').toEqual([])
  } finally {
    compaction.skipWith(SKIP_REASON)
  }

  await press
  await waitForToast(rig, TOAST_BUDGET_MS)

  expect(rig.toasts, 'one toast when compaction ends').toHaveLength(1)
  expect(rig.toasts[0], 'the toast carries the reason').toContain(SKIP_REASON)
  await drawing.unmount()
})
