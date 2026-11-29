import { describe, expect, it, vi } from 'vitest'
import { createLatestWinsSender } from './latestWins'

const tick = () => new Promise((r) => setTimeout(r, 0))
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('latestWins sender', () => {
  it('sends first value immediately', async () => {
    const send = vi.fn(async (_v: number) => {})
    const s = createLatestWinsSender(send, 50)
    s.push(1)
    await tick()
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(1)
    s.dispose()
  })

  it('coalesces while in-flight to latest only', async () => {
    let resolve!: () => void
    const send = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolve = r
        }),
    )
    const s = createLatestWinsSender(send, 0)
    s.push(1)
    await tick()
    expect(send).toHaveBeenCalledTimes(1)
    s.push(2)
    s.push(3)
    resolve()
    await tick()
    await tick()
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(3)
    s.dispose()
  })

  it('rate-limits rapid pushes and sends latest', async () => {
    const send = vi.fn(async (_v: number) => {})
    const s = createLatestWinsSender(send, 30)
    s.push(1)
    await tick()
    s.push(2)
    s.push(3)
    expect(send).toHaveBeenCalledTimes(1)
    await wait(40)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenLastCalledWith(3)
    s.dispose()
  })

  it('flush sends pending final immediately', async () => {
    const send = vi.fn(async (_v: number) => {})
    const s = createLatestWinsSender(send, 100)
    s.push(1)
    await tick()
    s.push(9)
    await s.flush()
    expect(send.mock.calls.map((c) => c[0])).toEqual([1, 9])
    s.dispose()
  })

  it('dispose drops pending', async () => {
    const send = vi.fn(async (_v: number) => {})
    const s = createLatestWinsSender(send, 50)
    s.push(1)
    await tick()
    s.push(2)
    s.dispose()
    await wait(60)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
