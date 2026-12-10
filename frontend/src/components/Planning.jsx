import React, { useEffect, useState } from 'react'
import { baselineScheduleChanges, call, day, planChangeSummary, readableDay, validateNewTask, validateWorkingPlan } from '../api.js'
import { ActionForm, ExpandableText, FieldError, Icon, SkeletonLines, Spinner, StatusBanner } from './UiPrimitives.jsx'

export function Planning({ workflow, tasks = [], busy, mutate, openWorkforce, openBaseline, token }) {
  const { task, baselines, allocations, planHistory = [] } = workflow
  const [skills, setSkills] = useState([])
  const [skillsLoaded, setSkillsLoaded] = useState(false)
  const [skillsError, setSkillsError] = useState('')
  const [skillsRetry, setSkillsRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setSkillsError('')
    call(`/projects/${encodeURIComponent(task.project.sharedId || task.project.id)}/skills`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setSkills(result.skills); setSkillsLoaded(true) } })
      .catch(err => { if (!controller.signal.aborted) setSkillsError(err.message) })
    return () => controller.abort()
  }, [task.project.sharedId, task.project.id, token, skillsRetry])

  const taskPath = `/tasks/${encodeURIComponent(task.sharedId ?? task.id)}`
  const [comparisonId, setComparisonId] = useState(String(baselines[0]?.id || ''))
  const [proposedStart, setProposedStart] = useState(day(task.startDate))
  const [proposedFinish, setProposedFinish] = useState(day(task.finishDate))
  const [selectedPredecessors, setSelectedPredecessors] = useState(() => task.predecessors.map(({ predecessor }) => predecessor.sharedId || predecessor.taskCode || String(predecessor.id)))

  useEffect(() => {
    setProposedStart(day(task.startDate))
    setProposedFinish(day(task.finishDate))
  }, [task.id, task.startDate, task.finishDate])

  useEffect(() => {
    if (baselines.length && !baselines.some(row => String(row.id) === comparisonId)) {
      setComparisonId(String(baselines[0].id))
    }
  }, [baselines, comparisonId])

  const selectedBaseline = baselines.find(row => String(row.id) === comparisonId) || baselines[0]
  const affectedAllocations = allocations.filter(row => day(row.workDate) < proposedStart || day(row.workDate) > proposedFinish)
  const taskLabel = id => {
    const match = tasks.find(row => String(row.sharedId || row.taskCode || row.id) === String(id))
    return match ? `${id} · ${match.title}` : String(id)
  }
  const predecessorOptions = tasks.filter(row => row.status === 'WORKING' && String(row.sharedId || row.taskCode || row.id) !== String(task.sharedId || task.taskCode || task.id))
  const savedPredecessors = task.predecessors.map(({ predecessor }) => predecessor.sharedId || predecessor.taskCode || String(predecessor.id))
  const changesFrom = baseline => {
    if (!baseline?.taskSnapshot) return null
    const approved = baseline.taskSnapshot
    return [
      ['Title', approved.title, task.title],
      ['Start date', readableDay(approved.startDate), readableDay(task.startDate)],
      ['Finish date', readableDay(approved.finishDate), readableDay(task.finishDate)],
      ['Type', approved.isMilestone ? 'Milestone' : 'Work activity', task.isMilestone ? 'Milestone' : 'Work activity'],
      ['Starts after', (baseline.predecessorIds || []).slice().sort().map(taskLabel).join(', ') || 'None', savedPredecessors.slice().sort().map(taskLabel).join(', ') || 'None']
    ].filter(([, before, after]) => before !== after)
  }
  const latestChanges = changesFrom(baselines[0])
  const selectedChanges = changesFrom(selectedBaseline)

  return <section>
    <div className="section-head-row">
      <div>
        <h3>Edit activity</h3>
        <p className="explanation">Changes you save here are drafts. They do not affect booked workers or reports until you approve the schedule.</p>
      </div>
    </div>

    {task.status !== 'WORKING' && <p>This activity has been removed from the schedule. It still appears in earlier approved versions.</p>}

    {baselines.length > 0 && <div className={`plan-version-status${latestChanges === null || latestChanges.length ? ' has-changes' : ''}`}>
      <strong>Approved schedule: Version {baselines[0].versionNo}</strong>
      <span>{latestChanges === null ? `New activity: it is not in Version ${baselines[0].versionNo} yet. Approve the schedule to add it as Version ${baselines[0].versionNo + 1}.`
        : latestChanges.length ? `You have unapproved changes to this activity. Approve the schedule to save them as Version ${baselines[0].versionNo + 1}.`
          : `No changes since Version ${baselines[0].versionNo}.`}</span>
      {task.status === 'WORKING' && (latestChanges === null || latestChanges.length > 0) && openBaseline &&
        <button type="button" onClick={openBaseline}>Approve schedule now</button>}
    </div>}
    {!baselines.length && <div className="plan-version-status has-changes">
      <strong>Draft only: no approved schedule yet</strong>
      <span>You cannot book workers or record site reports until you approve the schedule.</span>
      {openBaseline && <button type="button" onClick={openBaseline}>Approve schedule now</button>}
    </div>}

    {baselines.length > 0 && (baselines.length > 1 || latestChanges === null || latestChanges.length > 0) && <details className="plan-comparison">
      <summary>See what changed since an approved version ({baselines.length})</summary>
      <label>Approved version<select value={selectedBaseline?.id || ''} onChange={event => setComparisonId(event.target.value)}>
        {baselines.map(row => <option key={row.id} value={row.id}>Version {row.versionNo} · {readableDay(row.approvedAt)}</option>)}
      </select></label>
      {selectedChanges === null ? <p>This activity was not included in Version {selectedBaseline.versionNo}.</p>
        : selectedChanges.length ? <div className="plan-differences">{selectedChanges.map(([field, before, after]) =>
          <div key={field}><strong>{field}</strong><span>Approved: {before}</span><span>Draft: {after}</span></div>)}</div>
          : <p>No changes since Version {selectedBaseline.versionNo}.</p>}
      {selectedBaseline?.reason && <p>Approval note: <ExpandableText text={selectedBaseline.reason} /></p>}
    </details>}

    {allocations.length > 0 && <div className="allocation-impact">
      <h4>Workers booked on this activity ({allocations.length})</h4>
      <p className="explanation">The activity dates must still cover every booked day below.</p>
      <ul>{allocations.map(row => <li key={row.id}>{row.worker.label} · {readableDay(row.workDate)} · {row.allocatedHours} hours</li>)}</ul>
      {affectedAllocations.length > 0 && <StatusBanner kind="info"
        message={`These dates leave out ${affectedAllocations.length} booked ${affectedAllocations.length === 1 ? 'day' : 'days'}. Widen the dates, or change those bookings first.`}
        actionLabel="Open workforce" onAction={openWorkforce} />}
    </div>}

    {task.status === 'WORKING' ? <>
      {skillsError && <StatusBanner kind="error" message={`Could not load the list of trades: ${skillsError}`} actionLabel="Retry" onAction={() => setSkillsRetry(n => n + 1)} />}
      <ActionForm button="Save draft changes" icon="check" busy={busy} validate={values => validateWorkingPlan(values, task.sharedId ?? task.id)} onConflict={openWorkforce}
        onSave={async values => {
          await mutate(taskPath, 'PATCH', {
            title: values.get('title').trim(),
            startDate: values.get('startDate'),
            reason: values.get('planReason')?.trim(),
            finishDate: values.get('finishDate'),
            isMilestone: values.has('isMilestone'),
            predecessorIds: values.get('predecessors').split(',').map(id => id.trim()).filter(Boolean),
            ...(skillsLoaded ? { skillIds: values.getAll('skillIds').map(Number) } : {})
          })
          return 'Saved as a draft. Select “Approve schedule now” above when you are ready to make it official.'
        }}>
        {errors => <>
          <label>Activity title<input name="title" defaultValue={task.title} required aria-invalid={!!errors.title} aria-describedby={errors.title ? 'plan-title-error' : undefined} /></label>
          <FieldError id="plan-title-error" message={errors.title} />
          <div className="plan-date-grid">
            <div><label>Start date<input name="startDate" type="date" defaultValue={day(task.startDate)} onClick={e => e.currentTarget.showPicker?.()} onChange={event => setProposedStart(event.target.value)} required aria-invalid={!!errors.startDate} aria-describedby={errors.startDate ? 'plan-start-error' : undefined} /></label>{readableDay(proposedStart) && <small className="date-reading">{readableDay(proposedStart)}</small>}<FieldError id="plan-start-error" message={errors.startDate} /></div>
            <div><label>Finish date<input name="finishDate" type="date" min={proposedStart || undefined} defaultValue={day(task.finishDate)} onClick={e => e.currentTarget.showPicker?.()} onChange={event => setProposedFinish(event.target.value)} required aria-invalid={!!errors.finishDate} aria-describedby={errors.finishDate ? 'plan-finish-error' : undefined} /></label>{readableDay(proposedFinish) && <small className="date-reading">{readableDay(proposedFinish)}</small>}<FieldError id="plan-finish-error" message={errors.finishDate} /></div>
          </div>
          <label className="checkbox-option"><input name="isMilestone" type="checkbox" defaultChecked={task.isMilestone} /> <span>Milestone <span className="field-hint">(a key date, not a job. No workers are booked on it)</span></span></label>
          <div className="predecessor-picker">
            <input type="hidden" name="predecessors" value={selectedPredecessors.join(',')} />
            <label>Starts after <span className="field-hint">(activities that must finish first)</span>
              <select value="" onChange={event => { if (event.target.value) setSelectedPredecessors(current => [...current, event.target.value]) }} aria-invalid={!!errors.predecessors} aria-describedby={errors.predecessors ? 'plan-predecessors-error' : undefined}>
                <option value="">Add an activity that must finish first</option>
                {predecessorOptions.filter(row => !selectedPredecessors.includes(String(row.sharedId || row.taskCode || row.id))).map(row =>
                  <option key={row.id} value={row.sharedId || row.taskCode || String(row.id)}>{row.sharedId || row.taskCode} · {row.title}</option>)}
              </select>
            </label>
            {selectedPredecessors.length > 0 && <ul className="predecessor-selected">{selectedPredecessors.map(id =>
              <li key={id}>{taskLabel(id)} <button type="button" onClick={() => setSelectedPredecessors(current => current.filter(value => value !== id))} aria-label={`Remove ${taskLabel(id)}`}>Remove</button></li>)}</ul>}
            <FieldError id="plan-predecessors-error" message={errors.predecessors} />
          </div>
          <fieldset className="skills-fieldset"><legend>Trades needed</legend>
            {!skillsLoaded && !skillsError ? <SkeletonLines count={2} label="Loading trades" />
              : skills.length ? <div className="checkbox-grid">
                {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} defaultChecked={task.skills.some(row => row.skillId === skill.id)} /> <span>{skill.name}</span></label>)}
              </div> : <p className="explanation">No trades have been added yet. An administrator can add them in Setup.</p>}
          </fieldset>
          <label>Why are you changing this? <span className="field-hint">(optional)</span><input name="planReason" placeholder="e.g. Start moved a day after utility clearance" /></label>
        </>}
      </ActionForm>

      {planHistory.length > 0 && <details className="action-panel"><summary>Change history for this activity ({planHistory.length})</summary>
        <ul>{planHistory.map((event, index) => <li key={index}>
          {new Date(event.occurredAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · {event.actor.loginLabel}
          {event.reason ? ` · ${event.reason}` : ''} · {planChangeSummary(event.fromState, event.toState)}
        </li>)}</ul>
      </details>}

      <details className="action-panel"><summary>Remove this activity from the schedule</summary>
        <ActionForm button="Remove from schedule" icon="x" busy={busy}
          confirm={<>
            <p><strong>Remove {task.sharedId ?? task.taskCode} from the schedule?</strong></p>
            <p>{allocations.length > 0 ? `${allocations.length} worker ${allocations.length === 1 ? 'booking stays' : 'bookings stay'} in place, but no new work can be booked on it. ` : ''}It will not be in the next approved version. You can add it back later.</p>
          </>}
          onSave={async values => {
            await mutate(`${taskPath}/inactivate`, 'POST', { reason: values.get('reason').trim() })
            return 'Removed from the schedule. Its history is kept.'
          }}>
          <label>Why are you removing it? <span className="field-hint">(activities that start after this one must be changed or removed first)</span><input name="reason" placeholder="e.g. Work no longer needed" required /></label>
        </ActionForm>
      </details>
    </> : <details className="action-panel" open><summary>Add this activity back to the schedule</summary>
      <ActionForm button="Add back to schedule" icon="refresh" busy={busy} onSave={async values => {
        await mutate(`${taskPath}/reactivate`, 'POST', { reason: values.get('reason').trim() })
        return 'Added back to the draft schedule. Approve the schedule to make it official.'
      }}>
        <label>Why are you adding it back?<input name="reason" placeholder="e.g. Scope reinstated" required /></label>
      </ActionForm>
    </details>}
  </section>
}

