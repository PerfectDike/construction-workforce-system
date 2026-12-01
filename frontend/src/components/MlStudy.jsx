import React, { useEffect, useRef, useState } from 'react'
import { call } from '../api.js'
import { StatusBanner } from './UiPrimitives.jsx'
import './MlStudy.css'

const whole = value => Math.round(Number(value)).toLocaleString('en-GB')

export function MlStudy({ projectId, token }) {
  const [summary, setSummary] = useState(null)
  const [durationInput, setDurationInput] = useState('')
  const [result, setResult] = useState(null)
  const [estimateError, setEstimateError] = useState('')
  const [pending, setPending] = useState(false)
  const request = useRef(null)

  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    call('/ml/study-summary', { token, signal: controller.signal })
      .then(data => { if (!cancelled) setSummary(data) })
      .catch(() => {})
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [token])

  const range = result?.evaluatedInputRange || summary?.evaluatedInputRange || { min: 1, max: 482 }

  function clearResult() {
    if (pending) {
      request.current?.abort()
      request.current = null
      setPending(false)
    }
    setResult(null)
    setEstimateError('')
  }

  async function submit(event) {
    event.preventDefault()
    if (pending) return
    const trimmed = durationInput.trim()
    const parsed = Number(trimmed)
    if (!trimmed || !Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < range.min || parsed > range.max) {
      clearResult()
      setEstimateError(`Enter a whole number from ${range.min} to ${range.max}.`)
      return
    }
    clearResult()
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    try {
      const value = await call(`/projects/${encodeURIComponent(projectId)}/ml/estimate`, {
        method: 'POST',
        token,
        data: { mode: 'custom', originalDuration: parsed, projectType: '', region: '' },
        signal: controller.signal
      })
      if (!controller.signal.aborted) setResult(value)
    } catch (err) {
      if (!controller.signal.aborted) setEstimateError(err.message || 'Could not calculate an estimate. Try again.')
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }

  function output() {
    if (estimateError) return <StatusBanner kind="error" message={estimateError} />
    if (!result) {
      return (
        <div className="ml-result ml-result-empty">
          <div className="ml-result-heading">
            <h3>Estimated finish duration</h3>
          </div>
          <p className="explanation">Enter planned days and select Get estimate to view the research model output.</p>
        </div>
      )
    }
    const planned = Math.round(result.input.original_duration)
    const predicted = Math.round(result.prediction.duration)
    const difference = predicted - planned
    return (
      <div className="ml-result" role="status" aria-live="polite">
        <div className="ml-result-heading">
          <h3>Estimated finish duration</h3>
        </div>
        <div className="ml-comparison">
          <div>
            <span>Planned</span>
            <strong>{whole(planned)} <small>days</small></strong>
          </div>
          <div>
            <span>Estimate</span>
            <strong>about {whole(predicted)} <small>days</small></strong>
          </div>
        </div>
        <p className="ml-difference">
          {difference === 0
            ? 'About the same as planned.'
            : `About ${whole(Math.abs(difference))} days ${difference > 0 ? 'longer' : 'shorter'} than planned.`}
        </p>
      </div>
    )
  }

  return (
    <section className="ml-study" aria-labelledby="ml-heading">
      <h2 id="ml-heading">Duration estimator (experimental)</h2>
      <p className="ml-intro">
        Research demo testing whether historical UK construction schedules can estimate task duration. Kept separate from CWS.
      </p>

      <div className="ml-layout">
        <div className="ml-main">
          <form onSubmit={submit} noValidate>
            <fieldset disabled={pending} className="ml-entry-card">
              <div className="ml-primary-input">
                <label htmlFor="ml-planned-duration">Planned days</label>
                <input
                  id="ml-planned-duration"
                  name="duration"
                  type="number"
                  step="1"
                  min={range.min}
                  max={range.max}
                  required
                  inputMode="numeric"
                  placeholder="e.g. 12"
                  value={durationInput}
                  onChange={event => { setDurationInput(event.target.value); clearResult() }}
                />
                <span className="ml-input-unit">Enter a whole number from {range.min} to {range.max}.</span>
              </div>
              <button type="submit" aria-busy={pending}>
                {pending ? 'Estimating...' : 'Get estimate'}
              </button>
            </fieldset>
          </form>

          {output()}
        </div>

        <aside className="ml-aside" aria-label="Research context and limits">
          <div className="ml-notice" aria-label="Important notes">
            <h3>Important notes</h3>
            <ul>
              <li>This is a standalone demo based on past UK construction data, not your CWS project or crew schedule.</li>
              <li>In testing, this model was less accurate than keeping the original plan, so do not use it for scheduling or staffing decisions.</li>
            </ul>
          </div>

          <div className="ml-cws-context" aria-label="What this means for CWS">
            <h3>What this means for CWS</h3>
            <ul>
              <li><strong>Kept separate by design:</strong> Unvalidated estimates are blocked from changing CWS baselines, crew bookings, or site reports.</li>
              <li><strong>Why it is not connected:</strong> The external UK infrastructure model did not beat keeping the original plan and does not reflect SME sites.</li>
              <li><strong>Future research path:</strong> Later, completed CWS baselines and approved finish dates can be used to test if a SME-specific model adds advisory value.</li>
            </ul>
          </div>
        </aside>
      </div>
    </section>
  )
}
