import { z } from 'zod'
import { comparePolicies, createDay } from './coordinator'
import type { DayState } from './coordinator'
import { forecastDay, replay, reviewOptions, step } from './forecast'
import type { Forecast, Timeline } from './forecast'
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

let timeline: Timeline | undefined

const send = (message: WorkerResponse) => self.postMessage(message)
const publish = (current: Timeline, notice?: string) =>
  send({ type: 'state', state: current.day, notice, forecast: forecastDay(current), settings: reviewOptions(current.day) })

self.addEventListener('message', (event: MessageEvent<unknown>) => {
  try {
    const request = requestSchema.parse(event.data)
    if (request.type === 'initialize') {
      let notice: string | undefined
      try {
        timeline = request.session ? replay(request.session) : { day: createDay() }
      } catch {
        timeline = { day: createDay() }
        notice = 'The saved day was invalid. A new simulation was started.'
      }
      publish(timeline, notice)
    } else if (!timeline) {
      send({ type: 'error', message: 'The simulator has not started.' })
    } else if (request.type === 'command') {
      timeline = step(timeline, request.command)
      publish(timeline)
    } else {
      const { routing, welfareWeight, dailyBudget } = request.options
      // Compare what the caller asked for. A limit left over from the last review must not carry in unseen.
      const day = { ...timeline.day, options: { ...timeline.day.options, dailyBudget } }
      send({ type: 'comparison', entries: comparePolicies(day, routing, welfareWeight, dailyBudget) })
    }
  } catch {
    send({ type: 'error', message: 'The simulator could not process that request.' })
  }
})
