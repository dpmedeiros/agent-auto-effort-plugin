// Acceptance: B8 (the AbovePrompt band row), drawn on the terminal and the desktop surface.
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionPromptCache } from 'claude-code'

import {
  SURFACES,
  completeTurn,
  createRig,
  measureCache,
  mountBand,
  readBand,
  replyWith,
  runCommand,
  runStep,
  startSession,
  startTurn,
  submitPrompt,
  warmCache,
} from './kit'
import type { BandDrawing, BandSpec, Rig, Surface } from './kit'

type Setup = { $: Engine; on: On }
type CacheCase = { name: string; isWarm: boolean; msLeft?: number; ttl?: '5m' | '1h'; expected: string }

const COLD_LINE = 'effort — · cache cold'
const ENGINE_ROW = 'Engine prompt row'

const CACHE_CASES: CacheCase[] = [
  { name: 'five minutes left', isWarm: true, msLeft: 300_000, expected: 'effort — · cache 5:00' },
  { name: 'a fraction over a minute rounds down', isWarm: true, msLeft: 61_999, expected: 'effort — · cache 1:01' },
  { name: 'under a minute left', isWarm: true, msLeft: 59_000, expected: 'effort — · cache 0:59' },
  { name: 'a second not yet gone', isWarm: true, msLeft: 999, expected: 'effort — · cache 0:00' },
  {
    name: 'an hour left, minutes not wrapped into hours',
    isWarm: true,
    msLeft: 3_600_000,
    ttl: '1h',
    expected: 'effort — · cache 60:00',
  },
  {
    name: 'a second short of an hour',
    isWarm: true,
    msLeft: 3_599_000,
    ttl: '1h',
    expected: 'effort — · cache 59:59',
  },
  { name: 'expiring exactly now', isWarm: true, msLeft: 0, expected: COLD_LINE },
  { name: 'already expired', isWarm: true, msLeft: -1, expected: COLD_LINE },
  { name: 'not warm although a later expiry is given', isWarm: false, msLeft: 120_000, expected: COLD_LINE },
  { name: 'warm with no expiry given', isWarm: true, expected: COLD_LINE },
]

function cacheFor(rig: Rig, { isWarm, msLeft, ttl = '5m' }: CacheCase): SessionPromptCache {
  if (msLeft === undefined) {
    return { isWarm, ttl }
  }

  return { isWarm, expiresAt: rig.clock.now() + msLeft, ttl }
}

async function readLine(drawing: BandDrawing): Promise<string | undefined> {
  const reading = await readBand(drawing)

  return reading.line
}

async function bandLine(rig: Rig, spec: BandSpec): Promise<string | undefined> {
  const drawing = await mountBand(rig, spec)
  const line = await readLine(drawing)
  await drawing.unmount()

  return line
}

async function expectBandAbsent(rig: Rig, spec: BandSpec): Promise<void> {
  const drawing = await mountBand(rig, spec)
  const reading = await readBand(drawing)

  expect(reading.line, 'no effort line is drawn').toBeUndefined()
  expect(reading.button, 'no Compact button is drawn').toBeUndefined()
  const engineRow = await drawing.find({ type: 'Text', text: ENGINE_ROW })
  expect(engineRow?.text, 'the engine row is preserved').toBe(ENGINE_ROW)
  await drawing.unmount()
}

async function judgeOnePrompt(rig: Rig, { reply, turnId }: { reply: string; turnId: string }): Promise<void> {
  replyWith(rig, reply)
  await submitPrompt(rig)
  await startTurn(rig, turnId)
  await runStep(rig, { turnId, effort: 'high' })
  await completeTurn(rig, { turnId })
}

async function startedRig({ $, on }: Setup): Promise<Rig> {
  on('ui.render', { component: 'AbovePrompt' }, ($, event) => {
    const { Text } = $.ui.resolve(event)
    return Text({ children: ENGINE_ROW })
  })
  const rig = createRig({ $, on })
  await startSession(rig)

  return rig
}

