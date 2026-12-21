import assert from 'node:assert/strict'
import test from 'node:test'

import { chooseEffort, requestLabel } from './submit.mjs'

const event = {
  hook_event_name: 'UserPromptSubmit',
  prompt: '💡'.repeat(2000) + 'omit this suffix',
  supported_reasoning_efforts: ['low', 'medium', 'high', 'xhigh'],
}
const enabled = { AUTO_EFFORT_OPENAI_API_KEY: 'fixture' }
const answer = text => async () => ({ isAnswered: true, text })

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
