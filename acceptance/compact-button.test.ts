// Acceptance: B9 (the Compact button), pressed on the terminal and the desktop surface.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { SURFACES, createRig, mountBand, readBand, startSession } from './kit'
import type { BandDrawing, CompactBehavior, Rig, Surface } from './kit'

type Setup = { $: Engine; on: On; surface: Surface; compact: CompactBehavior }

const WAIT_TOAST = 'Wait for the turn to finish, then press Compact.'
const SKIP_REASON = 'Nothing to compact yet'

async function drawBand({ $, on, surface, compact }: Setup): Promise<{ rig: Rig; drawing: BandDrawing }> {
  const rig = createRig({ $, on, compact })
  await startSession(rig)
  const drawing = await mountBand(rig, { surface, props: { isWorking: true } })

  return { rig, drawing }
}

async function pressCompact(drawing: BandDrawing): Promise<void> {
  const { button } = await readBand(drawing)

  expect(button?.key, 'a Compact button with a key is drawn').toBeDefined()
  await drawing.press({ key: button?.key ?? '' })
}

function defineCompactTests(surface: Surface): void {
  test(`on ${surface}: when compaction is refused, Compact toasts the waiting text, throws nothing`, async ($, on) => {
    const { rig, drawing } = await drawBand({ $, on, surface, compact: { kind: 'unavailable' } })

    await pressCompact(drawing)

    expect(rig.toasts, 'exactly the waiting toast').toEqual([WAIT_TOAST])
    await drawing.unmount()
  })

  test(`on ${surface}: when compaction is skipped, Compact toasts the reason it was given`, async ($, on) => {
    const { rig, drawing } = await drawBand({ $, on, surface, compact: { kind: 'skip', reason: SKIP_REASON } })

    await pressCompact(drawing)

    expect(rig.compacts, 'pressing Compact called $.session.compact() once').toHaveLength(1)
    expect(rig.toasts, 'one toast').toHaveLength(1)
    expect(rig.toasts[0], 'the toast carries the reason').toContain(SKIP_REASON)
    expect(rig.toasts[0], 'it is not the waiting toast').not.toContain(WAIT_TOAST)
    await drawing.unmount()
  })

  test(`on ${surface}: when compaction runs, Compact calls it once and does not ask to wait`, async ($, on) => {
    const { rig, drawing } = await drawBand({ $, on, surface, compact: { kind: 'compacts' } })

    await pressCompact(drawing)

    expect(rig.compacts, 'pressing Compact called $.session.compact() once').toHaveLength(1)
    expect(rig.toasts.join('\n'), 'no waiting toast').not.toContain('Wait for the turn')
    expect(rig.toasts.join('\n'), 'no skip toast').not.toContain(SKIP_REASON)
    await drawing.unmount()
  })
}

for (const surface of SURFACES) {
  defineCompactTests(surface)
}
