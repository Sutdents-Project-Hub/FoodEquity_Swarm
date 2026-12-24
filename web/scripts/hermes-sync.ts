import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { z } from 'zod'
import { runSchema } from '../src/engine/coordinator'
import type { EngineEvent, Run } from '../src/engine/coordinator'

const taskSchema = z.object({
  id: z.string().regex(/^t_[a-z0-9]+$/),
  status: z.enum(['triage', 'todo', 'ready', 'running', 'blocked', 'review', 'done', 'archived']),
})
const boardSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)

export function syncRun(run: Run, executable = 'hermes', board?: string) {
  const tasks = new Map<string, EngineEvent[]>()
  for (const event of run.events) {
    const timeline = tasks.get(event.taskId) ?? []
    timeline.push(event)
    tasks.set(event.taskId, timeline)
  }
  const call = (args: string[], body?: string) => execFileSync(executable, [
    'kanban', ...(board ? ['--board', boardSchema.parse(board)] : []), ...args,
  ], { encoding: 'utf8', input: body, timeout: 8000, maxBuffer: 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] })

  const result: { local: string; hermes: string; status: string }[] = []
  for (const [taskId, timeline] of tasks) {
    const last = timeline.at(-1)!
    const body = JSON.stringify({ seed: run.seed, taskId, status: last.status, timeline }, null, 2)
    const key = createHash('sha256').update(body).digest('hex')
    const output = call([
      'create', `FoodEquity ${taskId} · ${last.status}`, '--body-file', '-',
      '--idempotency-key', `foodequity-${key}`, '--json',
    ], body)
    const card = taskSchema.parse(JSON.parse(output))
    if (card.status !== last.status && card.status !== 'done' && card.status !== 'archived') {
      if (last.status === 'done') call(['complete', card.id, '--result', `Imported FoodEquity event ${last.type}.`])
      if (last.status === 'blocked') call(['block', card.id, `Imported FoodEquity event ${last.type}.`])
      if (last.status === 'review' && (card.status === 'ready' || card.status === 'running')) {
        call(['request-review', card.id, '--summary', 'Imported FoodEquity review state.'])
      }
    }
    result.push({ local: taskId, hermes: card.id, status: last.status })
  }
  return result
}

async function main() {
  const [file, flag, board, ...rest] = process.argv.slice(2)
  if (!file || (flag !== undefined && (flag !== '--board' || !board)) || rest.length) {
    throw new Error('Usage: pnpm hermes:sync run.json [--board slug]')
  }
  if ((await stat(file)).size > 5_000_000) throw new Error('Run file exceeds 5 MB.')
  const run = runSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  const result = syncRun(run, process.env.HERMES_BIN ?? 'hermes', board)
  for (const task of result) console.log(`${task.local} → ${task.hermes} (recorded ${task.status})`)
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message.split('\n')[0] : 'Hermes sync failed.')
  process.exitCode = 1
})
