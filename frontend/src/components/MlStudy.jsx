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
      if (!controller.signal.aborted) setEstimateError(err.message || 'Could not work out an estimate. Try again.')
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
            <h3>Estimated duration</h3>
          </div>
          <p className="explanation">Enter how many days you planned, then select Get estimate.</p>
        </div>
      )
    }
    const planned = Math.round(result.input.original_duration)
    const predicted = Math.round(result.prediction.duration)
    const difference = predicted - planned
    return (
      <div className="ml-result" role="status" aria-live="polite">
        <div className="ml-result-heading">
          <h3>Estimated duration</h3>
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
        <p className="explanation">This is only a rough guide. In testing it was less accurate than simply keeping your original plan, so do not use it to schedule work or book workers.</p>
      </div>
    )
  }

  return (
    <section className="ml-study" aria-labelledby="ml-heading">
      <h2 id="ml-heading">Duration estimator (experimental)</h2>
      <p className="ml-intro">
        A trial tool that compares your planned days with past UK construction projects. It does not use your own projects and changes nothing in your schedule.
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

        <aside className="ml-aside" aria-label="About this estimate">
          <div className="ml-notice" aria-label="Important notes">
            <h3>Important notes</h3>
            <ul>
              <li>It is based on past UK construction data, not on your project or your workers.</li>
              <li>In testing it was less accurate than keeping the original plan, so do not use it to schedule work or book workers.</li>
            </ul>
          </div>

          <div className="ml-cws-context" aria-label="How it relates to your projects">
            <h3>How it relates to your projects</h3>
            <ul>
              <li><strong>Kept separate:</strong> An estimate never changes your schedule, bookings or site reports.</li>
              <li><strong>Why:</strong> It was built on large UK infrastructure projects and did not beat the original plan, so it is not a good fit for smaller sites.</li>
              <li><strong>Later:</strong> Once enough projects here are finished, their approved plans and real finish dates could be used to build an estimate that suits smaller sites.</li>
            </ul>
          </div>
        </aside>
      </div>
    </section>
  )
}
