const { estimate, encode, loadBundle, predictEncoded, studySummary } = require('../../src/services/ml-inference')

test('all saved test vectors and raw sklearn cases reproduce TensorFlow predictions', () => {
  const bundle = loadBundle()
  expect(bundle.fixtures.historical).toHaveLength(565)
  expect(bundle.parity.passed).toBe(true)
  expect(bundle.manifest.sources.some(s => s.entry === 'y_reg_test.npy')).toBe(true)
  for (const fixture of [...bundle.fixtures.historical, ...bundle.fixtures.rawCases]) {
    const encoded = fixture.raw ? encode(fixture.raw, bundle.manifest.preprocessing) : fixture.encodedInput
    if (fixture.raw) expect(encoded).toEqual(fixture.encodedInput)
    const result = predictEncoded(encoded, bundle)
    expect(Math.abs(result.duration - fixture.duration)).toBeLessThanOrEqual(0.0001)
    expect(Math.abs(result.classifierScore - fixture.classifierScore)).toBeLessThanOrEqual(0.000001)
    if (fixture.savedCsvDuration !== undefined) expect(Math.abs(result.duration - fixture.savedCsvDuration)).toBeLessThanOrEqual(0.0002)
  }
})

test('custom estimates use fallback features, omit classifier output and return manifest-backed evidence', () => {
  const result = estimate({ mode: 'custom', originalDuration: 12, projectType: '', region: '' })
  expect(result.operationalUse).toBe(false)
  expect(result.unit).toBe('study-reported days')
  expect(result.evaluatedInputRange).toEqual({ min: 1, max: 482 })
  expect(result.evidence.baselineMae).toBeCloseTo(3.785841, 4)
  expect(result.evidence.modelMae).toBeCloseTo(8.438312, 4)
  expect(result.evidence.testRows).toBe(565)
  expect(result.evidence.sourceProjects).toBe(297)
  expect(result.evidence.modelCohortProjects).toBe(10)
  expect(result.evidence.modelCohortRows).toBe(18664)
  expect(result.input.concurrent_activity_count).toBe(0)
  expect(result.input.gmm_topic).toBe(0)
  expect(result.input.task_type).toBe(-1)
  expect(result.prediction.duration).toBeGreaterThanOrEqual(0)
  expect(result.prediction.unit).toBe('study-reported days')
  expect(result.prediction.classifierScore).toBeUndefined()
  expect(result.warnings.join(' ')).toMatch(/did not improve mean absolute error/)
})

test('accepts boundary whole numbers 1 and 482', () => {
  for (const originalDuration of [1, 482]) {
    const result = estimate({ mode: 'custom', originalDuration, projectType: '', region: '' })
    expect(result.prediction.duration).toBeGreaterThanOrEqual(0)
  }
})

test.each([0, -1, 1.5, 483, NaN, Infinity, '12', null, undefined])('rejects invalid duration %s', originalDuration => {
  expect(() => estimate({ mode: 'custom', originalDuration, projectType: '', region: '' })).toThrow()
})

test('rejects unsupported fields, forged examples and categories', () => {
  const input = { mode: 'custom', originalDuration: 12, projectType: '', region: '' }
  for (const body of [null, [], {}, { ...input, concurrency: 5 }, { ...input, task_type: 54005 },
    { ...input, projectType: 'SME' }, { mode: 'historical', exampleId: '99999' }]) {
    expect(() => estimate(body)).toThrow()
  }
})

test('summary keeps candidate and model cohort separate and reports baseline comparison', () => {
  const summary = studySummary()
  expect(summary.population.candidateProjects).toBe(297)
  expect(summary.population.modellingProjects).toBe(10)
  expect(summary.population.modellingActivities).toBe(18664)
  expect(summary.population.modellingProjectSplit).toBeNull()
  expect(summary.population.lineageVerified).toBe(false)
  expect(summary.regression.baselineMae).toBeCloseTo(3.785841, 4)
  expect(summary.regression.testMae).toBeCloseTo(8.438312, 4)
  expect(summary.classifier).toBeUndefined()
  expect(estimate({ mode: 'historical', exampleId: '1' }).input.rawLineageVerified).toBe(false)
})
