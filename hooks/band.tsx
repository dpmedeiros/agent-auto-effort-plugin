import type { Effort } from './judge'

/** `expiresAt` is in `$.clock.now()` milliseconds. */
export type CacheFigures = { isWarm: boolean; expiresAt?: number }

const SEPARATOR = ' · '
const NO_EFFORT = '—'
const COLD = 'cold'

/** `m:ss` from whole seconds, rounded down; no time left is `0:00`; minutes are never wrapped into hours. */
export function formatCountdown(msLeft: number): string {
  const seconds = msLeft > 0 ? Math.floor(msLeft / 1000) : 0
  const minutes = Math.floor(seconds / 60)

  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`
}

/** The band's line: the effort in force and the time left in the prompt cache, or `cold` once it is gone. */
export function bandText(effort: Effort | undefined, cache: CacheFigures | undefined, now: number): string {
  return `effort ${effort ?? NO_EFFORT}${SEPARATOR}cache ${cacheLabel(cache, now)}`
}

function cacheLabel(cache: CacheFigures | undefined, now: number): string {
  if (cache === undefined || !cache.isWarm || cache.expiresAt === undefined || cache.expiresAt <= now) {
    return COLD
  }

  return formatCountdown(cache.expiresAt - now)
}
