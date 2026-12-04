import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitWithin, prepareImageUpload } from '../../src/lib/prepareImageUpload.ts'

test('fitWithin scales the long side down to maxEdge and keeps the ratio', () => {
  assert.deepEqual(fitWithin(4032, 3024, 2000), { width: 2000, height: 1500 })
  assert.deepEqual(fitWithin(3024, 4032, 2000), { width: 1500, height: 2000 })
  assert.deepEqual(fitWithin(6000, 2000, 2400), { width: 2400, height: 800 })
})

test('fitWithin never upscales and rejects empty sizes', () => {
  assert.deepEqual(fitWithin(640, 480, 2000), { width: 640, height: 480 })
  assert.deepEqual(fitWithin(0, 480, 2000), { width: 0, height: 0 })
  assert.deepEqual(fitWithin(NaN, 480, 2000), { width: 0, height: 0 })
})

test('videos and non-photo types are passed through untouched', async () => {
  const video = new File([new Uint8Array([0, 0, 0, 24])], 'clip.mp4', { type: 'video/mp4' })
  assert.equal(await prepareImageUpload(video), video)
  const svg = new File(['<svg/>'], 'x.svg', { type: 'image/svg+xml' })
  assert.equal(await prepareImageUpload(svg), svg)
})
