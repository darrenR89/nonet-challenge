import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fromStart, layersFor} from './music-layers.ts'

test('lining up starts on the piano and pad and adds bells halfway home', () => {
  assert.deepEqual(layersFor({stage: 1, progress: 0}), ['pad', 'keys'])
  assert.deepEqual(layersFor({stage: 1, progress: 0.4}), ['pad', 'keys'])
  assert.deepEqual(layersFor({stage: 1, progress: 0.5}), [
    'pad',
    'keys',
    'bells',
  ])
})

test('filling in builds up, and the pulse makes way for the tune', () => {
  assert.deepEqual(layersFor({stage: 2, progress: 0}), [
    'pad',
    'keys',
    'bass',
    'beat',
  ])
  assert.equal(layersFor({stage: 2, progress: 0.3}).length, 5)
  assert.equal(layersFor({stage: 2, progress: 0.6}).length, 6)
  assert.deepEqual(layersFor({stage: 2, progress: 0.9}), [
    'pad',
    'keys',
    'bass',
    'beat',
    'arp',
    'lead',
    'drums',
  ])
  // never more than seven layers at once
  for (let p = 0; p <= 1; p += 0.05)
    assert.ok(layersFor({stage: 2, progress: p}).length <= 7)
  // the drums only come in for the last stretch
  assert.ok(!layersFor({stage: 2, progress: 0.8}).includes('drums'))
})

test('a solved cube loops the finale; giving up goes quiet', () => {
  assert.deepEqual(layersFor({stage: 3, progress: 1}), [
    'pad',
    'keys',
    'bass',
    'beat',
    'drums',
    'finale',
  ])
  assert.deepEqual(layersFor({stage: 3, progress: 1, gaveUp: true}), [])
  assert.deepEqual(layersFor({stage: 0, progress: 0}), [])
})

test('progress out of range never adds stray layers', () => {
  assert.deepEqual(layersFor({stage: 1, progress: -1}), ['pad', 'keys'])
  assert.equal(layersFor({stage: 2, progress: 5}).length, 7)
})

test('Line up counts from where the run started', () => {
  assert.equal(fromStart(0.75, 0.75), 0)
  assert.equal(fromStart(0.875, 0.75), 0.5)
  assert.equal(fromStart(1, 0.75), 1)
  assert.equal(fromStart(0.5, 0.75), 0) // a turn the wrong way
  assert.equal(fromStart(1, 1), 1)
})
