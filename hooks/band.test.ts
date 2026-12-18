import { describe, expect, test } from 'claude-code/testing'
import { bandText, formatCountdown } from './band'
import type { Effort } from './judge'

// Every expected string below is written out whole. The separator is a space, U+00B7 and a space; the
// missing-effort mark is U+2014. Written as escapes so a look-alike character cannot pass for either.

// ---------------------------------------------------------------------------------------------------------------
// formatCountdown
// ---------------------------------------------------------------------------------------------------------------

type Countdown = readonly [msLeft: number, expected: string]

// The seconds come from the whole remaining time cut down, never rounded: rounding to nearest turns 1,500 into 2
// and 59,999 into a "0:60", rounding up turns 999 into 1.
const ROUNDED_DOWN: readonly Countdown[] = [
  [0.5, '0:00'],
  [999, '0:00'],
  [1000, '0:01'],
  [1500, '0:01'],
  [1999, '0:01'],
  [59_999, '0:59'],
  [119_999, '1:59'],
]

// Seconds always take two digits, minutes take as many as they need.
const LAID_OUT: readonly Countdown[] = [
  [5000, '0:05'],
  [10_000, '0:10'],
  [60_000, '1:00'],
  [65_000, '1:05'],
  [300_000, '5:00'],
  [599_000, '9:59'],
  [600_000, '10:00'],
]

// Minutes are not wrapped into hours.
const UNWRAPPED: readonly Countdown[] = [
  [3_599_999, '59:59'],
  [3_600_000, '60:00'],
  [3_661_000, '61:01'],
]

const NOT_POSITIVE: readonly Countdown[] = [
  [0, '0:00'],
  [-1, '0:00'],
  [-1500, '0:00'],
  [-61_000, '0:00'],
]

describe('formatCountdown', () => {
  for (const [msLeft, expected] of ROUNDED_DOWN) {
    test(`rounds ${msLeft} ms down to whole seconds: ${expected}`, () => {
      expect(formatCountdown(msLeft)).toBe(expected)
    })
  }

  for (const [msLeft, expected] of LAID_OUT) {
    test(`writes ${msLeft} ms as minutes and two-digit seconds: ${expected}`, () => {
      expect(formatCountdown(msLeft)).toBe(expected)
    })
  }

  for (const [msLeft, expected] of UNWRAPPED) {
    test(`keeps counting minutes past an hour: ${msLeft} ms is ${expected}`, () => {
      expect(formatCountdown(msLeft)).toBe(expected)
    })
  }

  for (const [msLeft, expected] of NOT_POSITIVE) {
    test(`shows no time left for ${msLeft} ms: ${expected}`, () => {
      expect(formatCountdown(msLeft)).toBe(expected)
    })
  }
})

// ---------------------------------------------------------------------------------------------------------------
// bandText
// ---------------------------------------------------------------------------------------------------------------

// Not zero: a band that passes `expiresAt` straight to the countdown, without taking `now` off, would still pass at 0.
const NOW = 1_000_000

type EffortText = readonly [effort: Effort, expected: string]

const EVERY_LEVEL: readonly EffortText[] = [
  ['low', 'effort low · cache 1:05'],
  ['medium', 'effort medium · cache 1:05'],
  ['high', 'effort high · cache 1:05'],
  ['xhigh', 'effort xhigh · cache 1:05'],
]

describe('bandText', () => {
  describe('with a warm cache that expires ahead of now', () => {
    test('shows the effort and the time left until it expires', () => {
      const text = bandText('high', { isWarm: true, expiresAt: NOW + 65_000 }, NOW)

      expect(text).toBe('effort high · cache 1:05')
    })

    test('counts the time left from now, not from zero', () => {
      const text = bandText('high', { isWarm: true, expiresAt: NOW + 65_000 }, NOW + 60_000)

      expect(text).toBe('effort high · cache 0:05')
    })

    test('rounds the time left down to whole seconds', () => {
      const text = bandText('high', { isWarm: true, expiresAt: NOW + 59_999 }, NOW)

      expect(text).toBe('effort high · cache 0:59')
    })

    test('shows 0:00 while the cache is still one millisecond ahead', () => {
      const text = bandText('high', { isWarm: true, expiresAt: NOW + 1 }, NOW)

      expect(text).toBe('effort high · cache 0:00')
    })

    for (const [effort, expected] of EVERY_LEVEL) {
      test(`shows the effort ${effort} as it is`, () => {
        expect(bandText(effort, { isWarm: true, expiresAt: NOW + 65_000 }, NOW)).toBe(expected)
      })
    }
  })

  describe('when the cache is cold', () => {
    test('says cold for a warm cache that expires exactly now', () => {
      const text = bandText('high', { isWarm: true, expiresAt: NOW }, NOW)

      expect(text).toBe('effort high · cache cold')
    })

    test('says cold for a warm cache that expired before now', () => {
      const text = bandText('high', { isWarm: true, expiresAt: NOW - 1000 }, NOW)

      expect(text).toBe('effort high · cache cold')
    })

    test('says cold for a warm cache with no expiry time', () => {
      const text = bandText('high', { isWarm: true }, NOW)

      expect(text).toBe('effort high · cache cold')
    })

    test('says cold for a cache that is not warm, even when its expiry is ahead', () => {
      const text = bandText('high', { isWarm: false, expiresAt: NOW + 65_000 }, NOW)

      expect(text).toBe('effort high · cache cold')
    })

    test('says cold for a cache that is not warm and has no expiry time', () => {
      const text = bandText('high', { isWarm: false }, NOW)

      expect(text).toBe('effort high · cache cold')
    })

    test('says cold when there are no cache figures', () => {
      const text = bandText('high', undefined, NOW)

      expect(text).toBe('effort high · cache cold')
    })
  })

  describe('when no effort has been chosen', () => {
    test('shows a dash for the effort next to the time left', () => {
      const text = bandText(undefined, { isWarm: true, expiresAt: NOW + 65_000 }, NOW)

      expect(text).toBe('effort — · cache 1:05')
    })

    test('shows a dash for the effort next to a cold cache', () => {
      const text = bandText(undefined, undefined, NOW)

      expect(text).toBe('effort — · cache cold')
    })
  })
})
