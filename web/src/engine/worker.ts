import { z } from 'zod'
import { comparePolicies, createDay, dispatch, restoreSession } from './coordinator'
import type { DayState } from './coordinator'
import { forecastDay, reviewOptions } from './forecast'
import type { Forecast } from './forecast'
import { optionsSchema } from './model'
import type { Options } from './model'

const requestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('initialize'), session: z.unknown().optional() }).strict(),
  z.object({ type: z.literal('command'), command: z.unknown() }).strict(),
  z.object({ type: z.literal('compare'), options: optionsSchema }).strict(),
])
export type WorkerRequest = z.input<typeof requestSchema>
export type WorkerResponse =
  | { type: 'state'; state: DayState; notice?: string; forecast: Forecast; settings: Options }
  | { type: 'comparison'; entries: ReturnType<typeof comparePolicies> }
  | { type: 'error'; message: string }
export type { Forecast }

let state: DayState | undefined
let previous: DayState | undefined

const send = (message: WorkerResponse) => self.postMessage(message)
const publish = (day: DayState, notice?: string) =>
  send({ type: 'state', state: day, notice, forecast: forecastDay(day, previous), settings: reviewOptions(day) })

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
      previous = latest >= 0 && state.snapshot.effects.length
        ? restoreSession({ format: 1, world: state.initialWorld, commands: state.commands.slice(0, latest) }) : undefined
      publish(state, notice)
    } else if (!state) {
      send({ type: 'error', message: 'The simulator has not started.' })
    } else if (request.type === 'command') {
      const earlier = state
      state = dispatch(state, request.command)
      if (state.events.at(-1)?.type === 'disruption-applied') previous = earlier
      publish(state)
    } else {
      const { routing, welfareWeight, dailyBudget } = request.options
      // Compare what the caller asked for. A limit left over from the last review must not carry in unseen.
      const day = { ...state, options: { ...state.options, dailyBudget } }
      send({ type: 'comparison', entries: comparePolicies(day, routing, welfareWeight, dailyBudget) })
    }
  } catch {
    send({ type: 'error', message: 'The simulator could not process that request.' })
  }
})