function suggestNextTaskCode(projectId, tasks = []) {
  const projectMatch = String(projectId || '').match(/^P0*(\d+)$/i)
  const prefixNum = projectMatch ? Number(projectMatch[1]) * 100 : 100
  const highestInProject = tasks.reduce((max, row) => {
    const code = String(row.sharedId || row.taskCode || '')
    const match = code.match(/^T(\d{3,})$/i)
    return match ? Math.max(max, Number(match[1])) : max
  }, prefixNum)
  return `T${String(highestInProject + 1).padStart(3, '0')}`
}

function nextValidStartAfter(predecessorTasks = []) {
  let latestMs = 0
  for (const pred of predecessorTasks) {
    const fin = day(pred.finishDate)
    if (!fin) continue
    const ms = Date.parse(`${fin}T00:00:00Z`) + (pred.isMilestone ? 0 : 86400000)
    if (ms > latestMs) latestMs = ms
  }
  return latestMs ? new Date(latestMs).toISOString().slice(0, 10) : ''
}

export function ProjectTaskCreation({ projectId, tasks = [], token, onCreated, onCancel }) {
  const [skills, setSkills] = useState([])
  const [skillsError, setSkillsError] = useState('')
  const [taskCode, setTaskCode] = useState(() => suggestNextTaskCode(projectId, tasks))
  const [startDate, setStartDate] = useState('')
  const [finishDate, setFinishDate] = useState('')
  const [isMilestone, setIsMilestone] = useState(false)
  const [selectedPredecessors, setSelectedPredecessors] = useState([])

  useEffect(() => {
    const controller = new AbortController()
    setSkillsError('')
    call(`/projects/${encodeURIComponent(projectId)}/skills`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setSkills(result.skills) })
      .catch(err => { if (!controller.signal.aborted) setSkillsError(err.message) })
    return () => controller.abort()
  }, [projectId, token])

  const activeTasks = tasks.filter(row => row.status === 'WORKING')
  const taskLabel = id => {
    const match = activeTasks.find(row => String(row.sharedId || row.taskCode || row.id) === String(id))
    return match ? `${id} · ${match.title} (finishes ${readableDay(match.finishDate)})` : String(id)
  }

  const addPredecessor = id => {
    if (!id || selectedPredecessors.includes(id)) return
    const nextList = [...selectedPredecessors, id]
    setSelectedPredecessors(nextList)
    const predObjs = activeTasks.filter(row => nextList.includes(String(row.sharedId || row.taskCode || row.id)))
    const earliest = nextValidStartAfter(predObjs)
    if (earliest && (!startDate || startDate < earliest)) {
      setStartDate(earliest)
      if (isMilestone || !finishDate || finishDate < earliest) setFinishDate(earliest)
    }
  }

  return <section className="add-activity-panel">
    <div className="add-activity-heading">
      <div>
        <h3>Add an activity</h3>
        <p className="explanation">New activities start as drafts. Approve the schedule afterwards to make them official.</p>
      </div>
      <button type="button" onClick={onCancel}>Cancel</button>
    </div>
    {skillsError && <StatusBanner kind="error" message={`Could not load the list of trades: ${skillsError}`} />}
    <ActionForm button="Create activity" icon="plus" validate={validateNewTask} onSave={async values => {
      const saved = await call(`/projects/${encodeURIComponent(projectId)}/tasks`, {
        token,
        method: 'POST',
        data: {
          taskCode: values.get('taskCode').trim().toUpperCase(),
          title: values.get('newTitle').trim(),
          startDate: values.get('newStartDate'),
          finishDate: isMilestone ? values.get('newStartDate') : values.get('newFinishDate'),
          isMilestone,
          predecessorIds: selectedPredecessors,
          skillIds: isMilestone ? [] : values.getAll('skillIds').map(Number)
        }
      })
      onCreated(saved.sharedId)
      return `Activity ${saved.sharedId} created.`
    }}>
      {errors => <>
        <div className="plan-date-grid">
          <div>
            <label>Activity ID <span className="field-hint">(suggested next ID)</span>
              <input name="taskCode" value={taskCode} onChange={e => setTaskCode(e.target.value.toUpperCase())} placeholder="T107" pattern="T[0-9]{3,}" required aria-invalid={!!errors.taskCode} aria-describedby={errors.taskCode ? 'new-code-error' : undefined} />
            </label>
            <FieldError id="new-code-error" message={errors.taskCode} />
          </div>
          <div>
            <label>Activity title<input name="newTitle" placeholder="e.g. Install acoustic ceiling grid" required aria-invalid={!!errors.newTitle} aria-describedby={errors.newTitle ? 'new-title-error' : undefined} /></label>
            <FieldError id="new-title-error" message={errors.newTitle} />
          </div>
        </div>
        <label className="checkbox-option">
          <input name="newMilestone" type="checkbox" checked={isMilestone} onChange={e => {
            const checked = e.target.checked
            setIsMilestone(checked)
            if (checked && startDate) setFinishDate(startDate)
          }} />
          <span>Milestone <span className="field-hint">(a key date, not a job. No workers are booked on it)</span></span>
        </label>
        <div className="predecessor-picker">
          <input type="hidden" name="newPredecessors" value={selectedPredecessors.join(',')} />
          <label>Starts after <span className="field-hint">(optional. We will suggest the earliest start date)</span>
            <select value="" onChange={event => addPredecessor(event.target.value)} aria-invalid={!!errors.newPredecessors} aria-describedby={errors.newPredecessors ? 'new-pred-error' : undefined}>
              <option value="">{activeTasks.length ? 'Nothing needs to finish first' : 'This is the first activity, so nothing can come before it'}</option>
              {activeTasks
                .filter(row => !selectedPredecessors.includes(String(row.sharedId || row.taskCode || row.id)) && String(row.sharedId || row.taskCode) !== taskCode.trim())
                .map(row => <option key={row.id} value={row.sharedId || row.taskCode || String(row.id)}>
                  {row.sharedId || row.taskCode} · {row.title} (finishes {day(row.finishDate)})
                </option>)}
            </select>
          </label>
          {selectedPredecessors.length > 0 && <ul className="predecessor-selected">{selectedPredecessors.map(id =>
            <li key={id}>{taskLabel(id)} <button type="button" onClick={() => setSelectedPredecessors(current => current.filter(value => value !== id))} aria-label={`Remove ${taskLabel(id)}`}>Remove</button></li>)}</ul>}
          <FieldError id="new-pred-error" message={errors.newPredecessors} />
        </div>
        <div className="plan-date-grid">
          <div>
            <label>{isMilestone ? 'Milestone date' : 'Start date'}
              <input name="newStartDate" type="date" value={startDate}
                onClick={e => e.currentTarget.showPicker?.()}
                onChange={e => {
                  const val = e.target.value
                  setStartDate(val)
                  if (isMilestone || (finishDate && val && finishDate < val)) setFinishDate(val)
                  else if (!finishDate && val) setFinishDate(val)
                }} required aria-invalid={!!errors.newStartDate} aria-describedby={errors.newStartDate ? 'new-start-error' : undefined} />
            </label>
            {readableDay(startDate) && <small className="date-reading">{readableDay(startDate)}</small>}
            <FieldError id="new-start-error" message={errors.newStartDate} />
          </div>
          <div>
            <label>Finish date
              <input name="newFinishDate" type="date" value={isMilestone ? startDate : finishDate}
                min={startDate || undefined}
                readOnly={isMilestone}
                onClick={e => { if (!isMilestone) e.currentTarget.showPicker?.() }}
                onChange={e => { if (!isMilestone) setFinishDate(e.target.value) }}
                required aria-invalid={!!errors.newFinishDate} aria-describedby={errors.newFinishDate ? 'new-finish-error' : undefined} />
            </label>
            {readableDay(isMilestone ? startDate : finishDate) && <small className="date-reading">{readableDay(isMilestone ? startDate : finishDate)}</small>}
            <FieldError id="new-finish-error" message={errors.newFinishDate} />
          </div>
        </div>
        {!isMilestone && <fieldset className="skills-fieldset"><legend>Trades needed</legend>
          {skills.length ? <div className="checkbox-grid">
            {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} /> <span>{skill.name}</span></label>)}
          </div> : <p className="explanation">No trades have been added yet. An administrator can add them in Setup.</p>}
        </fieldset>}
      </>}
    </ActionForm>
  </section>
}

