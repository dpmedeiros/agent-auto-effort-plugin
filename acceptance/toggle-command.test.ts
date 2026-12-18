// Acceptance: B7 (the /auto-effort command and its persisted flag).
import { expect, test } from 'claude-code/testing'

import { FLAG_KEY, createRig, runCommand, startSession, submitPrompt } from './kit'
import type { Rig } from './kit'

const ON_WORD = /\bon\b/i
const OFF_WORD = /\boff\b/i
const OTHER_ARGS = ['sideways', 'enable', 'on off', '--help']

// The persistence tests below read what the test before them stored, as a second session would read it.
// They are order dependent on purpose: a reload is a fresh load of the mod over the store the last one left.
const persisted = new Map<string, unknown>()

async function ask(rig: Rig, args: string): Promise<{ text?: string }> {
  return runCommand(rig, { command: 'auto-effort', args })
}

function carryStore(rig: Rig): void {
  persisted.clear()
  rig.entries.forEach((value, key) => persisted.set(key, value))
}

function storedKeys(rig: Rig): string[] {
  return rig.writes.map(write => write.key)
}

async function expectJudged(rig: Rig, expectedCalls: number): Promise<void> {
  await submitPrompt(rig)

  expect(rig.judgeCalls, `the judge has been called ${expectedCalls} time(s)`).toHaveLength(expectedCalls)
}

test('session start registers /auto-effort with a one-line description and goes on', async ($, on) => {
  const rig = createRig({ $, on })

  const started = await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })

  expect(started, 'session start continues to the engine').toEqual({ cwd: '/work' })
  expect(rig.commands, 'one command is registered').toHaveLength(1)
  expect(rig.commands[0]?.name, 'the command name').toBe('auto-effort')
  expect(rig.commands[0]?.description.trim().length, 'the description is not empty').toBeGreaterThan(0)
  expect(rig.commands[0]?.description, 'the description is one line').not.toMatch(/\n/)
})

test('"off" answers that the mod is off, stores the flag and stops judging prompts', async ($, on) => {
  const rig = createRig({ $, on })
  await startSession(rig)

  const answer = await ask(rig, 'off')

  expect(answer.text, 'the answer says the new state').toMatch(OFF_WORD)
  expect(rig.engineCommands, 'the mod answered its own command').toHaveLength(0)
  expect(storedKeys(rig), 'the flag is stored').toContain(FLAG_KEY)
  await expectJudged(rig, 0)
})

test('"on" after "off" answers that the mod is on, stores the flag and judges prompts again', async ($, on) => {
  const rig = createRig({ $, on })
  await startSession(rig)
  await ask(rig, 'off')
  const writesAfterOff = rig.writes.length

  const answer = await ask(rig, 'on')

  expect(answer.text, 'the answer says the new state').toMatch(ON_WORD)
  expect(rig.writes.length, 'the flag is stored again').toBeGreaterThan(writesAfterOff)
  await expectJudged(rig, 1)
})

test('"on" while already on answers that the mod is on and stores the flag', async ($, on) => {
  const rig = createRig({ $, on })
  await startSession(rig)

  const answer = await ask(rig, 'on')

  expect(answer.text, 'the answer says the state').toMatch(ON_WORD)
  expect(storedKeys(rig), 'the flag is stored').toContain(FLAG_KEY)
  await expectJudged(rig, 1)
})

const STATUS_FORMS = [
  { form: 'empty arguments', args: '' },
  { form: '"status"', args: 'status' },
]

for (const { form, args } of STATUS_FORMS) {
  test(`${form} answer the current state, on and off, and store nothing`, async ($, on) => {
    const rig = createRig({ $, on })
    await startSession(rig)

    const whenOn = await ask(rig, args)
    expect(rig.writes, 'a status question stores nothing').toHaveLength(0)
    await ask(rig, 'off')
    const writesAfterOff = rig.writes.length
    const whenOff = await ask(rig, args)

    expect(whenOn.text, 'on by default: an absent flag means on').toMatch(ON_WORD)
    expect(whenOff.text, 'off after "off"').toMatch(OFF_WORD)
    expect(whenOff.text, 'the two states read differently').not.toBe(whenOn.text)
    expect(rig.writes.length, 'a status question stores nothing').toBe(writesAfterOff)
  })
}

for (const args of OTHER_ARGS) {
  test(`unknown arguments "${args}" answer with usage, store nothing and keep the state`, async ($, on) => {
    const rig = createRig({ $, on })
    await startSession(rig)

    const answer = await ask(rig, args)

    expect(answer.text, 'usage names "on"').toMatch(ON_WORD)
    expect(answer.text, 'usage names "off"').toMatch(OFF_WORD)
    expect(rig.writes, 'nothing was stored').toHaveLength(0)
    expect(rig.engineCommands, 'the mod answered its own command').toHaveLength(0)
    await expectJudged(rig, 1)
  })

  test(`unknown arguments "${args}" leave a switched-off mod off`, async ($, on) => {
    const rig = createRig({ $, on })
    await startSession(rig)
    await ask(rig, 'off')
    expect(storedKeys(rig), 'the mod was switched off first').toContain(FLAG_KEY)
    const writesAfterOff = rig.writes.length

    await ask(rig, args)

    expect(rig.writes.length, 'nothing more was stored').toBe(writesAfterOff)
    await expectJudged(rig, 0)
  })
}

test('another slash command is left to the engine unchanged', async ($, on) => {
  const rig = createRig({ $, on })
  await startSession(rig)
  const own = await ask(rig, 'status')

  const other = await runCommand(rig, { command: 'compact', args: 'the plan' })

  const reached = rig.engineCommands.map(command => command.command)

  expect(own.text, 'the mod answers its own command').toMatch(ON_WORD)
  expect(reached, 'only the other command reached the engine').toEqual(['compact'])
  expect(rig.engineCommands[0]?.args, 'its arguments are untouched').toBe('the plan')
  expect(other, 'the chain answers what the engine answered').toEqual({ text: 'ENGINE compact' })
})

test('persistence 1 of 3: switching off leaves the flag in the store for the next session', async ($, on) => {
  const rig = createRig({ $, on })
  await startSession(rig)

  await ask(rig, 'off')

  expect([...rig.entries.keys()], 'the flag is in the store').toContain(FLAG_KEY)
  carryStore(rig)
})

test('persistence 2 of 3: a reload over the stored flag starts off, and "on" stores the change', async ($, on) => {
  expect(persisted.size, 'the previous test left a stored flag to reload over').toBeGreaterThan(0)
  const rig = createRig({ $, on, store: persisted })
  await startSession(rig)

  const status = await ask(rig, 'status')

  expect(status.text, 'the reloaded mod is still off').toMatch(OFF_WORD)
  await expectJudged(rig, 0)
  await ask(rig, 'on')
  carryStore(rig)
})

test('persistence 3 of 3: a reload after switching on judges prompts again', async ($, on) => {
  const rig = createRig({ $, on, store: persisted })
  await startSession(rig)

  const status = await ask(rig, 'status')

  expect(status.text, 'the reloaded mod is on').toMatch(ON_WORD)
  await expectJudged(rig, 1)
})
