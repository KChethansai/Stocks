import test from 'node:test'
import assert from 'node:assert/strict'
import { lastCompletedUsSession, usSessionDate } from '../services/sessionClock.js'
import { filterCompletedSessions, detectSplitDiscontinuity } from '../ml/history.js'

test('lastCompletedUsSession respects 16:05 ET cutoff and weekends', () => {
  // Friday Nov 27, 2026 at 10:00 AM EST (15:00 UTC) -> prior day Nov 26
  const friMorning = new Date('2026-11-27T15:00:00Z')
  assert.equal(usSessionDate(friMorning), '2026-11-27')
  assert.equal(lastCompletedUsSession(friMorning), '2026-11-26')

  // Friday Nov 27, 2026 at 16:10 EST (21:10 UTC) -> Nov 27 completed
  const friAfterClose = new Date('2026-11-27T21:10:00Z')
  assert.equal(lastCompletedUsSession(friAfterClose), '2026-11-27')

  // Sunday Nov 29, 2026 -> Friday Nov 27
  const sunday = new Date('2026-11-29T18:00:00Z')
  assert.equal(lastCompletedUsSession(sunday), '2026-11-27')

  // Monday Nov 30, 2026 at 10:00 AM EST -> Friday Nov 27 (skips weekend)
  const monMorning = new Date('2026-11-30T15:00:00Z')
  assert.equal(lastCompletedUsSession(monMorning), '2026-11-27')
})

test('filterCompletedSessions drops uncompleted intraday session bars', () => {
  const now = new Date('2026-11-27T15:00:00Z') // 10:00 AM EST -> cutoff 2026-11-26
  const candles = [
    { timestamp: new Date('2026-11-25T20:00:00Z'), close: 100 },
    { timestamp: new Date('2026-11-26T20:00:00Z'), close: 101 },
    { timestamp: new Date('2026-11-27T14:55:00Z'), close: 102 } // incomplete today bar
  ]
  const clean = filterCompletedSessions(candles, now)
  assert.equal(clean.length, 2)
  assert.equal(clean[1].close, 101)
})

test('detectSplitDiscontinuity flags unadjusted >35% jumps', () => {
  const normal = [{ timestamp: '2026-01-01', close: 100 }, { timestamp: '2026-01-02', close: 103 }]
  assert.equal(detectSplitDiscontinuity(normal).length, 0)

  const splitJump = [{ timestamp: '2026-01-01', close: 400 }, { timestamp: '2026-01-02', close: 100 }]
  const flags = detectSplitDiscontinuity(splitJump)
  assert.equal(flags.length, 1)
  assert.ok(flags[0].relChange > 0.35)
})
