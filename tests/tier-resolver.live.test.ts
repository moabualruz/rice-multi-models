import { expect, test } from 'bun:test'
import { resolveTierBindings } from '../hooks/catalogue-runtime'
import { loadText } from '../hooks/providers'

// Opt in with RICE_MODEL_TIER_LIVE=1: runs the installed rice-model-tier resolver for real.
const live = process.env['RICE_MODEL_TIER_LIVE'] === '1' ? test : test.skip

live('the installed resolver answers each Claude tier with a native alias', async () => {
  const run = async (argv: readonly string[]) => {
    const child = Bun.spawn([...argv], { stdout: 'pipe', stderr: 'ignore' })
    return { exitCode: await child.exited, stdout: await new Response(child.stdout).text() }
  }
  const tiers = { claude: Object.fromEntries(['haiku', 'sonnet', 'opus', 'fable'].map((alias, index) => [alias, { provider: 'claude', tier: ['economy', 'standard', 'premium', 'frontier'][index] }])) }
  const loaded = loadText('/unchanged/rice-multi-models.json', JSON.stringify({ version: 1, providers: { gateway: { kind: 'openai', baseUrl: 'https://gateway.example/v1', auth: 'none', models: {} } }, tiers }))
  const out = await resolveTierBindings(loaded, { models: [], providers: [] }, { now: Date.now(), helper: '', approved: [], run }, 300_000)
  expect(out.config?.tiers?.claude).toEqual({ haiku: 'haiku', sonnet: 'sonnet', opus: 'opus', fable: 'fable' })
})