function defineBandTests(surface: Surface): void {
  test(`on ${surface}: before any judgment the band is a dim "effort —" line with a cold cache`, async ($, on) => {
    const rig = await startedRig({ $, on })
    const drawing = await mountBand(rig, { surface })

    const reading = await readBand(drawing)

    expect(reading.line, 'the band line').toBe(COLD_LINE)
    expect(reading.isDim, 'the line is dim').toBe(true)
    expect(reading.button?.label, 'a Compact button').toBe('Compact')
    expect(reading.button?.key, 'the Compact button carries a key so that it can be pressed').toBeDefined()
    await drawing.unmount()
  })

  test(`on ${surface}: the last effort outlives the turn and the next judgment replaces it`, async ($, on) => {
    const rig = await startedRig({ $, on })

    await judgeOnePrompt(rig, { reply: 'medium', turnId: 'turn-1' })
    expect(await bandLine(rig, { surface }), 'kept after the turn ended').toBe('effort medium · cache cold')

    replyWith(rig, 'low')
    await submitPrompt(rig)

    expect(await bandLine(rig, { surface }), 'replaced by the next judgment').toBe('effort low · cache cold')
  })

  test(`on ${surface}: a judgment that fails before any success leaves the effort as "—"`, async ($, on) => {
    const rig = await startedRig({ $, on })
    rig.judgeReply = { kind: 'denied' }

    await submitPrompt(rig)

    expect(rig.judgeCalls, 'the judge was asked').toHaveLength(1)
    expect(await bandLine(rig, { surface }), 'the band line').toBe(COLD_LINE)
  })

  for (const cacheCase of CACHE_CASES) {
    test(`on ${surface}: with the cache ${cacheCase.name} the band reads "${cacheCase.expected}"`, async ($, on) => {
      const rig = await startedRig({ $, on })
      await measureCache(rig, cacheFor(rig, cacheCase))

      expect(await bandLine(rig, { surface }), 'the band line').toBe(cacheCase.expected)
    })
  }

  test(`on ${surface}: the band shows the judged effort and the countdown together`, async ($, on) => {
    const rig = await startedRig({ $, on })
    await judgeOnePrompt(rig, { reply: 'high', turnId: 'turn-1' })
    await measureCache(rig, warmCache(rig, 270_000))

    expect(await bandLine(rig, { surface }), 'the band line').toBe('effort high · cache 4:30')
  })

  test(`on ${surface}: the countdown moves once a second with the clock, then the cache reads cold`, async ($, on) => {
    const rig = await startedRig({ $, on })
    await measureCache(rig, warmCache(rig, 300_000))
    const drawing = await mountBand(rig, { surface })

    expect(await readLine(drawing), 'at the start').toBe('effort — · cache 5:00')
    await rig.clock.advance(1000)
    expect(await readLine(drawing), 'one second later').toBe('effort — · cache 4:59')
    await rig.clock.advance(298_000)
    expect(await readLine(drawing), 'a second before expiry').toBe('effort — · cache 0:01')
    await rig.clock.advance(1000)
    expect(await readLine(drawing), 'at expiry').toBe(COLD_LINE)
    await drawing.unmount()
  })

  test(`on ${surface}: a new cache measurement restarts the countdown`, async ($, on) => {
    const rig = await startedRig({ $, on })
    await measureCache(rig, warmCache(rig, 300_000))
    const drawing = await mountBand(rig, { surface })
    await rig.clock.advance(100_000)
    expect(await readLine(drawing), 'partway down').toBe('effort — · cache 3:20')

    await measureCache(rig, warmCache(rig, 300_000))
    await rig.clock.advance(1000)

    expect(await readLine(drawing), 'counting again from five minutes').toBe('effort — · cache 4:59')
    await drawing.unmount()
  })

  test(`on ${surface}: a survey holds the band, so the hook answers with next(e) and draws no row`, async ($, on) => {
    const rig = await startedRig({ $, on })

    expect(await bandLine(rig, { surface }), 'without a survey the row is drawn').toBe(COLD_LINE)
    await expectBandAbsent(rig, { surface, props: { hasSurvey: true } })
  })

  test(`on ${surface}: a switched-off mod draws no row until it is switched on again`, async ($, on) => {
    const rig = await startedRig({ $, on })

    await runCommand(rig, { command: 'auto-effort', args: 'off' })
    await expectBandAbsent(rig, { surface })
    await runCommand(rig, { command: 'auto-effort', args: 'on' })

    expect(await bandLine(rig, { surface }), 'switched on again, the row is back').toBe(COLD_LINE)
  })

  test(`on ${surface}: the row is drawn while a turn runs and while the band is collapsed`, async ($, on) => {
    const rig = await startedRig({ $, on })

    const line = await bandLine(rig, { surface, props: { isWorking: true, isCollapsed: true } })

    expect(line, 'the band line').toBe(COLD_LINE)
  })
}

for (const surface of SURFACES) {
  defineBandTests(surface)
}
