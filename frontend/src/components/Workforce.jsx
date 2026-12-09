import React, { Fragment, useEffect, useRef, useState } from 'react'
import { call, day, formatStatusLabel, readableDay, validDay } from '../api.js'
import { ActionForm, ExpandableText, Icon, SkeletonLines, Spinner, StatusBadge, StatusBanner, TableDetailToggle } from './UiPrimitives.jsx'

const OPTION_MESSAGES = {
  TASK_INACTIVE: 'Activity is inactive',
  OUTSIDE_APPROVED_DATES: 'Date is outside approved schedule',
  SKILL_MISMATCH: 'Required skill missing',
  AVAILABILITY_UNKNOWN: 'Availability not declared',
  OVER_CAPACITY: 'Existing allocations exceed hours',
  FULLY_ALLOCATED: 'No hours remain on date'
}

const ROW_FLAG_LABELS = {
  OVER_CAPACITY: 'Over capacity',
  OUTSIDE_APPROVED_DATES: 'Outside approved dates',
  SKILL_MISMATCH: 'Missing required skill',
  AVAILABILITY_UNKNOWN: 'Availability removed'
}

function describeWorkerFlags(row) {
  return row.flags.map(flag => {
    if (flag === 'SKILL_MISMATCH' && row.missingSkills?.length) {
      return `Missing required skill: ${row.missingSkills.join(', ')}`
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
      <strong>Edit allocation #{row.id}</strong>
      <span className="explanation">Adjust worker, date, or hours, or cancel with a reason</span>
    </div>
    {linkedUpdate ? <StatusBanner kind="info"
      message={`Allocation #${row.id} has site update #${linkedUpdate.id} (${formatStatusLabel(linkedUpdate.status).toLowerCase()}). Reject or withdraw that site update before changing or cancelling this assignment.`}
      actionLabel={openSite ? 'Review site update' : undefined}
      onAction={openSite} /> : <div className="table-detail-form-grid">
      {canAllocateToTask ? <ActionForm button="Save change" icon="check" busy={busy}
        submitDisabled={unchanged || editLoading || (selectedWorkerOption && (!selectedWorkerOption.eligible || exceedsRemaining)) || !Number(editHours) || Number(editHours) <= 0}
        onErrorAction={error => error.code === 'ALLOCATION_HAS_UPDATES' && openSite ? { label: 'Review site update', action: openSite } : null}
        onSave={async values => {
          const replacement = await mutate(`/allocations/${row.id}`, 'PATCH', {
            workerId: editWorkerId,
            workDate: editDate,
            hours: Number(editHours),
            reason: values.get('reason').trim()
          })
          onCompleted(`Allocation #${row.id} updated${replacement?.id ? ` (now allocation #${replacement.id})` : ''}.`)
          return 'Allocation change saved.'
        }}>
        <label>Worker<select name="workerId" value={editWorkerId} onChange={event => setEditWorkerId(event.target.value)} required>
          {workers.map(worker => {
            const hasSkills = workerMatchesSkills(worker, requiredSkills)
            const selectable = hasSkills || worker.sharedId === row.worker.sharedId
            return <option key={worker.sharedId} value={worker.sharedId} disabled={!selectable}>
              {worker.label} ({worker.sharedId}){hasSkills ? '' : ' (missing required skill)'}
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
        <label>Reason for allocation change<input name="reason" required /></label>
        <div className="edit-allocation-status">
          {editLoading && <span className="explanation">Checking availability on {readableDay(editDate)}...</span>}
          {editOptionsError && <span className="field-error">{editOptionsError}</span>}
          {!editLoading && selectedWorkerOption && (selectedWorkerOption.eligible
            ? <span className={exceedsRemaining ? 'field-error' : 'field-hint'}>
                {exceedsRemaining
                  ? `Enter at most ${selectedWorkerOption.remainingHours} h (excluding allocation #${row.id}).`
                  : `${selectedWorkerOption.label} has ${selectedWorkerOption.remainingHours} h available on ${readableDay(editDate)} (excluding allocation #${row.id}).`}
              </span>
            : <span className="field-error">{describeWorkerFlags(selectedWorkerOption)}.</span>)}
          {!editLoading && missingAvailOnEdit && <button type="button" className="text-button" onClick={() => onDeclareAvailability(editWorkerId, editDate)}>
            Set availability for {selectedWorkerOption.label} on {readableDay(editDate)}
          </button>}
          {!editLoading && unchanged && <span className="field-hint">Change the worker, work date, or hours before saving.</span>}
        </div>
      </ActionForm> : <div className="explanation">
        <strong>Editing is unavailable</strong>
        <p>{task.status !== 'WORKING'
          ? 'This activity is inactive. Reactivate it in Planning to edit hours, or cancel the assignment on the right.'
          : 'This activity is not in the latest approved schedule. Approve the schedule in Planning to edit hours, or cancel the assignment on the right.'}</p>
      </div>}
      <ActionForm button="Cancel allocation" icon="x" busy={busy}
        onErrorAction={error => error.code === 'ALLOCATION_HAS_UPDATES' && openSite ? { label: 'Review site update', action: openSite } : null}
        onSave={async values => {
          await mutate(`/allocations/${row.id}/cancel`, 'POST', { reason: values.get('reason').trim() })
          onCompleted(`Allocation #${row.id} cancelled.`)
          return 'Allocation cancelled.'
        }}>
        <label>Cancellation reason<input name="reason" required /></label>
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

  const allocationGuidance = !newWorkDate ? 'Choose a date first.'
    : optionsLoading ? 'Checking workers for this date.'
      : !options ? ''
        : !selectedOption ? 'Step 2: Choose an eligible worker above.'
          : !newHours ? 'Step 3: Enter the hours to assign.'
            : exceedsCapacity ? 'Reduce the hours to the remaining amount shown above.' : ''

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
        1. Book workers{allocations.length ? ` (${allocations.length} booked)` : ''}
      </button>
      <button type="button" aria-pressed={workforceTab === 'availability'} onClick={() => {
        setWorkforceTab('availability')
        if (!availDate && (newWorkDate || approvedStart)) setAvailDate(newWorkDate || approvedStart)
      }}>
        2. Set worker availability
      </button>
      {allocationHistory.length > 0 && <button type="button" aria-pressed={workforceTab === 'history'} onClick={() => setWorkforceTab('history')}>
        History ({allocationHistory.length})
      </button>}
    </div>}

    {workforceTab === 'assign' && <>
      {workflow.permissions.allocate && !baselines.length && <div className="next-step">
        <strong>Step 1 needed in Planning: Approve the project schedule first</strong>
        <p>Workers can only be booked once the project schedule has been locked into an approved version.</p>
        {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Approve project schedule</button>}
      </div>}
      {workflow.permissions.allocate && baselines.length > 0 && !approvedActivity && <div className="next-step">
        <strong>This new activity is still in draft</strong>
        <p>Approve a new project schedule version containing this activity before assigning workers.</p>
        {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Approve project schedule</button>}
      </div>}
      {workflow.permissions.allocate && approvedActivity?.isMilestone && <div className="next-step">
        <strong>Checkpoint milestone</strong><p>Milestones mark a single completion date and do not take worker hours.</p>
      </div>}
      {workflow.permissions.allocate && task.status !== 'WORKING' && <div className="next-step">
        <strong>This activity is inactive</strong><p>Reactivate it in Planning before assigning workers.</p>
      </div>}
      {workflow.permissions.allocate && canAllocateToTask && !workers.length && <div className="next-step">
        <strong>No workers in directory</strong><p>Ask an administrator to add workers in Setup before assigning hours.</p>
      </div>}

      {workflow.permissions.allocate && canAllocateToTask && workers.length > 0 && <div className="setup-tool-card">
        <h4>Assign a worker</h4>
        <p className="explanation">
          <strong>Required skill:</strong> {requiredSkills.join(', ') || 'Any'} · <strong>Approved dates:</strong> {readableDay(approvedActivity.startDate)} to {readableDay(approvedActivity.finishDate)}
        </p>

        {!skilledWorkers.length && <StatusBanner kind="info"
          message={`No worker in the directory holds the required skill (${requiredSkills.join(', ')}). Ask an administrator to add a worker with this skill in Setup, or adjust required skills in Planning.`} />}

        <ActionForm button="Assign worker" icon="userPlus" busy={busy}
          submitDisabled={!selectedOption?.eligible || exceedsCapacity || !Number(newHours) || Number(newHours) <= 0}
          onSave={async () => {
            const created = await mutate('/allocations', 'POST', {
              workerId: newWorkerId,
              taskId: task.sharedId ?? task.id,
              workDate: newWorkDate,
              hours: Number(newHours)
            })
            setNewWorkerId('')
            setNewHours('')
            setOptionsRetry(n => n + 1)
            return created?.id ? `Worker assigned (allocation #${created.id}).` : 'Worker assigned.'
          }}>

          <div className="guided-step-box">
            <span className="step-kicker">Step 1 · Pick an approved work date</span>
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
                    <Icon name="calendar" />{readableDay(d)}{declaredCount ? ` (${declaredCount} ready)` : ''}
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
            <span className="step-kicker">Step 2 · Choose an available worker for {readableDay(newWorkDate)}</span>
            <div aria-live="polite" className="explanation">
              {optionsLoading && !optionsError && <div className="inline-loading"><Spinner /><span>Checking worker skills and availability...</span></div>}
              {!optionsLoading && options && <span>{eligibleOptions.length} worker{eligibleOptions.length === 1 ? ' is' : 's are'} ready to book on {readableDay(newWorkDate)}.</span>}
            </div>
            {optionsLoading && !optionsError && <SkeletonLines count={2} label="Checking worker availability" />}
            {optionsError && <StatusBanner kind="error" message={optionsError} actionLabel="Retry" onAction={() => setOptionsRetry(n => n + 1)} />}

            {options && !optionsLoading && eligibleOptions.length > 0 && <div className="report-table-wrap"><table className="stack-mobile">
              <thead><tr><th scope="col">Eligible worker</th><th scope="col">Shift hours</th><th scope="col">Already booked</th><th scope="col">Remaining</th><th scope="col">Select</th></tr></thead>
              <tbody>{eligibleOptions.map(row => {
                const isSelected = newWorkerId === row.workerId
                const capped = row.capacityHours != null && row.availableHours != null && row.availableHours > row.capacityHours
                return <tr key={row.workerId} className={isSelected ? 'row-selected' : undefined}>
                  <th scope="row">{row.label} ({row.workerId})</th>
                  <td data-label="Shift hours" className="nowrap">
                    {row.availableHours == null ? 'Not declared' : capped ? `${row.availableHours} h (${row.capacityHours} h cap)` : `${row.availableHours} h`}
                  </td>
                  <td data-label="Booked" className="nowrap">
                    {row.committedHours} h{row.taskCommittedHours > 0 ? ` (${row.taskCommittedHours} h here)` : ''}
                  </td>
                  <td data-label="Remaining" className="nowrap"><strong>{row.remainingHours == null ? '0 h' : `${row.remainingHours} h`}</strong></td>
                  <td data-label="Select">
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
              message="No worker has declared shift hours and matching skills on this date yet. Set shift hours for a skilled worker below, or pick another date."
              actionLabel={ineligibleOptions.some(r => !r.flags.includes('SKILL_MISMATCH') && r.flags.includes('AVAILABILITY_UNKNOWN')) ? 'Set worker availability' : undefined}
              onAction={() => {
                const candidate = ineligibleOptions.find(row => !row.flags.includes('SKILL_MISMATCH') && row.flags.includes('AVAILABILITY_UNKNOWN'))
                openAvailabilityFor(candidate?.workerId, newWorkDate)
              }} />}

            {ineligibleOptions.length > 0 && <details className="eligibility-exclusions" open={!eligibleOptions.length}>
              <summary>{eligibleOptions.length ? `Other workers not available on this date (${ineligibleOptions.length})` : `Why workers are unavailable (${ineligibleOptions.length})`}</summary>
              <ul>{ineligibleOptions.map(row => {
                const canDeclareHere = !row.flags.includes('SKILL_MISMATCH') && row.flags.includes('AVAILABILITY_UNKNOWN')
                return <li key={row.workerId}>
                  <strong>{row.label} ({row.workerId}):</strong> {describeWorkerFlags(row)}
                  {canDeclareHere && <> · <button type="button" className="text-button" onClick={() => openAvailabilityFor(row.workerId, newWorkDate)}>Set availability for {row.label}</button></>}
                </li>
              })}</ul>
            </details>}
          </div>}

          {selectedOption && <div className="guided-step-box">
            <span className="step-kicker">Step 3 · Confirm hours for {selectedOption.label}</span>
            <label>Hours to assign<input name="hours" type="number" min="0.01" step="0.01" value={newHours}
              aria-invalid={exceedsCapacity || undefined} aria-describedby="allocation-hours-guidance"
              onChange={event => setNewHours(event.target.value)} required />
              <span id="allocation-hours-guidance" className={exceedsCapacity ? 'field-error' : 'field-hint'}>
                {exceedsCapacity
                  ? `Enter no more than ${selectedOption.remainingHours} hours. ${newHours} hours exceeds remaining capacity.`
                  : `${selectedOption.label} has ${selectedOption.remainingHours} hours remaining on ${readableDay(newWorkDate)}.`}
              </span>
            </label>
          </div>}

          {allocationGuidance && <p className="form-guidance" role="status">{allocationGuidance}</p>}
        </ActionForm>
      </div>}

      <div className="sub-section-block">
        <h3>Assigned workers on this activity ({allocations.length}{totalAssignedHours ? ` · ${totalAssignedHours} h total` : ''})</h3>
        {allocations.length ? <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">ID</th><th scope="col">Worker</th><th scope="col">Work date</th><th scope="col">Hours</th>{workflow.permissions.allocate && <th scope="col">Status</th>}{workflow.permissions.allocate && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{allocations.map(row => {
            const editorId = `allocation-editor-${row.id}`
            const editorOpen = editingAllocationId === row.id
            const linkedUpdate = updates.find(update => update.allocationId === row.id &&
              (update.status === 'SUBMITTED' || (update.status === 'APPROVED' && update.isCurrent)))
            const rowFlags = row.flags || []
            return <Fragment key={row.id}><tr>
              <th scope="row" className="nowrap">Allocation #{row.id}</th>
              <td data-label="Worker">{row.worker.label} ({row.worker.sharedId})</td>
              <td data-label="Work date" className="nowrap">{day(row.workDate)}</td>
              <td data-label="Hours" className="nowrap">{row.allocatedHours} h</td>
              {workflow.permissions.allocate && <td data-label="Status">
                <div className="badge-group">
                  {rowFlags.length === 0 && !linkedUpdate && <StatusBadge tone="ok">Active</StatusBadge>}
                  {rowFlags.map(flag => <StatusBadge key={flag} tone="danger">{ROW_FLAG_LABELS[flag] || flag}</StatusBadge>)}
                  {linkedUpdate && <StatusBadge tone={linkedUpdate.status === 'SUBMITTED' ? 'warn' : 'brand'}>
                    Update #{linkedUpdate.id} ({formatStatusLabel(linkedUpdate.status).toLowerCase()})
                  </StatusBadge>}
                </div>
              </td>}
              {workflow.permissions.allocate && <td data-label="Actions"><TableDetailToggle open={editorOpen} controls={editorId} onClick={() => setEditingAllocationId(editorOpen ? null : row.id)}>Edit or cancel</TableDetailToggle></td>}
            </tr>
            {workflow.permissions.allocate && editorOpen && <tr className="table-detail-row"><td colSpan="6">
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
        </table></div> : <p className="empty-state">No workers assigned to this activity yet.</p>}
      </div>
    </>}

    {workforceTab === 'availability' && workflow.permissions.allocate && workers.length > 0 && <div className="setup-tool-card">
      <h4>Set worker shift availability</h4>
      <p className="explanation">Declare when a worker is available to work before booking them onto an activity (single day or Monday-to-Friday range).</p>
      <div className="site-report-choice" role="group" aria-label="Availability entry mode">
        <button type="button" aria-pressed={availMode === 'single'} onClick={() => setAvailMode('single')}>Single date</button>
        <button type="button" aria-pressed={availMode === 'range'} onClick={() => {
          setAvailMode('range')
          if (!availDate && approvedStart) setAvailDate(approvedStart)
          if (!availEndDate && (approvedFinish || availDate)) setAvailEndDate(approvedFinish || availDate)
        }}>Date range</button>
      </div>
      <ActionForm button="Save availability" icon="calendar" busy={busy} onSave={async () => {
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
          setAllocationNotice(result.affected
            ? `Updated ${result.updatedCount} day(s), flagging ${result.impactedAllocations.length} over-capacity allocation(s).`
            : `Availability saved for ${selectedAvailWorker?.label || result.workerId} across ${result.updatedCount} day(s) (${result.capacityHours} h/day).`)
          if (newWorkDate) setWorkforceTab('assign')
          return 'Availability saved.'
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
        setAllocationNotice(result.affected
          ? `${result.allocatedHours} assigned hours now exceed ${result.capacityHours} available hours on ${readableDay(result.workDate)}.`
          : `Availability saved for ${selectedAvailWorker?.label || result.workerId} on ${readableDay(result.workDate)} (${result.capacityHours} h available).`)
        setWorkforceTab('assign')
        return 'Availability saved.'
      }}>
        <label>Worker<select name="workerId" value={availWorkerId} onChange={event => {
          const nextId = event.target.value
          setAvailWorkerId(nextId)
          const nextWorker = workers.find(item => item.sharedId === nextId)
          const declared = availDate ? nextWorker?.availability?.find(slot => day(slot.workDate) === availDate) : null
          if (nextWorker) setAvailHours(String(declared ? declared.availableHours : nextWorker.dailyCapacityHours ?? 8))
        }} required>
          {workers.map(worker => <option key={worker.sharedId} value={worker.sharedId}>
            {worker.label} ({worker.sharedId}) · {worker.skills?.join(', ') || 'No skills'} · cap {worker.dailyCapacityHours ?? 8} h/day
          </option>)}
        </select>
        {availWorkerMissingSkills.length > 0 && <span className="field-hint">
          Note: {selectedAvailWorker.label} does not hold {availWorkerMissingSkills.join(', ')} required for {task.sharedId ?? task.taskCode}.
        </span>}
        </label>
        {availMode === 'single' ? <>
          <label>Availability date<input name="workDate" type="date" value={availDate}
            onClick={event => event.currentTarget.showPicker?.()}
            onChange={event => {
              const nextDate = event.target.value
              setAvailDate(nextDate)
              const declared = nextDate ? selectedAvailWorker?.availability?.find(slot => day(slot.workDate) === nextDate) : null
              if (declared) setAvailHours(String(declared.availableHours))
            }} required /></label>
          {approvedDates.length > 0 && <div className="approved-date-strip" role="group" aria-label="Quick-fill availability date from approved schedule">
            <span className="field-hint">Quick-pick from this activity&apos;s dates:</span>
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
        <label>Available hours <span className="field-hint">(0 to 24 hours{selectedAvailWorker ? `, daily cap ${selectedAvailWorker.dailyCapacityHours} h` : ''})</span>
          <input ref={availHoursInputRef} name="availableHours" type="number" min="0" max="24" step="0.01" value={availHours} onChange={event => setAvailHours(event.target.value)} required />
          {selectedAvailWorker && Number(availHours) > Number(selectedAvailWorker.dailyCapacityHours) &&
            <span className="field-hint">Single-day allocation capacity will be capped at {selectedAvailWorker.dailyCapacityHours} hours.</span>}
        </label>
        <label>Reason / rota note<input name="reason" value={availReason} placeholder="e.g. Confirmed weekday site shift" onChange={event => setAvailReason(event.target.value)} required /></label>
      </ActionForm>
    </div>}

    {workforceTab === 'history' && workflow.permissions.allocate && allocationHistory.length > 0 && <div className="sub-section-block">
      <h4>Allocation audit history ({allocationHistory.length})</h4>
      <div className="report-table-wrap"><table className="stack-mobile">
        <thead><tr><th scope="col">ID</th><th scope="col">Worker</th><th scope="col">Date &amp; hours</th><th scope="col">Status</th><th scope="col">Audit detail</th></tr></thead>
        <tbody>{allocationHistory.map(row => {
          const replacementId = replacedByMap.get(row.id)
          return <tr key={row.id}>
            <th scope="row" className="nowrap">Allocation #{row.id}</th>
            <td data-label="Worker">{row.worker.label} ({row.worker.sharedId})</td>
            <td data-label="Date & hours" className="nowrap">{day(row.workDate)} · {row.allocatedHours} h</td>
            <td data-label="Status"><StatusBadge tone={row.status === 'APPROVED' ? 'ok' : row.status === 'CANCELLED' ? 'danger' : 'muted'}>{formatStatusLabel(row.status)}</StatusBadge></td>
            <td data-label="Audit detail">
              <ExpandableText text={[
                row.replacesId ? `Replaces #${row.replacesId}` : '',
                replacementId ? `Replaced by #${replacementId}` : '',
                row.reason ? `Reason: ${row.reason}` : '',
                ...(row.events || []).map(event => `${formatStatusLabel(event.action)} by ${event.actor.loginLabel} on ${readableDay(event.occurredAt) || day(event.occurredAt)}${event.reason && event.reason !== row.reason ? ` (${event.reason})` : ''}`)
              ].filter(Boolean).join(' · ')} fallback="Initial assignment" />
            </td>
          </tr>})}</tbody>
      </table></div>
    </div>}
  </section>
}
