import { strict as assert } from 'node:assert'
import type { Dataset, TrackPoint } from '../src/core/model'
import { PLATFORM_IDS, trackHealthConfigFor } from '../src/core/platform/platforms'
import { presetContext, transformPresets, tierById } from '../src/core/platform/presets'
import { operationPrerequisites, scanGapThresholdMs } from '../src/core/operations/prerequisites'
import { ensureBuiltinOperationsRegistered } from '../src/core/operations/basic'
import { executeOperation } from '../src/core/recipes/executor'
import { computeTrackHealth } from '../src/core/quality/trackHealth'
import { trackHealthScanTask } from '../src/compute/tasks'

const points: TrackPoint[] = Array.from({ length: 24 }, (_, i) => ({
  lat: 40 + i * .0001, lon: -100, time: i * 1234,
}))
const dataset: Dataset = { id: 'test', name: 'test', sourceFormat: 'csv', points, warnings: [], channels: [], createdAt: 0 }
for (const platform of PLATFORM_IDS) {
  const config = trackHealthConfigFor(platform)
  const payload = trackHealthScanTask.validatePayload({ points, sourceFormat: 'p5', warnings: [], datasetId: 'test', config })
  assert.deepEqual(payload.config, config)
  const report = computeTrackHealth(dataset, config)
  assert.equal(report.checks.some(check => check.id === 'gaps'), config.gaps.enabled)
  const presets = transformPresets(presetContext(platform, points))
  const threshold = scanGapThresholdMs(points, platform)
  if (threshold !== null) {
    assert.equal(tierById(presets['fill.threshold'], presets['fill.threshold'].suggested).value * 1000, threshold)
    assert.equal(tierById(presets['resample.maxGap'], presets['resample.maxGap'].suggested).value * 1000, threshold)
  }
  for (const cadence of [null, .0001, 1.234, 1_000_000]) {
    for (const preset of Object.values(transformPresets({ platform, cadenceS: cadence, stepM: .0001 }))) {
      for (const tier of preset.tiers) {
        assert.ok(Number.isFinite(tier.value) && tier.value >= preset.min && (preset.max === undefined || tier.value <= preset.max), `${preset.label}: ${tier.value}`)
      }
    }
  }
}
assert.throws(() => trackHealthScanTask.validatePayload({
  points, sourceFormat: 'csv', warnings: [], datasetId: 'test',
  config: JSON.parse('{"__proto__":{"constructor":1}}') as unknown,
}), /not a known/)
ensureBuiltinOperationsRegistered()
const mixed = { ...dataset, points: [...points, { lat: 1, lon: 2 }] }
assert.equal(operationPrerequisites('fill-gaps', mixed.points)[0]?.operationId, 'drop-untimed')
const cleaned = executeOperation(mixed, 'drop-untimed', {})
assert.equal(JSON.stringify(cleaned.dataset.points), JSON.stringify(points))
assert.equal(mixed.points.length, points.length + 1)
assert.equal(operationPrerequisites('fill-gaps', cleaned.dataset.points).length, 0)
const invalid = { ...dataset, points: [{ lat: 99, lon: 0 }] }
const blocked = computeTrackHealth(invalid, trackHealthConfigFor('ground'), undefined, ['schema-parse'])
assert.equal(blocked.status, 'blocked')
assert.equal(blocked.score, null)
console.log('platform presets, prerequisites, worker boundary, and blocking override checks passed')
