import React, { Fragment, useEffect, useRef, useState } from 'react'
import { call, day, formatStatusLabel, readableDay, validDay } from '../api.js'
import { ActionForm, ExpandableText, Icon, SkeletonLines, Spinner, StatusBadge, StatusBanner, TableDetailToggle } from './UiPrimitives.jsx'

const OPTION_MESSAGES = {
  TASK_INACTIVE: 'This activity has been removed from the schedule',
  OUTSIDE_APPROVED_DATES: 'This date is not in the activity\u2019s approved dates',
  SKILL_MISMATCH: 'Does not have the trade needed',
  AVAILABILITY_UNKNOWN: 'Not marked as available on this date yet',
  OVER_CAPACITY: 'Already booked for more hours than they can work that day',
  FULLY_ALLOCATED: 'Fully booked on this date'
}

const ROW_FLAG_LABELS = {
  OVER_CAPACITY: 'Booked over their hours',
  OUTSIDE_APPROVED_DATES: 'Date no longer approved',
  SKILL_MISMATCH: 'Trade no longer matches',
  AVAILABILITY_UNKNOWN: 'Availability removed'
}

const REPORT_STATE = { SUBMITTED: 'waiting for approval', APPROVED: 'approved' }

function describeWorkerFlags(row) {
  return row.flags.map(flag => {
    if (flag === 'SKILL_MISMATCH' && row.missingSkills?.length) {
      return `Does not have: ${row.missingSkills.join(', ')}`
    }
    return OPTION_MESSAGES[flag] || flag
  }).join('; ')
}

function workerMatchesSkills(worker, requiredSkills = []) {
  return requiredSkills.every(skill => worker.skills?.includes(skill))
}

function enumerateDays(startIso, endIso, limit = 31) {
  if (!validDay(startIso) || !validDay(endIso) || endIso < startIso) return []
  const dates = []
  let cursor = Date.parse(`${startIso}T00:00:00Z`)
  const endMs = Date.parse(`${endIso}T00:00:00Z`)
  while (cursor <= endMs && dates.length < limit) {
    dates.push(new Date(cursor).toISOString().slice(0, 10))
    cursor += 86400000
  }
  return cursor <= endMs ? [] : dates
}

