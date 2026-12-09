const fs = require('fs')
const path = require('path')
const { gunzipSync } = require('zlib')
const { createHash } = require('crypto')

const sha256 = data => createHash('sha256').update(data).digest('hex')
let cached
const invalid = (message, code) => Object.assign(new Error(message), { status: 422, code: code || 'INVALID_ML_INPUT' })

function encode(raw, preprocessing) {
  const values = []
  preprocessing.numeric.forEach((name, index) => {
    const value = raw[name] == null ? preprocessing.median[index] : raw[name]
    const scaled = Math.fround((value - preprocessing.mean[index]) / preprocessing.scale[index])
    if (!Number.isFinite(scaled)) throw invalid('Duration is outside the supported numerical range')
    if (scaled !== 0) values.push([index, scaled])
  })
  let offset = preprocessing.numeric.length
  preprocessing.categorical.forEach((name, index) => {
    const value = raw[name] == null ? preprocessing.mostFrequent[index] : raw[name]
    const category = preprocessing.categories[index].indexOf(value)
    if (category !== -1) values.push([offset + category, 1])
    offset += preprocessing.categories[index].length
  })
  return values
}

function forward(encoded, layers, weights) {
  let sparse = true
  let input = encoded
  for (const layer of layers) {
    const w = layer.weights
    if (layer.kind === 'Dense') {
      const width = w[0].shape[1]
      const output = new Array(width).fill(0)
      const entries = sparse ? input : input.map((value, index) => [index, value])
      for (const [index, value] of entries) {
        for (let j = 0; j < width; j++) output[j] += value * weights[w[0].offset + index * width + j]
      }
      input = output.map((value, j) => Math.fround(value + (w[1] ? weights[w[1].offset + j] : 0)))
      if (layer.activation === 'sigmoid') input = input.map(value => 1 / (1 + Math.exp(-value)))
      sparse = false
    } else if (layer.kind === 'BatchNormalization') {
      input = input.map((value, i) => Math.fround((value - weights[w[2].offset + i]) *
        weights[w[0].offset + i] / Math.sqrt(weights[w[3].offset + i] + layer.epsilon) + weights[w[1].offset + i]))
    } else if (layer.kind === 'Activation' && layer.activation === 'relu') {
      input = input.map(value => Math.max(0, value))
    } else throw new Error('Unsupported ML bundle layer')
  }
  if (input.length !== 1 || !Number.isFinite(input[0])) throw invalid('Model output is outside the supported numerical range')
  return input[0]
}

function predictEncoded(encoded, bundle) {
  return {
    duration: Math.max(0, forward(encoded, bundle.manifest.layers.regression, bundle.weights)),
    classifierScore: forward(encoded, bundle.manifest.layers.classifier, bundle.weights)
  }
}

function loadBundle() {
  if (cached) return cached
  const root = path.join(__dirname, '..', 'ml-artifacts')
  const manifestBytes = fs.readFileSync(path.join(root, 'manifest.json'))
  const manifest = JSON.parse(manifestBytes)
  const tensor = gunzipSync(fs.readFileSync(path.join(root, 'tensors.bin.gz')))
  const fixtureBytes = fs.readFileSync(path.join(root, 'verification.json'))
  if (sha256(tensor) !== manifest.tensorSha256 || sha256(fixtureBytes) !== manifest.fixtureSha256) throw new Error('ML bundle checksum mismatch')
  const weights = new Float32Array(tensor.length / 4)
  for (let i = 0; i < weights.length; i++) weights[i] = tensor.readFloatLE(i * 4)
  const fixtures = JSON.parse(fixtureBytes)
  const bundle = { manifest, fixtures, weights, bundleSha256: sha256(manifestBytes) }
  let maxDurationDifference = 0, maxScoreDifference = 0
  for (const fixture of [...fixtures.historical, ...fixtures.rawCases]) {
    const encoded = fixture.raw ? encode(fixture.raw, manifest.preprocessing) : fixture.encodedInput
    if (fixture.raw && JSON.stringify(encoded) !== JSON.stringify(fixture.encodedInput)) throw new Error('ML preprocessing parity failed')
    const result = predictEncoded(encoded, bundle)
    maxDurationDifference = Math.max(maxDurationDifference, Math.abs(result.duration - fixture.duration))
    maxScoreDifference = Math.max(maxScoreDifference, Math.abs(result.classifierScore - fixture.classifierScore))
  }
  if (maxDurationDifference > manifest.verification.durationAbsoluteTolerance || maxScoreDifference > manifest.verification.scoreAbsoluteTolerance) {
    throw new Error('ML inference parity failed')
  }
  bundle.parity = { ...manifest.verification, passed: true, maxDurationDifference, maxScoreDifference }
  cached = bundle
  return cached
}

const limitations = [
  'The saved model uses the manually entered duration only; no selected-project or workforce records are read.',
  'Project type, region, task type, topic and concurrency use fallback values.',
  'The source dataset contains approximately 297 eligible projects, but the saved model cohort contains only 10 projects.',
  'On 565 held-out activities, model MAE was about 8.4 study-reported days versus about 3.8 for retaining the original plan.',
  'The model therefore did not improve mean absolute error over that simple baseline.',
  'Study-reported days have not been confirmed equivalent to CWS working days.',
  'The result is not a delay warning, workforce recommendation or operational forecast.'
]

