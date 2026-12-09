import React, { Fragment, useEffect, useState } from 'react'
import { call, formatRoleLabel } from '../api.js'
import { ActionForm, ExpandableText, Icon, PaginationBar, StatusBadge, StatusBanner, TableDetailToggle, TableSkeleton, usePagination } from './UiPrimitives.jsx'

export function AdminSetup({ token, projects = [], selectedProjectId = '', syncTick = 0, onProjectCreated, onOpenOverview }) {
  const [skills, setSkills] = useState([])
  const [workers, setWorkers] = useState([])
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tempCredential, setTempCredential] = useState(null)
  const [copiedNotice, setCopiedNotice] = useState(false)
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
    try {
      const res = await call(`/projects/${encodeURIComponent(targetId)}/memberships`, { token })
      setMemberships(res.memberships)
    } catch {
      setMemberships([])
    } finally {
      setMembersLoading(false)
    }
  }

  useEffect(() => {
    if (activeTool === 'team' && memberProjectId) loadMemberships(memberProjectId)
  }, [activeTool, memberProjectId, token, syncTick])

  const copyPassword = async () => {
    if (!tempCredential?.password || !navigator.clipboard) return
    try {
      await navigator.clipboard.writeText(tempCredential.password)
      setCopiedNotice(true)
      setTimeout(() => setCopiedNotice(false), 2500)
    } catch {}
  }

  const workerPager = usePagination(workers, 25)
  const accountPager = usePagination(accounts, 25)

  return <section>
    <p className="eyebrow">Administrator</p>
    <h2>Project, worker &amp; account setup</h2>
    <p>Create projects, trade skills, workers, and project accounts. Public IDs (such as P005 or W013) are assigned automatically.</p>
    {error && <StatusBanner kind="error" message={error} actionLabel="Retry" onAction={refresh} />}
    {tempCredential && <StatusBanner kind="success"
      message={`Temporary password for ${tempCredential.loginLabel}: ${tempCredential.password}${copiedNotice ? ' (copied to clipboard)' : ''}`}
      actionLabel={navigator.clipboard ? (copiedNotice ? 'Copied' : 'Copy password') : undefined}
      onAction={navigator.clipboard ? copyPassword : undefined}
      onDismiss={() => { setTempCredential(null); setCopiedNotice(false) }} />}

    <div className="site-report-choice" role="group" aria-label="Setup actions">
      {[
        ['project', 'Create project'],
        ['worker', 'Add worker'],
        ['skill', 'Add skill'],
        ['account', 'Create account'],
        ['team', 'Assign project roles']
      ].map(([key, label]) => (
        <button key={key} type="button" aria-pressed={activeTool === key} onClick={() => setActiveTool(key)}>
          {label}
        </button>
      ))}
    </div>

    {activeTool === 'project' && <div className="setup-tool-card">
      <h3>Create a new project</h3>
      <p className="explanation">Optionally select existing team accounts below so managers and site officers can open the project immediately.</p>
      <ActionForm button="Create project" icon="plus" resetOnSuccess onSave={async values => {
        const project = await call('/setup/projects', {
          token, method: 'POST', data: { name: values.get('name'), description: values.get('description') }
        })
        const assignments = accounts
          .map(account => ({ userId: account.id, roleName: values.get(`memberRole_${account.id}`) }))
          .filter(item => item.roleName && ['PROJECT_MANAGER', 'SITE_OFFICER', 'VIEWER'].includes(item.roleName))
        for (const item of assignments) {
          await call(`/projects/${encodeURIComponent(project.sharedId)}/memberships/${item.userId}`, {
            token, method: 'PUT', data: { roleName: item.roleName }
          })
        }
        onProjectCreated(project)
        setMemberProjectId(project.sharedId)
        setCreatedProject(project)
        return `${project.sharedId} · ${project.name} created${assignments.length ? ` with ${assignments.length} assigned team member(s)` : ''}.`
      }}>
        <label>Project name<input name="name" maxLength="160" placeholder="e.g. Elm Park Health Clinic Refurbishment" required /></label>
        <label>Description <span className="field-hint">(optional)</span><textarea name="description" maxLength="1000" placeholder="Scope of works, building area, or contract notes" /></label>
        {accounts.length > 0 && <fieldset className="skills-fieldset">
          <legend>Initial project team <span className="field-hint">(optional)</span></legend>
          <div className="setup-team-grid">
            {accounts.map(account => <label key={account.id} className="setup-team-row">
              <span>{account.loginLabel} <small className="field-hint">({formatRoleLabel(account.roleName)})</small></span>
              <select name={`memberRole_${account.id}`} defaultValue="">
                <option value="">Do not assign</option>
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
          Manage project roles
        </button>
        {onOpenOverview && <button type="button" onClick={() => onOpenOverview(createdProject.sharedId)}>
          <Icon name="arrowRight" />View overview
        </button>}
      </div>}
    </div>}

    {activeTool === 'worker' && <div className="setup-tool-card">
      <h3>Add a worker</h3>
      <p className="explanation">Create a worker profile with daily capacity and trade skills. Project managers declare dated availability in Workforce.</p>
      <ActionForm button="Create worker" icon="userPlus" resetOnSuccess onSave={async values => {
        const chosenSkillIds = values.getAll('skillIds').map(Number)
        if (!chosenSkillIds.length) throw new Error('Select at least one trade skill for the worker, or add a skill first.')
        const worker = await call('/setup/workers', {
          token, method: 'POST', data: {
            label: values.get('label'),
            dailyCapacityHours: Number(values.get('capacity')),
            skillIds: chosenSkillIds
          }
        })
        await refresh()
        return `${worker.sharedId} · ${worker.label} created.`
      }}>
        <label>Worker name<input name="label" maxLength="120" placeholder="e.g. Owen Gallagher" required /></label>
        <label>Daily capacity <span className="field-hint">(0.01 to 24 hours)</span><input name="capacity" type="number" min="0.01" max="24" step="0.01" defaultValue="8" required /></label>
        <fieldset className="skills-fieldset"><legend>Trade skills</legend>
          {skills.length ? <div className="checkbox-grid">
            {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} /> <span>{skill.name}</span></label>)}
          </div> : <p className="explanation">No skills configured yet. Select &ldquo;Add skill&rdquo; above first.</p>}
        </fieldset>
      </ActionForm>
    </div>}

    {activeTool === 'skill' && <div className="setup-tool-card">
      <h3>Add a trade skill</h3>
      {skills.length > 0 && <p className="explanation">Current skills ({skills.length}): {skills.map(s => s.name).join(', ')}.</p>}
      <ActionForm button="Add skill" icon="plus" resetOnSuccess onSave={async values => {
        const skill = await call('/setup/skills', { token, method: 'POST', data: { name: values.get('name') } })
        await refresh()
        return `Skill "${skill.name}" is now available for workers and activities.`
      }}><label>Skill name<input name="name" maxLength="80" placeholder="e.g. masonry" required /></label></ActionForm>
    </div>}

    {activeTool === 'account' && <div className="setup-tool-card">
      <h3>Create project account</h3>
      <p className="explanation">Creates an active account, assigns it to the selected project immediately, and displays its one-time temporary password above.</p>
      <ActionForm button="Create account" icon="userPlus" resetOnSuccess onSave={async values => {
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
        setTempCredential({ loginLabel: created.loginLabel, password: created.temporaryPassword })
        setCopiedNotice(false)
        return `Created ${created.loginLabel} (${formatRoleLabel(created.roleName).toLowerCase()})${chosenProject ? ` and assigned to ${chosenProject}` : ''}. Copy the temporary password shown above.`
      }}>
        <label>Account email<input name="loginLabel" type="email" placeholder="site.lead@example.test" required /></label>
        <label>Project role<select name="roleName" required>
          <option value="PROJECT_MANAGER">Project manager</option>
          <option value="SITE_OFFICER">Site officer</option>
          <option value="VIEWER">Viewer</option>
        </select></label>
        <label>Assign to project <span className="field-hint">(recommended so the account appears on the project team right away)</span>
          <select name="projectId" value={accountProjectId} onChange={e => setAccountProjectId(e.target.value)}>
            <option value="">None (assign later)</option>
            {projects.map(p => <option key={p.sharedId} value={p.sharedId}>{p.name} ({p.sharedId})</option>)}
          </select>
        </label>
      </ActionForm>
    </div>}

    {activeTool === 'team' && <div className="setup-tool-card">
      <h3>Assign project roles</h3>
      {!projects.length ? <p className="empty-state">Create a project first before assigning project memberships.</p> : <>
        <label>Project<select value={memberProjectId} onChange={e => setMemberProjectId(e.target.value)}>
          {projects.map(p => <option key={p.sharedId} value={p.sharedId}>{p.name} ({p.sharedId})</option>)}
        </select></label>
        {membersLoading ? <TableSkeleton rows={2} cols={2} label="Loading project memberships" />
          : memberships.length > 0 ? <div className="report-table-wrap"><table className="stack-mobile">
            <thead><tr><th scope="col">Account</th><th scope="col">Role on {memberProjectId}</th></tr></thead>
            <tbody>{memberships.map(row => <tr key={row.id}>
              <th scope="row">{row.loginLabel}</th>
              <td data-label="Role"><StatusBadge tone={row.roleName === 'ADMIN' || row.roleName === 'PROJECT_MANAGER' ? 'brand' : 'muted'}>{formatRoleLabel(row.roleName)}</StatusBadge></td>
            </tr>)}</tbody>
          </table></div> : <p className="explanation">No accounts assigned to {memberProjectId} yet.</p>}
        <ActionForm button="Save project role" icon="check" onSave={async values => {
          const account = await call(`/projects/${encodeURIComponent(memberProjectId)}/memberships/${values.get('userId')}`, {
            token, method: 'PUT', data: { roleName: values.get('roleName') }
          })
          await loadMemberships(memberProjectId)
          return `Saved ${formatRoleLabel(account.roleName).toLowerCase()} access on ${memberProjectId}.`
        }}>
          <label>Account<select name="userId" required>
            <option value="">Choose an account</option>
            {accounts.map(row => <option key={row.id} value={row.id}>{row.loginLabel} (default: {formatRoleLabel(row.roleName)})</option>)}
          </select></label>
          <label>Project role<select name="roleName" required>
            <option value="PROJECT_MANAGER">Project manager</option>
            <option value="SITE_OFFICER">Site officer</option>
            <option value="VIEWER">Viewer</option>
          </select></label>
        </ActionForm>
      </>}
    </div>}

    <h3>Projects ({projects.length})</h3>
    {projects.length ? <div className="report-table-wrap"><table className="stack-mobile">
      <thead><tr><th scope="col">ID</th><th scope="col">Project</th><th scope="col">Actions</th></tr></thead>
      <tbody>{projects.map(proj => <tr key={proj.sharedId}>
        <th scope="row" className="nowrap">{proj.sharedId}</th>
        <td data-label="Project">{proj.name}</td>
        <td data-label="Actions">
          <div className="badge-group">
            <button type="button" onClick={() => { setMemberProjectId(proj.sharedId); setActiveTool('team') }}>Team roles</button>
            {onOpenOverview && <button type="button" onClick={() => onOpenOverview(proj.sharedId)}><Icon name="arrowRight" />Overview</button>}
          </div>
        </td>
      </tr>)}</tbody>
    </table></div> : <p className="empty-state">No projects created yet.</p>}

    <h3>Worker directory ({workers.length})</h3>
    <p className="explanation">Capacity or skill edits flag affected allocations for review.</p>
    {loading && !workers.length ? <TableSkeleton rows={4} cols={5} label="Loading worker directory" />
      : workers.length ? <>
        <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">ID</th><th scope="col">Worker</th><th scope="col">Daily capacity</th><th scope="col">Skills</th><th scope="col">Profile change</th></tr></thead>
          <tbody>{workerPager.visible.map(worker => {
            const editorId = `worker-editor-${worker.sharedId}`
            const editorOpen = editingWorkerId === worker.sharedId
            return <Fragment key={worker.sharedId}><tr>
            <th scope="row" className="nowrap">{worker.sharedId}</th>
            <td data-label="Worker">{worker.label}</td>
            <td data-label="Daily capacity" className="nowrap">{worker.dailyCapacityHours} hours</td>
            <td data-label="Skills"><ExpandableText text={worker.skills.join(', ')} fallback="None" /></td>
            <td data-label="Profile change"><TableDetailToggle open={editorOpen} controls={editorId} onClick={() => setEditingWorkerId(editorOpen ? '' : worker.sharedId)}>Edit profile</TableDetailToggle></td>
          </tr>
          {editorOpen && <tr className="table-detail-row"><td colSpan="5"><div className="table-detail-panel" id={editorId}>
              <div className="table-detail-heading"><strong>Edit {worker.label}</strong><span className="explanation">Update capacity, skills, and audit reason</span></div>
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
                return result.impactedAllocations.length
                  ? `${result.impactedAllocations.length} existing allocation(s) need review: ${result.impactedAllocations.map(row => `#${row.allocationId} (${row.projectId} · ${row.taskId})`).join(', ')}.`
                  : 'Worker profile saved. No allocation needs review.'
              }}>
                <label>Name<input name="label" defaultValue={worker.label} required /></label>
                <label>Daily capacity <span className="field-hint">(0.01 to 24 hours)</span><input name="capacity" type="number" min="0.01" max="24" step="0.01" defaultValue={worker.dailyCapacityHours} required /></label>
                <fieldset className="skills-fieldset"><legend>Skills</legend>
                  <div className="checkbox-grid">
                    {skills.map(skill => <label key={skill.id} className="checkbox-option"><input type="checkbox" name="skillIds" value={skill.id} defaultChecked={worker.skillIds.includes(skill.id)} /> <span>{skill.name}</span></label>)}
                  </div>
                </fieldset>
                <label>Reason for change<input name="reason" required /></label>
              </ActionForm>
          </div></td></tr>}
          </Fragment>})}</tbody>
        </table></div>
        <PaginationBar pager={workerPager} label="workers" />
      </> : <p className="empty-state">No workers created yet.</p>}

    <h3>Account directory ({accounts.length})</h3>
    {loading && !accounts.length ? <TableSkeleton rows={3} cols={3} label="Loading accounts" />
      : accounts.length ? <>
        <div className="report-table-wrap"><table className="stack-mobile">
          <thead><tr><th scope="col">Email</th><th scope="col">Default role</th><th scope="col">Credentials</th></tr></thead>
          <tbody>{accountPager.visible.map(account => <tr key={account.id}>
            <th scope="row">{account.loginLabel}</th>
            <td data-label="Default role"><StatusBadge tone={account.roleName === 'PROJECT_MANAGER' ? 'brand' : 'muted'}>{formatRoleLabel(account.roleName || 'VIEWER')}</StatusBadge></td>
            <td data-label="Credentials">
              <ActionForm button="Reset password" icon="refresh" pendingLabel="Resetting..." onSave={async () => {
                const res = await call(`/setup/accounts/${account.id}/reset-password`, { token, method: 'POST', data: {} })
                setTempCredential({ loginLabel: res.loginLabel, password: res.temporaryPassword })
                setCopiedNotice(false)
                return `Temporary password generated for ${res.loginLabel} (shown at top of Setup).`
              }} />
            </td>
          </tr>)}</tbody>
        </table></div>
        <PaginationBar pager={accountPager} label="accounts" />
      </> : <p className="empty-state">No active project accounts found.</p>}
  </section>
}
