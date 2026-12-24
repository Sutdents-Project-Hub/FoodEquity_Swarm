import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDay, dispatch, exportRun } from '../src/engine'

const fake = `#!/usr/bin/env node
const fs = require('node:fs')
const base = __dirname + '/fake-state.json'
const ledger = fs.existsSync(base) ? JSON.parse(fs.readFileSync(base, 'utf8')) : { cards: {}, commands: [] }
const args = process.argv.slice(2)
if (args[0] !== 'kanban' || args[1] !== '--board' || args[2] !== 'food-demo') process.exit(10)
const [verb, name] = args.slice(3)
ledger.commands.push(verb)
if (verb === 'create') {
  const key = args[args.indexOf('--idempotency-key') + 1]
  if (!args.includes('--json') || !args.includes('--body-file') || !args.includes('-') || !key) process.exit(11)
  const body = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (!Array.isArray(body.timeline) || !body.timeline.length || !name.startsWith('FoodEquity')) process.exit(12)
  const card = ledger.cards[key] ?? { id: 't_' + (Object.keys(ledger.cards).length + 1), status: 'ready', body }
  ledger.cards[key] = card
  console.log(JSON.stringify(card))
} else {
  const card = Object.values(ledger.cards).find(card => card.id === name)
  if (!card) process.exit(13)
  if (verb === 'complete') card.status = 'done'
  else if (verb === 'block') card.status = 'blocked'
  else if (verb === 'request-review') card.status = 'review'
  else process.exit(14)
}
fs.writeFileSync(base, JSON.stringify(ledger))
`
describe('Hermes command adapter', () => {
  it('copies a genuine run and is idempotent using a fake Hermes binary', () => {
    const folder = mkdtempSync(join(tmpdir(), 'foodequity-hermes-'))
    try {
      const binary = join(folder, 'hermes')
      const file = join(folder, 'run.json')
      writeFileSync(binary, fake, { mode: 0o700 })
      const state = dispatch(createDay(), { type: 'plan', options: { policy: 'equal', routing: 'central' } })
      writeFileSync(file, JSON.stringify(exportRun(state)))
      const cli = () => spawnSync('./scripts/hermes-sync', [file, '--board', 'food-demo'], {
        encoding: 'utf8', env: { PATH: process.env.PATH, HERMES_BIN: binary }, timeout: 10_000,
      })
      const sent = cli()
      expect(sent.status, sent.stderr).toBe(0)
      const again = cli()
      expect(again.status, again.stderr).toBe(0)
      expect(again.stdout).toEqual(sent.stdout)
      const log = JSON.parse(readFileSync(join(folder, 'fake-state.json'), 'utf8'))
      expect(Object.keys(log.cards)).toHaveLength(2)
      expect(log.commands.filter((command: string) => command === 'complete')).toHaveLength(1)
      expect(log.commands.filter((command: string) => command === 'block')).toHaveLength(1)
      writeFileSync(file, JSON.stringify({ format: 2, events: [] }))
      const invalid = cli()
      expect(invalid.status).toBe(1)
      expect(JSON.parse(readFileSync(join(folder, 'fake-state.json'), 'utf8'))).toEqual(log)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 22_000)
})
