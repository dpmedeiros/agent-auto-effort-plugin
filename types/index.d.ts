export type AutoEffortLevel = 'low' | 'medium' | 'high' | 'xhigh'

/** Prompt-cache figures from the engine's measurement; `expiresAt` is in `$.clock.now()` milliseconds. */
export type AutoEffortCache = { isWarm: boolean; expiresAt?: number }

declare module 'claude-code' {
  interface PluginState {
    /** What the band reads: the last effort the judge chose, the cache figures and the clock value last read. */
    'auto-effort': {
      effort: AutoEffortLevel | null
      cache: AutoEffortCache | null
      now: number
    }
  }
}
