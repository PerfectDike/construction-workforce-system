import React, { Fragment, useEffect, useRef, useState } from 'react'
import { call, formatRoleLabel } from '../api.js'
import { ActionForm, ExpandableText, Icon, PaginationBar, StatusBadge, StatusBanner, TableDetailToggle, TableSkeleton, usePagination } from './UiPrimitives.jsx'

export function AdminSetup({ token, projects = [], selectedProjectId = '', syncTick = 0, onProjectCreated, onProjectsChanged, onOpenOverview }) {
  const [skills, setSkills] = useState([])
  const [workers, setWorkers] = useState([])
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tempCredential, setTempCredential] = useState(null)
  const [copiedNotice, setCopiedNotice] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [notice, setNotice] = useState(null)
  const [resetConfirmId, setResetConfirmId] = useState(null)
  const [membersError, setMembersError] = useState('')
  const passwordBannerRef = useRef(null)
  const [editingWorkerId, setEditingWorkerId] = useState('')
  const [activeTool, setActiveTool] = useState('project')
  const [createdProject, setCreatedProject] = useState(null)
  const [memberProjectId, setMemberProjectId] = useState(selectedProjectId || projects[0]?.sharedId || '')
  const [accountProjectId, setAccountProjectId] = useState(selectedProjectId || projects[0]?.sharedId || '')
  const [memberships, setMemberships] = useState([])
  const [membersLoading, setMembersLoading] = useState(false)

  const refresh = async (silent = false) => {
    if (!silent) setLoading(true)
    setError('')
    try {
      const [skillResult, workerResult, accountResult] = await Promise.all([
        call('/setup/skills', { token }),
        call('/setup/workers', { token }),
        call('/setup/accounts', { token })
      ])
      setSkills(skillResult.skills)
      setWorkers(workerResult.workers)
      setAccounts(accountResult.accounts)
    } catch (err) {
      if (!silent) setError(err.message)
    } finally {
      if (!silent) setLoading(false)
    }
  }

  useEffect(() => { refresh(false) }, [token])
  useEffect(() => { if (syncTick > 0) refresh(true) }, [syncTick])

  useEffect(() => {
    const fallbackProject = selectedProjectId || projects[0]?.sharedId || ''
    if (!memberProjectId && fallbackProject) setMemberProjectId(fallbackProject)
    if (!accountProjectId && fallbackProject) setAccountProjectId(fallbackProject)
  }, [projects, selectedProjectId, memberProjectId, accountProjectId])

  const loadMemberships = async targetId => {
    if (!targetId) { setMemberships([]); return }
    setMembersLoading(true)
    setMembersError('')
    try {
      const res = await call(`/projects/${encodeURIComponent(targetId)}/memberships`, { token })
      setMemberships(res.memberships)
    } catch (err) {
      setMemberships([])
      setMembersError(err.message)
    } finally {
      setMembersLoading(false)
    }
  }

  useEffect(() => {
    if (activeTool === 'team' && memberProjectId) loadMemberships(memberProjectId)
  }, [activeTool, memberProjectId, token, syncTick])

  useEffect(() => {
    if (tempCredential) passwordBannerRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [tempCredential])

  const showPassword = (loginLabel, password) => {
    setTempCredential({ loginLabel, password })
    setCopiedNotice(false)
    setCopyFailed(false)
  }

  const copyPassword = async () => {
    if (!tempCredential?.password || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(tempCredential.password)
      setCopiedNotice(true)
      setCopyFailed(false)
      setTimeout(() => setCopiedNotice(false), 2500)
    } catch {
      setCopyFailed(true)
    }
  }

  const workerPager = usePagination(workers, 25)
  const accountPager = usePagination(accounts, 25)

  return <section>
    <p className="eyebrow">Administrator</p>
    <h2>Set up projects, people and workers</h2>
    <p>Add projects, workers and the people who sign in. IDs such as P005 or W013 are created for you. Starting from scratch? Go in order: trade, worker, person, project, then access.</p>
    {error && <StatusBanner kind="error" message={error} actionLabel="Retry" onAction={() => refresh(false)} />}
    {notice && <StatusBanner kind={notice.kind} message={notice.message} onDismiss={() => setNotice(null)} />}
    {tempCredential && <div ref={passwordBannerRef}><StatusBanner kind="success"
      message={`Temporary password for ${tempCredential.loginLabel}: ${tempCredential.password}. Copy it now and send it to them yourself. We have not emailed it, and it will not be shown again.${copiedNotice ? ' Copied.' : ''}${copyFailed || !navigator.clipboard ? ' Select the password and copy it by hand.' : ''}`}
      actionLabel={navigator.clipboard ? (copiedNotice ? 'Copied' : 'Copy password') : undefined}
      onAction={navigator.clipboard ? copyPassword : undefined}
      onDismiss={() => { setTempCredential(null); setCopiedNotice(false); setCopyFailed(false) }} /></div>}

    <div className="site-report-choice" role="group" aria-label="Setup actions">
      {[
        ['skill', 'Add trade'],
        ['worker', 'Add worker'],
        ['account', 'Add person'],
        ['project', 'Add project'],
        ['team', 'Give access to a project']
      ].map(([key, label]) => (
        <button key={key} type="button" aria-pressed={activeTool === key} onClick={() => setActiveTool(key)}>
          {label}
        </button>
      ))}
    </div>

    {activeTool === 'project' && <div className="setup-tool-card">
      <h3>Add a project</h3>
      <p className="explanation">You can choose who works on this project now, or add people later.</p>
      <ActionForm button="Add project" pendingLabel="Adding..." icon="plus" resetOnSuccess onSave={async values => {
        const project = await call('/setup/projects', {
          token, method: 'POST', data: { name: values.get('name'), description: values.get('description') }
        })
        const assignments = accounts
          .map(account => ({ userId: account.id, roleName: values.get(`memberRole_${account.id}`) }))
          .filter(item => item.roleName && ['PROJECT_MANAGER', 'SITE_OFFICER', 'VIEWER'].includes(item.roleName))
        const failed = []
        for (const item of assignments) {
          try {
            await call(`/projects/${encodeURIComponent(project.sharedId)}/memberships/${item.userId}`, {
              token, method: 'PUT', data: { roleName: item.roleName }
            })
          } catch {
            failed.push(accounts.find(account => account.id === item.userId)?.loginLabel || 'one person')
          }
        }
        onProjectCreated(project)
        setMemberProjectId(project.sharedId)
        setCreatedProject(project)
        const added = assignments.length - failed.length
        const base = `Project ${project.sharedId} (${project.name}) is ready${added ? `. ${added} ${added === 1 ? 'person has' : 'people have'} access` : ''}.`
        return failed.length ? `${base} We could not give access to ${failed.join(', ')}. Use “Give access to a project” to add them.` : base
      }}>
        <label>Project name<input name="name" maxLength="160" placeholder="e.g. Elm Park Health Clinic Refurbishment" required /></label>
        <label>Description <span className="field-hint">(optional)</span><textarea name="description" maxLength="1000" placeholder="Scope of works, building area, or contract notes" /></label>
        {accounts.length > 0 && <fieldset className="skills-fieldset">
          <legend>People on this project <span className="field-hint">(optional)</span></legend>
          <div className="setup-team-grid">
            {accounts.map(account => <label key={account.id} className="setup-team-row">
              <span>{account.loginLabel} <small className="field-hint">(usual role: {formatRoleLabel(account.roleName)})</small></span>
              <select name={`memberRole_${account.id}`} defaultValue="">
                <option value="">Not on this project</option>
                <option value="PROJECT_MANAGER">Project manager</option>
                <option value="SITE_OFFICER">Site officer</option>
                <option value="VIEWER">Viewer</option>
              </select>
            </label>)}
          </div>
        </fieldset>}
      </ActionForm>
      {createdProject && <div className="approval-result" role="status">
        <strong>{createdProject.sharedId} · {createdProject.name} is ready</strong>
        <button type="button" onClick={() => { setMemberProjectId(createdProject.sharedId); setActiveTool('team') }}>
          Change who has access
        </button>
        {onOpenOverview && <button type="button" onClick={() => onOpenOverview(createdProject.sharedId)}>
          <Icon name="arrowRight" />Open project overview
        </button>}
      </div>}
    </div>}

    {activeTool === 'worker' && <div className="setup-tool-card">
      <h3>Add a worker</h3>
      <p className="explanation">Add a worker and the most hours they can work in a day. Project managers set which days each worker is available in Workforce.</p>
      <ActionForm button="Add worker" pendingLabel="Adding..." icon="userPlus" resetOnSuccess onSave={async values => {
        const chosenSkillIds = values.getAll('skillIds').map(Number)
        if (!chosenSkillIds.length) throw new Error('Tick at least one trade for this worker. If the trade is not listed, add it first with “Add trade”.')
        const worker = await call('/setup/workers', {
          token, method: 'POST', data: {
            label: values.get('label'),
            dailyCapacityHours: Number(values.get('capacity')),
            skillIds: chosenSkillIds
          }
        })
        await refresh()
        return `${worker.label} (${worker.sharedId}) added.`
      }}>
        <label>Worker name<input name="label" maxLength="120" placeholder="e.g. Owen Gallagher" required /></label>
        <label>Hours per day <span className="field-hint">(most they can work in one day)</span><input name="capacity" type="number" min="0.25" max="24" step="any" defaultValue="8" required /></label>
        <fieldset className="skills-fieldset"><legend>Trades</legend>
          {skills.length ? <div className="checkbox-grid">
            {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} /> <span>{skill.name}</span></label>)}
          </div> : <p className="explanation">No trades yet. Choose &ldquo;Add trade&rdquo; above, add one, then come back.</p>}
        </fieldset>
      </ActionForm>
    </div>}

    {activeTool === 'skill' && <div className="setup-tool-card">
      <h3>Add a trade</h3>
      {skills.length > 0 && <p className="explanation">Trades so far ({skills.length}): {skills.map(s => s.name).join(', ')}.</p>}
      <ActionForm button="Add trade" pendingLabel="Adding..." icon="plus" resetOnSuccess onSave={async values => {
        const skill = await call('/setup/skills', { token, method: 'POST', data: { name: values.get('name') } })
        await refresh()
        return `“${skill.name}” added. You can now give it to workers and require it on activities.`
      }}><label>Trade name<input name="name" maxLength="80" placeholder="e.g. Masonry" required /></label></ActionForm>
    </div>}

    {activeTool === 'account' && <div className="setup-tool-card">
      <h3>Add a person who signs in</h3>
      <p className="explanation">This gives them a sign-in. A temporary password appears at the top of the page once. Copy it and send it to them yourself.</p>
      <ActionForm button="Add person" pendingLabel="Adding..." icon="userPlus" resetOnSuccess onSave={async values => {
        const chosenProject = accountProjectId || undefined
        const created = await call('/setup/accounts', {
          token, method: 'POST', data: {
            loginLabel: values.get('loginLabel'),
            roleName: values.get('roleName'),
            projectId: chosenProject
          }
        })
        await refresh()
        if (chosenProject && activeTool === 'team') await loadMemberships(chosenProject)
        showPassword(created.loginLabel, created.temporaryPassword)
        return `${created.loginLabel} can now sign in${chosenProject ? ` and open ${chosenProject}` : ''}. Their temporary password is at the top of the page. Copy it now.`
      }}>
        <label>Email address<input name="loginLabel" type="email" placeholder="site.lead@example.test" required /></label>
        <label>What they can do<select name="roleName" required>
          <option value="PROJECT_MANAGER">Project manager: plans, books workers, approves reports</option>
          <option value="SITE_OFFICER">Site officer: sends daily progress and hours</option>
          <option value="VIEWER">Viewer: can only look</option>
        </select></label>
        <label>Project <span className="field-hint">(you can change this later)</span>
          <select name="projectId" value={accountProjectId} onChange={e => setAccountProjectId(e.target.value)}>
            <option value="">No project yet</option>
            {projects.map(p => <option key={p.sharedId} value={p.sharedId}>{p.name} ({p.sharedId})</option>)}
          </select>
        </label>
      </ActionForm>
    </div>}

    {activeTool === 'team' && <div className="setup-tool-card">
      <h3>Give access to a project</h3>
      {!projects.length ? <p className="empty-state">Add a project first.</p> : <>
        <label>Project<select value={memberProjectId} onChange={e => setMemberProjectId(e.target.value)}>
          {projects.map(p => <option key={p.sharedId} value={p.sharedId}>{p.name} ({p.sharedId})</option>)}
        </select></label>
        {membersLoading ? <TableSkeleton rows={2} cols={2} label="Loading people on this project" />
          : membersError ? <StatusBanner kind="error" message={membersError} actionLabel="Retry" onAction={() => loadMemberships(memberProjectId)} />
          : memberships.length > 0 ? <div className="report-table-wrap"><table className="stack-mobile">
            <thead><tr><th scope="col">Person</th><th scope="col">Role on {memberProjectId}</th><th scope="col">Action</th></tr></thead>
            <tbody>{memberships.map(row => <tr key={row.id}>
              <th scope="row">{row.loginLabel}</th>
              <td data-label="Role"><StatusBadge tone="muted">{formatRoleLabel(row.roleName)}</StatusBadge></td>
              <td data-label="Action">{row.roleName === 'ADMIN' ? <span className="explanation">Always has access</span> : <ActionForm button="Remove access" pendingLabel="Removing..." icon="x"
                confirm={<>
                  <p><strong>Remove {row.loginLabel} from {memberProjectId}?</strong></p>
                  <p>They will no longer see this project. Their earlier reports and bookings stay in the records. You can give access back later.</p>
                </>}
                confirmLabel="Yes, remove access"
                onSave={async () => {
                  await call(`/projects/${encodeURIComponent(memberProjectId)}/memberships/${row.id}`, { token, method: 'DELETE' })
                  await loadMemberships(memberProjectId)
                  onProjectsChanged?.()
                  return `${row.loginLabel} no longer has access to ${memberProjectId}.`
                }} />}</td>
            </tr>)}</tbody>
          </table></div> : <p className="explanation">Nobody has access to {memberProjectId} yet. Choose a person and a role below.</p>}
        <ActionForm button="Save access" pendingLabel="Saving..." icon="check" onSave={async values => {
          const account = await call(`/projects/${encodeURIComponent(memberProjectId)}/memberships/${values.get('userId')}`, {
            token, method: 'PUT', data: { roleName: values.get('roleName') }
          })
          await loadMemberships(memberProjectId)
          const person = accounts.find(row => String(row.id) === String(values.get('userId')))
          return `${person?.loginLabel || 'This person'} is now a ${formatRoleLabel(account.roleName).toLowerCase()} on ${memberProjectId}.`
        }}>
          <label>Person<select name="userId" required>
            <option value="">Choose a person</option>
            {accounts.map(row => <option key={row.id} value={row.id}>{row.loginLabel} (usual role: {formatRoleLabel(row.roleName)})</option>)}
          </select></label>
          <label>Role on this project<select name="roleName" required>
            <option value="PROJECT_MANAGER">Project manager</option>
            <option value="SITE_OFFICER">Site officer</option>
            <option value="VIEWER">Viewer</option>
          </select></label>
        </ActionForm>
      </>}
    </div>}

    <h3>Projects ({projects.length})</h3>
    {projects.length ? <div className="report-table-wrap"><table className="stack-mobile">
      <thead><tr><th scope="col">ID</th><th scope="col">Project</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
      <tbody>{projects.map(proj => <tr key={proj.sharedId}>
        <th scope="row" className="nowrap">{proj.sharedId}</th>
        <td data-label="Project">{proj.name}</td>
        <td data-label="Status"><StatusBadge tone={proj.status === 'ARCHIVED' ? 'muted' : 'ok'}>{proj.status === 'ARCHIVED' ? 'Archived' : 'Active'}</StatusBadge></td>
        <td data-label="Actions">
          <div className="badge-group">
            <button type="button" aria-label={`Who has access to ${proj.name}`} onClick={() => { setMemberProjectId(proj.sharedId); setActiveTool('team'); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Who has access</button>
            {onOpenOverview && <button type="button" aria-label={`Open ${proj.name}`} onClick={() => onOpenOverview(proj.sharedId)}><Icon name="arrowRight" />Open</button>}
            <ActionForm button={proj.status === 'ARCHIVED' ? 'Restore' : 'Archive'} pendingLabel="Saving..."
              confirm={proj.status === 'ARCHIVED'
                ? <p><strong>Restore {proj.name}?</strong> The people who have access will see it again.</p>
                : <><p><strong>Archive {proj.name}?</strong></p><p>It will disappear for everyone except administrators. Nothing is deleted, and you can restore it later.</p></>}
              confirmLabel={proj.status === 'ARCHIVED' ? 'Yes, restore' : 'Yes, archive'}
              onSave={async () => {
                const next = proj.status === 'ARCHIVED' ? 'ACTIVE' : 'ARCHIVED'
                await call(`/setup/projects/${encodeURIComponent(proj.sharedId)}`, { token, method: 'PATCH', data: { status: next } })
                onProjectsChanged?.()
                return next === 'ARCHIVED' ? `${proj.name} is archived.` : `${proj.name} is active again.`
              }} />
          </div>
        </td>
      </tr>)}</tbody>
    </table></div> : <p className="empty-state">No projects yet. Choose &ldquo;Add project&rdquo; above.</p>}

    <h3>Workers ({workers.length})</h3>
    <p className="explanation">Changing a worker&rsquo;s hours or trades can affect days that are already booked. We will list any bookings that need a second look.</p>
    {loading && !workers.length ? <TableSkeleton rows={4} cols={5} label="Loading workers" />
      : workers.length ? <>
        <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">ID</th><th scope="col">Worker</th><th scope="col">Hours per day</th><th scope="col">Trades</th><th scope="col">Change</th></tr></thead>
          <tbody>{workerPager.visible.map(worker => {
            const editorId = `worker-editor-${worker.sharedId}`
            const editorOpen = editingWorkerId === worker.sharedId
            return <Fragment key={worker.sharedId}><tr>
            <th scope="row" className="nowrap">{worker.sharedId}</th>
            <td data-label="Worker">{worker.label}</td>
            <td data-label="Hours per day" className="nowrap">{worker.dailyCapacityHours} hours</td>
            <td data-label="Trades"><ExpandableText text={worker.skills.join(', ')} fallback="No trades" /></td>
            <td data-label="Change"><TableDetailToggle open={editorOpen} controls={editorId} onClick={() => setEditingWorkerId(editorOpen ? '' : worker.sharedId)}>Edit</TableDetailToggle></td>
          </tr>
          {editorOpen && <tr className="table-detail-row"><td colSpan="5"><div className="table-detail-panel" id={editorId}>
              <div className="table-detail-heading"><strong>Edit {worker.label}</strong><span className="explanation">Change name, hours or trades, and say why</span></div>
              <ActionForm button="Save" icon="check" onSave={async values => {
                const result = await call(`/setup/workers/${worker.sharedId}`, {
                  token, method: 'PATCH', data: {
                    label: values.get('label'),
                    dailyCapacityHours: Number(values.get('capacity')),
                    skillIds: values.getAll('skillIds').map(Number),
                    reason: values.get('reason')
                  }
                })
                setEditingWorkerId('')
                await refresh()
                const impacted = result.impactedAllocations
                setNotice(impacted.length
                  ? { kind: 'info', message: `${worker.label} was updated, but ${impacted.length} booking${impacted.length === 1 ? ' needs' : 's need'} a second look: ${impacted.map(row => `${row.projectId} · ${row.taskId}`).join(', ')}. Open Workforce on those activities to check them.` }
                  : { kind: 'success', message: `${worker.label} was updated. No bookings are affected.` })
                return 'Saved.'
              }}>
                <label>Name<input name="label" defaultValue={worker.label} required /></label>
                <label>Hours per day<input name="capacity" type="number" min="0.25" max="24" step="any" defaultValue={worker.dailyCapacityHours} required /></label>
                <fieldset className="skills-fieldset"><legend>Trades</legend>
                  <div className="checkbox-grid">
                    {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} defaultChecked={worker.skillIds.includes(skill.id)} /> <span>{skill.name}</span></label>)}
                  </div>
                </fieldset>
                <label>Why are you changing this? <span className="field-hint">(for the record)</span><input name="reason" placeholder="e.g. Completed a scaffolding course" required /></label>
              </ActionForm>
          </div></td></tr>}
          </Fragment>})}</tbody>
        </table></div>
        <PaginationBar pager={workerPager} label="workers" />
      </> : <p className="empty-state">No workers yet. Choose &ldquo;Add worker&rdquo; above to add the first one.</p>}

    <h3>People who can sign in ({accounts.length})</h3>
    {loading && !accounts.length ? <TableSkeleton rows={3} cols={3} label="Loading people" />
      : accounts.length ? <>
        <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">Person</th><th scope="col">Usual role</th><th scope="col">Password</th></tr></thead>
          <tbody>{accountPager.visible.map(account => <tr key={account.id}>
            <th scope="row">{account.loginLabel}</th>
            <td data-label="Usual role"><StatusBadge tone="muted">{formatRoleLabel(account.roleName || 'VIEWER')}</StatusBadge></td>
            <td data-label="Password">
              {resetConfirmId === account.id ? <div className="decision-actions">
                <p className="explanation">{account.loginLabel}&rsquo;s current password will stop working. You will get a new temporary password to send them.</p>
                <ActionForm button="Yes, give a new password" icon="refresh" pendingLabel="Working..." onSave={async () => {
                  const res = await call(`/setup/accounts/${account.id}/reset-password`, { token, method: 'POST', data: {} })
                  showPassword(res.loginLabel, res.temporaryPassword)
                  setResetConfirmId(null)
                  return `New temporary password for ${res.loginLabel} is at the top of the page.`
                }} />
                <button type="button" onClick={() => setResetConfirmId(null)}>Cancel</button>
              </div> : <button type="button" aria-label={`Give ${account.loginLabel} a new temporary password`} onClick={() => setResetConfirmId(account.id)}><Icon name="refresh" />New password</button>}
            </td>
          </tr>)}</tbody>
        </table></div>
        <PaginationBar pager={accountPager} label="accounts" />
      </> : <p className="empty-state">No people added yet. Choose &ldquo;Add person&rdquo; above.</p>}
  </section>
}
