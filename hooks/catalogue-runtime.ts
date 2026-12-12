// A session's discovered facts over its configured request policies. Pure: no source file is changed.
import { isObject, own, parseConfig } from './config'
import type { ModelCatalogue } from './catalogue'
import type { Loaded } from './providers'
import type { EvaluatorCapacityPort } from './evaluator-runtime'
import { NATIVE_ALIASES } from './family'

type Json = Record<string, unknown>
const limit = (value: number | null): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined

/** Resolve every tier binding: Codex against the fresh catalogue, Claude against the native aliases. */
export async function resolveTierBindings(loaded: Loaded, catalogue: ModelCatalogue, port: EvaluatorCapacityPort, maxAgeMs: number): Promise<Loaded> {
  return resolveClaudeTiers(await resolveCodexTiers(loaded, catalogue, port, maxAgeMs), port)
}

/**
 * The resolver answers Claude tiers with native aliases (fable, opus, sonnet, haiku). The session catalogue lists no
 * Claude models, so the offered set is the aliases the host accepts. An unresolved binding stays a selector and
 * refuses the spawn. Provenance elsewhere records the executed exact id.
 */
async function resolveClaudeTiers(loaded: Loaded, port: EvaluatorCapacityPort): Promise<Loaded> {
  const config = loaded.config
  const claude = config?.tiers?.claude
  if (!config || !claude) return loaded
  const entries = Object.entries(claude)
  const requested = new Set(entries.flatMap(([, value]) => typeof value === 'object' ? [value.tier] : []))
  if (!requested.size) return loaded
  const resolved = new Map<string, string>()
  await Promise.all([...requested].map(async tier => {
    try {
      const result = await port.run(['rice-model-tier', 'resolve', '--provider', 'claude', '--tier', tier, '--json'], { stdin: '', timeoutMs: 5000 })
      if (result.exitCode !== 0) return
      const reply: unknown = JSON.parse(result.stdout)
      if (!isObject(reply) || reply.provider !== 'claude' || reply.tier !== tier || typeof reply.model !== 'string' || !(NATIVE_ALIASES as readonly string[]).includes(reply.model)) return
      resolved.set(tier, reply.model)
    } catch {
      // The unresolved selector refuses this tier without disabling other routes.
    }
  }))
  const effective = Object.fromEntries(entries.map(([alias, value]) => [alias, typeof value === 'object' ? resolved.get(value.tier) ?? value : value]))
  return { ...loaded, config: { ...config, tiers: { ...config.tiers, claude: effective } } }
}

/** Resolve opted-in tiers once per fresh catalogue. Never send provider configuration to the resolver. */
export async function resolveCodexTiers(loaded: Loaded, catalogue: ModelCatalogue, port: EvaluatorCapacityPort, maxAgeMs: number): Promise<Loaded> {
  const config = loaded.config
  const codex = config?.tiers?.codex
  if (!config || !codex || Object.hasOwn(config.providers, 'codex')) return loaded
  const entries = Object.entries(codex)
  const requested = new Set(entries.flatMap(([, value]) => typeof value === 'object' ? [value.tier] : []))
  if (!requested.size) return loaded
  const resolved = new Map<string, string>()
  if (catalogue.providers.some(entry => entry.provider === 'codex' && entry.status === 'fresh')) {
    const available = new Set(catalogue.models.filter(entry => entry.execution === 'native provider'
      && Number.isSafeInteger(entry.observedAt) && entry.observedAt <= port.now + 60_000
      && entry.observedAt + maxAgeMs > port.now).map(entry => entry.model))
    if (!available.size) return loaded
    await Promise.all([...requested].map(async tier => {
      try {
        const result = await port.run(['rice-model-tier', 'resolve', '--provider', 'codex', '--tier', tier, '--json'], { stdin: '', timeoutMs: 5000 })
        if (result.exitCode !== 0) return
        const reply: unknown = JSON.parse(result.stdout)
        if (!isObject(reply) || reply.provider !== 'codex' || reply.tier !== tier || typeof reply.model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(reply.model)) return
        const model = `codex/${reply.model}`
        if (available.has(model)) resolved.set(tier, model)
      } catch {
        // Keep the unresolved selector so tierModel refuses this tier without disabling other routes.
      }
    }))
  }
  const effective = Object.fromEntries(entries.map(([alias, value]) =>
    [alias, typeof value === 'object' ? resolved.get(value.tier) ?? value : value]))
  return { ...loaded, config: { ...config, tiers: { ...config.tiers, codex: effective } } }
}

/** Derive helper configText from a fresh session snapshot, preserving auth and request params verbatim. */
export function runtimeConfig(loaded: Loaded, catalogue: ModelCatalogue): Loaded {
  if (loaded.config === undefined) return loaded
  // Use the validated source, not normalized ModelConfig defaults: protocol-specific keys stay absent.
  const raw: Json = JSON.parse(loaded.text)
  const providers = raw['providers']
  if (!isObject(providers)) return loaded
  const fresh = new Set(catalogue.providers.filter(provider => provider.status === 'fresh').map(provider => provider.provider))
  for (const discovered of catalogue.models) {
    if (discovered.execution !== 'native provider') continue
    const slash = discovered.model.indexOf('/')
    if (slash <= 0) continue
    const pid = discovered.model.slice(0, slash)
    const mid = discovered.model.slice(slash + 1)
    const provider = own(providers, pid)
    if (mid === '' || !fresh.has(pid) || !isObject(provider) || own(loaded.config.providers, pid) === undefined) continue
    const models: Json = isObject(provider['models']) ? provider['models'] : {}
    const declared = own(models, mid)
    const model: Json = isObject(declared) ? { ...declared } : {}
    const metadata = discovered.metadata
    const active = limit(metadata.contextWindow)
    const maximum = limit(metadata.maxContextWindow)
    // The advertised maximum only caps an active or explicitly configured window. It never
    // supplies an active window on its own, or enlarges one.
    const configuredContext = limit(model['contextWindow'] as number | null)
    const context = active !== undefined
      ? Math.min(active, maximum ?? Infinity)
      : configuredContext !== undefined && maximum !== undefined ? Math.min(configuredContext, maximum) : configuredContext
    const input = limit(metadata.inputTokenLimit)
    const output = limit(metadata.outputTokenLimit)
    if (context !== undefined) model['contextWindow'] = context
    if (input !== undefined) model['maxInputTokens'] = input
    // A discovered input limit cannot exceed the effective active context.
    if (typeof model['contextWindow'] === 'number' && typeof model['maxInputTokens'] === 'number') model['maxInputTokens'] = Math.min(model['maxInputTokens'], model['contextWindow'])
    if (output !== undefined) model['maxOutputTokens'] = typeof model['maxOutputTokens'] === 'number' ? Math.min(model['maxOutputTokens'], output) : output
    // Provider support only removes capabilities. It never enables a user-denied feature or allowlist.
    if (metadata.tools === false) model['tools'] = false
    if (metadata.parallelToolCalls === false && ['openai', 'responses', 'anthropic'].includes(String(model['kind'] ?? provider['kind']))) model['parallelToolCalls'] = false
    if (metadata.inputModalities !== null && !metadata.inputModalities.includes('image')) model['vision'] = false
    Object.defineProperty(models, mid, { value: model, enumerable: true, writable: true, configurable: true })
    provider['models'] = models
  }
  const text = JSON.stringify(raw)
  const parsed = parseConfig(text)
  return { ...loaded, text: parsed.config === undefined ? '' : text, config: parsed.config, errors: parsed.errors }
}
