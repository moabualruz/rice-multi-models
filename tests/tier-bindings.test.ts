import { expect, test } from 'bun:test'
import { resolveTierBindings } from '../hooks/catalogue-runtime'
import { loadText } from '../hooks/providers'
import type { EvaluatorCapacityPort } from '../hooks/evaluator-runtime'

const provider = { kind: 'openai', baseUrl: 'https://gateway.example/v1', auth: 'none', models: {} }
const loadedWith = (tiers: object) => loadText('/unchanged/rice-multi-models.json', JSON.stringify({ version: 1, providers: { gateway: provider }, tiers }))
const catalogue = { models: [], providers: [] }
const port = (replies: Record<string, unknown>, calls: string[][] = []): EvaluatorCapacityPort => ({
  now: 1_000, helper: '', approved: [],
  run: async argv => {
    calls.push([...argv])
    const reply = replies[argv[argv.indexOf('--tier') + 1]!]
    return reply === undefined ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: JSON.stringify(reply) }
  },
})
const claude = { haiku: { provider: 'claude', tier: 'economy' }, opus: { provider: 'claude', tier: 'premium' } }

test('Claude tier bindings resolve to native aliases through the resolver, one call per tier', async () => {
  const calls: string[][] = []
  const out = await resolveTierBindings(loadedWith({ claude }), catalogue, port({ economy: { provider: 'claude', tier: 'economy', model: 'haiku' }, premium: { provider: 'claude', tier: 'premium', model: 'opus' } }, calls), 300_000)
  expect(out.config?.tiers?.claude).toEqual({ haiku: 'haiku', opus: 'opus' })
  expect(calls).toEqual([['rice-model-tier', 'resolve', '--provider', 'claude', '--tier', 'economy', '--json'], ['rice-model-tier', 'resolve', '--provider', 'claude', '--tier', 'premium', '--json']])
})

test('a Claude answer that is not an offered alias, or is for another provider or tier, leaves the selector unresolved', async () => {
  for (const bad of [{ provider: 'claude', tier: 'economy', model: 'fable' }, { provider: 'claude', tier: 'economy', model: 'claude-haiku-4-5' }, { provider: 'claude', tier: 'economy', model: 'gpt-6-luna' }, { provider: 'codex', tier: 'economy', model: 'haiku' }, { provider: 'claude', tier: 'premium', model: 'haiku' }, undefined]) {
    const out = await resolveTierBindings(loadedWith({ claude: { haiku: { provider: 'claude', tier: 'economy' } } }), catalogue, port({ economy: bad }), 300_000)
    expect(out.config?.tiers?.claude?.haiku).toEqual({ provider: 'claude', tier: 'economy' })
  }
})

test('a missing resolver leaves Claude bindings unresolved without throwing', async () => {
  const failing: EvaluatorCapacityPort = { ...port({}), run: async () => { throw new Error('ENOENT') } }
  const out = await resolveTierBindings(loadedWith({ claude: { haiku: { provider: 'claude', tier: 'economy' } } }), catalogue, failing, 300_000)
  expect(out.config?.tiers?.claude?.haiku).toEqual({ provider: 'claude', tier: 'economy' })
})
