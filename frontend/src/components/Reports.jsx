import React, { Fragment, useEffect, useState } from 'react'
import { buildProjectCsv, call, day, formatRoleLabel, formatVarianceLabel, readableDay } from '../api.js'
import { ExpandableText, Icon, PaginationBar, ReportSkeleton, SkeletonLines, Spinner, StatusBadge, StatusBanner, TableDetailToggle, TableSkeleton, usePagination } from './UiPrimitives.jsx'

function statusPresentation(row) {
  if (row.overdue) return { tone: 'danger', text: 'Overdue' }
  if (row.status === 'finished') return { tone: 'ok', text: 'Finished' }
  if (row.status === 'unfinished') return { tone: 'warn', text: 'In progress' }
  return { tone: 'muted', text: 'No update yet' }
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`

function localToday() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function daysPast(finishIso, asOfIso) {
  const from = Date.parse(`${day(finishIso)}T00:00:00Z`)
  const to = Date.parse(`${asOfIso}T00:00:00Z`)
  return Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, Math.round((to - from) / 86400000)) : null
}

function summarizeRowExplanation(row) {
  const parts = []
  if (row.status === 'finished') {
    const finishText = readableDay(row.actualFinish) || day(row.actualFinish)
    const timing = row.finishVarianceDays == null ? '' : ` (${formatVarianceLabel(row.finishVarianceDays).toLowerCase()})`
    parts.push(`Finished on ${finishText}${timing}.`)
  } else if (row.overdue) {
    parts.push(`Past its planned finish (${readableDay(row.baselineFinish) || day(row.baselineFinish)}) and not finished yet.`)
  } else if (row.status === 'unfinished') {
    parts.push(`In progress: ${row.progressPercent ?? 0}% complete.`)
  } else {
    parts.push('No progress has been reported yet.')
  }

  const allocs = row.sources?.allocations || []
  const updates = row.sources?.updates || []
  if (!allocs.length) {
    parts.push('No workers were booked in this period.')
  } else {
    const reportedShiftIds = new Set(updates.filter(u => u.allocationId && u.recordedHours != null).map(u => u.allocationId))
    const reportedCount = allocs.filter(a => reportedShiftIds.has(a.id)).length
    const unreportedCount = allocs.length - reportedCount
    if (unreportedCount > 0 && reportedCount > 0) {
      parts.push(`${plural(allocs.length, 'worker booking', 'worker bookings')} (${row.plannedHours} h) in this period. ${reportedCount} ${reportedCount === 1 ? 'has' : 'have'} approved hours (${row.recordedHours ?? 0} h). ${unreportedCount} ${unreportedCount === 1 ? 'has' : 'have'} no hours reported yet.`)
    } else if (unreportedCount > 0) {
      parts.push(`${plural(allocs.length, 'worker booking', 'worker bookings')} (${row.plannedHours} h) in this period. None have approved hours yet.`)
    } else {
      parts.push(`${plural(allocs.length, 'worker booking', 'worker bookings')} (${row.plannedHours} h) in this period. All have approved hours (${row.recordedHours ?? 0} h in total).`)
    }
  }
  return parts.join(' ')
}

function formatShiftLine(alloc, updates = []) {
  const who = alloc.workerLabel || 'A worker'
  const when = readableDay(alloc.workDate) || day(alloc.workDate)
  const matchingUpdate = updates.find(u => u.allocationId === alloc.id && u.recordedHours != null)
  const reportNote = matchingUpdate
    ? `${matchingUpdate.recordedHours} h approved`
    : 'no hours reported yet'
  return `${who} · ${when} · ${alloc.allocatedHours} h booked (${reportNote})`
}

function formatUpdateLine(upd) {
  const when = readableDay(upd.workDate) || day(upd.workDate)
  const who = upd.allocationId
    ? (upd.workerLabel ? `${upd.workerLabel}: ` : 'Worker hours: ')
    : 'Activity progress: '
  const details = [
    upd.recordedHours == null ? null : `${upd.recordedHours} h worked`,
    upd.progressPercent == null ? null : `${upd.progressPercent}% complete`,
    upd.actualFinishDate ? `finished ${readableDay(upd.actualFinishDate) || day(upd.actualFinishDate)}` : null
  ].filter(Boolean).join(' · ')
  const author = upd.authorLabel ? ` (by ${upd.authorLabel})` : ''
  return `${when} · ${who}${details || 'Approved report'}${author}`
}

export function TaskReport({ workflow, token, baselineId, syncTick = 0 }) {
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const { task, baselines } = workflow

  useEffect(() => {
    if (!baselines.length) return
    const controller = new AbortController()
    const query = baselineId ? `?baselineId=${encodeURIComponent(baselineId)}` : ''
    const isInitial = !report
    if (isInitial) setLoading(true)
    setError('')
    call(`/reports/tasks/${encodeURIComponent(task.sharedId || task.id)}${query}`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setReport(result) })
      .catch(err => { if (!controller.signal.aborted && isInitial) setError(err.message) })
      .finally(() => { if (!controller.signal.aborted && isInitial) setLoading(false) })
    return () => controller.abort()
  }, [baselineId, workflow, token, retryTick, syncTick, task.sharedId, task.id, baselines.length])

  return <section>
    <h3>Activity report</h3>
    {!baselines.length && <p>The activity report appears once the schedule is approved.</p>}
    {loading && !report && <SkeletonLines count={4} label="Loading activity report" />}
    {error && <StatusBanner kind="error" message={error} actionLabel="Retry" onAction={() => setRetryTick(n => n + 1)} />}
    {baselines.length > 0 && report && <>
      <p className="explanation">Compared with plan version {report.baselineVersion}.</p>
      <div className="metric-grid">
        <div className="metric"><span>Progress</span><strong>{report.progressPercent == null ? 'No update yet' : `${report.progressPercent}%`}</strong></div>
        <div className="metric"><span>Planned finish</span><strong>{readableDay(report.baselineFinish) || 'Not in plan'}</strong></div>
        <div className="metric"><span>Actual finish</span><strong>{readableDay(report.actualFinish) || 'Not finished'}</strong></div>
        <div className="metric"><span>Timing</span><strong>{formatVarianceLabel(report.finishVarianceDays)}</strong></div>
        <div className="metric"><span>Hours booked</span><strong>{report.plannedHours} h</strong></div>
        <div className="metric"><span>Hours worked (approved)</span><strong>{report.recordedHours == null ? 'None approved yet' : `${report.recordedHours} h`}</strong></div>
      </div>
      <details className="action-panel" open>
        <summary>Where these numbers come from</summary>
        <div className="source-records-grid" style={{ marginTop: '.75rem' }}>
          <div>
            <h4>Plan (version {report.baselineVersion})</h4>
            {report.sources.baselineTask
              ? <p>{readableDay(report.sources.baselineTask.startDate)} to {readableDay(report.sources.baselineTask.finishDate)}</p>
              : <p>This activity was added after version {report.baselineVersion}.</p>}
          </div>
          <div>
            <h4>Workers booked ({report.plannedHours} h)</h4>
            {report.sources.allocations.length
              ? <ul>{report.sources.allocations.map(row => <li key={row.id}>{formatShiftLine(row, report.sources.updates)}</li>)}</ul>
              : <p className="explanation">No workers booked.</p>}
          </div>
          <div>
            <h4>Approved site reports ({report.recordedHours == null ? 'none yet' : `${report.recordedHours} h`})</h4>
            {report.sources.updates.length
              ? <ul>{report.sources.updates.map(row => <li key={row.id}>{formatUpdateLine(row)}</li>)}</ul>
              : <p className="explanation">No approved site reports yet.</p>}
          </div>
        </div>
      </details>
    </>}
  </section>
}

export function ProjectReports({ session, projectId, projectRole, projectTasks = [], syncTick = 0, openTask, openPlanning, openWorkforce, openSite, openReports, canManage, mode, baselineId, setBaselineId }) {
  const [baselines, setBaselines] = useState([])
  const [baselinesLoaded, setBaselinesLoaded] = useState(false)
  const [baselineRetry, setBaselineRetry] = useState(0)
  const [asOf, setAsOf] = useState(localToday)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [pendingUpdates, setPendingUpdates] = useState([])
  const [pendingError, setPendingError] = useState('')
  const [pendingRetry, setPendingRetry] = useState(0)
  const [teamMembers, setTeamMembers] = useState([])
  const [statusFilter, setStatusFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [csvNotice, setCsvNotice] = useState('')
  const [expandedEvidenceId, setExpandedEvidenceId] = useState('')
  const token = session.token
  const activeBaseline = (baselineId ? baselines.find(row => String(row.id) === String(baselineId)) : null) || baselines[0] || null
  const earliestBaselineStart = (activeBaseline?.tasks || []).reduce((earliest, row) => {
    const start = day(row.startDate)
    return start && (!earliest || start < earliest) ? start : earliest
  }, '')
  const effectiveFrom = from || (earliestBaselineStart && earliestBaselineStart <= asOf ? earliestBaselineStart : '')
  const unassignedTaskCount = (baselines[0]?.tasks || []).filter(row => !row.isMilestone && projectTasks.some(task =>
    task.id === row.taskId && task.status === 'WORKING' && task.approvedAllocationCount === 0)).length

  useEffect(() => {
    if (!canManage || !projectId) { setPendingUpdates([]); return }
    const controller = new AbortController()
    call(`/projects/${encodeURIComponent(projectId)}/pending-updates`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setPendingUpdates(result.updates); setPendingError('') } })
      .catch(err => { if (!controller.signal.aborted && !pendingUpdates.length) setPendingError(err.message) })
    return () => controller.abort()
  }, [projectId, token, canManage, mode, pendingRetry, syncTick])

  useEffect(() => {
    if (mode !== 'overview' || (!canManage && projectRole !== 'ADMIN') || !projectId) {
      setTeamMembers([])
      return
    }
    const controller = new AbortController()
    call(`/projects/${encodeURIComponent(projectId)}/memberships`, { token, signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) {
          setTeamMembers((result.memberships || []).filter(m => m.roleName !== 'ADMIN'))
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [projectId, token, mode, canManage, projectRole, syncTick])

  function downloadCsv() {
    if (!report) return
    const csv = buildProjectCsv(report)
    const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    const projectName = String(report.project.name || report.project.sharedId).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
    link.download = `${projectName}-progress-${report.reportDate}.csv`
    link.click()
    setCsvNotice('Downloaded. The spreadsheet lists every activity as at the date you chose.')
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  useEffect(() => {
    setBaselines([])
    setBaselinesLoaded(false)
    setReport(null)
    setError('')
  }, [projectId])

  useEffect(() => {
    if (!projectId) return
    const controller = new AbortController()
    const isInitial = !baselinesLoaded
    call(`/projects/${encodeURIComponent(projectId)}/baselines`, { token, signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) {
          setBaselines(result.baselines)
          setBaselinesLoaded(true)
          if (isInitial) setError('')
        }
      })
      .catch(err => {
        if (!controller.signal.aborted && isInitial) {
          setError(err.message)
          setBaselinesLoaded(true)
        }
      })
    return () => controller.abort()
  }, [projectId, token, baselineRetry, syncTick])

  async function loadReport(event) {
    event?.preventDefault()
    if (!baselines.length) return
    setError('')
    setLoading(true)
    const query = new URLSearchParams({ asOf })
    if (effectiveFrom) query.set('from', effectiveFrom)
    if (to) query.set('to', to)
    if (baselineId) query.set('baselineId', baselineId)
    try {
      setReport(await call(`/reports/projects/${encodeURIComponent(projectId)}?${query}`, { token }))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!projectId || !baselinesLoaded || !baselines.length) return
    const controller = new AbortController()
    const query = new URLSearchParams({ asOf })
    if (effectiveFrom) query.set('from', effectiveFrom)
    if (mode === 'reports' && to) query.set('to', to)
    if (baselineId) query.set('baselineId', baselineId)
    const isInitial = !report
    if (isInitial) setLoading(true)
    call(`/reports/projects/${encodeURIComponent(projectId)}?${query}`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setReport(result); setError('') } })
      .catch(err => { if (!controller.signal.aborted && isInitial) { setReport(null); setError(err.message) } })
      .finally(() => { if (!controller.signal.aborted && isInitial) setLoading(false) })
    return () => controller.abort()
  }, [projectId, baselineId, asOf, effectiveFrom, to, mode, token, baselinesLoaded, baselines.length, syncTick])

  const q = searchQuery.trim().toLowerCase()
  const filteredTasks = report ? report.tasks.filter(row => {
    const matchStatus = statusFilter === 'all' ? true : statusFilter === 'overdue' ? row.overdue : row.status === statusFilter
    const matchText = !q || row.taskId.toLowerCase().includes(q) || row.title.toLowerCase().includes(q)
    return matchStatus && matchText
  }) : []
  const pager = usePagination(filteredTasks, 25)
  const noUpdateCount = report ? report.tasks.filter(row => row.status === 'not_reported').length : 0
  const finishedCount = report ? (report.totals.finished ?? report.tasks.filter(row => row.status === 'finished').length) : 0
  const percentFinished = report && report.totals.taskCount ? Math.round(finishedCount / report.totals.taskCount * 100) : 0

  return <section>
    <div className="section-head-row">
      <div>
        <p className="eyebrow">{mode === 'overview' ? 'Project overview' : 'Project report'}</p>
        <h2>{mode === 'overview' ? 'Project status' : 'Progress and hours'}</h2>
      </div>
      {mode === 'reports' && report && <button type="button" onClick={downloadCsv}><Icon name="download" />Download spreadsheet</button>}
      {mode === 'overview' && report && !canManage && projectRole !== 'SITE_OFFICER' && openReports && <button type="button" onClick={openReports}><Icon name="arrowRight" />View full report</button>}
    </div>

    {!baselinesLoaded ? <ReportSkeleton mode={mode} /> : !baselines.length && !error ? <>
      <div className="empty-state">
        <h3>No approved plan yet</h3>
        <p>{canManage
          ? 'Approve the schedule in Planning first. After that you can book workers, receive site reports and see progress here.'
          : 'The project plan has not been approved yet, so there is no progress to show. Check back after the project manager approves it.'}</p>
        {canManage && <button type="button" onClick={openPlanning}><Icon name="arrowRight" />Plan activities</button>}
      </div>
      {mode === 'overview' && teamMembers.length > 0 && <div className="sub-section-block">
        <h3>Assigned project team ({teamMembers.length})</h3>
        <div className="worker-pills">
          {teamMembers.map(member => <StatusBadge key={member.id} tone={member.roleName === 'PROJECT_MANAGER' ? 'brand' : 'muted'}>
            {member.loginLabel} · {formatRoleLabel(member.roleName)}
          </StatusBadge>)}
        </div>
      </div>}
    </> : baselines.length > 0 && <>
      {mode === 'overview' && report && <div className={`status-summary${report.totals.overdue ? ' is-at-risk' : ''}`} role="status">
        <strong>{report.totals.overdue ? `${plural(report.totals.overdue, 'activity is', 'activities are')} overdue` : 'Nothing is overdue'}</strong>
        <span>{finishedCount} of {report.totals.taskCount} activities finished{noUpdateCount ? `, ${noUpdateCount} with no update yet` : ''}.</span>
        <div className="progress-track" aria-hidden="true"><span style={{ width: `${percentFinished}%` }} /></div>
      </div>}

      {mode === 'overview' && report && canManage && <div className="workflow-steps-strip" aria-label="Project workflow summary">
        <div className="workflow-step-card is-done">
          <span className="step-kicker">1 · Plan</span>
          <strong>Version {report.baseline.versionNo} approved</strong>
          <span>{plural(report.totals.taskCount, 'activity', 'activities')}</span>
        </div>
        <div className={`workflow-step-card${unassignedTaskCount === 0 ? ' is-done' : ' is-active'}`}>
          <span className="step-kicker">2 · Workers</span>
          <strong>{report.totals.plannedHours} h booked</strong>
          <span>{unassignedTaskCount ? `${unassignedTaskCount} need workers` : 'Every activity has workers'}</span>
        </div>
        <div className={`workflow-step-card${pendingUpdates.length > 0 ? ' is-active' : ''}`}>
          <span className="step-kicker">3 · Site reports</span>
          <strong>{pendingUpdates.length ? `${pendingUpdates.length} waiting for review` : `${report.totals.finished} finished`}</strong>
          <span>{report.totals.recordedHours == null ? 'No hours approved yet' : `${report.totals.recordedHours} h approved`}</span>
        </div>
      </div>}

      {mode === 'overview' && report && (canManage || projectRole === 'SITE_OFFICER') && <div className="next-step">
        {canManage && pendingUpdates.length > 0 ? <>
          <strong>Next: review site reports</strong>
          <p>{plural(pendingUpdates.length, 'site report is', 'site reports are')} waiting for your decision before {pendingUpdates.length === 1 ? 'it counts' : 'they count'} in Reports.</p>
          <button type="button" onClick={openSite}><Icon name="arrowRight" />Review site reports</button>
        </> : canManage && unassignedTaskCount > 0 ? <>
          <strong>Next: book workers</strong>
          <p>{plural(unassignedTaskCount, 'activity still needs', 'activities still need')} a worker booked.</p>
          <button type="button" onClick={openWorkforce}><Icon name="arrowRight" />Book workers</button>
        </> : canManage && report.tasks.every(row => row.status === 'not_reported') ? <>
          <strong>Waiting for site reports</strong>
          <p>The schedule is approved and workers are booked. Site officers can now send progress or hours.</p>
          <button type="button" onClick={openWorkforce}><Icon name="arrowRight" />Review bookings</button>
        </> : canManage ? <>
          <strong>See the full report</strong>
          <p>Compare each activity&rsquo;s planned finish with its actual progress, or download a spreadsheet.</p>
          <button type="button" onClick={openReports}><Icon name="arrowRight" />View full report</button>
        </> : <>
          <strong>Start here: report site work</strong>
          <p>Open Site updates to send progress, or the hours a worker did.</p>
          <button type="button" onClick={openSite}><Icon name="arrowRight" />Open site updates</button>
        </>}
      </div>}

      {mode === 'reports' && canManage && pendingUpdates.length > 0 && <StatusBanner kind="info"
        message={`${plural(pendingUpdates.length, 'site report is', 'site reports are')} waiting for your approval and not counted in the totals yet.`}
        actionLabel="Review site reports"
        onAction={openSite} />}

      <div className="guided-step-box">
        {(canManage || mode === 'reports') && <div className="report-controls">
          <label>Compare with plan<select value={baselineId} onChange={event => { setBaselineId(event.target.value) }}>
            <option value="">Latest plan (version {baselines[0].versionNo})</option>
            {baselines.map(row => <option key={row.id} value={row.id}>Version {row.versionNo} · approved {readableDay(row.approvedAt)}</option>)}
          </select></label>
          <label>Status as at<input type="date" value={asOf} max={localToday()} onClick={e => e.currentTarget.showPicker?.()} onChange={event => { setAsOf(event.target.value) }} required /></label>
        </div>}
        {mode === 'reports' && <details className="report-period-details">
          <summary>
            Hours counted from {report ? `${readableDay(report.from)} to ${readableDay(report.to)}` : 'the start of the project to the date above'} (change)
          </summary>
          <div className="report-controls" style={{ marginTop: '.75rem' }}>
            <label>From<input type="date" value={effectiveFrom} max={to || asOf} onClick={e => e.currentTarget.showPicker?.()} onChange={event => { setFrom(event.target.value) }} /></label>
            <label>To<input type="date" value={to} min={effectiveFrom || undefined} max={asOf} onClick={e => e.currentTarget.showPicker?.()} onChange={event => { setTo(event.target.value) }} /></label>
            <div className="report-actions-row">
              {earliestBaselineStart && <button type="button" onClick={() => { setFrom(''); setTo('') }}>Whole project</button>}
              <button type="button" onClick={() => { setFrom(`${asOf.slice(0, 7)}-01`); setTo(asOf) }}>This month</button>
              {loading && <span className="inline-loading" role="status"><Spinner />Updating...</span>}
            </div>
          </div>
        </details>}
      </div>
    </>}

    {error && <StatusBanner kind="error" message={error} actionLabel="Retry" onAction={() => baselines.length ? loadReport() : setBaselineRetry(n => n + 1)} />}
    {baselinesLoaded && loading && !report && <ReportSkeleton mode={mode} />}

    {report && <div className={`report-body${loading ? ' is-refreshing' : ''}`}>
      {mode === 'reports' && csvNotice && <StatusBanner kind="success" message={csvNotice} onDismiss={() => setCsvNotice('')} />}

      <div className="metric-grid">
        <div className="metric"><span>Activities</span><strong>{report.totals.taskCount}</strong></div>
        <div className="metric"><span>Finished</span><strong>{report.totals.finished ?? report.tasks.filter(row => row.status === 'finished').length}</strong></div>
        <div className="metric"><span>In progress</span><strong>{report.totals.unfinished}</strong></div>
        <div className="metric"><span>Overdue</span><strong>{report.totals.overdue}</strong></div>
        <div className="metric metric-attention"><span>No update yet</span><strong>{noUpdateCount}</strong></div>
        <div className="metric"><span>Hours booked</span><strong>{report.totals.plannedHours} h</strong></div>
        <div className="metric"><span>Hours worked (approved)</span><strong>{report.totals.recordedHours == null ? 'None approved yet' : `${report.totals.recordedHours} h`}</strong></div>
      </div>

      {mode === 'overview' && canManage && pendingUpdates.length > 0 && <div className="overview-list">
        <h3>Waiting for your approval ({pendingUpdates.length})</h3>
        {pendingError && <StatusBanner kind="error" message={`Could not load the reports waiting for approval: ${pendingError}`} actionLabel="Retry" onAction={() => setPendingRetry(n => n + 1)} />}
        {!pendingError && <ul>{pendingUpdates.map(row => <li key={row.id}>
          <button type="button" className="text-button overview-task-link" onClick={event => openTask(row.taskId, 'site', event.currentTarget)}>{row.taskId} · {row.title}</button>
          <span>{readableDay(row.workDate)}{row.recordedHours != null ? ` · ${row.recordedHours} h` : ''}{row.progressPercent != null ? ` · ${row.progressPercent}%` : ''} · from {row.author}</span>
        </li>)}</ul>}
      </div>}

      {mode === 'overview' && <div className="overview-list">
        <h3>Needs attention</h3>
        <ul>{report.tasks.filter(row => row.overdue || row.status === 'not_reported').map(row => {
          const late = row.overdue ? daysPast(row.baselineFinish, report.reportDate) : null
          return <li key={row.taskId}>
            <button type="button" className="text-button overview-task-link" onClick={event => openTask(row.taskId, undefined, event.currentTarget)}>{row.title} <span className="explanation">{row.taskId}</span></button>
            <span><StatusBadge tone={row.overdue ? 'danger' : 'muted'}>{row.overdue ? 'Overdue' : 'No update yet'}</StatusBadge>
              {late ? ` · ${plural(late, 'day', 'days')} late so far` : ''}
              {row.progressPercent != null && ` · ${row.progressPercent}%`}</span>
          </li>
        })}</ul>
        {!report.tasks.some(row => row.overdue || row.status === 'not_reported') && <p>Nothing is overdue and every activity has an update.</p>}
      </div>}

      {mode === 'overview' && teamMembers.length > 0 && <div className="sub-section-block">
        <h3>Assigned project team ({teamMembers.length})</h3>
        <div className="worker-pills">
          {teamMembers.map(member => <StatusBadge key={member.id} tone={member.roleName === 'PROJECT_MANAGER' ? 'brand' : 'muted'}>
            {member.loginLabel} · {formatRoleLabel(member.roleName)}
          </StatusBadge>)}
        </div>
      </div>}

      {mode === 'reports' && <div className="sub-section-block">
        <div className="report-toolbar">
          <div className="report-filters" role="group" aria-label="Filter report activities">
            {[['all', 'All'], ['finished', 'Finished'], ['unfinished', 'In progress'], ['overdue', 'Overdue'], ['not_reported', 'No update yet']].map(([key, label]) =>
              <button key={key} type="button" aria-pressed={statusFilter === key} onClick={() => { setStatusFilter(key); pager.setPage(1) }}>{label}</button>
            )}
          </div>
          <div className="report-search">
            <label htmlFor="report-activity-search" className="sr-only">Search report activities</label>
            <input id="report-activity-search" type="search" value={searchQuery} onChange={event => { setSearchQuery(event.target.value); pager.setPage(1) }} placeholder="Search by name or ID" />
          </div>
        </div>
        <p className="explanation">Progress against plan version {report.baseline.versionNo}, as at {readableDay(report.reportDate)}. Choose &ldquo;Details&rdquo; (or &ldquo;View activity&rdquo; on a phone) to see where the numbers come from.</p>

        {!filteredTasks.length ? <p className="empty-state">{q ? `No activities match "${searchQuery.trim()}".` : ({
          finished: 'No activities have finished yet.',
          unfinished: 'No activities are in progress yet.',
          overdue: 'Nothing is overdue on this date.',
          not_reported: 'Every activity has an update.',
          all: 'No activities in this project yet.'
        })[statusFilter]}</p> : <>
          <div className="mobile-report-list" aria-label="Project activities">
            {pager.visible.map(row => {
              const badge = statusPresentation(row)
              return <article className="mobile-report-card" key={`mobile-${row.taskId}`}>
                <div className="mobile-report-card-head">
                  <div><p className="eyebrow">{row.taskId}</p><h3>{row.title}</h3></div>
                  <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
                </div>
                <dl className="mobile-report-facts">
                  <div><dt>Progress</dt><dd>{row.progressPercent == null ? 'No update yet' : `${row.progressPercent}%`}</dd></div>
                  <div><dt>Planned finish</dt><dd>{readableDay(row.baselineFinish) || 'Not in plan'}</dd></div>
                  <div><dt>Actual finish</dt><dd>{readableDay(row.actualFinish) || 'Not finished'}</dd></div>
                  <div><dt>Timing</dt><dd>{row.overdue && row.finishVarianceDays == null ? `${plural(daysPast(row.baselineFinish, report.reportDate) ?? 0, 'day', 'days')} late so far` : formatVarianceLabel(row.finishVarianceDays)}</dd></div>
                  <div><dt>Hours booked</dt><dd>{row.plannedHours} h</dd></div>
                  <div><dt>Hours worked (approved)</dt><dd>{row.recordedHours == null ? 'None approved yet' : `${row.recordedHours} h`}</dd></div>
                </dl>
                <button type="button" className="mobile-report-open" onClick={event => openTask(row.taskId, 'reports', event.currentTarget)}>
                  View activity<Icon name="arrowRight" />
                </button>
              </article>
            })}
          </div>
          <div className="report-table-wrap desktop-report-table-wrap"><table className="project-report-table">
            <thead><tr><th scope="col" className="sticky-col">Activity</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Planned finish</th><th scope="col">Actual finish</th><th scope="col">Timing</th><th scope="col">Hours booked</th><th scope="col">Hours worked (approved)</th><th scope="col">Details</th></tr></thead>
            <tbody>{pager.visible.map(row => {
              const badge = statusPresentation(row)
              const evidenceId = `report-evidence-${String(row.taskId).replace(/[^a-zA-Z0-9_-]/g, '-')}`
              const evidenceOpen = expandedEvidenceId === row.taskId
              const timingTone = row.finishVarianceDays == null ? null : row.finishVarianceDays > 0 ? 'danger' : 'ok'
              return <Fragment key={row.taskId}><tr>
                <th scope="row" className="sticky-col">
                  <button type="button" className="text-button" onClick={event => openTask(row.taskId, 'reports', event.currentTarget)}>{row.taskId}</button>
                  {' · '}
                  <ExpandableText text={row.title} limit={40} />
                </th>
                <td className="nowrap"><StatusBadge tone={badge.tone}>{badge.text}</StatusBadge></td>
                <td className="nowrap">
                  {row.progressPercent == null ? <span className="explanation">No update yet</span> : <div className="progress-cell">
                    <span>{row.progressPercent}%</span>
                    <div className="progress-track" aria-hidden="true"><span style={{ width: `${row.progressPercent}%` }} /></div>
                  </div>}
                </td>
                <td className="nowrap">{readableDay(row.baselineFinish) || 'Not in plan'}</td>
                <td className="nowrap">{readableDay(row.actualFinish) || <span className="explanation">Not finished</span>}</td>
                <td className="nowrap">
                  {timingTone
                    ? <StatusBadge tone={timingTone}>{formatVarianceLabel(row.finishVarianceDays)}</StatusBadge>
                    : row.overdue ? <StatusBadge tone="danger">{plural(daysPast(row.baselineFinish, report.reportDate) ?? 0, 'day', 'days')} late so far</StatusBadge> : <span className="explanation">Not finished</span>}
                </td>
                <td className="nowrap">{row.plannedHours} h</td>
                <td className="nowrap">{row.recordedHours == null ? <span className="explanation">None approved yet</span> : `${row.recordedHours} h`}</td>
                <td><TableDetailToggle open={evidenceOpen} controls={evidenceId} onClick={() => setExpandedEvidenceId(evidenceOpen ? '' : row.taskId)}>Details</TableDetailToggle></td>
              </tr>
              {evidenceOpen && <tr className="table-detail-row"><td colSpan="9">
                <div className="table-detail-panel" id={evidenceId}>
                  <div className="table-detail-heading">
                    <strong>Where the numbers for {row.title} come from</strong>
                  </div>
                  <p className="explanation" style={{ marginTop: 0, marginBottom: '.85rem' }}>{summarizeRowExplanation(row)}</p>
                  <div className="source-records-grid">
                    <div>
                      <h4>Plan (version {report.baseline.versionNo})</h4>
                      {row.sources.baselineTask
                        ? <p>{readableDay(row.sources.baselineTask.startDate)} to {readableDay(row.sources.baselineTask.finishDate)}{row.sources.baselineTask.isMilestone ? ' (milestone)' : ''}</p>
                        : <p className="explanation">Added after version {report.baseline.versionNo} was approved</p>}
                    </div>
                    <div>
                      <h4>Workers booked ({row.plannedHours} h)</h4>
                      {row.sources.allocations.length
                        ? <ul>{row.sources.allocations.map(source => <li key={`a${source.id}`}>{formatShiftLine(source, row.sources.updates)}</li>)}</ul>
                        : <p className="explanation">No workers booked in this period</p>}
                    </div>
                    <div>
                      <h4>Approved site reports ({row.recordedHours == null ? 'none yet' : `${row.recordedHours} h`})</h4>
                      {row.sources.updates.length
                        ? <ul>{row.sources.updates.map(source => <li key={`u${source.id}`}>{formatUpdateLine(source)}</li>)}</ul>
                        : <p className="explanation">No approved site reports yet</p>}
                    </div>
                  </div>
                </div>
              </td></tr>}
              </Fragment>
            })}</tbody>
          </table></div>
          <PaginationBar pager={pager} label="activities" />
        </>}
      </div>}
    </div>}
  </section>
}

export function PendingUpdatesQueue({ projectId, token, syncTick = 0, onOpenTask }) {
  const [updates, setUpdates] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryTick, setRetryTick] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const isInitial = loading
    setError('')
    call(`/projects/${encodeURIComponent(projectId)}/pending-updates`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setUpdates(result.updates) })
      .catch(err => { if (!controller.signal.aborted && isInitial) { setUpdates([]); setError(err.message) } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [projectId, token, retryTick, syncTick])

  const pager = usePagination(updates, 25)

  return <section className="add-activity-panel">
    <h3>Waiting for your approval{!loading && !error ? ` (${updates.length})` : ''}</h3>
    <p className="explanation">Choose &ldquo;Review&rdquo; on a report to approve or reject it.</p>
    {loading ? <TableSkeleton rows={2} cols={6} label="Loading pending approvals" />
      : error ? <StatusBanner kind="error" message={error} actionLabel="Retry" onAction={() => setRetryTick(n => n + 1)} />
      : updates.length ? <>
        <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">Activity</th><th scope="col">Work date</th><th scope="col">Hours</th><th scope="col">Progress</th><th scope="col">Sent by</th><th scope="col">Action</th></tr></thead>
          <tbody>{pager.visible.map(row => <tr key={row.id}>
            <th scope="row"><ExpandableText text={row.title} limit={56} /> <span className="explanation">{row.taskId}</span></th>
            <td data-label="Work date" className="nowrap">{readableDay(row.workDate) || day(row.workDate)}</td>
            <td data-label="Hours" className="nowrap">{row.recordedHours == null ? 'No update yet' : `${row.recordedHours} h`}</td>
            <td data-label="Progress" className="nowrap">{row.progressPercent == null ? 'No update yet' : `${row.progressPercent}%`}</td>
            <td data-label="Sent by">{row.author}</td>
            <td data-label="Action"><button type="button" onClick={() => onOpenTask(row.taskId)}><Icon name="arrowRight" />Review</button></td>
          </tr>)}</tbody>
        </table></div>
        <PaginationBar pager={pager} label="reports" />
      </> : <p className="empty-state">All caught up. No site reports are waiting for approval.</p>}
  </section>
}
