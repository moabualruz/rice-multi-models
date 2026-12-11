// One authenticated local HTTP server per Claude Code session. Requests use a private Unix socket
// on macOS/Linux or a random Windows named pipe; the random token travels only in request bodies.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { StepEvent, StepWire } from '../hooks/protocol.ts'
import { failedStep } from '../hooks/protocol.ts'
import { sendProblem } from './core/problem.ts'
import { runStep } from './run.ts'
import { SocketPool } from './socket.ts'
import { withLocalSocketPath } from './core/local-socket.ts'

const MAX_IN_FLIGHT = 64
const MAX_BODY = 32 * 1024 * 1024
export const STEPS_PATH = '/api/v1/steps'
export const STATUS_PATH = '/api/v1/status'

function sameToken(given: unknown, token: string): boolean {
  if (typeof given !== 'string') return false
  const bytes = Buffer.from(given)
  const expected = Buffer.from(token)
  return bytes.length === expected.length && timingSafeEqual(bytes, expected)
}

async function writeEvent(response: ServerResponse, event: StepEvent): Promise<void> {
  if (response.destroyed) throw new Error('caller disconnected')
  if (response.write(`${JSON.stringify(event)}\n`)) return
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => { response.off('drain', drained); response.off('close', closed); response.off('error', failed) }
    const drained = () => { cleanup(); resolve() }
    const closed = () => { cleanup(); reject(new Error('caller disconnected')) }
    const failed = (error: Error) => { cleanup(); reject(error) }
    response.once('drain', drained)
    response.once('close', closed)
    response.once('error', failed)
  })
}

export function serve(lifetime?: AbortSignal): void {
  const dir = process.platform === 'win32' ? undefined : mkdtempSync(join(tmpdir(), 'rice-mm-'))
  if (dir) chmodSync(dir, 0o700)
  const socketPath = dir ? join(dir, 'h.sock') : `\\\\.\\pipe\\rice-mm-${process.pid}-${randomBytes(16).toString('hex')}`
  const token = randomBytes(32).toString('hex')
  const pool = new SocketPool()
  const parent = process.ppid
  const active = new Map<AbortController, Promise<void>>()
  let inFlight = 0
  const server = createServer(async (request, response) => {
    try {
      const path = request.url?.split('?')[0] ?? ''
      const allowed = path === STATUS_PATH ? 'GET, HEAD' : path === STEPS_PATH ? 'POST' : undefined
      if (!allowed) { sendProblem(response, 'not-found', 'No such route.', path); return }
      const isStatus = path === STATUS_PATH
      if (isStatus ? request.method !== 'GET' && request.method !== 'HEAD' : request.method !== 'POST') {
        sendProblem(response, 'method-not-allowed', `Use ${allowed}.`, path, { allow: allowed })
        return
      }
      const challenge = { 'www-authenticate': 'Bearer realm="rice-multi-models"' }
      if (isStatus) {
        const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1]
        if (!sameToken(bearer, token)) { sendProblem(response, 'unauthenticated', 'A valid bearer token is required.', path, challenge); return }
        const body = JSON.stringify({ pid: process.pid, inFlight, sockets: pool.size })
        const etag = `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`
        const headers = { 'cache-control': 'private, no-cache, must-revalidate', etag, vary: 'authorization' }
        if (request.headers['if-none-match']?.split(',').some(tag => tag.trim() === etag || tag.trim() === `W/${etag}`)) {
          response.writeHead(304, headers).end()
          return
        }
        response.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(request.method === 'HEAD' ? undefined : body)
        return
      }
      if (!/^application\/json(\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
        sendProblem(response, 'unsupported-media-type', 'Send application/json.', path)
        return
      }
      let wire: StepWire
      try {
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of request) {
          size += chunk.length
          if (size > MAX_BODY) { sendProblem(response, 'payload-too-large', `The body exceeds ${MAX_BODY} bytes.`, path); return }
          chunks.push(Buffer.from(chunk))
        }
        wire = JSON.parse(Buffer.concat(chunks).toString('utf8')) as StepWire
        if (!wire || typeof wire !== 'object' || Array.isArray(wire)) throw new Error('not an object')
      } catch {
        sendProblem(response, 'invalid-argument', 'The body must be one JSON object.', path)
        return
      }
      const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1]
      if (!sameToken(bearer ?? wire.token, token)) { sendProblem(response, 'unauthenticated', 'A valid token is required.', path, challenge); return }
      if (inFlight >= MAX_IN_FLIGHT) {
        sendProblem(response, 'unavailable', 'Too many steps at once; retry.', path, { 'retry-after': '1' })
        return
      }
      response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
      response.flushHeaders()
      const controller = new AbortController()
      const abort = () => { if (!response.writableEnded) controller.abort() }
      response.on('close', abort)
      let finished!: () => void
      active.set(controller, new Promise<void>(resolve => { finished = resolve }))
      inFlight += 1
      const keepAlive = setInterval(() => { if (!response.destroyed) response.write('\n') }, 5_000)
      try {
        for await (const event of runStep({ ...wire, token: undefined }, controller.signal, { pool })) await writeEvent(response, event)
      } catch (error) {
        if (!response.destroyed) for (const event of failedStep(`rice-multi-models: ${error instanceof Error ? error.message : String(error)}`)) await writeEvent(response, event)
      } finally {
        clearInterval(keepAlive)
        inFlight -= 1
        active.delete(controller)
        finished()
        response.off('close', abort)
        response.end()
      }
    } catch {
      // The peer may disappear while either the request or streamed response is being read.
      response.destroy()
    }
  })
  // Long reasoning streams may be quiet for minutes; provider timers, not HTTP idle timers, own them.
  server.requestTimeout = 0
  server.timeout = 0
  const cleanup = () => { if (dir) rmSync(dir, { recursive: true, force: true }) }
  let stopped = false
  const stop = async (exitCode = 0) => {
    if (stopped) return
    stopped = true
    const pending = [...active.values()]
    for (const controller of active.keys()) controller.abort()
    pool.closeAll()
    server.closeAllConnections()
    withLocalSocketPath(socketPath, () => server.close())
    await Promise.all(pending)
    cleanup()
    process.exit(exitCode)
  }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(signal, () => { void stop() })
  lifetime?.addEventListener('abort', () => { void stop(1) }, { once: true })
  server.once('error', () => {
    cleanup()
    process.stderr.write('rice-multi-models: local helper could not listen\n')
    process.exit(2)
  })
  withLocalSocketPath(socketPath, path => server.listen(path, () => {
    if (dir) chmodSync(socketPath, 0o600)
    setInterval(() => {
      pool.sweep()
      if (process.ppid !== parent) stop()
    }, 5_000)
    process.stdout.write(`ready ${JSON.stringify({ socketPath, token })}\n`)
  }))
}
