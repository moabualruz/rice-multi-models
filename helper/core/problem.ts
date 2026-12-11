// RFC 9457 problem responses for the local daemon, using the api-standard/v1 problem types.
import type { ServerResponse } from 'node:http'

const BASE = 'https://github.com/moabualruz/rice-contracts/blob/main/docs/api/problems/'

export type ProblemCode = 'invalid-argument' | 'unauthenticated' | 'not-found' | 'method-not-allowed' | 'payload-too-large' | 'unsupported-media-type' | 'unavailable'

const PROBLEMS: Record<ProblemCode, { status: number; title: string }> = {
  'invalid-argument': { status: 400, title: 'Invalid argument' },
  unauthenticated: { status: 401, title: 'Authentication required' },
  'not-found': { status: 404, title: 'Not found' },
  'method-not-allowed': { status: 405, title: 'Method not allowed' },
  'payload-too-large': { status: 413, title: 'Payload too large' },
  'unsupported-media-type': { status: 415, title: 'Unsupported media type' },
  unavailable: { status: 503, title: 'Service unavailable' },
}

export function sendProblem(response: ServerResponse, code: ProblemCode, detail: string, instance: string, headers: Record<string, string> = {}): void {
  const { status, title } = PROBLEMS[code]
  response.writeHead(status, { 'content-type': 'application/problem+json', 'cache-control': 'no-store', ...headers })
  response.end(JSON.stringify({ type: `${BASE}${code}.md`, title, status, detail, instance }))
}
