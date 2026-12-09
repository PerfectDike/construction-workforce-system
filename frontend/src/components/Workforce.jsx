import React, { Fragment, useEffect, useRef, useState } from 'react'
import { call, day, formatStatusLabel, readableDay, validDay } from '../api.js'
import { ActionForm, ExpandableText, Icon, SkeletonLines, Spinner, StatusBadge, StatusBanner, TableDetailToggle } from './UiPrimitives.jsx'

export function Workforce({ workflow, busy, mutate, token, openBaseline, openSite }) {
  const [newWorkerId, setNewWorkerId] = useState('')
  const [newWorkDate, setNewWorkDate] = useState('')
  const [newHours, setNewHours] = useState('')
  const [options, setOptions] = useState(null)
  const [optionsLoading, setOptionsLoading] = useState(false)
  const [optionsError, setOptionsError] = useState('')
  const [optionsRetry, setOptionsRetry] = useState(0)
  const [editingAllocationId, setEditingAllocationId] = useState(null)

  const [availWorkerId, setAvailWorkerId] = useState('')
  const [availDate, setAvailDate] = useState('')
  const availabilityRef = useRef(null)

  const { task, workers, allocations, baselines, allocationHistory = [] } = workflow
  const selectedOption = options?.workers.find(row => row.workerId === newWorkerId)
  const eligibleOptions = options?.workers.filter(row => row.eligible) || []
  const ineligibleOptions = options?.workers.filter(row => !row.eligible) || []
  const exceedsCapacity = selectedOption?.remainingHours != null && Number(newHours) > selectedOption.remainingHours
  const approvedActivity = baselines[0]?.taskSnapshot
  const canAllocateToTask = Boolean(approvedActivity && !approvedActivity.isMilestone && task.status === 'WORKING')
  const needsAvailability = ineligibleOptions.some(row => row.flags.includes('AVAILABILITY_UNKNOWN'))
  const allocationGuidance = !newWorkDate ? 'Choose a date first.'
    : optionsLoading ? 'Checking workers for this date.'
      : !options ? ''
        : !selectedOption ? 'Choose an eligible worker.'
          : !newHours ? 'Enter the hours to assign.'
            : exceedsCapacity ? 'Reduce the hours to the remaining amount shown above.' : ''
  const showAvailability = () => {
    if (availabilityRef.current) {
      availabilityRef.current.open = true
      availabilityRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const optionMessages = {
    OUTSIDE_APPROVED_DATES: 'Date is outside approved schedule',
    SKILL_MISMATCH: 'Required skill missing',
    AVAILABILITY_UNKNOWN: 'Availability not declared',
    OVER_CAPACITY: 'Existing allocations exceed hours',
    FULLY_ALLOCATED: 'No hours remain on date'
  }

  // Explain eligibility before submission; the API rechecks all allocation rules when saving.
  useEffect(() => {
    if (!availWorkerId && workers.length) setAvailWorkerId(workers[0].sharedId)
  }, [workers, availWorkerId])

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
      .then(result => { if (!controller.signal.aborted) { setOptions(result); setOptionsError('') } })
      .catch(error => { if (!controller.signal.aborted) setOptionsError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setOptionsLoading(false) })
    return () => controller.abort()
  }, [newWorkDate, task.id, task.sharedId, workflow.permissions.allocate, token, optionsRetry])

  return <section>
    <h3>Assigned workers ({allocations.length})</h3>
    {allocations.length ? <div className="report-table-wrap"><table className="stack-mobile">
      <thead><tr><th scope="col">ID</th><th scope="col">Worker</th><th scope="col">Work date</th><th scope="col">Hours</th>{workflow.permissions.allocate && <th scope="col">Actions</th>}</tr></thead>
      <tbody>{allocations.map(row => {
        const editorId = `allocation-editor-${row.id}`
        const editorOpen = editingAllocationId === row.id
        return <Fragment key={row.id}><tr>
        <th scope="row" className="nowrap">Allocation #{row.id}</th>
        <td data-label="Worker">{row.worker.label} ({row.worker.sharedId})</td>
        <td data-label="Work date" className="nowrap">{day(row.workDate)}</td>
        <td data-label="Hours" className="nowrap">{row.allocatedHours} h</td>
        {workflow.permissions.allocate && <td data-label="Actions"><TableDetailToggle open={editorOpen} controls={editorId} onClick={() => setEditingAllocationId(editorOpen ? null : row.id)}>Edit or cancel</TableDetailToggle></td>}
      </tr>
      {workflow.permissions.allocate && editorOpen && <tr className="table-detail-row"><td colSpan="5"><div className="table-detail-panel" id={editorId}>
          <div className="table-detail-heading"><strong>Edit allocation #{row.id}</strong><span className="explanation">Change the assignment or cancel it with a reason</span></div>
          <div className="table-detail-form-grid">
            <ActionForm button="Save change" icon="check" busy={busy}
              onErrorAction={error => error.code === 'ALLOCATION_HAS_UPDATES' && openSite ? { label: 'Review site update', action: openSite } : null}
              onSave={async values => {
              await mutate(`/allocations/${row.id}`, 'PATCH', {
                workerId: values.get('workerId'), workDate: values.get('workDate'),
                hours: Number(values.get('hours')), reason: values.get('reason').trim()
              })
              return 'Allocation change saved.'
            }}>
              <label>Worker<select name="workerId" defaultValue={row.worker.sharedId} required>
                {workers.map(worker => <option key={worker.sharedId} value={worker.sharedId}>{worker.label} ({worker.sharedId})</option>)}
              </select></label>
              <label>Work date<input name="workDate" type="date" defaultValue={day(row.workDate)} required /></label>
              <label>Hours<input name="hours" type="number" min="0.01" step="0.01" defaultValue={row.allocatedHours} required /></label>
              <label>Reason for allocation change<input name="reason" required /></label>
            </ActionForm>
            <ActionForm button="Cancel allocation" icon="x" busy={busy}
              onErrorAction={error => error.code === 'ALLOCATION_HAS_UPDATES' && openSite ? { label: 'Review site update', action: openSite } : null}
              onSave={async values => {
              await mutate(`/allocations/${row.id}/cancel`, 'POST', { reason: values.get('reason').trim() })
              return 'Allocation cancelled.'
            }}>
              <label>Cancellation reason<input name="reason" required /></label>
            </ActionForm>
          </div>
      </div></td></tr>}
      </Fragment>})}</tbody>
    </table></div> : <p className="empty-state">No workers assigned to this activity yet.</p>}

    {workflow.permissions.allocate && allocationHistory.length > 0 && <details className="action-panel">
      <summary>Allocation history ({allocationHistory.length})</summary>
      <div className="report-table-wrap"><table className="stack-mobile">
        <thead><tr><th scope="col">ID</th><th scope="col">Worker</th><th scope="col">Date &amp; hours</th><th scope="col">Status</th><th scope="col">Audit detail</th></tr></thead>
        <tbody>{allocationHistory.map(row => <tr key={row.id}>
          <th scope="row" className="nowrap">Allocation #{row.id}</th>
          <td data-label="Worker">{row.worker.label} ({row.worker.sharedId})</td>
          <td data-label="Date & hours" className="nowrap">{day(row.workDate)} · {row.allocatedHours} h</td>
          <td data-label="Status"><StatusBadge tone={row.status === 'APPROVED' ? 'ok' : row.status === 'CANCELLED' ? 'danger' : 'muted'}>{formatStatusLabel(row.status)}</StatusBadge></td>
          <td data-label="Audit detail">
            <ExpandableText text={[
              row.replacesId ? `Replaces #${row.replacesId}` : '',
              row.reason ? `Reason: ${row.reason}` : '',
              ...(row.events || []).map(event => `${event.action} by ${event.actor.loginLabel}${event.reason ? ` (${event.reason})` : ''}`)
            ].filter(Boolean).join(' · ')} fallback="Initial approval" />
          </td>
        </tr>)}</tbody>
      </table></div>
    </details>}

    {workflow.permissions.allocate && baselines.length > 0 && !approvedActivity && <div className="next-step">
      <strong>This activity is not in the approved schedule</strong>
      <p>Approve a new schedule version containing this activity before assigning workers.</p>
      {openBaseline && <button type="button" onClick={openBaseline}>Review schedule for approval</button>}
    </div>}
    {workflow.permissions.allocate && approvedActivity?.isMilestone && <div className="next-step">
      <strong>This activity is a milestone</strong><p>Milestones have no worker hours to assign.</p>
    </div>}
    {workflow.permissions.allocate && task.status !== 'WORKING' && <div className="next-step">
      <strong>This activity is inactive</strong><p>Reactivate it in Planning before assigning workers.</p>
    </div>}
    {workflow.permissions.allocate && canAllocateToTask && !workers.length && <div className="next-step">
      <strong>No workers available to select</strong><p>Add workers to the system before assigning them to this activity.</p>
    </div>}
    {workflow.permissions.allocate && canAllocateToTask && workers.length > 0 && <div className="allocation-form">
      <h4>Assign a worker</h4>
      <p><strong>Required skills:</strong> {task.skillNames?.join(', ') || 'None'} · <strong>Approved dates:</strong> {readableDay(approvedActivity.startDate)} to {readableDay(approvedActivity.finishDate)}.</p>

      <ActionForm button="Assign worker" icon="userPlus" busy={busy}
        submitDisabled={!selectedOption?.eligible || exceedsCapacity || !Number(newHours) || Number(newHours) <= 0}
        onSave={async () => {
          await mutate('/allocations', 'POST', {
            workerId: newWorkerId,
            taskId: task.sharedId ?? task.id,
            workDate: newWorkDate,
            hours: Number(newHours)
          })
          setNewWorkerId('')
          setNewWorkDate('')
          setNewHours('')
          setOptions(null)
          return 'Worker assigned.'
        }}>
        <label>Work date<input name="workDate" type="date" value={newWorkDate}
          min={day(approvedActivity.startDate)}
          max={day(approvedActivity.finishDate)}
          onChange={event => {
            const nextDate = event.target.value
            if (nextDate !== newWorkDate) {
              setNewWorkDate(nextDate)
              setNewWorkerId('')
              setNewHours('')
              setOptions(null)
              setOptionsError('')
            }
          }} required /></label>
        {newWorkDate && <div className="allocation-check">
          <div aria-live="polite" className="explanation">
            {optionsLoading && !optionsError && <div className="inline-loading"><Spinner /><span>Checking worker skills and availability for {readableDay(newWorkDate)}...</span></div>}
            {!optionsLoading && options && <span>Eligibility checked for {readableDay(newWorkDate)}: {options.workers.filter(w => w.eligible).length} eligible worker(s).</span>}
          </div>
          {optionsLoading && !optionsError && <SkeletonLines count={2} label="Checking worker availability" />}
          {optionsError && <StatusBanner kind="error" message={optionsError} actionLabel="Retry" onAction={() => setOptionsRetry(n => n + 1)} />}
          {options && !optionsLoading && eligibleOptions.length > 0 && <div className="report-table-wrap"><table className="stack-mobile">
            <thead><tr><th scope="col">Eligible worker</th><th scope="col">Available</th><th scope="col">Already allocated</th><th scope="col">Remaining</th><th scope="col">Select</th></tr></thead>
            <tbody>{eligibleOptions.map(row => {
              const isSelected = newWorkerId === row.workerId
              return <tr key={row.workerId} className={isSelected ? 'row-selected' : undefined}>
                <th scope="row">{row.label} ({row.workerId})</th>
                <td data-label="Available" className="nowrap">{row.availableHours == null ? 'Not declared' : `${row.availableHours} h`}</td>
                <td data-label="Allocated" className="nowrap">{row.committedHours} h</td>
                <td data-label="Remaining" className="nowrap">{row.remainingHours == null ? '0 h' : `${row.remainingHours} h`}</td>
                <td data-label="Select">
                  <button type="button" aria-pressed={isSelected} onClick={() => setNewWorkerId(row.workerId)}>
                    {isSelected && <Icon name="check" />}{isSelected ? 'Selected' : 'Choose'}
                  </button>
                </td>
              </tr>
            })}</tbody>
          </table></div>}
          {options && !optionsLoading && !eligibleOptions.length && <StatusBanner kind="info" message="No worker can be assigned on this date. See each reason below, or choose another date." />}
          {ineligibleOptions.length > 0 && (eligibleOptions.length > 0 ? <details className="eligibility-exclusions">
            <summary>Why {ineligibleOptions.length} other worker{ineligibleOptions.length === 1 ? '' : 's'} cannot be selected</summary>
            <ul>{ineligibleOptions.map(row => <li key={row.workerId}><strong>{row.label} ({row.workerId}):</strong> {row.flags.map(flag => optionMessages[flag] || flag).join('; ')}</li>)}</ul>
          </details> : <div className="eligibility-exclusions"><strong>Why workers are unavailable</strong>
            <ul>{ineligibleOptions.map(row => <li key={row.workerId}><strong>{row.label} ({row.workerId}):</strong> {row.flags.map(flag => optionMessages[flag] || flag).join('; ')}</li>)}</ul>
            {needsAvailability && <button type="button" onClick={showAvailability}>Set worker availability</button>}
          </div>)}
        </div>}
        {selectedOption && <label>Hours to assign<input name="hours" type="number" min="0.01" step="0.01" value={newHours}
          aria-invalid={exceedsCapacity || undefined} aria-describedby="allocation-hours-guidance"
          onChange={event => setNewHours(event.target.value)} required />
          <span id="allocation-hours-guidance" className={exceedsCapacity ? 'field-error' : 'field-hint'}>
            {exceedsCapacity
              ? `Enter no more than ${selectedOption.remainingHours} hours. ${newHours} hours exceeds the remaining capacity.`
              : `${selectedOption.label} has ${selectedOption.remainingHours} hours remaining on ${readableDay(newWorkDate)}.`}
          </span>
        </label>}
        {allocationGuidance && <p className="form-guidance" role="status">{allocationGuidance}</p>}
      </ActionForm>
    </div>}

    {workflow.permissions.allocate && !baselines.length && <div className="next-step">
      <strong>Approve the schedule first</strong>
      <p>A project manager must approve a schedule containing this activity before assigning workers.</p>
      {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Review schedule for approval</button>}
    </div>}

    {workflow.permissions.allocate && <details ref={availabilityRef} className="action-panel">
      <summary>Update worker availability</summary>
      <p>Declare how many hours a worker can work on a date (capped by their daily capacity; undeclared dates cannot be allocated).</p>
      <ActionForm button="Save availability" icon="calendar" busy={busy} onSave={async values => {
        const result = await mutate(`/projects/${encodeURIComponent(task.project.sharedId ?? task.project.id)}/workers/${values.get('workerId')}/availability/${values.get('workDate')}`, 'PATCH', {
          availableHours: Number(values.get('availableHours')),
          reason: values.get('reason').trim()
        })
        setOptionsRetry(n => n + 1)
        return result.affected
          ? `${result.allocatedHours} assigned hours now exceed ${result.capacityHours} available hours on ${readableDay(result.workDate)}. Review ${result.impactedAllocations.map(row => `allocation #${row.allocationId} (${row.taskId})`).join(', ')}.`
          : 'Availability change saved. No allocation is over capacity.'
      }}>
        <label>Worker<select name="workerId" value={availWorkerId} onChange={event => setAvailWorkerId(event.target.value)} required>
          {workers.map(worker => <option key={worker.sharedId} value={worker.sharedId}>{worker.label} ({worker.sharedId})</option>)}
        </select></label>
        <label>Availability date<input name="workDate" type="date" value={availDate} onChange={event => setAvailDate(event.target.value)} required /></label>
        <label>Available hours <span className="field-hint">(0 to 24 hours)</span><input name="availableHours" type="number" min="0" max="24" step="0.01" required /></label>
        <label>Reason for change<input name="reason" required /></label>
      </ActionForm>
    </details>}
  </section>
}
