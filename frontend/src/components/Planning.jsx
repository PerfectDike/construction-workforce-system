import React, { useEffect, useState } from 'react'
import { baselineScheduleChanges, call, day, planChangeSummary, readableDay, validateNewTask, validateWorkingPlan } from '../api.js'
import { ActionForm, ExpandableText, FieldError, Icon, SkeletonLines, Spinner, StatusBadge, StatusBanner } from './UiPrimitives.jsx'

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
  // Compare the editable plan with its approved snapshot so unapproved changes stay visible.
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
      ['Activity type', approved.isMilestone ? 'Milestone' : 'Work activity', task.isMilestone ? 'Milestone' : 'Work activity'],
      ['Must follow', (baseline.predecessorIds || []).slice().sort().map(taskLabel).join(', ') || 'None', savedPredecessors.slice().sort().map(taskLabel).join(', ') || 'None']
    ].filter(([, before, after]) => before !== after)
  }
  const latestChanges = changesFrom(baselines[0])
  const selectedChanges = changesFrom(selectedBaseline)

  return <section>
    <h3>Working plan</h3>
    {task.status !== 'WORKING' && <p>This activity is inactive; approved schedules remain available.</p>}

    {baselines.length > 0 && <div className={`plan-version-status${latestChanges === null || latestChanges.length ? ' has-changes' : ''}`}>
      <strong>Latest approved schedule: version {baselines[0].versionNo}</strong>
      <span>{latestChanges === null ? `This activity is not approved yet. The next schedule would be version ${baselines[0].versionNo + 1}.`
        : latestChanges.length ? `Working changes are not approved yet. The next schedule would be version ${baselines[0].versionNo + 1}.`
          : `No newer version exists. The working schedule matches version ${baselines[0].versionNo}.`}</span>
      {task.status === 'WORKING' && (latestChanges === null || latestChanges.length > 0) && openBaseline &&
        <button type="button" onClick={openBaseline}>Review schedule for approval</button>}
    </div>}
    {!baselines.length && <div className="plan-version-status has-changes"><strong>No approved schedule yet</strong>
      {openBaseline && <button type="button" onClick={openBaseline}>Review schedule for approval</button>}
    </div>}

    {baselines.length > 0 && (baselines.length > 1 || latestChanges === null || latestChanges.length > 0) && <details className="plan-comparison">
      <summary>View approved versions and changes</summary>
      <label>Approved version<select value={selectedBaseline?.id || ''} onChange={event => setComparisonId(event.target.value)}>
        {baselines.map(row => <option key={row.id} value={row.id}>Version {row.versionNo} · {day(row.approvedAt)}</option>)}
      </select></label>
      {selectedChanges === null ? <p>This activity was not included in version {selectedBaseline.versionNo}.</p>
        : selectedChanges.length ? <div className="plan-differences">{selectedChanges.map(([field, before, after]) =>
          <div key={field}><strong>{field}</strong><span>Approved: {before}</span><span>Working: {after}</span></div>)}</div>
          : <p>The saved working plan matches version {selectedBaseline.versionNo}.</p>}
      {selectedBaseline?.reason && <p>Approval reason: <ExpandableText text={selectedBaseline.reason} /></p>}
    </details>}

    {allocations.length > 0 && <div className="allocation-impact">
      <h4>Saved worker assignments ({allocations.length})</h4>
      <p>Changing activity dates does not move worker assignments. Review their saved work dates before changing the plan.</p>
      <ul>{allocations.map(row => <li key={row.id}>Allocation #{row.id}: {row.worker.label} · {day(row.workDate)} · {row.allocatedHours} hours</li>)}</ul>
      {affectedAllocations.length > 0 && <StatusBanner kind="info"
        message={`The proposed dates exclude ${affectedAllocations.length} saved assignment(s).`}
        actionLabel="Open workforce" onAction={openWorkforce} />}
    </div>}

    {task.status === 'WORKING' ? <>
      {skillsError && <StatusBanner kind="error" message={`Could not load project skills: ${skillsError}`} actionLabel="Retry" onAction={() => setSkillsRetry(n => n + 1)} />}
      <ActionForm button="Save working plan" icon="check" busy={busy} validate={values => validateWorkingPlan(values, task.sharedId ?? task.id)} onConflict={openWorkforce}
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
          return 'Working plan saved. Approve the project schedule to create a new version.'
        }}>
        {errors => <>
          <label>Activity title<input name="title" defaultValue={task.title} required aria-invalid={!!errors.title} aria-describedby={errors.title ? 'plan-title-error' : undefined} /></label>
          <FieldError id="plan-title-error" message={errors.title} />
          <div className="plan-date-grid">
            <div><label>Start date<input name="startDate" type="date" defaultValue={day(task.startDate)} onChange={event => setProposedStart(event.target.value)} required aria-invalid={!!errors.startDate} aria-describedby={errors.startDate ? 'plan-start-error' : undefined} /></label>{readableDay(proposedStart) && <small className="date-reading">{readableDay(proposedStart)}</small>}<FieldError id="plan-start-error" message={errors.startDate} /></div>
            <div><label>Finish date<input name="finishDate" type="date" defaultValue={day(task.finishDate)} onChange={event => setProposedFinish(event.target.value)} required aria-invalid={!!errors.finishDate} aria-describedby={errors.finishDate ? 'plan-finish-error' : undefined} /></label>{readableDay(proposedFinish) && <small className="date-reading">{readableDay(proposedFinish)}</small>}<FieldError id="plan-finish-error" message={errors.finishDate} /></div>
          </div>
          <label className="checkbox-option"><input name="isMilestone" type="checkbox" defaultChecked={task.isMilestone} /> <span>Milestone <span className="field-hint">(single date, no hours)</span></span></label>
          <div className="predecessor-picker">
            <input type="hidden" name="predecessors" value={selectedPredecessors.join(',')} />
            <label>Must follow
              <select value="" onChange={event => { if (event.target.value) setSelectedPredecessors(current => [...current, event.target.value]) }} aria-invalid={!!errors.predecessors} aria-describedby={errors.predecessors ? 'plan-predecessors-error' : undefined}>
                <option value="">Choose an activity</option>
                {predecessorOptions.filter(row => !selectedPredecessors.includes(String(row.sharedId || row.taskCode || row.id))).map(row =>
                  <option key={row.id} value={row.sharedId || row.taskCode || String(row.id)}>{row.sharedId || row.taskCode} · {row.title}</option>)}
              </select>
            </label>
            {selectedPredecessors.length > 0 && <ul className="predecessor-selected">{selectedPredecessors.map(id =>
              <li key={id}>{taskLabel(id)} <button type="button" onClick={() => setSelectedPredecessors(current => current.filter(value => value !== id))} aria-label={`Remove ${taskLabel(id)}`}>Remove</button></li>)}</ul>}
            <FieldError id="plan-predecessors-error" message={errors.predecessors} />
          </div>
          <fieldset className="skills-fieldset"><legend>Required skills</legend>
            {!skillsLoaded && !skillsError ? <SkeletonLines count={2} label="Loading skills" />
              : skills.length ? <div className="checkbox-grid">
                {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} defaultChecked={task.skills.some(row => row.skillId === skill.id)} /> <span>{skill.name}</span></label>)}
              </div> : <p className="explanation">No skills configured yet.</p>}
          </fieldset>
          <label>Reason for this edit <span className="field-hint">(optional)</span><input name="planReason" /></label>
        </>}
      </ActionForm>

      {planHistory.length > 0 && <details className="action-panel"><summary>Working plan change history ({planHistory.length})</summary>
        <ul>{planHistory.map((event, index) => <li key={index}>
          {new Date(event.occurredAt).toLocaleString()} · {event.actor.loginLabel}
          {event.reason ? ` · ${event.reason}` : ''} · {planChangeSummary(event.fromState, event.toState)}
        </li>)}</ul>
      </details>}

      <details className="action-panel"><summary>Mark inactive</summary>
        <ActionForm button="Mark inactive" icon="x" busy={busy} onSave={async values => {
          await mutate(`${taskPath}/inactivate`, 'POST', { reason: values.get('reason').trim() })
          return 'Activity marked inactive; history preserved.'
        }}>
          <label>Reason for inactivation <span className="field-hint">(requires no active successors)</span><input name="reason" required /></label>
        </ActionForm>
      </details>
    </> : <details className="action-panel" open><summary>Reactivate activity</summary>
      <ActionForm button="Reactivate activity" icon="refresh" busy={busy} onSave={async values => {
        await mutate(`${taskPath}/reactivate`, 'POST', { reason: values.get('reason').trim() })
        return 'Activity restored to working status.'
      }}>
        <label>Reason for reactivation<input name="reason" required /></label>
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
    <div className="add-activity-heading"><h3>New activity</h3><button type="button" onClick={onCancel}>Cancel</button></div>
      {skillsError && <StatusBanner kind="error" message={`Could not load skills: ${skillsError}`} />}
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
          <label>Activity ID <span className="field-hint">(suggested next ID, editable)</span>
            <input name="taskCode" value={taskCode} onChange={e => setTaskCode(e.target.value.toUpperCase())} placeholder="T107" pattern="T[0-9]{3,}" required aria-invalid={!!errors.taskCode} aria-describedby={errors.taskCode ? 'new-code-error' : undefined} />
          </label>
          <FieldError id="new-code-error" message={errors.taskCode} />
          <label>Activity title<input name="newTitle" placeholder="e.g. Install acoustic ceiling grid" required aria-invalid={!!errors.newTitle} aria-describedby={errors.newTitle ? 'new-title-error' : undefined} /></label>
          <FieldError id="new-title-error" message={errors.newTitle} />
          <label className="checkbox-option">
            <input name="newMilestone" type="checkbox" checked={isMilestone} onChange={e => {
              const checked = e.target.checked
              setIsMilestone(checked)
              if (checked && startDate) setFinishDate(startDate)
            }} />
            <span>Milestone <span className="field-hint">(single date, no worker hours)</span></span>
          </label>
          <div className="predecessor-picker">
            <input type="hidden" name="newPredecessors" value={selectedPredecessors.join(',')} />
            <label>Must follow <span className="field-hint">(optional, auto-adjusts earliest start date)</span>
              <select value="" onChange={event => addPredecessor(event.target.value)} aria-invalid={!!errors.newPredecessors} aria-describedby={errors.newPredecessors ? 'new-pred-error' : undefined}>
                <option value="">{activeTasks.length ? 'Choose a predecessor activity' : 'No existing activities yet (first activity)'}</option>
                {activeTasks
                  .filter(row => !selectedPredecessors.includes(String(row.sharedId || row.taskCode || row.id)) && String(row.sharedId || row.taskCode) !== taskCode.trim())
                  .map(row => <option key={row.id} value={row.sharedId || row.taskCode || String(row.id)}>
                    {row.sharedId || row.taskCode} · {row.title} (finishes {day(row.finishDate)})
                  </option>)}
              </select>
            </label>
            {selectedPredecessors.length > 0 && <ul className="predecessor-selected">{selectedPredecessors.map(id =>
              <li key={id}>{taskLabel(id)} <button type="button" onClick={() => setSelectedPredecessors(current => current.filter(value => value !== id))}>Remove</button></li>)}</ul>}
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
          {!isMilestone && <fieldset className="skills-fieldset"><legend>Required skills</legend>
            {skills.length ? <div className="checkbox-grid">
              {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} /> <span>{skill.name}</span></label>)}
            </div> : <p className="explanation">No skills configured yet.</p>}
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
    call(`/projects/${encodeURIComponent(projectId)}/baselines`, { token, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setBaselines(result.baselines); setLoaded(true) } })
      .catch(error => { if (!controller.signal.aborted) { setReviewError(error.message); setLoaded(true) } })
    return () => controller.abort()
  }, [projectId, token, reloadTick])

  async function reviewBaseline() {
    setReviewError('')
    setApproved(null)
    setReviewBusy(true)
    try {
      const [schedule, versions] = await Promise.all([
        call(`/projects/${encodeURIComponent(projectId)}/tasks`, { token }),
        call(`/projects/${encodeURIComponent(projectId)}/baselines`, { token })
      ])
      const latest = versions.baselines[0]
      setBaselines(versions.baselines)
      const active = schedule.tasks.filter(row => row.status === 'WORKING')
      if (!active.length) { setReviewError('Add at least one working activity before approving a schedule.'); return }
      const comparison = baselineScheduleChanges(active, latest)
      setPreview({
        tasks: active, versionNo: (latest?.versionNo || 0) + 1,
        previousVersion: latest?.versionNo, reason: reason.trim(),
        hasChanges: comparison.hasChanges, changes: comparison.items
      })
    } catch (error) {
      setReviewError(error.message)
    } finally {
      setReviewBusy(false)
    }
  }

  return <section>
    <p className="eyebrow">Project-wide action</p>
    <h2>Approve project schedule</h2>
    <p>Review working activities for {projectName}. An approved schedule version is saved as a permanent record.</p>
    {!loaded ? <SkeletonLines count={2} label="Loading approved schedule status" />
      : <p>{baselines.length ? `Latest approved schedule: version ${baselines[0].versionNo} (${day(baselines[0].approvedAt)}).` : 'This project has no approved schedule yet.'}</p>}
    <label>Approval reason <span className="field-hint">{baselines.length ? '(required)' : '(optional)'}</span><input value={reason}
      onChange={event => {
        const nextReason = event.target.value
        setReason(nextReason)
        setPreview(current => current ? { ...current, reason: nextReason.trim() } : current)
        setReviewError('')
      }} /></label>
    <button type="button" disabled={reviewBusy || !loaded} aria-busy={reviewBusy} onClick={reviewBaseline}>
      {reviewBusy ? <Spinner /> : <Icon name="list" />}{reviewBusy ? 'Loading preview...' : 'Preview schedule'}
    </button>
    {reviewError && <StatusBanner kind="error" message={reviewError} actionLabel="Retry" onAction={() => setReloadTick(n => n + 1)} onDismiss={() => setReviewError('')} />}
    {preview && <div className="baseline-preview" aria-label="Baseline review">
      <h3>Review schedule version {preview.versionNo}</h3>
      <p>{preview.tasks.length} working activities will be saved. {preview.reason
        ? `Reason: ${preview.reason}`
        : preview.previousVersion ? 'Add a reason before approving this revision.' : 'First schedule approval.'}</p>
      {preview.previousVersion && (preview.hasChanges ? <div className="change-summary">
        <strong>Changes from approved version {preview.previousVersion}</strong>
        <ul>{preview.changes.map(item => <li key={item}>{item}</li>)}</ul>
      </div> : <StatusBanner kind="info" message={`The working schedule matches approved version ${preview.previousVersion}. Make a change before approving another version.`} />)}
      <p className="scroll-hint">Swipe across the table to inspect every column.</p>
      <div className="report-table-wrap"><table>
        <thead><tr><th scope="col" className="sticky-col">Activity</th><th scope="col">Start</th><th scope="col">Finish</th><th scope="col">Predecessors</th></tr></thead>
        <tbody>{preview.tasks.map(row => <tr key={row.id}>
          <th scope="row" className="sticky-col">{row.sharedId || row.taskCode} · <ExpandableText text={row.title} limit={70} /></th>
          <td className="nowrap">{day(row.startDate)}</td>
          <td className="nowrap">{day(row.finishDate)}</td>
          <td><ExpandableText text={row.predecessorIds.join(', ')} fallback="None" /></td>
        </tr>)}</tbody>
      </table></div>
      <p>The schedule is validated again when you approve it.</p>
      {preview.hasChanges && <ActionForm button={`Approve version ${preview.versionNo}`} icon="check" onSave={async () => {
        if (preview.previousVersion && !reason.trim()) throw new Error('Enter a reason for the schedule change before approval.')
        const saved = await call(`/projects/${encodeURIComponent(projectId)}/baselines`, {
          token, method: 'POST', data: { reason: reason.trim() || undefined }
        })
        setPreview(null)
        setReason('')
        setBaselines(current => [{ id: saved.id, versionNo: saved.versionNo, approvedAt: saved.approvedAt }, ...current])
        setApproved(saved)
        onApproved()
        return `Project baseline version ${saved.versionNo} approved.`
      }} />}
    </div>}
    {approved && <div className="approval-result" role="status">
      <strong>Version {approved.versionNo} approved</strong>
      <span>{new Date(approved.approvedAt).toLocaleString()} · {approved.tasks.length} activities</span>
      <button type="button" onClick={openWorkforce}>Assign workers</button>
      <button type="button" onClick={openOverview}>View project overview</button>
    </div>}
  </section>
}