function AllocationEditorPanel({
  row, task, workers, approvedActivity, canAllocateToTask, linkedUpdate,
  busy, mutate, token, openSite, onDeclareAvailability, onCompleted, optionsVersion
}) {
  const [editWorkerId, setEditWorkerId] = useState(row.worker.sharedId)
  const [editDate, setEditDate] = useState(day(row.workDate))
  const [editHours, setEditHours] = useState(String(row.allocatedHours))
  const [editOptions, setEditOptions] = useState(null)
  const [editLoading, setEditLoading] = useState(false)
  const [editOptionsError, setEditOptionsError] = useState('')
  const requiredSkills = task.skillNames || []

  useEffect(() => {
    if (!canAllocateToTask || linkedUpdate || !validDay(editDate)) {
      setEditOptions(null)
      setEditLoading(false)
      return
    }
    const controller = new AbortController()
    setEditLoading(true)
    setEditOptionsError('')
    call(`/tasks/${encodeURIComponent(task.sharedId ?? task.id)}/workforce-options?date=${encodeURIComponent(editDate)}&excludeAllocationId=${row.id}`, {
      token, signal: controller.signal
    })
      .then(result => { if (!controller.signal.aborted) setEditOptions(result) })
      .catch(err => { if (!controller.signal.aborted) setEditOptionsError(err.message) })
      .finally(() => { if (!controller.signal.aborted) setEditLoading(false) })
    return () => controller.abort()
  }, [canAllocateToTask, linkedUpdate, editDate, row.id, task.id, task.sharedId, token, optionsVersion])

  const selectedWorkerOption = editOptions?.workers.find(item => item.workerId === editWorkerId)
  const exceedsRemaining = selectedWorkerOption?.remainingHours != null && Number(editHours) > selectedWorkerOption.remainingHours
  const unchanged = editWorkerId === row.worker.sharedId &&
    editDate === day(row.workDate) &&
    Math.round(Number(editHours) * 100) === Math.round(Number(row.allocatedHours) * 100)
  const missingAvailOnEdit = selectedWorkerOption && !selectedWorkerOption.flags.includes('SKILL_MISMATCH') && selectedWorkerOption.flags.includes('AVAILABILITY_UNKNOWN')

  return <div className="table-detail-panel" id={`allocation-editor-${row.id}`}>
    <div className="table-detail-heading">
      <strong>Change or cancel this booking</strong>
      <span className="explanation">Change the worker, date or hours, or cancel the booking</span>
    </div>
    {linkedUpdate ? <StatusBanner kind="info"
      message={`A site report for this booking is ${REPORT_STATE[linkedUpdate.status] || formatStatusLabel(linkedUpdate.status).toLowerCase()}. Reject or withdraw it in Site updates first, then you can change or cancel the booking.`}
      actionLabel={openSite ? 'Review site report' : undefined}
      onAction={openSite} /> : <div className="table-detail-form-grid">
      {canAllocateToTask ? <ActionForm button="Save change" pendingLabel="Saving..." icon="check" busy={busy}
        submitDisabled={unchanged || editLoading || (selectedWorkerOption && (!selectedWorkerOption.eligible || exceedsRemaining)) || !Number(editHours) || Number(editHours) <= 0}
        onErrorAction={error => error.code === 'ALLOCATION_HAS_UPDATES' && openSite ? { label: 'Review site report', action: openSite } : null}
        onSave={async values => {
          await mutate(`/allocations/${row.id}`, 'PATCH', {
            workerId: editWorkerId,
            workDate: editDate,
            hours: Number(editHours),
            reason: values.get('reason').trim()
          })
          const newWorker = workers.find(worker => worker.sharedId === editWorkerId)
          onCompleted(`Booking updated: ${newWorker?.label || row.worker.label}, ${readableDay(editDate)}, ${editHours} h.`)
          return 'Saved.'
        }}>
        <label>Worker<select name="workerId" value={editWorkerId} onChange={event => setEditWorkerId(event.target.value)} required>
          {workers.map(worker => {
            const hasSkills = workerMatchesSkills(worker, requiredSkills)
            const selectable = hasSkills || worker.sharedId === row.worker.sharedId
            return <option key={worker.sharedId} value={worker.sharedId} disabled={!selectable}>
              {worker.label}{hasSkills ? '' : ' (does not have the trade needed)'}
            </option>
          })}
        </select></label>
        <label>Work date<input name="workDate" type="date" value={editDate}
          min={day(approvedActivity.startDate)} max={day(approvedActivity.finishDate)}
          onClick={e => e.currentTarget.showPicker?.()}
          onChange={event => setEditDate(event.target.value)} required /></label>
        <label>Hours<input name="hours" type="number" min="0.01" step="0.01" value={editHours}
          aria-invalid={exceedsRemaining || undefined}
          onChange={event => setEditHours(event.target.value)} required /></label>
        <label>Why are you changing this booking?<input name="reason" placeholder="e.g. Swapped with another worker" required /></label>
        <div className="edit-allocation-status">
          {editLoading && <span className="explanation">Checking availability on {readableDay(editDate)}...</span>}
          {editOptionsError && <span className="field-error">{editOptionsError}</span>}
          {!editLoading && selectedWorkerOption && (selectedWorkerOption.eligible
            ? <span className={exceedsRemaining ? 'field-error' : 'field-hint'}>
                {exceedsRemaining
                  ? `Only ${selectedWorkerOption.remainingHours} h are free. Enter that or less (this booking is not counted).`
                  : `${selectedWorkerOption.label} has ${selectedWorkerOption.remainingHours} h free on ${readableDay(editDate)} (this booking is not counted).`}
              </span>
            : <span className="field-error">{describeWorkerFlags(selectedWorkerOption)}.</span>)}
          {!editLoading && missingAvailOnEdit && <button type="button" className="text-button" onClick={() => onDeclareAvailability(editWorkerId, editDate)}>
            Set availability for {selectedWorkerOption.label} on {readableDay(editDate)}
          </button>}
          {!editLoading && unchanged && <span className="field-hint">Change the worker, date or hours before saving.</span>}
        </div>
      </ActionForm> : <div className="explanation">
        <strong>Editing is unavailable</strong>
        <p>{task.status !== 'WORKING'
          ? 'This activity has been removed from the schedule. Add it back in Planning to change hours, or cancel the booking below.'
          : 'This activity is not in the approved schedule yet. Approve the schedule in Planning to change hours, or cancel the booking below.'}</p>
      </div>}
      <ActionForm button="Cancel this booking" icon="x" busy={busy}
        confirm={<p><strong>Cancel the booking for {row.worker.label} on {readableDay(row.workDate)}?</strong> Their {row.allocatedHours} hours are freed up. This cannot be undone.</p>}
        confirmLabel="Yes, cancel the booking"
        onErrorAction={error => error.code === 'ALLOCATION_HAS_UPDATES' && openSite ? { label: 'Review site report', action: openSite } : null}
        onSave={async values => {
          await mutate(`/allocations/${row.id}/cancel`, 'POST', { reason: values.get('reason').trim() })
          onCompleted(`Booking cancelled. ${row.worker.label} is free again on ${readableDay(row.workDate)}.`)
          return 'Booking cancelled.'
        }}>
        <label>Why are you cancelling?<input name="reason" placeholder="e.g. Worker called in sick" required /></label>
      </ActionForm>
    </div>}
  </div>
}

