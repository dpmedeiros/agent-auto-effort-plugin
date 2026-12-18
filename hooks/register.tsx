import { atom, read, update } from 'claude-code'
import type {
  EngineInterface,
  PluginOptions,
  PromptSubmitInput,
  Register,
  SessionPromptCache,
  Timer,
  TurnStepInput,
} from 'claude-code'

import { bandText } from './band'
import type { CacheFigures } from './band'
import { EFFORTS, judgeEffort } from './judge'
import type { CompleteFn, Effort, JudgeSettings } from './judge'

const COMMAND_NAME = 'auto-effort'
const FLAG_KEY = 'auto-effort.enabled'
const DEFAULT_MODEL = 'haiku'
const TICK_MS = 1000
const PERSON_ORIGINS: readonly string[] = ['composer', 'bridge']
const USAGE = `Usage: /${COMMAND_NAME} on | off | status`
const WAIT_TOAST = 'Wait for the turn to finish, then press Compact.'

// What the band reads, held by the engine so that a reload keeps it. The contract is types/index.d.ts.
const lastEffort = atom({ plugin: 'auto-effort', key: 'effort' } as const, null)
const promptCache = atom({ plugin: 'auto-effort', key: 'cache' } as const, null)
const clockNow = atom({ plugin: 'auto-effort', key: 'now' } as const, 0)

type Submission = Pick<PromptSubmitInput, 'command' | 'isMeta' | 'turnId' | 'origin'>

export const register: Register = (on, options) => {
  const settings = settingsFrom(options)
  let chosen: Effort | undefined
  let ticker: Timer | undefined

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND_NAME,
      description: 'Switch automatic reasoning-effort selection on or off, or show its state.',
      argumentHint: '[on|off|status]',
    })
    await refreshClock($)
    ticker?.cancel()
    ticker = $.clock.every(TICK_MS, () => refreshClock($))

    return next(e)
  })

  on('command.run', { command: COMMAND_NAME }, ($, e) => answerCommand($, e.args))

  on('prompt.submit', async ($, e, next) => {
    if (await shouldJudge($, e)) {
      chosen = await judgePrompt($, e.text, settings)
    }

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    return yield* next(withChosenEffort(e, chosen))
  })

  // Only the main loop's completion forgets the choice; a subagent's must not.
  on('turn.complete', async (_, e, next) => {
    try {
      return await next(e)
    } finally {
      if (e.agentId === undefined) {
        chosen = undefined
      }
    }
  })

  on('session.measure', { changed: 'promptCache' }, async ($, e, next) => {
    await recordCache($, e.promptCache)

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await isEnabled($))) {
      return next(e)
    }

    const line = await currentLine($)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box>
        <Text dimColor>{`${line} `}</Text>
        <Button key="compact" label="Compact" onPress={() => pressCompact($)} />
      </Box>
    )
  })
}

function settingsFrom(options: PluginOptions): JudgeSettings {
  return {
    model: modelOption(options.judgeModel),
    min: effortOption(options.minEffort, 'low'),
    max: effortOption(options.maxEffort, 'high'),
  }
}

function modelOption(value: unknown): string {
  return typeof value === 'string' && value.trim() !== '' ? value : DEFAULT_MODEL
}

function effortOption(value: unknown, fallback: Effort): Effort {
  return EFFORTS.find(effort => effort === value) ?? fallback
}

async function isEnabled($: EngineInterface): Promise<boolean> {
  return (await $.store.get(FLAG_KEY)) !== false
}

function isOwnPrompt(e: Submission): boolean {
  const isPerson = PERSON_ORIGINS.includes(e.origin.kind)

  return isPerson && e.command === undefined && !e.isMeta && e.turnId === undefined
}

async function shouldJudge($: EngineInterface, e: Submission): Promise<boolean> {
  return isOwnPrompt(e) && (await isEnabled($))
}

function completeVia($: EngineInterface): CompleteFn {
  return request => $.model.complete(request)
}

// The band keeps the last effort the judge chose: a failed judgment chooses nothing and leaves it as it was.
async function judgePrompt($: EngineInterface, text: string, settings: JudgeSettings): Promise<Effort | undefined> {
  const effort = await judgeEffort(completeVia($), text, settings)

  if (effort !== undefined) {
    await update($, lastEffort, () => effort)
  }

  return effort
}

function withChosenEffort(step: TurnStepInput, chosen: Effort | undefined): TurnStepInput {
  const isMainLoop = step.agentId === undefined
  const isReplaceable = isMainLoop && step.effort !== undefined && chosen !== undefined

  return isReplaceable ? { ...step, effort: chosen } : step
}

async function answerCommand($: EngineInterface, args: string): Promise<{ text: string }> {
  const request = args.trim()

  if (request === 'on' || request === 'off') {
    await $.store.set(FLAG_KEY, request === 'on')

    return { text: `auto-effort is now ${request}.` }
  }

  if (request === '' || request === 'status') {
    return { text: `auto-effort is ${(await isEnabled($)) ? 'on' : 'off'}.` }
  }

  return { text: USAGE }
}

async function refreshClock($: EngineInterface): Promise<void> {
  const now = await $.clock.now()

  await update($, clockNow, () => now)
}

async function recordCache($: EngineInterface, measured: SessionPromptCache | undefined): Promise<void> {
  const figures = cacheFigures(measured)

  await update($, promptCache, () => figures)
  await refreshClock($)
}

function cacheFigures(measured: SessionPromptCache | undefined): CacheFigures | null {
  if (measured === undefined) {
    return null
  }

  return measured.expiresAt === undefined
    ? { isWarm: measured.isWarm }
    : { isWarm: measured.isWarm, expiresAt: measured.expiresAt }
}

async function currentLine($: EngineInterface): Promise<string> {
  const effort = await read($, lastEffort)
  const cache = await read($, promptCache)
  const now = await read($, clockNow)

  return bandText(effort ?? undefined, cache ?? undefined, now)
}

// Does not await: a compaction outlasts the press hook's 10 s budget, so the press returns at once and the
// outcome is toasted when the compaction ends. compactToast catches every rejection, so nothing goes unhandled.
function pressCompact($: EngineInterface): void {
  void compactToast($).then(toast => {
    if (toast !== undefined) {
      $.ui.toast(toast)
    }
  })
}

// The text to toast after a compaction attempt, or undefined when it ran and there is nothing to say.
async function compactToast($: EngineInterface): Promise<string | undefined> {
  try {
    const result = await $.session.compact()

    return result.skip === undefined ? undefined : `Compact skipped: ${result.skip}`
  } catch {
    return WAIT_TOAST
  }
}
