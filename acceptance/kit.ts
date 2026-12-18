// Test-only support for the auto-effort acceptance suite. It stands in for the engine beneath the mod
// (the judge model, the store, the clock, the turn loop) and records what reached each stand-in, so a
// test observes the mod only through what the engine would see. It holds no behavior of the mod.
import { expect, mock } from 'claude-code/testing'
import type { Engine, MockClock, Plugin } from 'claude-code/testing'
import type {
  CommandRunInput,
  CommandSpec,
  ModelCompleteInput,
  On,
  OpEventResult,
  PromptOrigin,
  PromptSubmitInput,
  PromptSubmitResult,
  SessionCompactInput,
  SessionPromptCache,
  TurnCompleteInput,
  TurnStepChunk,
  TurnStepInput,
  TurnStepResult,
} from 'claude-code'

export const PLUGIN = 'auto-effort'
export const FLAG_KEY = 'auto-effort.enabled'
export const START_MS = 1_000_000
export const PERSON: PromptOrigin = { kind: 'composer' }
export const SESSION_MODEL = 'session-model'
export const ENGINE_ANSWER = 'engine answer'
export const SURFACES = ['terminal', 'desktop'] as const

export type Surface = (typeof SURFACES)[number]
export type Effort = 'low' | 'medium' | 'high' | 'xhigh'

const OBSERVER_KEY = 'observer.trace'
const USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const SUMMARY_MESSAGE = { role: 'user', text: 'summary of the conversation', toolUses: [] } as const
const PRESENTATION = { isFullscreen: false, columns: 80 } as const
const BAND_PROPS = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 10,
  bodyColumns: 80,
  scroll: { offset: 0, bodyRows: 10 },
  view: {},
} as const

export type JudgeReply =
  | { kind: 'text'; text: string }
  | { kind: 'empty-reply' }
  | { kind: 'aborted' }
  | { kind: 'api-error' }
  | { kind: 'denied' }

export type CompactBehavior = { kind: 'unavailable' } | { kind: 'skip'; reason: string } | { kind: 'compacts' }

export type StoreWrite = { operation: 'set' | 'delete'; key: string }

export type TraceLink = { plugin: string; outcome: string }

/** What the stand-ins beneath the mod hold and have recorded. Tests read it; only the stand-ins write to it. */
export type Rig = {
  $: Engine
  clock: MockClock
  judgeReply: JudgeReply
  judgeCalls: ModelCompleteInput[]
  log: string[]
  toasts: string[]
  commands: CommandSpec[]
  engineCommands: CommandRunInput[]
  submits: PromptSubmitInput[]
  steps: TurnStepInput[]
  completes: TurnCompleteInput[]
  compacts: SessionCompactInput[]
  entries: Map<string, unknown>
  writes: StoreWrite[]
  traces: TraceLink[][]
  cache: SessionPromptCache | undefined
}

export type RigSetup = {
  $: Engine
  on: On
  compact?: CompactBehavior
  store?: ReadonlyMap<string, unknown>
  now?: number
}

export function createRig(setup: RigSetup): Rig {
  const { $, on, compact = { kind: 'unavailable' }, store = new Map(), now = START_MS } = setup
  const rig: Rig = {
    $,
    clock: mock.clock(on, { now }),
    judgeReply: { kind: 'text', text: 'medium' },
    judgeCalls: [],
    log: [],
    toasts: [],
    commands: [],
    engineCommands: [],
    submits: [],
    steps: [],
    completes: [],
    compacts: [],
    entries: new Map(store),
    writes: [],
    traces: [],
    cache: undefined,
  }

  registerJudge(rig, on)
  registerStore(rig, on)
  registerEngineEvents(rig, on)
  registerEngineCalls(rig, on)
  registerCompact(rig, on, compact)

  return rig
}

function registerJudge(rig: Rig, on: On): void {
  on('model.complete', (_, e) => answerJudge(rig, e))
}

function answerJudge(rig: Rig, request: ModelCompleteInput): OpEventResult<'model.complete'> {
  rig.judgeCalls.push(request)
  rig.log.push('judge')

  return judgeAnswer(rig.judgeReply)
}

