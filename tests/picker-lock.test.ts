import { expect, spyOn, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { Server } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pickerLockPort, syncPicker } from '../helper/picker-settings'

test('picker sync falls back when the derived port is refused', async () => {
  const configDir = await mkdtemp(path.join(tmpdir(), 'rice-picker-lock-'))
  const derivedPort = await pickerLockPort(configDir)
  const listen = Server.prototype.listen
  const ports: number[] = []
  const mock = spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server, ...args: any[]) {
    const port = args[0].port as number
    ports.push(port)
    if (port === derivedPort || ports.length === 2) {
      const code = port === derivedPort ? 'EACCES' : 'EADDRINUSE'
      queueMicrotask(() => this.emit('error', Object.assign(new Error('bind refused'), { code })))
      return this
    }
    return Reflect.apply(listen, this, args)
  })
  try {
    expect(await syncPicker({ configDir, rows: [{ model: 'local/test', label: 'Test' }] })).toMatchObject({ ok: true, count: 1 })
    expect(ports[0]).toBe(derivedPort)
    expect(ports[1]).not.toBe(derivedPort)
    expect(ports[2]).toBe(ports[1])
    expect(JSON.parse(await readFile(path.join(configDir, 'settings.json'), 'utf8')).modelPicker.options[0].model).toBe('local/test')
  } finally {
    mock.mockRestore()
    await rm(configDir, { recursive: true, force: true })
  }
})

test('picker sync reports when every candidate port is refused', async () => {
  const configDir = await mkdtemp(path.join(tmpdir(), 'rice-picker-lock-'))
  const ports: number[] = []
  const mock = spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server, ...args: any[]) {
    ports.push(args[0].port as number)
    queueMicrotask(() => this.emit('error', Object.assign(new Error('access denied'), { code: 'EACCES' })))
    return this
  })
  try {
    const result = await syncPicker({ configDir, rows: [{ model: 'local/test', label: 'Test' }] })
    expect(result).toMatchObject({ ok: false, changed: false, count: 0 })
    expect(result.error).toContain('all 64 candidate ports were refused (EACCES)')
    expect(ports).toHaveLength(64)
    expect(new Set(ports).size).toBe(64)
    await expect(readFile(path.join(configDir, 'settings.json'), 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    mock.mockRestore()
    await rm(configDir, { recursive: true, force: true })
  }
})
