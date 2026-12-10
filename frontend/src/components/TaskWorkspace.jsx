import React, { useEffect, useRef, useState } from 'react'
import { call, day, readableDay } from '../api.js'
import { Icon, StatusBadge, StatusBanner, TaskSkeleton } from './UiPrimitives.jsx'
import { Planning } from './Planning.jsx'
import { Workforce } from './Workforce.jsx'
import { SiteUpdates } from './SiteUpdates.jsx'
import { TaskReport } from './Reports.jsx'

export function TaskWorkspace({ taskId, tasks = [], onSelectTask, session, section, reportBaselineId, syncTick = 0, onTasksChange, onChangeSection, openWorkforce, openBaseline, openSite }) {
  const [workflow, setWorkflow] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const path = `/tasks/${encodeURIComponent(taskId)}/workflow`
  const token = session.token

  async function refresh(signal) {
    const result = await call(path, { token, signal })
    if (!signal?.aborted) {
      setWorkflow(result)
      setError('')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    refresh(controller.signal).catch(err => {
      if (!controller.signal.aborted) setError(err.message)
    })
    return () => controller.abort()
  }, [path, token])

  const missedSync = useRef(false)

  useEffect(() => {
    if (!syncTick || !workflow) return
    if (busy) { missedSync.current = true; return }
    missedSync.current = false
    const controller = new AbortController()
    refresh(controller.signal).catch(() => {})
    return () => controller.abort()
  }, [syncTick])

  useEffect(() => {
    if (busy || !missedSync.current || !workflow) return
    missedSync.current = false
    refresh().catch(() => {})
  }, [busy])

  async function mutate(url, method, data) {
    setBusy(true)
    try {
      const result = await call(url, { token, method, data })
      if (/^\/(?:projects\/[^/]+\/tasks|tasks\/[^/]+(?:\/inactivate|\/reactivate)?|allocations|site-updates)/.test(url)) {
        onTasksChange?.()
      }
      try {
        await refresh()
      } catch (err) {
        setError('Your change was saved, but the page could not load the latest data. Select "Refresh activity" to see it.')
      }
      return result
    } finally {
      setBusy(false)
    }
  }

  const approvedSnap = workflow?.baselines?.[0]?.taskSnapshot
  const hasDraftDiff = workflow && approvedSnap && (
    day(approvedSnap.startDate) !== day(workflow.task.startDate) ||
    day(approvedSnap.finishDate) !== day(workflow.task.finishDate) ||
    Boolean(approvedSnap.isMilestone) !== Boolean(workflow.task.isMilestone)
  )

  return <>
    {error && <StatusBanner kind="error" message={error} actionLabel="Refresh activity" onAction={() => refresh().catch(err => setError(err.message))} />}
    {!workflow && !error && <TaskSkeleton />}
    {workflow && <>
      {(section !== 'reports' || tasks.length > 1) && <div className="task-navigation">
        {section !== 'reports' && <button type="button" onClick={() => onSelectTask?.('')}><Icon name="prev" />All activities</button>}
        {tasks.length > 1 && <label className="task-switcher">Switch activity
          <select value={String(taskId)} onChange={event => onSelectTask?.(event.target.value)}>
            {tasks
              .filter(row => workflow.permissions.plan || row.status === 'WORKING' || String(row.sharedId || row.id) === String(taskId))
              .map(row => <option key={row.id} value={row.sharedId || String(row.id)}>{row.sharedId || row.taskCode} · {row.title}{row.status !== 'WORKING' ? ' (inactive)' : ''}</option>)}
          </select>
        </label>}
      </div>}
      <div className="task-header">
        <div>
          <h2>{workflow.task.sharedId ?? workflow.task.taskCode} · {workflow.task.title}</h2>
          <p className="badge-group" style={{ alignItems: 'center' }}>
            <span>{workflow.task.project.name}</span>
            <span>·</span>
            {approvedSnap
              ? <span>Approved (v{workflow.baselines[0].versionNo}): {readableDay(approvedSnap.startDate)} to {readableDay(approvedSnap.finishDate)}</span>
              : <span>Draft dates: {readableDay(workflow.task.startDate)} to {readableDay(workflow.task.finishDate)}</span>}
            {hasDraftDiff && <StatusBadge tone="warn">Draft edited ({readableDay(workflow.task.startDate)} to {readableDay(workflow.task.finishDate)})</StatusBadge>}
            {!approvedSnap && <StatusBadge tone="warn">Not approved yet</StatusBadge>}
            <StatusBadge tone={workflow.task.status === 'WORKING' ? 'ok' : 'muted'}>
              {workflow.task.status === 'WORKING' ? 'Active' : 'Inactive'}
            </StatusBadge>
          </p>
        </div>
      </div>
      {onChangeSection && <div className="task-section-tabs" role="group" aria-label="Activity workspace views">
        {workflow.permissions.plan && <button type="button" aria-pressed={section === 'planning'} onClick={() => onChangeSection('planning')}>1. Plan dates &amp; skills</button>}
        {workflow.permissions.allocate && <button type="button" aria-pressed={section === 'workforce'} onClick={() => onChangeSection('workforce')}>2. Workforce ({workflow.allocations.length})</button>}
        {(workflow.permissions.submitHours || workflow.permissions.approveHours) && <button type="button" aria-pressed={section === 'site'} onClick={() => onChangeSection('site')}>
          {workflow.permissions.plan ? '3. Site updates' : 'Site updates'} ({workflow.updates.filter(u => u.status === 'SUBMITTED').length ? `${workflow.updates.filter(u => u.status === 'SUBMITTED').length} pending` : workflow.updates.length})
        </button>}
        {workflow.baselines.length > 0 && <button type="button" aria-pressed={section === 'reports'} onClick={() => onChangeSection('reports')}>Activity report</button>}
      </div>}
      {section === 'planning' && workflow.permissions.plan && <Planning workflow={workflow} tasks={tasks} busy={busy} mutate={mutate} openWorkforce={openWorkforce} openBaseline={openBaseline} token={session.token} />}
      {section === 'workforce' && <Workforce workflow={workflow} busy={busy} mutate={mutate} token={token} openBaseline={openBaseline} openSite={openSite} />}
      {section === 'site' && <SiteUpdates workflow={workflow} busy={busy} mutate={mutate} />}
      {section === 'reports' && workflow.task.sharedId && <TaskReport workflow={workflow} token={token} baselineId={reportBaselineId} syncTick={syncTick} />}
      {section === 'planning' && !workflow.permissions.plan && <p>Your project role cannot change the working plan.</p>}
    </>}
  </>
}