function studySummary() {
  const bundle = loadBundle()
  const pre = bundle.manifest.preprocessing
  const ev = bundle.manifest.evidence
  return {
    sourceRepository: bundle.manifest.sourceRepository,
    modelVersion: bundle.manifest.sourceCommit,
    bundleSha256: bundle.bundleSha256,
    sources: bundle.manifest.sources,
    parity: bundle.parity,
    evidence: ev,
    evaluatedInputRange: ev.evaluatedInputRange,
    unit: ev.unit,
    categories: { projectTypes: pre.categories[0], regions: pre.categories[1] },
    population: {
      rawActivities: 444156, rawProjects: 299,
      candidateActivities: 293489, candidateProjects: ev.sourceProjects,
      candidateProjectSplit: [207, 45, 45],
      modellingActivities: ev.modelCohortRows, modellingProjects: ev.modelCohortProjects,
      modellingRowSplit: [17193, 906, ev.testRows], modellingProjectSplit: null, lineageVerified: false
    },
    regression: {
      name: 'DNN Model 2',
      testMae: ev.modelMae,
      baselineMae: ev.baselineMae,
      testRmse: 14.765226242765365,
      testR2: 0.6337936584572161,
      meanBias: 4.076914310455322
    },
    historical: {
      available: bundle.fixtures.historical.length > 0,
      description: 'Encoded held-out rows verified against TensorFlow and saved predictions. Original activity identities and raw input lineage are not reconciled.',
      examples: bundle.fixtures.historical.slice(0, 10).map(({ id, duration }) => ({ id, expectedDuration: duration }))
    },
    limitations
  }
}

function estimate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid('Provide a custom input or historical example')
  // Load the verified model manifest and weights before validating the request range.
  const bundle = loadBundle()
  const ev = bundle.manifest.evidence
  const { min, max } = ev.evaluatedInputRange
  let encoded, input
  if (body.mode === 'historical') {
    // Historical mode reuses an encoded held-out example without changing CWS records.
    if (Object.keys(body).some(key => !['mode', 'exampleId'].includes(key))) throw invalid('Historical requests accept only an example ID')
    const row = bundle.fixtures.historical.slice(0, 10).find(item => item.id === body.exampleId)
    if (!row) throw invalid('Choose a verified historical example')
    encoded = row.encodedInput
    input = { exampleId: row.id, source: 'verified transformed test row', rawLineageVerified: false, expectedDuration: row.duration }
  } else if (body.mode === 'custom') {
    // Custom mode accepts only the inputs supported by the saved preprocessing manifest.
    if (Object.keys(body).some(key => !['mode', 'originalDuration', 'projectType', 'region'].includes(key))) {
      throw invalid('Custom inputs accept duration, project type and region only')
    }
    const duration = body.originalDuration
    if (typeof duration !== 'number' || !Number.isFinite(duration) || !Number.isInteger(duration) || duration < min || duration > max) {
      throw invalid(`Enter a whole number of study-reported days from ${min} to ${max}`)
    }
    const pre = bundle.manifest.preprocessing
    const projectType = body.projectType ?? ''
    const region = body.region ?? ''
    if (![projectType, region].every(value => typeof value === 'string' && value.length <= 160)) {
      throw invalid('Choose a reference project type and region, or unspecified')
    }
    if ((projectType !== '' && !pre.categories[0].includes(projectType)) || (region !== '' && !pre.categories[1].includes(region))) {
      throw invalid('Use a supported reference category or unspecified')
    }
    input = {
      original_duration: duration, concurrent_activity_count: 0,
      project_type: projectType || '__unknown__', uk_region: region || '__unknown__',
      gmm_topic: 0, task_type: -1
    }
    encoded = encode(input, pre)
  } else throw invalid('Choose custom or historical mode')

  // Clamp the experimental prediction at zero because a duration cannot be negative.
  const duration = Math.max(0, forward(encoded, bundle.manifest.layers.regression, bundle.weights))
  return {
    status: 'experimental',
    operationalUse: false,
    mode: body.mode,
    unit: ev.unit,
    evaluatedInputRange: ev.evaluatedInputRange,
    evidence: ev,
    modelVersion: bundle.manifest.sourceCommit,
    bundleSha256: bundle.bundleSha256,
    input,
    inputCoverage: body.mode === 'custom' ? {
      originalDuration: 'user supplied in study-reported days; not derived from CWS dates',
      projectType: body.projectType ? 'known reference category' : 'unknown category',
      region: body.region ? 'known reference category' : 'unknown category',
      concurrency: 'fixed zero to reproduce fitted model',
      gmmTopic: 'fixed zero',
      taskType: 'unknown category'
    } : { source: 'verified encoded test vector; original activity provenance unresolved' },
    prediction: { duration, unit: ev.unit },
    warnings: limitations
  }
}

module.exports = { studySummary, estimate, encode, loadBundle, predictEncoded }
