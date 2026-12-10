import React, { Fragment, useState } from 'react'
import { day, formatStatusLabel, readableDay, validDay } from '../api.js'
import { ActionForm, ExpandableText, Icon, StatusBadge, TableDetailToggle } from './UiPrimitives.jsx'

function enumerateApprovedDays(startIso, endIso, limit = 21) {
  if (!validDay(startIso) || !validDay(endIso) || endIso < startIso) return []
  const out = []
  let cursor = Date.parse(`${startIso}T00:00:00Z`)
  const endMs = Date.parse(`${endIso}T00:00:00Z`)
  while (cursor <= endMs && out.length < limit) {
    out.push(new Date(cursor).toISOString().slice(0, 10))
    cursor += 86400000
  }
  return cursor <= endMs ? [] : out
}

function statusTone(status) {
  if (status === 'APPROVED') return 'ok'
  if (status === 'SUBMITTED') return 'warn'
  if (status === 'REJECTED' || status === 'WITHDRAWN') return 'danger'
  return 'muted'
}

function reportSubject(update, workerByAllocation) {
  if (update.allocationId == null) return 'Activity progress'
  return workerByAllocation.get(update.allocationId) || 'Worker hours'
}

function SiteUpdateRows({ rows, busy, mutate, permissions, emptyMessage, workerByAllocation }) {
  const [openDecisionId, setOpenDecisionId] = useState(null)
  if (!rows.length) return <p className="empty-state">{emptyMessage}</p>
  return <div className="report-table-wrap"><table className="stack-mobile">
    <thead>
      <tr>
        <th scope="col">Report</th>
        <th scope="col">Hours</th>
        <th scope="col">Progress</th>
        <th scope="col">Status</th>
        <th scope="col">Details</th>
        {permissions.approveHours && <th scope="col">Manager decision</th>}
      </tr>
    </thead>
    <tbody>{rows.map(update => {
      const decisionId = `update-decision-${update.id}`
      const decisionOpen = openDecisionId === update.id
      const canReject = update.status === 'SUBMITTED'
      const canWithdraw = update.status === 'APPROVED' && update.isCurrent
      return <Fragment key={update.id}><tr>
        <th scope="row" className="nowrap">
          {readableDay(update.workDate)}
          <div className="explanation">{reportSubject(update, workerByAllocation)}</div>
        </th>
        <td data-label="Hours" className="nowrap">{update.recordedHours == null ? 'Not reported' : `${update.recordedHours} h`}</td>
        <td data-label="Progress" className="nowrap">{update.progressPercent == null ? 'Not reported' : `${update.progressPercent}%`}</td>
        <td data-label="Status">
          <StatusBadge tone={statusTone(update.status)}>
            {formatStatusLabel(update.status)}
          </StatusBadge>
        </td>
        <td data-label="Details">
          <ExpandableText text={[
            update.actualFinishDate ? `Finished on ${readableDay(update.actualFinishDate)}` : '',
            update.supersedesId ? 'Correction of an earlier report' : '',
            update.note ? `Note: ${update.note}` : '',
            update.decisionReason ? `Manager's reason: ${update.decisionReason}` : ''
          ].filter(Boolean).join(' · ')} fallback="None" />
        </td>
        {permissions.approveHours && <td data-label="Manager decision">
          <div className="decision-actions">
            {update.canApprove && <ActionForm button="Approve" pendingLabel="Approving..." icon="check" busy={busy} onSave={async () => {
              await mutate(`/site-updates/${update.id}/approve`, 'POST', {})
              return 'Site update approved.'
            }} />}
            {(canReject || canWithdraw) && <TableDetailToggle open={decisionOpen} controls={decisionId} onClick={() => setOpenDecisionId(decisionOpen ? null : update.id)}>{canReject ? 'Reject' : 'Withdraw'}</TableDetailToggle>}
            {!update.canApprove && update.status === 'SUBMITTED' && <span className="explanation">You sent this report, so another manager must approve it</span>}
          </div>
        </td>}
      </tr>
      {permissions.approveHours && decisionOpen && (canReject || canWithdraw) && <tr className="table-detail-row"><td colSpan="6"><div className="table-detail-panel" id={decisionId}>
        <div className="table-detail-heading"><strong>{canReject ? 'Reject' : 'Withdraw'} the report for {readableDay(update.workDate)} ({reportSubject(update, workerByAllocation)})</strong><span className="explanation">The site officer will see your reason</span></div>
        <ActionForm button={canReject ? 'Confirm reject' : 'Confirm withdraw'} pendingLabel={canReject ? 'Rejecting...' : 'Withdrawing...'} icon="x" busy={busy} onSave={async values => {
          await mutate(`/site-updates/${update.id}/${canReject ? 'reject' : 'withdraw'}`, 'POST', { reason: values.get('reason').trim() })
          setOpenDecisionId(null)
          return canReject ? 'Site update rejected.' : 'Site update withdrawn.'
        }}>
          <label>{canReject ? 'Rejection' : 'Withdrawal'} reason<input name="reason" required /></label>
        </ActionForm>
      </div></td></tr>}
      </Fragment>})}</tbody>
  </table></div>
}

