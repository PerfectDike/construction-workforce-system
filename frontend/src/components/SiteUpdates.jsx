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

function SiteUpdateRows({ rows, busy, mutate, permissions, emptyMessage }) {
  const [openDecisionId, setOpenDecisionId] = useState(null)
  if (!rows.length) return <p className="empty-state">{emptyMessage}</p>
  return <div className="report-table-wrap"><table className="stack-mobile">
    <thead>
      <tr>
        <th scope="col">Update</th>
        <th scope="col">Work date</th>
        <th scope="col">Hours</th>
        <th scope="col">Progress</th>
        <th scope="col">Status</th>
        <th scope="col">Details</th>
        {permissions.approveHours && <th scope="col">Decision</th>}
      </tr>
    </thead>
    <tbody>{rows.map(update => {
      const decisionId = `update-decision-${update.id}`
      const decisionOpen = openDecisionId === update.id
      const canReject = update.status === 'SUBMITTED'
      const canWithdraw = update.status === 'APPROVED' && update.isCurrent
      return <Fragment key={update.id}><tr>
      <th scope="row" className="nowrap">
        Update #{update.id}
        <div className="explanation">{update.allocationId ? `Allocation #${update.allocationId}` : 'Progress only'}</div>
      </th>
      <td data-label="Work date" className="nowrap">{day(update.workDate)}</td>
      <td data-label="Hours" className="nowrap">{update.recordedHours == null ? 'Not reported' : `${update.recordedHours} h`}</td>
      <td data-label="Progress" className="nowrap">{update.progressPercent == null ? 'Not reported' : `${update.progressPercent}%`}</td>
      <td data-label="Status">
        <StatusBadge tone={statusTone(update.status)}>
          {formatStatusLabel(update.status)}
        </StatusBadge>
      </td>
      <td data-label="Details">
        <ExpandableText text={[
          update.actualFinishDate ? `Actual finish: ${day(update.actualFinishDate)}` : '',
          update.supersedesId ? `Corrects update #${update.supersedesId}` : '',
          update.note ? `Note: ${update.note}` : '',
          update.decisionReason ? `Decision reason: ${update.decisionReason}` : ''
        ].filter(Boolean).join(' · ')} fallback="None" />
      </td>
      {permissions.approveHours && <td data-label="Decision">
        {update.canApprove && <ActionForm button="Approve" pendingLabel="Approving..." icon="check" busy={busy} onSave={async () => {
          await mutate(`/site-updates/${update.id}/approve`, 'POST', {})
          return 'Site update approved.'
        }} />}
        {(canReject || canWithdraw) && <TableDetailToggle open={decisionOpen} controls={decisionId} onClick={() => setOpenDecisionId(decisionOpen ? null : update.id)}>{canReject ? 'Reject update' : 'Withdraw update'}</TableDetailToggle>}
        {!update.canApprove && update.status === 'SUBMITTED' && <span className="explanation">Cannot approve own entry</span>}
      </td>}
    </tr>
    {permissions.approveHours && decisionOpen && (canReject || canWithdraw) && <tr className="table-detail-row"><td colSpan="7"><div className="table-detail-panel" id={decisionId}>
      <div className="table-detail-heading"><strong>{canReject ? `Reject update #${update.id}` : `Withdraw update #${update.id}`}</strong><span className="explanation">This reason is retained in the audit history</span></div>
      <ActionForm button={canReject ? 'Confirm reject' : 'Confirm withdraw'} pendingLabel={canReject ? 'Rejecting...' : 'Withdrawing...'} icon="x" busy={busy} onSave={async values => {
        await mutate(`/site-updates/${update.id}/${canReject ? 'reject' : 'withdraw'}`, 'POST', { reason: values.get('reason').trim() })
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
  // Keep pending, current, and historical entries separate so corrections do not hide prior decisions.
  const current = updates.filter(row => row.allocationId === selected?.id && row.status === 'APPROVED')
  const submitted = updates.filter(row => row.status === 'SUBMITTED')
  const currentApproved = updates.filter(row => row.status === 'APPROVED' && row.isCurrent)
  const historical = updates.filter(row => row.status !== 'SUBMITTED' && !(row.status === 'APPROVED' && row.isCurrent))
  const updateLists = <>
    <h4>Awaiting approval ({submitted.length})</h4>
    <SiteUpdateRows rows={submitted} busy={busy} mutate={mutate} permissions={permissions}
      emptyMessage="No site updates are awaiting approval." />
    <h4>Current approved entries ({currentApproved.length})</h4>
    <SiteUpdateRows rows={currentApproved} busy={busy} mutate={mutate} permissions={permissions}
      emptyMessage="No approved site updates yet." />
    {historical.length > 0 && <details className="action-panel">
      <summary>Superseded, rejected &amp; withdrawn history ({historical.length})</summary>
      <SiteUpdateRows rows={historical} busy={busy} mutate={mutate} permissions={{ ...permissions, approveHours: false }}
        emptyMessage="No historical updates." />
    </details>}
  </>

  const submissionSection = <>
    {!progressCanBeSubmitted && <div className="next-step">
      <strong>Approve the project schedule first</strong>
      <p>A project manager must approve a baseline containing this activity before site progress can be submitted.</p>
    </div>}

    {progressCanBeSubmitted && <div className="site-report-choice" role="group" aria-label="Choose what to report">
      <button type="button" aria-pressed={reportMode === 'progress'} onClick={() => setReportMode('progress')}>Report activity progress</button>
      <button type="button" aria-pressed={reportMode === 'hours'} onClick={() => setReportMode('hours')}>Record worker hours</button>
    </div>}

    {progressCanBeSubmitted && reportMode === 'progress' && <div className="allocation-form">
      <h4>Report activity progress</h4>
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
        return 'Progress submitted for approval.'
      }}>
        {approvedDays.length > 0 && <div className="approved-date-strip" role="group" aria-label="Choose a scheduled date">
          <span className="field-hint">Scheduled dates:</span>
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
          <label>Approved entry to correct<select name="correction" required>
            <option value="">Choose an approved update</option>
            {updates.filter(row => row.allocationId == null && row.status === 'APPROVED' && row.isCurrent && day(row.workDate) === progressDate)
              .map(row => <option key={row.id} value={row.id}>Update #{row.id} · {row.progressPercent}%</option>)}
          </select></label>}
        <label>Progress % <span className="field-hint">(0 to 100)</span><input name="progressPercent" type="number" min="0" max="100" step="1" value={progressPercent}
          onChange={event => {
            const val = event.target.value
            setProgressPercent(val)
            if (val === '100' && !progressFinishDate && progressDate) setProgressFinishDate(progressDate)
          }} /></label>
        <label>Actual finish date <span className="field-hint">(set when finished)</span>
          <input name="actualFinishDate" type="date" value={progressFinishDate}
            onClick={event => event.currentTarget.showPicker?.()}
            onChange={event => setProgressFinishDate(event.target.value)} />
        </label>
        <label>Site note <span className="field-hint">(optional)</span><textarea name="note" /></label>
        {progressPercent === '' && !progressFinishDate && <p className="form-guidance">Enter a progress percentage or an actual finish date to submit.</p>}
      </ActionForm>
    </div>}

    {progressCanBeSubmitted && reportMode === 'hours' && (allocations.length ? <div className="allocation-form">
      <h4>Record worker hours</h4>
      <label>Worker assignment<select value={allocationId} onChange={event => setAllocationId(event.target.value)} disabled={busy}>
        <option value="">Choose an assignment</option>
        {allocations.map(row => <option key={row.id} value={row.id}>
          Allocation #{row.id} · {row.worker.label} · {day(row.workDate)} ({row.allocatedHours} h)
        </option>)}
      </select></label>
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
        return 'Site hours submitted for approval.'
      }}>
        {current.length > 0 && <label>Which approved update are you correcting?<select name="correction" required>
          <option value="">Choose an approved update</option>
          {current.map(row => <option key={row.id} value={row.id}>Update #{row.id} · {row.recordedHours} hours</option>)}
        </select></label>}
        <label>Recorded hours<input name="recordedHours" type="number" min="0" step="0.01" required /></label>
        <label>Progress % <span className="field-hint">(optional, 0 to 100)</span><input name="progressPercent" type="number" min="0" max="100" step="1" /></label>
        <label>Actual finish date <span className="field-hint">(optional)</span><input name="actualFinishDate" type="date" /></label>
        <label>Site note <span className="field-hint">(optional)</span><textarea name="note" /></label>
      </ActionForm>}
    </div> : <div className="next-step">
      <strong>No worker assigned yet</strong>
      <p>A project manager must allocate a worker before hours can be recorded. Choose “Report activity progress” above if you only need to record progress.</p>
    </div>)}
  </>

  return <section>
    <h3>Site updates</h3>
    {permissions.approveHours && updateLists}
    {permissions.submitHours && !permissions.approveHours && <>
      {submissionSection}
      {updateLists}
    </>}
  </section>
}
