import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseHhmm, formatHhmm, nextRunAt, hasSchedulePassedToday, shouldRunScheduled,
  defaultWorkitemsState, normalizeWorkitemsState, statusIdsForKey, targetStatusIdFor,
} from '../src/workitems.ts'

test('time helpers validate HH:mm and compute next run in Shanghai', () => {
  assert.equal(parseHhmm('09:00'), 540)
  assert.equal(parseHhmm('18:30'), 1110)
  assert.throws(() => parseHhmm('24:00'), /HH:mm/)
  assert.throws(() => parseHhmm('9:00'), /HH:mm/)
  assert.equal(formatHhmm(540), '09:00')
  assert.equal(nextRunAt('09:00', new Date('2026-12-22T00:00:00.000Z')).toISOString(), '2026-12-22T01:00:00.000Z')
  assert.equal(nextRunAt('09:00', new Date('2026-12-22T01:00:00.000Z')).toISOString(), '2026-12-23T01:00:00.000Z')
  assert.equal(hasSchedulePassedToday('09:00', new Date('2026-12-22T00:59:59.000Z')), false)
  assert.equal(hasSchedulePassedToday('09:00', new Date('2026-12-22T01:00:00.000Z')), true)
})

test('shouldRunScheduled implements on-time grace, catch-up modes and missed', () => {
  const at = (iso: string) => new Date(iso)
  const base = { time: '09:00', lastRunDate: '', catchUp: { mode: 'sameDay', windowHours: 2 } }
  assert.equal(shouldRunScheduled({ ...base, now: at('2026-12-22T00:59:00.000Z') }), null)
  assert.equal(shouldRunScheduled({ ...base, now: at('2026-12-22T01:01:00.000Z') }), 'on-time')
  assert.equal(shouldRunScheduled({ ...base, now: at('2026-12-22T01:03:00.000Z') }), 'catch-up')
  assert.equal(shouldRunScheduled({ ...base, lastRunDate: '2026-12-22', now: at('2026-12-22T01:03:00.000Z') }), null)
  assert.equal(shouldRunScheduled({ ...base, catchUp: { mode: 'off', windowHours: 2 }, now: at('2026-12-22T01:03:00.000Z') }), 'missed')
  assert.equal(shouldRunScheduled({ ...base, catchUp: { mode: 'off', windowHours: 2 }, now: at('2026-12-22T01:01:00.000Z') }), 'on-time')
  assert.equal(shouldRunScheduled({ ...base, catchUp: { mode: 'window', windowHours: 2 }, now: at('2026-12-22T03:00:00.000Z') }), 'catch-up')
  assert.equal(shouldRunScheduled({ ...base, catchUp: { mode: 'window', windowHours: 2 }, now: at('2026-12-22T03:01:00.000Z') }), 'missed')
  assert.equal(shouldRunScheduled({ ...base, now: at('2026-12-23T01:01:00.000Z') }), 'on-time')
})

test('default and normalize workitems state fills defaults and validates values', () => {
  const st = defaultWorkitemsState()
  assert.equal(st.jobs.start.time, '09:00')
  assert.equal(st.jobs.finish.time, '18:00')
  assert.equal(st.jobs.start.enabled, false)
  assert.equal(st.catchUp.mode, 'sameDay')
  assert.equal(st.catchUp.windowHours, 2)
  assert.deepEqual(st.statusOverrides, { TODO: '', IN_PROGRESS: '', DONE: '' })
  assert.deepEqual(st.runs, [])
  const raw = normalizeWorkitemsState({
    organizationId: ' org ', userId: ' u1 ',
    jobs: { start: { enabled: true, time: '08:15' }, finish: { time: 'bad' } },
    catchUp: { mode: 'weird', windowHours: 99 },
    statusOverrides: { TODO: ' 100005 ' }, runs: [{ id: 'r1', job: 'start' }],
  })
  assert.equal(raw.organizationId, 'org')
  assert.equal(raw.userId, 'u1')
  assert.equal(raw.jobs.start.enabled, true)
  assert.equal(raw.jobs.start.time, '08:15')
  assert.equal(raw.jobs.finish.time, '18:00')
  assert.equal(raw.catchUp.mode, 'sameDay')
  assert.equal(raw.catchUp.windowHours, 2)
  assert.equal(raw.statusOverrides.TODO, '100005')
  assert.equal(raw.runs.length, 1)
  assert.equal(normalizeWorkitemsState(undefined).jobs.finish.time, '18:00')
})

test('normalize clears a stale lastRunDate when the job never ran (lastStatus idle)', () => {
  const st = normalizeWorkitemsState({ jobs: {
    start: { enabled: true, time: '09:00', lastRunDate: '2026-12-22', lastStatus: 'idle' },
    finish: { lastRunDate: '2026-12-22', lastStatus: 'ok' },
  } })
  assert.equal(st.jobs.start.lastRunDate, '')
  assert.equal(st.jobs.finish.lastRunDate, '2026-12-22')
})

test('status id lookup prefers override, then per-type workflow mapping, then defaults', () => {
  const cache = { types: {
    'type-1': { resolved: { TODO: 'd1', IN_PROGRESS: 'd2' } },
    'type-2': { resolved: { IN_PROGRESS: 'd3' } },
  } }
  assert.deepEqual(statusIdsForKey(cache, 'TODO', {}), ['d1'])
  assert.deepEqual(statusIdsForKey(cache, 'IN_PROGRESS', {}), ['d2', 'd3'])
  assert.deepEqual(statusIdsForKey(cache, 'DONE', {}), ['100014'])
  assert.deepEqual(statusIdsForKey(cache, 'TODO', { TODO: 'over' }), ['over'])
  assert.deepEqual(statusIdsForKey(undefined, 'TODO', {}), ['100005'])
  assert.equal(targetStatusIdFor(cache, 'type-1', 'IN_PROGRESS', {}), 'd2')
  assert.equal(targetStatusIdFor(cache, 'type-2', 'IN_PROGRESS', {}), 'd3')
  assert.equal(targetStatusIdFor(cache, 'unknown', 'DONE', {}), '100014')
  assert.equal(targetStatusIdFor(cache, 'type-1', 'IN_PROGRESS', { IN_PROGRESS: 'over' }), 'over')
})