export function Workforce({ workflow, busy, mutate, token, openBaseline, openSite }) {
  const [workforceTab, setWorkforceTab] = useState('assign')
  const [newWorkerId, setNewWorkerId] = useState('')
  const [preferredWorkerId, setPreferredWorkerId] = useState('')
  const [newWorkDate, setNewWorkDate] = useState('')
  const [newHours, setNewHours] = useState('')
  const [options, setOptions] = useState(null)
  const [optionsLoading, setOptionsLoading] = useState(false)
  const [optionsError, setOptionsError] = useState('')
  const [optionsRetry, setOptionsRetry] = useState(0)
  const [editingAllocationId, setEditingAllocationId] = useState(null)
  const [allocationNotice, setAllocationNotice] = useState('')

  const [availWorkerId, setAvailWorkerId] = useState('')
  const [availMode, setAvailMode] = useState('single')
  const [availDate, setAvailDate] = useState('')
  const [availEndDate, setAvailEndDate] = useState('')
  const [availWeekdaysOnly, setAvailWeekdaysOnly] = useState(true)
  const [availHours, setAvailHours] = useState('')
  const [availReason, setAvailReason] = useState('')
  const availHoursInputRef = useRef(null)

  const { task, workers, allocations, baselines, allocationHistory = [], updates = [] } = workflow
  const requiredSkills = task.skillNames || []
  const skilledWorkers = workers.filter(worker => workerMatchesSkills(worker, requiredSkills))
  const selectedOption = options?.workers.find(row => row.workerId === newWorkerId)
  const eligibleOptions = options?.workers.filter(row => row.eligible) || []
  const ineligibleOptions = options?.workers.filter(row => !row.eligible) || []
  const exceedsCapacity = selectedOption?.remainingHours != null && Number(newHours) > selectedOption.remainingHours
  const approvedActivity = baselines[0]?.taskSnapshot
  const approvedStart = approvedActivity ? day(approvedActivity.startDate) : ''
  const approvedFinish = approvedActivity ? day(approvedActivity.finishDate) : ''
  const approvedDates = enumerateDays(approvedStart, approvedFinish, 31)
  const canAllocateToTask = Boolean(approvedActivity && !approvedActivity.isMilestone && task.status === 'WORKING')
  const totalAssignedHours = Math.round(allocations.reduce((sum, row) => sum + Number(row.allocatedHours), 0) * 100) / 100
  const selectedAvailWorker = workers.find(worker => worker.sharedId === availWorkerId)
  const availWorkerMissingSkills = selectedAvailWorker
    ? requiredSkills.filter(skill => !selectedAvailWorker.skills?.includes(skill))
    : []
  const replacedByMap = new Map(allocationHistory.filter(row => row.replacesId).map(row => [row.replacesId, row.id]))

  const allocationGuidance = !newWorkDate ? 'Pick a date first.'
    : optionsLoading ? 'Checking who is free on this date.'
      : !options ? ''
        : !selectedOption ? 'Pick a worker from the list above.'
          : !newHours ? 'Enter the hours to book.'
            : exceedsCapacity ? 'Reduce the hours to what is free, shown above.' : ''

  const openAvailabilityFor = (workerId, dateStr) => {
    const targetWorkerId = workerId || skilledWorkers[0]?.sharedId || workers[0]?.sharedId || ''
    const targetDate = dateStr || newWorkDate || approvedStart || ''
    const workerObj = workers.find(item => item.sharedId === targetWorkerId)
    const declared = targetDate ? workerObj?.availability?.find(slot => day(slot.workDate) === targetDate) : null
    if (targetWorkerId) setAvailWorkerId(targetWorkerId)
    if (targetDate) {
      setAvailMode('single')
      setAvailDate(targetDate)
    }
    if (workerObj) setAvailHours(String(declared ? declared.availableHours : workerObj.dailyCapacityHours ?? 8))
    setWorkforceTab('availability')
    requestAnimationFrame(() => availHoursInputRef.current?.focus())
  }

  useEffect(() => {
    if (!availWorkerId && workers.length) {
      const preferred = skilledWorkers[0] || workers[0]
      setAvailWorkerId(preferred.sharedId)
      setAvailHours(String(preferred.dailyCapacityHours ?? 8))
    }
  }, [workers, skilledWorkers, availWorkerId])

  useEffect(() => {
    if (!validDay(newWorkDate) || !workflow.permissions.allocate) {
      setOptionsLoading(false)
      return
    }
    const controller = new AbortController()
    setOptionsLoading(true)
    setOptionsError('')
    setOptions(null)
    call(`/tasks/${encodeURIComponent(task.sharedId ?? task.id)}/workforce-options?date=${encodeURIComponent(newWorkDate)}`, { token, signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) {
          setOptions(result)
          setOptionsError('')
        }
      })
      .catch(error => { if (!controller.signal.aborted) setOptionsError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setOptionsLoading(false) })
    return () => controller.abort()
  }, [newWorkDate, task.id, task.sharedId, workflow.permissions.allocate, token, optionsRetry])

  useEffect(() => {
    if (!options || !preferredWorkerId) return
    const match = options.workers.find(row => row.workerId === preferredWorkerId && row.eligible)
    if (match) setNewWorkerId(match.workerId)
    setPreferredWorkerId('')
  }, [options, preferredWorkerId])

  return <section>
    {allocationNotice && <StatusBanner kind="success" message={allocationNotice} onDismiss={() => setAllocationNotice('')} />}

    {workflow.permissions.allocate && workers.length > 0 && <div className="site-report-choice" role="group" aria-label="Workforce actions">
      <button type="button" aria-pressed={workforceTab === 'assign'} onClick={() => setWorkforceTab('assign')}>
        Book workers{allocations.length ? ` (${allocations.length} booked)` : ''}
      </button>
      <button type="button" aria-pressed={workforceTab === 'availability'} onClick={() => {
        setWorkforceTab('availability')
        if (!availDate && (newWorkDate || approvedStart)) setAvailDate(newWorkDate || approvedStart)
      }}>
        Set availability
      </button>
      {allocationHistory.length > 0 && <button type="button" aria-pressed={workforceTab === 'history'} onClick={() => setWorkforceTab('history')}>
        History ({allocationHistory.length})
      </button>}
    </div>}

    {workforceTab === 'assign' && <>
      {workflow.permissions.allocate && !baselines.length && <div className="next-step">
        <strong>Approve the schedule first</strong>
        <p>You can book workers once the project schedule is approved.</p>
        {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Approve project schedule</button>}
      </div>}
      {workflow.permissions.allocate && baselines.length > 0 && !approvedActivity && <div className="next-step">
        <strong>This activity is not in the approved schedule yet</strong>
        <p>Approve the schedule, then come back to book workers.</p>
        {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Approve project schedule</button>}
      </div>}
      {workflow.permissions.allocate && approvedActivity?.isMilestone && <div className="next-step">
        <strong>This is a milestone</strong><p>Milestones are key dates, so you cannot book workers on them.</p>
      </div>}
      {workflow.permissions.allocate && task.status !== 'WORKING' && <div className="next-step">
        <strong>This activity has been removed from the schedule</strong><p>Add it back in Planning before booking workers.</p>
      </div>}
      {workflow.permissions.allocate && canAllocateToTask && !workers.length && <div className="next-step">
        <strong>No workers have been added yet</strong><p>Ask an administrator to add workers in Setup.</p>
      </div>}

      {workflow.permissions.allocate && canAllocateToTask && workers.length > 0 && <div className="setup-tool-card">
        <h4>Book a worker</h4>
        <p className="explanation">
          <strong>Trades needed:</strong> {requiredSkills.join(', ') || 'No special trade'} · <strong>Approved dates:</strong> {readableDay(approvedActivity.startDate)} to {readableDay(approvedActivity.finishDate)}
        </p>

        {!skilledWorkers.length && <StatusBanner kind="info"
          message={`Nobody on your team has the trade this activity needs (${requiredSkills.join(', ')}). Ask an administrator to add a worker with it in Setup, or change the trades needed in Planning.`} />}

        <ActionForm button="Book worker" pendingLabel="Booking..." icon="userPlus" busy={busy}
          submitDisabled={!selectedOption?.eligible || exceedsCapacity || !Number(newHours) || Number(newHours) <= 0}
          onSave={async () => {
            const summary = `Booked ${selectedOption?.label || 'the worker'} for ${newHours} h on ${readableDay(newWorkDate)}.`
            await mutate('/allocations', 'POST', {
              workerId: newWorkerId,
              taskId: task.sharedId ?? task.id,
              workDate: newWorkDate,
              hours: Number(newHours)
            })
            setNewWorkerId('')
            setNewHours('')
            setOptionsRetry(n => n + 1)
            return summary
          }}>

          <div className="guided-step-box">
            <span className="step-kicker">1 · Which day?</span>
            {approvedDates.length > 0 && <div className="approved-date-strip" role="group" aria-label="Choose an approved work date">
              <div className="worker-pills">
                {approvedDates.map(d => {
                  const declaredCount = skilledWorkers.filter(w => (w.availability || []).some(slot => day(slot.workDate) === d && Number(slot.availableHours) > 0)).length
                  const isSelected = newWorkDate === d
                  return <button key={d} type="button" className={`date-pill${isSelected ? ' is-selected' : ''}`} aria-pressed={isSelected}
                    onClick={() => {
                      if (d !== newWorkDate) {
                        setNewWorkDate(d)
                        setNewWorkerId('')
                        setPreferredWorkerId('')
                        setNewHours('')
                        setOptions(null)
                        setOptionsError('')
                      }
                    }}>
                    <Icon name="calendar" />{readableDay(d)}{declaredCount ? ` (${declaredCount} available)` : ''}
                  </button>
                })}
              </div>
            </div>}
            <label>Work date<input name="workDate" type="date" value={newWorkDate}
              min={approvedStart}
              max={approvedFinish}
              onClick={event => event.currentTarget.showPicker?.()}
              onChange={event => {
                const nextDate = event.target.value
                if (nextDate !== newWorkDate) {
                  setNewWorkDate(nextDate)
                  setNewWorkerId('')
                  setPreferredWorkerId('')
                  setNewHours('')
                  setOptions(null)
                  setOptionsError('')
                }
              }} required /></label>
          </div>

          {newWorkDate && <div className="guided-step-box">
            <span className="step-kicker">2 · Who is free on {readableDay(newWorkDate)}?</span>
            <div aria-live="polite" className="explanation">
              {optionsLoading && !optionsError && <div className="inline-loading"><Spinner /><span>Checking who is free...</span></div>}
              {!optionsLoading && options && <span>{eligibleOptions.length} worker{eligibleOptions.length === 1 ? ' is' : 's are'} free to book on {readableDay(newWorkDate)}.</span>}
            </div>
            {optionsLoading && !optionsError && <SkeletonLines count={2} label="Checking worker availability" />}
            {optionsError && <StatusBanner kind="error" message={optionsError} actionLabel="Retry" onAction={() => setOptionsRetry(n => n + 1)} />}

            {options && !optionsLoading && eligibleOptions.length > 0 && <div className="report-table-wrap"><table className="stack-mobile">
              <thead><tr><th scope="col">Worker</th><th scope="col">Hours they can work</th><th scope="col">Already booked</th><th scope="col">Free hours</th><th scope="col">Choose</th></tr></thead>
              <tbody>{eligibleOptions.map(row => {
                const isSelected = newWorkerId === row.workerId
                const capped = row.capacityHours != null && row.availableHours != null && row.availableHours > row.capacityHours
                return <tr key={row.workerId} className={isSelected ? 'row-selected' : undefined}>
                  <th scope="row">{row.label}</th>
                  <td data-label="Hours they can work" className="nowrap">
                    {row.availableHours == null ? 'Not set' : capped ? `${row.availableHours} h (max ${row.capacityHours} h a day)` : `${row.availableHours} h`}
                  </td>
                  <td data-label="Already booked" className="nowrap">
                    {row.committedHours} h{row.taskCommittedHours > 0 ? ` (${row.taskCommittedHours} h here)` : ''}
                  </td>
                  <td data-label="Free hours" className="nowrap"><strong>{row.remainingHours == null ? '0 h' : `${row.remainingHours} h`}</strong></td>
                  <td data-label="Choose">
                    <button type="button" aria-pressed={isSelected} onClick={() => {
                      setNewWorkerId(row.workerId)
                      if (!newHours && row.remainingHours > 0) setNewHours(String(Math.min(8, row.remainingHours)))
                    }}>
                      {isSelected && <Icon name="check" />}{isSelected ? 'Selected' : 'Choose'}
                    </button>
                  </td>
                </tr>
              })}</tbody>
            </table></div>}

            {options && !optionsLoading && !eligibleOptions.length && <StatusBanner kind="info"
              message={`Nobody with the right trade is marked as available on ${readableDay(newWorkDate)}. Set someone\u2019s available hours, or choose another date.`}
              actionLabel={ineligibleOptions.some(r => !r.flags.includes('SKILL_MISMATCH') && r.flags.includes('AVAILABILITY_UNKNOWN')) ? 'Set availability' : undefined}
              onAction={() => {
                const candidate = ineligibleOptions.find(row => !row.flags.includes('SKILL_MISMATCH') && row.flags.includes('AVAILABILITY_UNKNOWN'))
                openAvailabilityFor(candidate?.workerId, newWorkDate)
              }} />}

            {ineligibleOptions.length > 0 && <details className="eligibility-exclusions" open={!eligibleOptions.length}>
              <summary>{eligibleOptions.length ? `Workers who cannot be booked on this date (${ineligibleOptions.length})` : `Why no one can be booked (${ineligibleOptions.length})`}</summary>
              <ul>{ineligibleOptions.map(row => {
                const canDeclareHere = !row.flags.includes('SKILL_MISMATCH') && row.flags.includes('AVAILABILITY_UNKNOWN')
                return <li key={row.workerId}>
                  <strong>{row.label}:</strong> {describeWorkerFlags(row)}
                  {canDeclareHere && <> · <button type="button" className="text-button" onClick={() => openAvailabilityFor(row.workerId, newWorkDate)}>Set availability for {row.label}</button></>}
                </li>
              })}</ul>
            </details>}
          </div>}

          {selectedOption && <div className="guided-step-box">
            <span className="step-kicker">3 · How many hours for {selectedOption.label}?</span>
            <label>Hours<input name="hours" type="number" min="0.01" step="0.01" value={newHours}
              aria-invalid={exceedsCapacity || undefined} aria-describedby="allocation-hours-guidance"
              onChange={event => setNewHours(event.target.value)} required />
              <span id="allocation-hours-guidance" className={exceedsCapacity ? 'field-error' : 'field-hint'}>
                {exceedsCapacity
                  ? `Only ${selectedOption.remainingHours} hours are free for ${selectedOption.label} on ${readableDay(newWorkDate)}. Enter that or less.`
                  : `${selectedOption.label} has ${selectedOption.remainingHours} hours free on ${readableDay(newWorkDate)}.`}
              </span>
            </label>
          </div>}

          {allocationGuidance && <p className="form-guidance" role="status">{allocationGuidance}</p>}
        </ActionForm>
      </div>}

      <div className="sub-section-block">
        <h3>Workers booked on this activity ({allocations.length}{totalAssignedHours ? ` · ${totalAssignedHours} h in total` : ''})</h3>
        {allocations.length ? <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">Worker</th><th scope="col">Date</th><th scope="col">Hours</th>{workflow.permissions.allocate && <th scope="col">Status</th>}{workflow.permissions.allocate && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{allocations.map(row => {
            const editorId = `allocation-editor-${row.id}`
            const editorOpen = editingAllocationId === row.id
            const linkedUpdate = updates.find(update => update.allocationId === row.id &&
              (update.status === 'SUBMITTED' || (update.status === 'APPROVED' && update.isCurrent)))
            const rowFlags = row.flags || []
            return <Fragment key={row.id}><tr>
              <th scope="row">{row.worker.label}</th>
              <td data-label="Date" className="nowrap">{readableDay(row.workDate)}</td>
              <td data-label="Hours" className="nowrap">{row.allocatedHours} h</td>
              {workflow.permissions.allocate && <td data-label="Status">
                <div className="badge-group">
                  {rowFlags.length === 0 && !linkedUpdate && <StatusBadge tone="ok">OK</StatusBadge>}
                  {rowFlags.map(flag => <StatusBadge key={flag} tone="danger">{ROW_FLAG_LABELS[flag] || flag}</StatusBadge>)}
                  {linkedUpdate && <StatusBadge tone={linkedUpdate.status === 'SUBMITTED' ? 'warn' : 'brand'}>
                    Site report {REPORT_STATE[linkedUpdate.status] || formatStatusLabel(linkedUpdate.status).toLowerCase()}
                  </StatusBadge>}
                </div>
              </td>}
              {workflow.permissions.allocate && <td data-label="Actions"><TableDetailToggle open={editorOpen} controls={editorId} onClick={() => setEditingAllocationId(editorOpen ? null : row.id)}>Change or cancel</TableDetailToggle></td>}
            </tr>
            {workflow.permissions.allocate && editorOpen && <tr className="table-detail-row"><td colSpan="5">
              <AllocationEditorPanel
                row={row}
                task={task}
                workers={workers}
                approvedActivity={approvedActivity}
                canAllocateToTask={canAllocateToTask}
                linkedUpdate={linkedUpdate}
                busy={busy}
                mutate={mutate}
                token={token}
                openSite={openSite}
                optionsVersion={optionsRetry}
                onDeclareAvailability={openAvailabilityFor}
                onCompleted={notice => {
                  setEditingAllocationId(null)
                  setAllocationNotice(notice)
                  setOptionsRetry(n => n + 1)
                }} />
            </td></tr>}
            </Fragment>})}</tbody>
        </table></div> : <p className="empty-state">No workers are booked on this activity yet.{workflow.permissions.allocate && canAllocateToTask ? ' Pick a date above to start.' : ''}</p>}
      </div>
    </>}

    {workforceTab === 'availability' && workflow.permissions.allocate && workers.length > 0 && <div className="setup-tool-card">
      <h4>Set when a worker is available</h4>
      <p className="explanation">Say how many hours a worker can work on a day. You must do this before you can book them. Do one day, or a range of days.</p>
      <div className="site-report-choice" role="group" aria-label="Availability entry mode">
        <button type="button" aria-pressed={availMode === 'single'} onClick={() => setAvailMode('single')}>One day</button>
        <button type="button" aria-pressed={availMode === 'range'} onClick={() => {
          setAvailMode('range')
          if (!availDate && approvedStart) setAvailDate(approvedStart)
          if (!availEndDate && (approvedFinish || availDate)) setAvailEndDate(approvedFinish || availDate)
        }}>Several days</button>
      </div>
      <ActionForm button="Save availability" pendingLabel="Saving..." icon="calendar" busy={busy} onSave={async () => {
        const projectRef = encodeURIComponent(task.project.sharedId ?? task.project.id)
        if (availMode === 'range') {
          const result = await mutate(`/projects/${projectRef}/workers/${availWorkerId}/availability-range`, 'POST', {
            fromDate: availDate,
            toDate: availEndDate || availDate,
            availableHours: Number(availHours),
            weekdaysOnly: availWeekdaysOnly,
            reason: availReason.trim()
          })
          setAvailReason('')
          if (newWorkDate && newWorkDate >= availDate && newWorkDate <= (availEndDate || availDate) && Number(availHours) > 0) {
            setPreferredWorkerId(availWorkerId)
          }
          setOptionsRetry(n => n + 1)
          const who = selectedAvailWorker?.label || 'The worker'
          const over = result.impactedAllocations?.length || 0
          setAllocationNotice(result.affected
            ? `Saved, but ${over} existing ${over === 1 ? 'booking is' : 'bookings are'} now over ${who}\u2019s available hours. Open Book workers to change ${over === 1 ? 'it' : 'them'}.`
            : `Saved: ${who} can work ${result.capacityHours} h a day on ${result.updatedCount} ${result.updatedCount === 1 ? 'day' : 'days'}.${newWorkDate ? ' You are back on Book workers.' : ''}`)
          if (newWorkDate) setWorkforceTab('assign')
          return 'Saved.'
        }
        const result = await mutate(`/projects/${projectRef}/workers/${availWorkerId}/availability/${availDate}`, 'PATCH', {
          availableHours: Number(availHours),
          reason: availReason.trim()
        })
        setAvailReason('')
        if (availDate === newWorkDate && Number(availHours) > 0) {
          setPreferredWorkerId(availWorkerId)
        } else if (!newWorkDate && Number(availHours) > 0 && availDate >= approvedStart && availDate <= approvedFinish) {
          setNewWorkDate(availDate)
          setPreferredWorkerId(availWorkerId)
        }
        setOptionsRetry(n => n + 1)
        const who = selectedAvailWorker?.label || 'The worker'
        setAllocationNotice(result.affected
          ? `Saved, but ${who} is now booked for ${result.allocatedHours} h on ${readableDay(result.workDate)}, more than the ${result.capacityHours} h available. Change that booking in Book workers.`
          : `Saved: ${who} can work ${result.capacityHours} h on ${readableDay(result.workDate)}. You are back on Book workers, where you can pick them.`)
        setWorkforceTab('assign')
        return 'Saved.'
      }}>
        <label>Worker<select name="workerId" value={availWorkerId} onChange={event => {
          const nextId = event.target.value
          setAvailWorkerId(nextId)
          const nextWorker = workers.find(item => item.sharedId === nextId)
          const declared = availDate ? nextWorker?.availability?.find(slot => day(slot.workDate) === availDate) : null
          if (nextWorker) setAvailHours(String(declared ? declared.availableHours : nextWorker.dailyCapacityHours ?? 8))
        }} required>
          {workers.map(worker => <option key={worker.sharedId} value={worker.sharedId}>
            {worker.label} · {worker.skills?.join(', ') || 'No trades'} · up to {worker.dailyCapacityHours ?? 8} h a day
          </option>)}
        </select>
        {availWorkerMissingSkills.length > 0 && <span className="field-hint">
          Note: {selectedAvailWorker.label} does not have {availWorkerMissingSkills.join(', ')}, which {task.sharedId ?? task.taskCode} needs.
        </span>}
        </label>
        {availMode === 'single' ? <>
          <label>Date<input name="workDate" type="date" value={availDate}
            onClick={event => event.currentTarget.showPicker?.()}
            onChange={event => {
              const nextDate = event.target.value
              setAvailDate(nextDate)
              const declared = nextDate ? selectedAvailWorker?.availability?.find(slot => day(slot.workDate) === nextDate) : null
              if (declared) setAvailHours(String(declared.availableHours))
            }} required /></label>
          {approvedDates.length > 0 && <div className="approved-date-strip" role="group" aria-label="Quick-fill availability date from approved schedule">
            <span className="field-hint">Or pick one of this activity&apos;s days:</span>
            <div className="worker-pills">
              {approvedDates.map(d => <button key={d} type="button" className={`date-pill${availDate === d ? ' is-selected' : ''}`}
                aria-pressed={availDate === d}
                onClick={() => {
                  setAvailDate(d)
                  const declared = selectedAvailWorker?.availability?.find(slot => day(slot.workDate) === d)
                  if (declared) setAvailHours(String(declared.availableHours))
                }}>{readableDay(d)}</button>)}
            </div>
          </div>}
        </> : <>
          <div className="plan-date-grid">
            <label>From date<input name="fromDate" type="date" value={availDate}
              onClick={event => event.currentTarget.showPicker?.()}
              onChange={event => setAvailDate(event.target.value)} required /></label>
            <label>To date<input name="toDate" type="date" value={availEndDate} min={availDate || undefined}
              onClick={event => event.currentTarget.showPicker?.()}
              onChange={event => setAvailEndDate(event.target.value)} required /></label>
          </div>
          {approvedStart && approvedFinish && <div className="worker-pills">
            <button type="button" className="date-pill" onClick={() => { setAvailDate(approvedStart); setAvailEndDate(approvedFinish) }}>
              <Icon name="calendar" />Use this activity&apos;s window ({readableDay(approvedStart)} to {readableDay(approvedFinish)})
            </button>
          </div>}
          <label className="checkbox-option"><input type="checkbox" checked={availWeekdaysOnly} onChange={event => setAvailWeekdaysOnly(event.target.checked)} /> <span>Monday to Friday only</span></label>
        </>}
        <label>Hours available <span className="field-hint">(0 means not working that day{selectedAvailWorker ? `. Their normal maximum is ${selectedAvailWorker.dailyCapacityHours} h` : ''})</span>
          <input ref={availHoursInputRef} name="availableHours" type="number" min="0" max="24" step="0.01" value={availHours} onChange={event => setAvailHours(event.target.value)} required />
          {selectedAvailWorker && Number(availHours) > Number(selectedAvailWorker.dailyCapacityHours) &&
            <span className="field-hint">{selectedAvailWorker.label}&rsquo;s normal maximum is {selectedAvailWorker.dailyCapacityHours} h a day, so no more than that can be booked.</span>}
        </label>
        <label>Reason<input name="reason" value={availReason} placeholder="e.g. Confirmed on site Monday to Friday" onChange={event => setAvailReason(event.target.value)} required /></label>
      </ActionForm>
    </div>}

    {workforceTab === 'history' && workflow.permissions.allocate && allocationHistory.length > 0 && <div className="sub-section-block">
      <h4>Booking history ({allocationHistory.length})</h4>
      <div className="report-table-wrap"><table className="stack-mobile">
        <thead><tr><th scope="col">Worker</th><th scope="col">Date &amp; hours</th><th scope="col">Status</th><th scope="col">What happened</th></tr></thead>
        <tbody>{allocationHistory.map(row => {
          const replacementId = replacedByMap.get(row.id)
          return <tr key={row.id}>
            <th scope="row">{row.worker.label}</th>
            <td data-label="Date & hours" className="nowrap">{readableDay(row.workDate)} · {row.allocatedHours} h</td>
            <td data-label="Status"><StatusBadge tone={row.status === 'APPROVED' ? 'ok' : row.status === 'CANCELLED' ? 'danger' : 'muted'}>{row.status === 'APPROVED' ? 'Current' : row.status === 'CANCELLED' ? 'Cancelled' : 'Replaced'}</StatusBadge></td>
            <td data-label="What happened">
              <ExpandableText text={[
                row.replacesId ? 'Changed from an earlier booking' : '',
                replacementId ? 'Replaced by a later booking' : '',
                row.reason ? `Reason: ${row.reason}` : '',
                ...(row.events || []).map(event => `${formatStatusLabel(event.action)} by ${event.actor.loginLabel} on ${readableDay(event.occurredAt) || day(event.occurredAt)}${event.reason && event.reason !== row.reason ? ` (${event.reason})` : ''}`)
              ].filter(Boolean).join(' · ')} fallback="First booking" />
            </td>
          </tr>})}</tbody>
      </table></div>
    </div>}
  </section>
}
