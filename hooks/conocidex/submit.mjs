import { text } from 'node:stream/consumers'
import { EFFORTS, judgeEffort } from '../judge.ts'

const DEFAULT_MODEL = 'gpt-5.6-luna'
const RESPONSES_URL = 'https://api.openai.com/v1/responses'

export async function requestLabel(request, apiKey, send = fetch) {
  const response = await send(RESPONSES_URL, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(request.timeoutMs),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: request.model,
      input: request.prompt,
      reasoning: { effort: 'none' },
      max_output_tokens: request.maxTokens,
      store: false,
    }),
  })
  if (!response.ok) return { isAnswered: false, reason: 'Request failed' }

  const result = await response.json()
  const parts = result.output
    ?.filter(item => item.type === 'message' && item.role === 'assistant')
    .flatMap(item => item.content ?? [])
  if (result.status === 'completed' && parts?.length === 1
      && parts[0].type === 'output_text' && typeof parts[0].text === 'string') {
    return { isAnswered: true, text: parts[0].text }
  }
  return { isAnswered: false, reason: 'No single text answer' }
}

export async function chooseEffort(event, env, complete = requestLabel) {
  const key = env.AUTO_EFFORT_OPENAI_API_KEY?.trim()
  const prompt = event?.prompt
  const supported = event?.supported_reasoning_efforts
  if (!key || event?.hook_event_name !== 'UserPromptSubmit'
      || !Array.isArray(supported) || typeof prompt !== 'string'
      || !prompt.trim() || prompt.trimStart().startsWith('/')) {
    return undefined
  }

  const min = env.AUTO_EFFORT_MIN ?? 'low'
  const max = env.AUTO_EFFORT_MAX ?? 'high'
  if (!EFFORTS.includes(min) || !EFFORTS.includes(max)) return undefined

  const ceiling = EFFORTS.indexOf(max)
  const floor = Math.min(EFFORTS.indexOf(min), ceiling)
  const candidates = EFFORTS.slice(floor, ceiling + 1).filter(effort => supported.includes(effort))
  if (candidates.length < 2) return candidates[0]

  const model = env.AUTO_EFFORT_JUDGE_MODEL ?? DEFAULT_MODEL
  const chosen = await judgeEffort(request => complete(request, key), prompt, { min, max, model })
  if (chosen === undefined) return undefined

  return candidates.findLast(effort => EFFORTS.indexOf(effort) <= EFFORTS.indexOf(chosen))
    ?? candidates[0]
}

if (import.meta.main) {
  try {
    const event = JSON.parse(await text(process.stdin))
    const effort = await chooseEffort(event, process.env)
    if (effort !== undefined) {
      console.log(JSON.stringify({
        hookSpecificOutput: { hookEventName: 'UserPromptSubmit', reasoningEffort: effort },
      }))
    }
  } catch {
    // Leave the session's effort in effect and keep prompts and credentials out of hook logs.
  }
}