export function SiteUpdates({ workflow, busy, mutate }) {
  const [allocationId, setAllocationId] = useState('')
  const [progressDate, setProgressDate] = useState('')
  const [progressPercent, setProgressPercent] = useState('')
  const [progressFinishDate, setProgressFinishDate] = useState('')
  const [reportMode, setReportMode] = useState('progress')
  const { task, allocations = [], baselines = [], permissions = {}, updates = [] } = workflow
  if (!permissions.submitHours && !permissions.approveHours) return null

  const approvedSnapshot = baselines[0]?.taskSnapshot
  const progressCanBeSubmitted = Boolean(approvedSnapshot)
  const approvedDays = approvedSnapshot ? enumerateApprovedDays(day(approvedSnapshot.startDate), day(approvedSnapshot.finishDate), 21) : []
  const selected = allocations.find(row => String(row.id) === allocationId)
  const current = updates.filter(row => row.allocationId === selected?.id && row.status === 'APPROVED')
  const submitted = updates.filter(row => row.status === 'SUBMITTED')
  const currentApproved = updates.filter(row => row.status === 'APPROVED' && row.isCurrent)
  const historical = updates.filter(row => row.status !== 'SUBMITTED' && !(row.status === 'APPROVED' && row.isCurrent))
  const workerByAllocation = new Map(allocations.map(row => [row.id, row.worker?.label]))
  const sameWork = (a, b) => a.allocationId != null
    ? a.allocationId === b.allocationId
    : b.allocationId == null && day(a.workDate) === day(b.workDate)
  const sentBack = updates.filter(row => row.status === 'REJECTED' && !updates.some(other =>
    other.id > row.id && sameWork(row, other) && (other.status === 'SUBMITTED' || (other.status === 'APPROVED' && other.isCurrent))))

  const resend = update => {
    if (update.allocationId != null && allocations.some(row => row.id === update.allocationId)) {
      setReportMode('hours')
      setAllocationId(String(update.allocationId))
    } else {
      setReportMode('progress')
      setProgressDate(day(update.workDate))
      setProgressPercent(update.progressPercent == null ? '' : String(update.progressPercent))
      setProgressFinishDate(day(update.actualFinishDate))
    }
    document.getElementById('site-report-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const sentBackList = permissions.submitHours && !permissions.approveHours && sentBack.length > 0 && <div className="next-step" role="status">
    <strong>Sent back to you ({sentBack.length})</strong>
    <p>The project manager rejected {sentBack.length === 1 ? 'this report' : 'these reports'}. Read the reason, fix it, and send it again.</p>
    <ul className="sent-back-list">
      {sentBack.map(row => <li key={row.id}>
        <span><strong>{readableDay(row.workDate)} · {reportSubject(row, workerByAllocation)}</strong>
          {' '}— {row.decisionReason ? `“${row.decisionReason}”` : 'No reason given'}</span>
        {progressCanBeSubmitted && <button type="button" onClick={() => resend(row)}><Icon name="refresh" />Fix and resend</button>}
      </li>)}
    </ul>
  </div>

  const updateLists = <div className="sub-section-block">
    <div className="guided-step-box">
      <span className="step-kicker">Waiting for manager approval ({submitted.length})</span>
      <SiteUpdateRows rows={submitted} busy={busy} mutate={mutate} permissions={permissions} workerByAllocation={workerByAllocation}
        emptyMessage="Nothing is waiting for approval on this activity." />
    </div>
    <div className="guided-step-box">
      <span className="step-kicker">Approved, counted in Reports ({currentApproved.length})</span>
      <SiteUpdateRows rows={currentApproved} busy={busy} mutate={mutate} permissions={permissions} workerByAllocation={workerByAllocation}
        emptyMessage="No approved reports for this activity yet." />
    </div>
    {historical.length > 0 && <details className="action-panel">
      <summary>Older reports: replaced, rejected or withdrawn ({historical.length})</summary>
      <SiteUpdateRows rows={historical} busy={busy} mutate={mutate} permissions={{ ...permissions, approveHours: false }} workerByAllocation={workerByAllocation}
        emptyMessage="No older reports." />
    </details>}
  </div>

  const submissionSection = <>
    {!progressCanBeSubmitted && <div className="next-step">
      <strong>You can't report on this activity yet</strong>
      <p>It isn't on the approved schedule. Ask your project manager to approve it, then come back.</p>
    </div>}

    {progressCanBeSubmitted && <div className="setup-tool-card" id="site-report-form">
      <div className="site-report-choice" role="group" aria-label="What are you reporting?">
        <button type="button" aria-pressed={reportMode === 'progress'} onClick={() => setReportMode('progress')}>
          Progress on the activity
        </button>
        <button type="button" aria-pressed={reportMode === 'hours'} onClick={() => setReportMode('hours')}>
          Hours a worker did{allocations.length ? ` (${allocations.length} booked)` : ''}
        </button>
      </div>

      {reportMode === 'progress' && <div>
        <ActionForm button="Submit progress" pendingLabel="Submitting..." icon="send" resetOnSuccess busy={busy}
          submitDisabled={!progressDate || (progressPercent === '' && !progressFinishDate)} onSave={async values => {
            const pct = values.get('progressPercent')
            await mutate('/site-updates', 'POST', {
              taskId: task.sharedId ?? task.id,
              workDate: values.get('workDate'),
              progressPercent: pct === '' ? undefined : Number(pct),
              actualFinishDate: values.get('actualFinishDate') || undefined,
              note: values.get('note').trim() || undefined,
              supersedesId: values.get('correction') ? Number(values.get('correction')) : undefined
            })
            setProgressDate('')
            setProgressPercent('')
            setProgressFinishDate('')
            return 'Sent. Your project manager will review it.'
          }}>
          <div className="guided-step-box">
            <span className="step-kicker">1 · Which day?</span>
            {approvedDays.length > 0 && <div className="approved-date-strip" role="group" aria-label="Choose a scheduled date">
              <div className="worker-pills">
                {approvedDays.map(d => <button key={d} type="button" className={`date-pill${progressDate === d ? ' is-selected' : ''}`}
                  aria-pressed={progressDate === d}
                  onClick={() => {
                    setProgressDate(d)
                    if (progressPercent === '100' && !progressFinishDate) setProgressFinishDate(d)
                  }}><Icon name="calendar" />{readableDay(d)}</button>)}
              </div>
            </div>}
            <label>Work date<input name="workDate" type="date" value={progressDate}
              onClick={event => event.currentTarget.showPicker?.()}
              onChange={event => {
                const val = event.target.value
                setProgressDate(val)
                if (progressPercent === '100' && !progressFinishDate && val) setProgressFinishDate(val)
              }} required /></label>
            {updates.some(row => row.allocationId == null && row.status === 'APPROVED' && row.isCurrent && day(row.workDate) === progressDate) &&
              <label>This day already has an approved report. Which one are you correcting?<select name="correction" required>
                <option value="">Choose the report</option>
                {updates.filter(row => row.allocationId == null && row.status === 'APPROVED' && row.isCurrent && day(row.workDate) === progressDate)
                  .map(row => <option key={row.id} value={row.id}>{readableDay(row.workDate)} · {row.progressPercent == null ? 'finish date only' : `${row.progressPercent}%`}</option>)}
              </select></label>}
          </div>

          <div className="guided-step-box">
            <span className="step-kicker">2 · How far along is it?</span>
            <div className="plan-date-grid">
              <label>Progress %<input name="progressPercent" type="number" min="0" max="100" step="1" value={progressPercent}
                onChange={event => {
                  const val = event.target.value
                  setProgressPercent(val)
                  if (val === '100' && !progressFinishDate && progressDate) setProgressFinishDate(progressDate)
                }} /></label>
              <label>Finished on <span className="field-hint">(only if the activity is complete)</span>
                <input name="actualFinishDate" type="date" value={progressFinishDate}
                  onClick={event => event.currentTarget.showPicker?.()}
                  onChange={event => setProgressFinishDate(event.target.value)} />
              </label>
            </div>
            <label>Site note <span className="field-hint">(optional)</span><textarea name="note" rows="2" placeholder="e.g. Trench excavated and inspected" /></label>
            {progressPercent === '' && !progressFinishDate && <p className="form-guidance">Enter a progress % or the date it finished.</p>}
          </div>
        </ActionForm>
      </div>}

      {reportMode === 'hours' && (allocations.length ? <div>
        <div className="guided-step-box">
          <span className="step-kicker">1 · Which worker and day?</span>
          <label>Worker booking<select value={allocationId} onChange={event => setAllocationId(event.target.value)} disabled={busy}>
            <option value="">Choose a worker and day</option>
            {allocations.map(row => <option key={row.id} value={row.id}>
              {row.worker.label} · {readableDay(row.workDate)} ({row.allocatedHours} h planned)
            </option>)}
          </select></label>
        </div>
        {selected && <ActionForm key={selected.id} button="Submit update" pendingLabel="Submitting..." icon="send" resetOnSuccess busy={busy} onSave={async values => {
          const correction = values.get('correction')
          const pct = values.get('progressPercent')
          await mutate('/site-updates', 'POST', {
            allocationId: selected.id,
            workDate: day(selected.workDate),
            recordedHours: Number(values.get('recordedHours')),
            progressPercent: pct !== '' && pct != null ? Number(pct) : undefined,
            actualFinishDate: values.get('actualFinishDate') || undefined,
            note: values.get('note').trim() || undefined,
            supersedesId: correction ? Number(correction) : undefined
          })
          setAllocationId('')
          return 'Sent. Your project manager will review it.'
        }}>
          <div className="guided-step-box">
            <span className="step-kicker">2 · Hours {selected.worker.label} worked on {readableDay(selected.workDate)}</span>
            {current.length > 0 && <label>These hours are already approved. Which report are you correcting?<select name="correction" required>
              <option value="">Choose the report</option>
              {current.map(row => <option key={row.id} value={row.id}>{readableDay(row.workDate)} · {row.recordedHours} h approved</option>)}
            </select></label>}
            <div className="plan-date-grid">
              <label>Hours worked <span className="field-hint">(planned: {selected.allocatedHours} h)</span><input name="recordedHours" type="number" min="0" step="0.01" defaultValue={selected.allocatedHours} required /></label>
              <label>Progress % <span className="field-hint">(optional)</span><input name="progressPercent" type="number" min="0" max="100" step="1" /></label>
            </div>
            <label>Finished on <span className="field-hint">(only if the whole activity is complete)</span><input name="actualFinishDate" type="date" onClick={e => e.currentTarget.showPicker?.()} /></label>
            <label>Site note <span className="field-hint">(optional)</span><textarea name="note" rows="2" /></label>
          </div>
        </ActionForm>}
      </div> : <div className="next-step">
        <strong>No workers are booked on this activity</strong>
        <p>Your project manager books workers. Until then, you can still report progress using &quot;Progress on the activity&quot; above.</p>
      </div>)}
    </div>}
  </>

  return <section>
    <div className="section-head-row">
      <div>
        <h3>Site updates</h3>
        <p className="explanation">{permissions.approveHours
          ? 'Approve or reject the reports below. Only approved reports count in Reports.'
          : 'Report progress or hours worked. Your project manager approves each report before it counts.'}</p>
      </div>
    </div>
    {permissions.approveHours && updateLists}
    {permissions.submitHours && !permissions.approveHours && <>
      {sentBackList}
      {submissionSection}
      {updateLists}
    </>}
  </section>
}
