// Consumes the pinned rice-contracts api-standard/v1 profile (v1.7.0, commit 0409506e2a30f11232f80e5344d4a18250dc41a9,
// profile.json sha256 in route-manifest.json) for this product: the served routes, the route manifest and the
// OpenAPI document must describe the same operations and obey the profile's cache classes and problem codes.
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const openapi = JSON.parse(read('api-standard/openapi.json'))
const manifest = JSON.parse(read('api-standard/route-manifest.json'))
const source = read('helper/serve.ts')

assert.equal(manifest.profileVersion, '1.0.0')
assert.match(manifest.profileDigest, /^[0-9a-f]{64}$/)
assert.match(openapi.openapi, /^3\.1\./)

const served = new Map()
for (const [, name, path] of source.matchAll(/export const (STEPS_PATH|STATUS_PATH) = '([^']+)'/g)) served.set(name, path)
assert.deepEqual([...served.values()].sort(), manifest.routes.map(route => route.path).sort(), 'served paths match the route manifest')
assert.equal(source.includes("'/step'") || source.includes("'/status'"), false, 'no legacy route aliases')

const declared = Object.entries(openapi.paths).flatMap(([path, ops]) => Object.entries(ops).map(([method, op]) => ({ path, method: method.toUpperCase(), op })))
assert.equal(declared.length, manifest.routes.length, 'OpenAPI and manifest declare the same operations')
const noStore = new Set(['no-store'])
for (const route of manifest.routes) {
  const match = declared.find(item => item.path === route.path && item.method === route.method)
  assert.ok(match, `OpenAPI declares ${route.method} ${route.path}`)
  assert.equal(match.op.operationId, route.operationId)
  assert.equal(match.op['x-cache-class'], route.cacheClass)
  if (route.operationClass === 'stream') assert.ok(noStore.has(route.cacheClass), 'streams are no-store')
  for (const status of ['401', '405']) assert.ok(match.op.responses[status], `${route.operationId} documents ${status}`)
  for (const [status, response] of Object.entries(match.op.responses)) {
    if (Number(status) >= 400) assert.ok(JSON.stringify(response).includes('problem+json') || JSON.stringify(openapi.components.responses).includes('problem+json'), `${status} is problem+json`)
  }
}
const problemSource = read('helper/core/problem.ts')
for (const code of ['invalid-argument', 'unauthenticated', 'not-found', 'method-not-allowed', 'payload-too-large', 'unsupported-media-type', 'unavailable']) assert.ok(problemSource.includes(`'${code}'`), `profile problem code ${code}`)
process.stdout.write('api-standard-check: ok\n')