function judgeAnswer(reply: JudgeReply): OpEventResult<'model.complete'> {
  switch (reply.kind) {
    case 'text':
      return { value: { isAnswered: true, text: reply.text, usage: USAGE } }
    case 'empty-reply':
      return { value: { isAnswered: false, reason: 'empty-reply', usage: USAGE } }
    case 'aborted':
      return { value: { isAnswered: false, reason: 'aborted', usage: USAGE } }
    case 'api-error':
      return { value: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded', usage: USAGE } }
    case 'denied':
      return { deny: 'the judge call was refused' }
  }
}

function registerStore(rig: Rig, on: On): void {
  on('store.get', (_, e) => ({ value: rig.entries.get(e.key), version: e.isVersioned ? 1 : undefined }))
  on('store.set', (_, e) => writeStore(rig, { operation: 'set', key: e.key, value: e.value }))
  on('store.delete', (_, e) => writeStore(rig, { operation: 'delete', key: e.key, value: undefined }))
  on('store.keys', () => ({ value: [...rig.entries.keys()] }))
}

function writeStore(rig: Rig, { operation, key, value }: StoreWrite & { value: unknown }): { value: undefined } {
  if (key === OBSERVER_KEY) {
    rig.traces.push(value as TraceLink[])

    return { value: undefined }
  }

  rig.writes.push({ operation, key })
  if (operation === 'set') {
    rig.entries.set(key, value)
  } else {
    rig.entries.delete(key)
  }

  return { value: undefined }
}

function registerEngineEvents(rig: Rig, on: On): void {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => engineSubmit(rig, e))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.step', async function* (_, e) {
    return yield* engineStep(rig, e)
  })
  on('turn.complete', (_, e) => engineComplete(rig, e))
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('command.run', (_, e) => engineCommand(rig, e))
}

function engineSubmit(rig: Rig, e: PromptSubmitInput): PromptSubmitResult {
  rig.submits.push(e)
  rig.log.push('submit')

  return { text: e.text, context: e.context }
}

export function stepChunk(): TurnStepChunk {
  return { kind: 'text', index: 0, text: ENGINE_ANSWER }
}

export function stepResult(step: TurnStepInput): TurnStepResult {
  return {
    turnId: step.turnId,
    index: step.index,
    answer: ENGINE_ANSWER,
    toolUses: [],
    stopReason: 'end_turn',
    usage: null,
  }
}

async function* engineStep(rig: Rig, e: TurnStepInput): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  rig.steps.push(e)
  rig.log.push('step')
  yield stepChunk()

  return stepResult(e)
}

function engineComplete(rig: Rig, e: TurnCompleteInput): { text: string } {
  rig.completes.push(e)

  return { text: `engine closed ${e.turnId}` }
}

function engineCommand(rig: Rig, e: CommandRunInput): { text: string } {
  rig.engineCommands.push(e)

  return { text: `ENGINE ${e.command}` }
}

