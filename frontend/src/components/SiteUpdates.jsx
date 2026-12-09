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
        {permissions.approveHours && <td data-label="Manager decision">
          <div className="decision-actions">
            {update.canApprove && <ActionForm button="Approve" pendingLabel="Approving..." icon="check" busy={busy} onSave={async () => {
              await mutate(`/site-updates/${update.id}/approve`, 'POST', {})
              return 'Site update approved.'
            }} />}
            {(canReject || canWithdraw) && <TableDetailToggle open={decisionOpen} controls={decisionId} onClick={() => setOpenDecisionId(decisionOpen ? null : update.id)}>{canReject ? 'Reject' : 'Withdraw'}</TableDetailToggle>}
            {!update.canApprove && update.status === 'SUBMITTED' && <span className="explanation">Cannot approve own entry</span>}
          </div>
        </td>}
      </tr>
      {permissions.approveHours && decisionOpen && (canReject || canWithdraw) && <tr className="table-detail-row"><td colSpan="7"><div className="table-detail-panel" id={decisionId}>
        <div className="table-detail-heading"><strong>{canReject ? `Reject update #${update.id}` : `Withdraw update #${update.id}`}</strong><span className="explanation">This reason is retained in the audit history</span></div>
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

  const updateLists = <div className="sub-section-block">
    <div className="guided-step-box">
      <span className="step-kicker">Awaiting manager approval ({submitted.length})</span>
      <SiteUpdateRows rows={submitted} busy={busy} mutate={mutate} permissions={permissions}
        emptyMessage="No site updates are waiting for approval on this activity." />
    </div>
    <div className="guided-step-box">
      <span className="step-kicker">Approved entries included in Reports ({currentApproved.length})</span>
      <SiteUpdateRows rows={currentApproved} busy={busy} mutate={mutate} permissions={permissions}
        emptyMessage="No approved site updates recorded for this activity yet." />
    </div>
    {historical.length > 0 && <details className="action-panel">
      <summary>Past superseded, rejected &amp; withdrawn entries ({historical.length})</summary>
      <SiteUpdateRows rows={historical} busy={busy} mutate={mutate} permissions={{ ...permissions, approveHours: false }}
        emptyMessage="No historical updates." />
    </details>}
  </div>

  const submissionSection = <>
    {!progressCanBeSubmitted && <div className="next-step">
      <strong>Waiting for an approved project schedule</strong>
      <p>A project manager must approve the project schedule containing this activity before field progress can be submitted.</p>
    </div>}

    {progressCanBeSubmitted && <div className="setup-tool-card">
      <p className="eyebrow">Submit field evidence</p>
      <p className="explanation">Choose whether you are reporting overall activity progress (%) or recording shift hours for an assigned worker.</p>
      <div className="site-report-choice" role="group" aria-label="Choose what to report">
        <button type="button" aria-pressed={reportMode === 'progress'} onClick={() => setReportMode('progress')}>
          1. Report activity progress
        </button>
        <button type="button" aria-pressed={reportMode === 'hours'} onClick={() => setReportMode('hours')}>
          2. Record worker hours{allocations.length ? ` (${allocations.length})` : ''}
        </button>
      </div>

      {reportMode === 'progress' && <div>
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
            return 'Progress submitted for manager approval.'
          }}>
          <div className="guided-step-box">
            <span className="step-kicker">Step 1 · Select the work date</span>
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
              <label>Approved entry to correct<select name="correction" required>
                <option value="">Choose an approved update</option>
                {updates.filter(row => row.allocationId == null && row.status === 'APPROVED' && row.isCurrent && day(row.workDate) === progressDate)
                  .map(row => <option key={row.id} value={row.id}>Update #{row.id} · {row.progressPercent}%</option>)}
              </select></label>}
          </div>

          <div className="guided-step-box">
            <span className="step-kicker">Step 2 · Enter progress percentage or actual finish date</span>
            <div className="plan-date-grid">
              <label>Progress % <span className="field-hint">(0 to 100)</span><input name="progressPercent" type="number" min="0" max="100" step="1" value={progressPercent}
                onChange={event => {
                  const val = event.target.value
                  setProgressPercent(val)
                  if (val === '100' && !progressFinishDate && progressDate) setProgressFinishDate(progressDate)
                }} /></label>
              <label>Actual finish date <span className="field-hint">(fill in once completed)</span>
                <input name="actualFinishDate" type="date" value={progressFinishDate}
                  onClick={event => event.currentTarget.showPicker?.()}
                  onChange={event => setProgressFinishDate(event.target.value)} />
              </label>
            </div>
            <label>Site note <span className="field-hint">(optional)</span><textarea name="note" rows="2" placeholder="e.g. Trench excavated and inspected" /></label>
            {progressPercent === '' && !progressFinishDate && <p className="form-guidance">Enter a progress percentage or an actual finish date to submit.</p>}
          </div>
        </ActionForm>
      </div>}

      {reportMode === 'hours' && (allocations.length ? <div>
        <h4>Record worker hours</h4>
        <div className="guided-step-box">
          <span className="step-kicker">Step 1 · Pick the worker booking</span>
          <label>Worker assignment<select value={allocationId} onChange={event => setAllocationId(event.target.value)} disabled={busy}>
            <option value="">Choose an assignment</option>
            {allocations.map(row => <option key={row.id} value={row.id}>
              Allocation #{row.id} · {row.worker.label} · {day(row.workDate)} ({row.allocatedHours} h planned)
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
          return 'Worker hours submitted for manager approval.'
        }}>
          <div className="guided-step-box">
            <span className="step-kicker">Step 2 · Enter actual hours worked by {selected.worker.label} on {readableDay(selected.workDate)}</span>
            {current.length > 0 && <label>Which approved update are you correcting?<select name="correction" required>
              <option value="">Choose an approved update</option>
              {current.map(row => <option key={row.id} value={row.id}>Update #{row.id} · {row.recordedHours} hours</option>)}
            </select></label>}
            <div className="plan-date-grid">
              <label>Recorded hours <span className="field-hint">(planned: {selected.allocatedHours} h)</span><input name="recordedHours" type="number" min="0" step="0.01" defaultValue={selected.allocatedHours} required /></label>
              <label>Progress % <span className="field-hint">(optional, 0 to 100)</span><input name="progressPercent" type="number" min="0" max="100" step="1" /></label>
            </div>
            <label>Actual finish date <span className="field-hint">(optional, set if the whole activity finished)</span><input name="actualFinishDate" type="date" onClick={e => e.currentTarget.showPicker?.()} /></label>
            <label>Site note <span className="field-hint">(optional)</span><textarea name="note" rows="2" /></label>
          </div>
        </ActionForm>}
      </div> : <div className="next-step">
        <strong>No worker assigned yet</strong>
        <p>A project manager must assign a worker before shift hours can be recorded. Switch to &quot;1. Report activity progress&quot; above if you want to report percentage completion instead.</p>
      </div>)}
    </div>}
  </>

  return <section>
    <div className="section-head-row">
      <div>
        <h3>Site updates</h3>
        <p className="explanation">{permissions.approveHours
          ? 'Review submitted field updates below. Only approved entries flow into Project Reports.'
          : 'Submit daily progress or worker shift hours below. Entries appear in Reports once a Project Manager approves them.'}</p>
      </div>
    </div>
    {permissions.approveHours && updateLists}
    {permissions.submitHours && !permissions.approveHours && <>
      {submissionSection}
      {updateLists}
    </>}
  </section>
}
