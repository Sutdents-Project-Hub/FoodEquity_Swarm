import { z } from 'zod'
import { comparePolicies, createDay, dispatch, evaluatePlan, restoreSession } from './coordinator'
import type { DayState } from './coordinator'
import type { Plan } from './model'
import { optionsSchema } from './model'

const requestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('initialize'), session: z.unknown().optional() }).strict(),
  z.object({ type: z.literal('command'), command: z.unknown() }).strict(),
  z.object({ type: z.literal('compare'), options: optionsSchema }).strict(),
])
export type WorkerRequest = z.input<typeof requestSchema>
export type WorkerResponse =
  | { type: 'state'; state: DayState; notice?: string; forecast: Forecast }
  | { type: 'comparison'; entries: ReturnType<typeof comparePolicies> }
  | { type: 'error'; message: string }

export type Forecast = { current?: Plan; original?: Plan; before?: Plan }

const previewOptions = { policy: 'welfare', routing: 'swarm', welfareWeight: 2.4 } as const
let state: DayState | undefined
let before: Plan | undefined

function forecast(day: DayState): Forecast {
  if (day.approved) return { current: day.approved.plan }
  const current = evaluatePlan(day.snapshot, previewOptions).proposal?.plan
  if (!day.snapshot.effects.length) return { current }
  return {
    before, current,
    original: evaluatePlan(day.snapshot, { ...previewOptions, routing: 'fixed' }).proposal?.plan,
  }
}
const send = (message: WorkerResponse) => self.postMessage(message)
self.addEventListener('message', (event: MessageEvent<unknown>) => {
  try {
    const request = requestSchema.parse(event.data)
    if (request.type === 'initialize') {
      let notice: string | undefined
      try {
        state = request.session ? restoreSession(request.session) : createDay()
      } catch {
        state = createDay()
        notice = 'The saved day was invalid. A new simulation was started.'
      }
      const latest = state.commands.findLastIndex(command => command.type === 'disrupt')
      if (latest >= 0 && state.snapshot.effects.length) {
        const previous = restoreSession({ format: 1, world: state.initialWorld, commands: state.commands.slice(0, latest) })
        before = forecast(previous).current
      }
      send({ type: 'state', state, notice, forecast: forecast(state) })
    } else if (!state) {
      send({ type: 'error', message: 'The simulator has not started.' })
    } else if (request.type === 'command') {
      const previous = state
      state = dispatch(state, request.command)
      if (state.events.at(-1)?.type === 'disruption-applied') before = forecast(previous).current
      send({ type: 'state', state, forecast: forecast(state) })
    } else {
      send({ type: 'comparison', entries: comparePolicies(state, request.options.routing, request.options.welfareWeight, request.options.dailyBudget) })
    }
  } catch {
    send({ type: 'error', message: 'The simulator could not process that request.' })
  }
})