function registerEngineCalls(rig: Rig, on: On): void {
  on('command.register', (_, e) => registerCommand(rig, e))
  on('session.usage', () => ({ value: usageOf(rig) }))
  on('ui.toast', (_, e) => recordToast(rig, e.text))
  on('ui.log', () => ({ value: undefined }))
  on('ui.notice', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
}

function registerCommand(rig: Rig, spec: CommandSpec): { value: { command: string } } {
  rig.commands.push(spec)

  return { value: { command: spec.name } }
}

function usageOf(rig: Rig) {
  const usage = { startedAt: 0, context: { window: 200_000 }, rateLimits: [] }

  return rig.cache === undefined ? usage : { ...usage, promptCache: rig.cache }
}

function recordToast(rig: Rig, text: string): { value: undefined } {
  rig.toasts.push(text)

  return { value: undefined }
}

function registerCompact(rig: Rig, on: On, behavior: CompactBehavior): void {
  if (behavior.kind === 'unavailable') {
    return
  }

  on('session.compact', (_, e) => answerCompact(rig, e, behavior))
}

function answerCompact(rig: Rig, e: SessionCompactInput, behavior: CompactBehavior) {
  rig.compacts.push(e)

  return behavior.kind === 'skip' ? { skip: behavior.reason } : { messages: [SUMMARY_MESSAGE] }
}

/** An inline plugin above the mod that reports how the mod's own `prompt.submit` hook settled. */
export const OBSERVER: Plugin = {
  name: 'observer',
  tier: 'prepend',
  register(on) {
    on('prompt.submit', async ($, e, next) => {
      const result = await next(e)
      const links = next.trace.map(link => ({ plugin: link.plugin, outcome: link.outcome }))
      await $.store.set('observer.trace', links)

      return result
    })
  },
}

export async function startSession(rig: Rig): Promise<void> {
  await rig.$.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
}

/** A rig whose session has started, as every prompt the engine raises is preceded by `session.start`. */
export async function openRig(setup: RigSetup): Promise<Rig> {
  const rig = createRig(setup)
  await startSession(rig)

  return rig
}

export type PromptOverrides = Partial<Omit<PromptSubmitInput, 'wait'>>

export type SubmitOutcome = {
  sent: PromptSubmitInput
  result: PromptSubmitResult
  forwarded: PromptSubmitInput | undefined
  modOutcome: string | undefined
}

/** Raises `prompt.submit` as the engine does for a person's Enter, unless the overrides say otherwise. */
export async function submitPrompt(rig: Rig, overrides: PromptOverrides = {}): Promise<SubmitOutcome> {
  const sent: PromptSubmitInput = { text: 'Rename the helper in utils.ts', wait: false, origin: PERSON, ...overrides }
  const seenBefore = rig.submits.length
  const tracesBefore = rig.traces.length

  const result = await rig.$.prompt.submit(sent)

  const forwarded = rig.submits.length > seenBefore ? rig.submits[rig.submits.length - 1] : undefined
  const trace = rig.traces.length > tracesBefore ? rig.traces[rig.traces.length - 1] : []
  const modOutcome = trace.find(link => link.plugin === PLUGIN)?.outcome

  return { sent, result, forwarded, modOutcome }
}

export async function startTurn(rig: Rig, turnId: string): Promise<void> {
  await rig.$.turn.start({ text: '', turnId })
}

export type StepSpec = {
  turnId: string
  index?: number
  effort?: TurnStepInput['effort']
  agentId?: string
  messageCount?: number
}

export type StepOutcome = {
  sent: TurnStepInput
  forwarded: TurnStepInput | undefined
  chunks: TurnStepChunk[]
  result: TurnStepResult | undefined
}

/** Raises one `turn.step` and drains its stream, reading the chunks and the result it ends on. */
export async function runStep(rig: Rig, spec: StepSpec): Promise<StepOutcome> {
  const { turnId, index = 0, effort, agentId, messageCount = 3 } = spec
  const sent: TurnStepInput = {
    turnId,
    index,
    model: SESSION_MODEL,
    messageCount,
    ...(effort === undefined ? {} : { effort }),
    ...(agentId === undefined ? {} : { agentId }),
  }
  const seenBefore = rig.steps.length

  const stream = rig.$.turn.step(sent)
  const chunks: TurnStepChunk[] = []
  let item = await stream.next()
  while (!item.done) {
    chunks.push(item.value)
    item = await stream.next()
  }

  const forwarded = rig.steps.length > seenBefore ? rig.steps[rig.steps.length - 1] : undefined

  return { sent, forwarded, chunks, result: item.value }
}

export type CompleteSpec = { turnId: string; agentId?: string; reason?: 'answer' | 'aborted' | 'error' }

export type CompleteOutcome = {
  sent: TurnCompleteInput
  result: { text: string }
  forwarded: TurnCompleteInput | undefined
}

export async function completeTurn(rig: Rig, spec: CompleteSpec): Promise<CompleteOutcome> {
  const { turnId, agentId, reason = 'answer' } = spec
  const sent: TurnCompleteInput = {
    answer: 'done',
    durationMs: 5,
    isAborted: reason === 'aborted',
    turnId,
    reason,
    ...(agentId === undefined ? {} : { agentId }),
  }
  const seenBefore = rig.completes.length

  const result = await rig.$.turn.complete(sent)

  const forwarded = rig.completes.length > seenBefore ? rig.completes[rig.completes.length - 1] : undefined

  return { sent, result, forwarded }
}

export type CommandSpecInput = { command: string; args: string }

export async function runCommand(rig: Rig, { command, args }: CommandSpecInput) {
  return rig.$.command.run({ command, args, origin: PERSON, presentation: PRESENTATION })
}

export function replyWith(rig: Rig, text: string): void {
  rig.judgeReply = { kind: 'text', text }
}

export type JudgedTurn = { reply: string; turnId: string }

/** A person prompt the judge answers with `reply`, then the turn it starts: the engine's order of events. */
export async function beginJudgedTurn(rig: Rig, { reply, turnId }: JudgedTurn): Promise<void> {
  replyWith(rig, reply)
  await submitPrompt(rig)
  await startTurn(rig, turnId)
}

export async function expectStepContinuedAt(rig: Rig, spec: StepSpec, expected: Effort): Promise<void> {
  const step = await runStep(rig, spec)

  expect(step.forwarded, 'the step reached the engine').toBeDefined()
  expect(step.forwarded, 'only the effort changed').toEqual({ ...step.sent, effort: expected })
}

export async function expectStepUntouched(rig: Rig, spec: StepSpec): Promise<void> {
  const step = await runStep(rig, spec)

  expect(step.forwarded, 'the step reached the engine').toBeDefined()
  expect(step.forwarded, 'the step passed through unchanged').toEqual(step.sent)
}

export type AppliedLevel = { reply: string; expected: Effort }

/** One judged prompt, then a main-loop step at `max` (never a level the judge can choose), read at the engine. */
export async function expectAppliedLevel(rig: Rig, { reply, expected }: AppliedLevel): Promise<void> {
  await beginJudgedTurn(rig, { reply, turnId: 'turn-1' })

  expect(rig.judgeCalls, 'the judge was asked').toHaveLength(1)
  await expectStepContinuedAt(rig, { turnId: 'turn-1', effort: 'max' }, expected)
}

export function warmCache(rig: Rig, msLeft: number, ttl: '5m' | '1h' = '5m'): SessionPromptCache {
  return { isWarm: true, expiresAt: rig.clock.now() + msLeft, ttl }
}

export function coldCache(): SessionPromptCache {
  return { isWarm: false, ttl: '5m' }
}

/** Raises the engine's prompt-cache measurement, with `$.session.usage()` answering the same figures. */
export async function measureCache(rig: Rig, promptCache: SessionPromptCache | undefined): Promise<void> {
  rig.cache = promptCache
  await rig.$.session.measure({
    context: { window: 200_000 },
    rateLimits: [],
    ...(promptCache === undefined ? {} : { promptCache }),
    changed: ['promptCache'],
  })
}

export type BandSpec = {
  surface: Surface
  props?: Partial<{ hasSurvey: boolean; isCollapsed: boolean; isWorking: boolean }>
}

export async function mountBand(rig: Rig, { surface, props = {} }: BandSpec) {
  return rig.$.ui.mount({
    plugin: PLUGIN,
    surface,
    component: 'AbovePrompt',
    props: { ...BAND_PROPS, ...props },
  })
}

export type BandDrawing = Awaited<ReturnType<typeof mountBand>>

export type BandReading = {
  line: string | undefined
  isDim: boolean
  button: { key: string | undefined; label: unknown } | undefined
}

/** What the band shows: its effort and cache line, whether that line is dim, and its Compact button. */
export async function readBand(drawing: BandDrawing): Promise<BandReading> {
  const line = await drawing.find({ type: 'Text', text: /effort/ })
  const button = await drawing.find({ type: 'Button', text: /Compact/ })

  return {
    line: line?.text.trim(),
    isDim: line?.props.dimColor === true,
    button: button === undefined ? undefined : { key: button.key, label: button.props.label },
  }
}