export function ProjectBaselineApproval({ projectId, projectName, token, openOverview, openWorkforce, onApproved }) {
  const [baselines, setBaselines] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState(null)
  const [reviewBusy, setReviewBusy] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [approved, setApproved] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoaded(false)
    setReviewError('')
    setReviewBusy(true)
    Promise.all([
      call(`/projects/${encodeURIComponent(projectId)}/tasks`, { token, signal: controller.signal }),
      call(`/projects/${encodeURIComponent(projectId)}/baselines`, { token, signal: controller.signal })
    ])
      .then(([schedule, versions]) => {
        if (controller.signal.aborted) return
        const latest = versions.baselines[0]
        setBaselines(versions.baselines)
        const active = schedule.tasks.filter(row => row.status === 'WORKING')
        if (active.length) {
          const comparison = baselineScheduleChanges(active, latest)
          setPreview({
            tasks: active,
            versionNo: (latest?.versionNo || 0) + 1,
            previousVersion: latest?.versionNo,
            hasChanges: comparison.hasChanges,
            changes: comparison.items
          })
        } else {
          setPreview(null)
        }
        setLoaded(true)
      })
      .catch(error => {
        if (!controller.signal.aborted) {
          setReviewError(error.message)
          setLoaded(true)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewBusy(false)
      })
    return () => controller.abort()
  }, [projectId, token, reloadTick])

  return <section>
    <p className="eyebrow">Step 2 · Approve</p>
    <h2>Approve project schedule</h2>
    <p className="explanation">Approving saves the current draft of <strong>{projectName}</strong> as the next numbered version. You cannot edit an approved version, but you can approve a newer one later. Booking workers, site reports and progress reports all use the latest approved version.</p>

    {!loaded ? <SkeletonLines count={3} label="Loading draft and approved schedule comparison" />
      : <div className={`plan-version-status${!baselines.length || preview?.hasChanges ? ' has-changes' : ''}`}>
          <strong>{baselines.length ? `Current approved schedule: Version ${baselines[0].versionNo} (${readableDay(baselines[0].approvedAt)})` : 'No approved schedule yet'}</strong>
          <span>{!preview ? 'Add at least one active activity before approving a schedule.'
            : preview.hasChanges
              ? `Ready to approve as Version ${preview.versionNo}.`
              : `Nothing has changed since Version ${preview.previousVersion}, so there is nothing new to approve.`}</span>
        </div>}

    {reviewError && <StatusBanner kind="error" message={reviewError} actionLabel="Retry" onAction={() => setReloadTick(n => n + 1)} onDismiss={() => setReviewError('')} />}

        {preview && <div className="baseline-preview" aria-label="Schedule review">
      <h3>{preview.hasChanges ? `Ready to approve: Version ${preview.versionNo}` : `Current schedule: Version ${preview.previousVersion}`}</h3>
      {preview.previousVersion && (preview.hasChanges ? <div className="change-summary">
        <strong>Changes since Version {preview.previousVersion}:</strong>
        <ul>{preview.changes.map(item => <li key={item}>{item}</li>)}</ul>
      </div> : <StatusBanner kind="info" message={`All ${preview.tasks.length} activities already match Version ${preview.previousVersion}. Edit an activity in Planning first if you need a new version.`} />)}

      <div className="report-table-wrap"><table>
        <thead><tr><th scope="col" className="sticky-col">Activity</th><th scope="col">Start</th><th scope="col">Finish</th><th scope="col">Starts after</th></tr></thead>
        <tbody>{preview.tasks.map(row => <tr key={row.id}>
          <th scope="row" className="sticky-col">{row.sharedId || row.taskCode} · <ExpandableText text={row.title} limit={70} /></th>
          <td className="nowrap">{readableDay(row.startDate)}</td>
          <td className="nowrap">{readableDay(row.finishDate)}</td>
          <td><ExpandableText text={row.predecessorIds.join(', ')} fallback="None" /></td>
        </tr>)}</tbody>
      </table></div>

      {preview.hasChanges && <>
        <label>Note about this version <span className="field-hint">{preview.previousVersion ? '(required: say what changed)' : '(optional for Version 1)'}</span>
          <input value={reason} required={Boolean(preview.previousVersion)} placeholder={preview.previousVersion ? 'e.g. Extended drainage window by two days' : 'e.g. Initial agreed project programme'}
            onChange={event => {
              setReason(event.target.value)
              setReviewError('')
            }} />
        </label>
        <ActionForm button={`Approve Version ${preview.versionNo}`} icon="check"
          confirm={<>
            <p><strong>Approve Version {preview.versionNo}?</strong></p>
            <p>This cannot be undone. Workers are booked against these dates and site officers report against them. You can approve a newer version later.</p>
          </>}
          confirmLabel={`Yes, approve Version ${preview.versionNo}`}
          onSave={async () => {
          if (preview.previousVersion && !reason.trim()) throw new Error('Write a short note saying what changed in this version.')
          const saved = await call(`/projects/${encodeURIComponent(projectId)}/baselines`, {
            token, method: 'POST', data: { reason: reason.trim() || undefined }
          })
          setPreview(null)
          setReason('')
          setBaselines(current => [{ id: saved.id, versionNo: saved.versionNo, approvedAt: saved.approvedAt }, ...current])
          setApproved(saved)
          onApproved()
          return `Version ${saved.versionNo} is approved. It is now used for booking workers and reporting.`
        }} />
      </>}
    </div>}

    {reviewBusy && !loaded && <div className="inline-loading"><Spinner /><span>Checking schedule...</span></div>}

    {approved && <div className="approval-result" role="status">
      <strong>Version {approved.versionNo} is approved</strong>
      <span>{new Date(approved.approvedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · {approved.tasks.length} activities. Site officers can now report on them.</span>
      <button type="button" onClick={openWorkforce}><Icon name="arrowRight" />Next: Book workers</button>
      <button type="button" onClick={openOverview}>Open project overview</button>
    </div>}
  </section>
}
