import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { chooseEffort, requestLabel } from './submit.mjs'

const event = {
  hook_event_name: 'UserPromptSubmit',
  prompt: '💡'.repeat(2000) + 'omit this suffix',
  supported_reasoning_efforts: ['low', 'medium', 'high', 'xhigh'],
}
const enabled = { AUTO_EFFORT_OPENAI_API_KEY: 'fixture' }
const answer = text => async () => ({ isAnswered: true, text })
const pluginRoot = fileURLToPath(new URL('../../', import.meta.url))
const manifest = JSON.parse(await readFile(join(pluginRoot, 'plugin.json'), 'utf8'))
const hookConfig = JSON.parse(await readFile(join(pluginRoot, manifest.extensions['com.openai'].hooks), 'utf8'))
const submitCommand = hookConfig.hooks.UserPromptSubmit[0].hooks[0].command

async function createFixtureDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'auto effort test '))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

async function runSubmitHook({ path, root = pluginRoot }) {
  const inputPath = join(path, 'stdin')
  const outputPath = join(path, 'stdout')
  const errorPath = join(path, 'stderr')
  await symlink('/bin/sh', join(path, 'sh'))
  await writeFile(inputPath, JSON.stringify({
    ...event, prompt: 'fixture prompt', supported_reasoning_efforts: ['medium'],
  }))

  // Use file descriptors so the test also runs where Node cannot reopen child-process sockets as stdio.
  const child = spawn('/bin/sh', [
    '-c', 'exec /bin/sh -c "$1" < "$2" > "$3" 2> "$4"', 'submit-hook',
    submitCommand, inputPath, outputPath, errorPath,
  ], {
    env: { PATH: path, PLUGIN_ROOT: root, ...enabled },
    stdio: 'ignore',
    timeout: 8000,
  })
  const [status] = await once(child, 'close')
  const [stdout, stderr] = await Promise.all([readFile(outputPath, 'utf8'), readFile(errorPath, 'utf8')])
  return { status, stdout, stderr }
}

function blockingReason({ status, stdout, stderr }) {
  if (status === 2) {
    return stderr
  }

  assert.equal(status, 0, `Expected a blocking hook result, received exit ${status} with stderr: ${stderr}`)
  const output = stdout.trim() ? JSON.parse(stdout) : {}
  assert.equal(output.decision, 'block', 'The hook must block the submitted prompt')
  return output.reason
}

function assertNodeInstallationGuidance(reason) {
  assert.match(reason, /\binstall\b/iu)
  assert.match(reason, /\bnode(?:\.js)?\b/iu)
  assert.match(reason, /\b22\.18\b/u)
}

test('the judge receives only the shared rubric and 2,000 prompt characters', async () => {
  const effort = await chooseEffort(event, enabled, async (request, key) => {
    assert.equal(key, 'fixture')
    assert.equal(request.timeoutMs, 5000)
    assert.equal(request.maxTokens, 16)
    assert.match(request.prompt, /<prompt>\n💡/u)
    assert.equal(request.prompt.split('💡').length - 1, 2000)
    assert.doesNotMatch(request.prompt, /omit this suffix/u)
    return { isAnswered: true, text: 'HIGH.' }
  })
  assert.equal(effort, 'high')
})

test('the request uses one private, tool-free Responses call', async () => {
  const option = await requestLabel({
    model: 'test-small', prompt: 'only this text', maxTokens: 16, timeoutMs: 5000,
  }, 'fixture', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer fixture')
    assert.deepEqual(JSON.parse(options.body), {
      model: 'test-small',
      input: 'only this text',
      reasoning: { effort: 'none' },
      max_output_tokens: 16,
      store: false,
    })
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'low' }] }],
    })
  })
  assert.deepEqual(option, { isAnswered: true, text: 'low' })
})

test('bounds and model support control the selected effort', async () => {
  assert.equal(await chooseEffort(event, enabled, answer('xhigh')), 'high')
  assert.equal(await chooseEffort(event, { ...enabled, AUTO_EFFORT_MAX: 'xhigh' }, answer('xhigh')), 'xhigh')
  assert.equal(await chooseEffort({ ...event, supported_reasoning_efforts: ['low', 'high'] },
    enabled, answer('medium')), 'low')
  assert.equal(await chooseEffort(event, {
    ...enabled, AUTO_EFFORT_MIN: 'high', AUTO_EFFORT_MAX: 'low',
  }, async () => assert.fail('one allowed level needs no judge')), 'low')
})

test('disabled, unsupported, and command prompts make no judge call', async () => {
  let calls = 0
  const noCall = async () => { calls += 1; return { isAnswered: false } }
  assert.equal(await chooseEffort(event, {}, noCall), undefined)
  assert.equal(await chooseEffort({ ...event, supported_reasoning_efforts: undefined }, enabled, noCall), undefined)
  assert.equal(await chooseEffort({ ...event, supported_reasoning_efforts: ['max'] }, enabled, noCall), undefined)
  assert.equal(await chooseEffort({ ...event, prompt: ' /compact' }, enabled, noCall), undefined)
  assert.equal(calls, 0)
})

test('a judge error or an invalid label leaves the session effort in effect', async () => {
  assert.equal(await chooseEffort(event, enabled, answer('low or high')), undefined)
  assert.equal(await chooseEffort(event, enabled, async () => { throw new Error('judge error') }), undefined)
})

test('the registered hook blocks and explains how to install Node when Node is missing', async t => {
  const path = await createFixtureDirectory(t)
  assertNodeInstallationGuidance(blockingReason(await runSubmitHook({ path })))
})

test('the registered hook blocks and explains how to install Node when Node fails to launch', async t => {
  const path = await createFixtureDirectory(t)
  await writeFile(join(path, 'node'), '#!/bin/sh\nexit 126\n', { mode: 0o755 })
  assertNodeInstallationGuidance(blockingReason(await runSubmitHook({ path })))
})

test('the registered hook blocks and reports a startup problem when a required module is missing', async t => {
  const path = await createFixtureDirectory(t)
  const root = await createFixtureDirectory(t)
  await symlink(process.execPath, join(path, 'node'))
  await cp(join(pluginRoot, 'hooks'), join(root, 'hooks'), { recursive: true })
  await rm(join(root, 'hooks', 'judge.ts'))

  const reason = blockingReason(await runSubmitHook({ path, root }))
  assert.match(reason, /\bauto effort\b/iu)
  assert.match(reason, /\b(?:start|load|dependency|module|reinstall|repair)\b/iu)
})

test('the registered hook returns the chosen effort when its dependencies are available', async t => {
  const path = await createFixtureDirectory(t)
  await symlink(process.execPath, join(path, 'node'))

  const { status, stdout, stderr } = await runSubmitHook({ path })
  assert.equal(status, 0, stderr)
  assert.deepEqual(JSON.parse(stdout), {
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', reasoningEffort: 'medium' },
  })
})
