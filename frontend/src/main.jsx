import React, { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { call, day, formatHashState, formatRoleLabel, formatStatusLabel, parseHashState, subscribeLiveSync } from './api.js'
import {
  ActionForm,
  AppErrorBoundary,
  BrandMark,
  ExpandableText,
  Icon,
  PaginationBar,
  PasswordInput,
  SkeletonLines,
  StatusBadge,
  StatusBanner,
  TableSkeleton,
  usePagination
} from './components/UiPrimitives.jsx'
import { ProjectBaselineApproval, ProjectTaskCreation } from './components/Planning.jsx'
import { PendingUpdatesQueue, ProjectReports } from './components/Reports.jsx'
import { AdminSetup } from './components/AdminSetup.jsx'
import { TaskWorkspace } from './components/TaskWorkspace.jsx'
import { MlStudy } from './components/MlStudy.jsx'

function readTokenExpMs(token) {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000
  } catch {
    return 0
  }
}

function taskHasDraftChanges(task, latestBaselineVersion) {
  if (latestBaselineVersion == null) return true
  if (task.status !== 'WORKING') return Boolean(task.approvedSchedule)
  if (!task.approvedSchedule) return true
  return day(task.startDate) !== day(task.approvedSchedule.startDate) ||
    day(task.finishDate) !== day(task.approvedSchedule.finishDate) ||
    Boolean(task.isMilestone) !== Boolean(task.approvedSchedule.isMilestone)
}

function ActivityListSection({ section, canManage, projectTasks, latestBaselineVersion, tasksLoading, onSelectTask, openBaseline }) {
  const [search, setSearch] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [workforceFilter, setWorkforceFilter] = useState('all')

  const q = search.trim().toLowerCase()
  const activeWorkTasks = projectTasks.filter(t => t.status === 'WORKING' && !(t.approvedSchedule ? t.approvedSchedule.isMilestone : t.isMilestone))
  const needsWorkersCount = activeWorkTasks.filter(t => t.approvedAllocationCount === 0 && t.approvedSchedule).length
  const staffedCount = activeWorkTasks.filter(t => t.approvedAllocationCount > 0).length
  const draftChangedCount = projectTasks.filter(t => taskHasDraftChanges(t, latestBaselineVersion)).length

  const filtered = projectTasks.filter(task => {
    if (!showInactive && task.status !== 'WORKING') return false
    if (section === 'workforce' && workforceFilter === 'unassigned') {
      const isMilestoneTask = task.approvedSchedule ? task.approvedSchedule.isMilestone : task.isMilestone
      if (isMilestoneTask || task.approvedAllocationCount > 0) return false
    }
    if (section === 'workforce' && workforceFilter === 'assigned') {
      if (task.approvedAllocationCount === 0) return false
    }
    if (!q) return true
    return (task.sharedId || task.taskCode || '').toLowerCase().includes(q) || (task.title || '').toLowerCase().includes(q)
  })
  const pager = usePagination(filtered, 25)
  const inactiveCount = projectTasks.filter(task => task.status !== 'WORKING').length
  const showApprovedDates = (section === 'workforce' || section === 'site') && latestBaselineVersion != null
  const datesHeader = section === 'planning' ? 'Draft dates' : showApprovedDates ? 'Approved dates' : 'Draft dates'

  if (tasksLoading) {
    return <section><h3>Project activities</h3><TableSkeleton rows={5} cols={5} label="Loading project activities" /></section>
  }
  if (!projectTasks.length) return <p className="empty-state">No activities in this project yet. Click &quot;Add activity&quot; above to create the first activity.</p>

  return <section>
    {section === 'planning' && <div className={`plan-version-status${latestBaselineVersion == null || draftChangedCount > 0 ? ' has-changes' : ''}`}>
      <strong>
        {latestBaselineVersion == null
          ? 'Draft schedule (not approved yet)'
          : draftChangedCount > 0
            ? `Approved Version ${latestBaselineVersion} active · ${draftChangedCount} activity change(s) in draft`
            : `Approved Version ${latestBaselineVersion} active (all draft dates locked)`}
      </strong>
      <span>
        {latestBaselineVersion == null
          ? 'Step 1: Add or edit activities below. Step 2: Click "Approve schedule" above to lock Version 1.'
          : draftChangedCount > 0
            ? 'Review your draft edits and click "Approve schedule" above to lock a new schedule version.'
            : 'Edit any activity below if dates change, then approve a new version.'}
      </span>
      {(latestBaselineVersion == null || draftChangedCount > 0) && openBaseline &&
        <button type="button" onClick={openBaseline}>Approve schedule</button>}
    </div>}

    {section === 'workforce' && latestBaselineVersion == null && <div className="next-step">
      <strong>Start in Planning: Approve the project schedule first</strong>
      <p>Approve Version 1 of the project schedule before booking workers onto activities.</p>
      {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Approve project schedule</button>}
    </div>}

    <div className="section-head-row">
      <div>
        <h3>{section === 'planning' ? 'Activities' : section === 'site' && canManage ? 'Step 2 · All project activities' : 'Choose an activity'} ({filtered.length}{showInactive || !inactiveCount ? '' : ` active of ${projectTasks.length}`})</h3>
        {section === 'workforce' && latestBaselineVersion != null && <p className="explanation">Click &quot;Assign workers&quot; on an activity to pick a date, check available workers, or set shift availability (using Approved Version {latestBaselineVersion}).</p>}
        {section === 'site' && !canManage && <p className="explanation">Click &quot;Report work&quot; on an activity below to submit percentage progress or worker shift hours.</p>}
      </div>
      <div className="activity-list-controls">
        {section === 'workforce' && latestBaselineVersion != null && <div className="report-filters" role="group" aria-label="Filter workforce activities">
          <button type="button" aria-pressed={workforceFilter === 'all'} onClick={() => { setWorkforceFilter('all'); pager.setPage(1) }}>All ({projectTasks.filter(t => t.status === 'WORKING').length})</button>
          <button type="button" aria-pressed={workforceFilter === 'unassigned'} onClick={() => { setWorkforceFilter('unassigned'); pager.setPage(1) }}>Needs workers ({needsWorkersCount})</button>
          <button type="button" aria-pressed={workforceFilter === 'assigned'} onClick={() => { setWorkforceFilter('assigned'); pager.setPage(1) }}>Assigned ({staffedCount})</button>
        </div>}
        {canManage && inactiveCount > 0 && <label className="checkbox-inline">
          <input type="checkbox" checked={showInactive} onChange={e => { setShowInactive(e.target.checked); pager.setPage(1) }} />
          <span>Show inactive ({inactiveCount})</span>
        </label>}
        <div className="report-search">
          <label htmlFor="activity-list-search" className="sr-only">Filter activities</label>
          <input id="activity-list-search" type="search" value={search} onChange={e => { setSearch(e.target.value); pager.setPage(1) }} placeholder="Filter by ID or title" />
        </div>
      </div>
    </div>

    {!filtered.length ? <p className="empty-state">No activities match the current filter.</p> : <>
      <div className="report-table-wrap"><table className="stack-mobile">
        <thead><tr>
          {section !== 'planning' && <th scope="col" className="sticky-col">ID</th>}
          <th scope="col">Activity</th>
          <th scope="col">{datesHeader}</th>
          {section === 'planning' && <th scope="col">Must follow</th>}
          {(section === 'planning' || section === 'workforce') && <th scope="col">{section === 'planning' ? 'Required skill' : 'Skills'}</th>}
          {section === 'planning' && <th scope="col">Schedule state</th>}
          {(section === 'workforce' || section === 'site') && <th scope="col">{section === 'workforce' ? 'Booked workers' : 'Reporting mode'}</th>}
          {section === 'site' && canManage && <th scope="col">Pending</th>}
          {showInactive && <th scope="col">Status</th>}
          <th scope="col">Action</th>
        </tr></thead>
        <tbody>{pager.visible.map(task => {
          const isMilestoneTask = showApprovedDates && task.approvedSchedule ? task.approvedSchedule.isMilestone : task.isMilestone
          const notInBaseline = showApprovedDates && !task.approvedSchedule
          const isDraftEdited = taskHasDraftChanges(task, latestBaselineVersion)
          return <tr key={task.id}>
            {section !== 'planning' && <th scope="row" className="sticky-col nowrap">{task.sharedId || task.taskCode}</th>}
            <td data-label="Activity">
              {section === 'planning' && <strong>{task.sharedId || task.taskCode} · </strong>}<ExpandableText text={task.title} limit={64} />
            </td>
            <td data-label={datesHeader} className="nowrap">
              {showApprovedDates
                ? (task.approvedSchedule ? `${day(task.approvedSchedule.startDate)} to ${day(task.approvedSchedule.finishDate)}` : <span className="explanation">Draft (not approved yet)</span>)
                : `${day(task.startDate)} to ${day(task.finishDate)}`}
            </td>
            {section === 'planning' && <td data-label="Must follow"><ExpandableText text={task.predecessorIds?.join(', ')} fallback="None" /></td>}
            {(section === 'planning' || section === 'workforce') && <td data-label={section === 'planning' ? 'Required skill' : 'Skills'}><ExpandableText text={task.skillNames?.join(', ')} fallback="None" /></td>}
            {section === 'planning' && <td data-label="Schedule state" className="nowrap">
              {task.status !== 'WORKING'
                ? <StatusBadge tone="muted">Inactive</StatusBadge>
                : !task.approvedSchedule
                  ? <StatusBadge tone="warn">Draft only</StatusBadge>
                  : isDraftEdited
                    ? <StatusBadge tone="warn">Draft edited</StatusBadge>
                    : <StatusBadge tone="ok">Locked (v{latestBaselineVersion})</StatusBadge>}
            </td>}
            {(section === 'workforce' || section === 'site') && <td data-label={section === 'workforce' ? 'Booked workers' : 'Reporting mode'} className="nowrap">
              {task.approvedAllocationCount
                ? <StatusBadge tone="ok">{task.approvedAllocationCount} booked{task.approvedAllocationHours ? ` · ${task.approvedAllocationHours} h` : ''}</StatusBadge>
                : isMilestoneTask
                  ? <StatusBadge tone="muted">Milestone</StatusBadge>
                  : section === 'workforce' && notInBaseline
                    ? <StatusBadge tone="warn">Approve schedule first</StatusBadge>
                    : section === 'workforce'
                      ? <StatusBadge tone="warn">Needs workers</StatusBadge>
                      : <StatusBadge tone="brand">Progress %</StatusBadge>}
            </td>}
            {section === 'site' && canManage && <td data-label="Pending" className="nowrap">
              {task.pendingUpdateCount ? <StatusBadge tone="warn">{task.pendingUpdateCount} pending</StatusBadge> : '0'}
            </td>}
            {showInactive && <td data-label="Status" className="nowrap">
              <StatusBadge tone={task.status === 'WORKING' ? 'ok' : 'muted'}>{formatStatusLabel(task.status)}</StatusBadge>
            </td>}
            <td data-label="Action">
              {section === 'workforce' && isMilestoneTask ? (
                <span className="explanation">No hours needed</span>
              ) : (
                <button type="button" onClick={() => onSelectTask(task.sharedId || String(task.id))}>
                  <Icon name="arrowRight" />{section === 'planning' ? (task.status === 'WORKING' ? 'Edit plan' : 'View plan')
                    : section === 'workforce' ? (task.approvedAllocationCount ? 'Manage workers' : 'Assign workers')
                      : canManage ? (task.pendingUpdateCount ? 'Review updates' : 'View updates') : 'Report work'}
                </button>
              )}
            </td>
          </tr>})}</tbody>
      </table></div>
      <PaginationBar pager={pager} label="activities" />
    </>}
  </section>
}

export function App() {
  const initialHash = parseHashState(window.location.hash)
  const [session, setSession] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('cws-session') || 'null')
      return saved?.token && readTokenExpMs(saved.token) > Date.now() ? saved : null
    } catch { return null }
  })
  const [capabilities, setCapabilities] = useState({ mailConfigured: true })
  const [projects, setProjects] = useState([])
  const [projectsLoading, setProjectsLoading] = useState(false)
  const [projectsRetry, setProjectsRetry] = useState(0)
  const [projectTasks, setProjectTasks] = useState([])
  const [latestBaselineVersion, setLatestBaselineVersion] = useState(null)
  const [tasksLoading, setTasksLoading] = useState(false)
  const [projectId, setProjectId] = useState(initialHash.projectId)
  const [section, setSection] = useState(initialHash.section || 'overview')
  const [menuOpen, setMenuOpen] = useState(false)
  const [planningPanel, setPlanningPanel] = useState(initialHash.planningPanel || 'activity')
  const [showAddActivity, setShowAddActivity] = useState(false)
  const [reportBaselineId, setReportBaselineId] = useState('')
  const [projectsError, setProjectsError] = useState('')
  const [taskId, setTaskId] = useState(initialHash.taskId)
  const [visit, setVisit] = useState(0)
  const [taskListVersion, setTaskListVersion] = useState(0)
  const [syncTick, setSyncTick] = useState(0)
  const [sessionExpiringSoon, setSessionExpiringSoon] = useState(false)
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.search).get('resetToken') || '')
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [recoveryMessage, setRecoveryMessage] = useState('')
  const menuButtonRef = useRef(null)
  const navigationRef = useRef(null)
  const taskReturnFocusRef = useRef(null)
  const taskDrawerRef = useRef(null)
  const taskDrawerCloseRef = useRef(null)

  useEffect(() => {
    if (section !== 'planning' || planningPanel !== 'activity' || taskId) setShowAddActivity(false)
  }, [projectId, section, planningPanel, taskId])

  useEffect(() => {
    const controller = new AbortController()
    call('/capabilities', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setCapabilities(result) })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (session) sessionStorage.setItem('cws-session', JSON.stringify(session))
    else sessionStorage.removeItem('cws-session')
  }, [session])

  useEffect(() => {
    setSessionExpiringSoon(false)
    if (!session) return
    const expiry = readTokenExpMs(session.token)
    if (!expiry) { setSession(null); return }
    const remaining = expiry - Date.now()
    const warnMs = Math.max(0, remaining - 5 * 60 * 1000)
    const warnTimer = setTimeout(() => setSessionExpiringSoon(true), warnMs)
    const expireTimer = setTimeout(() => setSession(null), Math.max(0, remaining))
    return () => { clearTimeout(warnTimer); clearTimeout(expireTimer) }
  }, [session])

  const closeMenu = (restoreFocus = false) => {
    setMenuOpen(false)
    if (restoreFocus) requestAnimationFrame(() => menuButtonRef.current?.focus())
  }

  const closeReportTask = () => {
    setTaskId('')
    requestAnimationFrame(() => taskReturnFocusRef.current?.focus())
  }

  const reportTaskOpen = section === 'reports' && Boolean(taskId)

  useEffect(() => {
    if (!menuOpen && !reportTaskOpen) return
    document.body.classList.add('overlay-open')
    const isMobile = window.matchMedia('(max-width: 700px)').matches
    if (isMobile) {
      requestAnimationFrame(() => {
        if (reportTaskOpen) taskDrawerCloseRef.current?.focus()
        else navigationRef.current?.querySelector('button')?.focus()
      })
    }
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        if (reportTaskOpen) closeReportTask()
        else closeMenu(true)
        return
      }
      if (event.key !== 'Tab' || !isMobile) return
      const container = reportTaskOpen ? taskDrawerRef.current : navigationRef.current
      const focusable = [...(container?.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary') || [])]
      if (!focusable.length) return
      const first = focusable[0]
      const last = focusable.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.classList.remove('overlay-open')
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen, reportTaskOpen])

  useEffect(() => {
    if (!session) return
    return subscribeLiveSync(() => {
      setSyncTick(n => n + 1)
    }, 10000)
  }, [session])

  useEffect(() => {
    if (!session) { setProjects([]); setProjectId(''); setProjectsLoading(false); return }
    const controller = new AbortController()
    const isInitial = !projects.length
    if (isInitial) {
      setProjectsLoading(true)
      setProjectsError('')
    }
    call('/projects', { token: session.token, signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return
        setProjects(result.projects)
        setProjectId(current => result.projects.some(p => p.sharedId === current) ? current : (result.projects[0]?.sharedId || ''))
        setProjectsError('')
      })
      .catch(error => { if (!controller.signal.aborted && isInitial) setProjectsError(error.message) })
      .finally(() => { if (!controller.signal.aborted && isInitial) setProjectsLoading(false) })
    return () => controller.abort()
  }, [session, projectsRetry, syncTick])

  useEffect(() => {
    setProjectTasks([])
    setLatestBaselineVersion(null)
  }, [projectId])

  useEffect(() => {
    if (!session || !projectId) { setTasksLoading(false); return }
    const controller = new AbortController()
    const isInitial = !projectTasks.length
    if (isInitial) setTasksLoading(true)
    call(`/projects/${encodeURIComponent(projectId)}/tasks`, { token: session.token, signal: controller.signal })
      .then(result => {
        if (!controller.signal.aborted) {
          setProjectTasks(result.tasks)
          setLatestBaselineVersion(result.latestBaselineVersion ?? null)
        }
      })
      .catch(error => { if (!controller.signal.aborted && isInitial) setProjectsError(error.message) })
      .finally(() => { if (!controller.signal.aborted && isInitial) setTasksLoading(false) })
    return () => controller.abort()
  }, [session, projectId, taskListVersion, syncTick])

  const selectedProject = projects.find(project => project.sharedId === projectId)
  const isAdmin = session?.user.role === 'ADMIN'
  const canManage = Boolean(!isAdmin && selectedProject?.role === 'PROJECT_MANAGER')
  const canSite = Boolean(!isAdmin && ['PROJECT_MANAGER', 'SITE_OFFICER'].includes(selectedProject?.role))
  const sections = [
    ...(isAdmin ? [['setup', 'Setup']] : []),
    ...(selectedProject ? [['overview', 'Overview']] : []),
    ...(canManage ? [['planning', 'Planning'], ['workforce', 'Workforce']] : []),
    ...(canSite ? [['site', 'Site updates']] : []),
    ...(selectedProject ? [['reports', 'Reports']] : []),
    ...(canManage ? [['ml', 'Duration estimator']] : [])
  ]

  useEffect(() => {
    if (session && projects.length && !sections.some(([key]) => key === section)) {
      setSection(isAdmin ? 'setup' : 'overview')
    }
  }, [session, projects.length, projectId, section, canManage, canSite, isAdmin])

  useEffect(() => {
    if (!session) return
    const nextHash = formatHashState({ projectId, section, planningPanel, taskId })
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash || window.location.pathname + window.location.search)
    }
  }, [session, projectId, section, planningPanel, taskId])

  useEffect(() => {
    const onHashChange = () => {
      if (!session) return
      const parsed = parseHashState(window.location.hash)
      if (parsed.projectId && parsed.projectId !== projectId) setProjectId(parsed.projectId)
      if (parsed.section) setSection(parsed.section)
      if (parsed.planningPanel) setPlanningPanel(parsed.planningPanel)
      setTaskId(parsed.taskId)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [session, projectId])

  const signOut = () => {
    setSession(null)
    setReportBaselineId('')
    setTaskId('')
    setSection('overview')
    setMenuOpen(false)
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }

  const openTaskById = id => {
    setTaskId(id)
    setVisit(current => current + 1)
  }

  const shell = <main className={session ? 'app-shell' : 'auth-shell'}>
    <header className="app-header"><div className="brand"><BrandMark /><h1>CWS</h1></div>
      {session && <>
        <button ref={menuButtonRef} className="menu-toggle" type="button" aria-controls="main-navigation" aria-expanded={menuOpen} aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'} onClick={() => setMenuOpen(open => !open)}>
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            {menuOpen ? <><line x1="4" y1="4" x2="16" y2="16" /><line x1="16" y1="4" x2="4" y2="16" /></>
              : <><line x1="3" y1="5" x2="17" y2="5" /><line x1="3" y1="10" x2="17" y2="10" /><line x1="3" y1="15" x2="17" y2="15" /></>}
          </svg>
        </button>
        <nav ref={navigationRef} id="main-navigation" className={`workspace-nav${menuOpen ? ' is-open' : ''}`} aria-label="Main navigation">
          {(selectedProject || isAdmin) && sections.map(([key, label]) => <button key={key} type="button"
            aria-current={section === key ? 'page' : undefined} onClick={() => { setSection(key); setTaskId(''); if (key === 'planning') setPlanningPanel('activity'); setSyncTick(n => n + 1); closeMenu() }}>{label}</button>)}
          <div className="mobile-account-info"><span>Signed in as</span><strong>{session.user.loginLabel}</strong></div>
          <button type="button" className="nav-signout" onClick={signOut}><Icon name="logout" />Sign out</button>
        </nav>
        <div className="account"><span>{session.user.loginLabel}</span><button type="button" onClick={signOut}><Icon name="logout" />Sign out</button></div>
      </>}
    </header>
    {session && menuOpen && <button type="button" className="nav-backdrop" aria-label="Close navigation menu" onClick={() => closeMenu(true)} />}

    {!session && resetToken ? <>
      <h2>Reset password</h2>
      <ActionForm button="Save password" pendingLabel="Saving password..." onSave={async values => {
        const result = await call('/auth/recovery/reset', {
          method: 'POST', data: { token: resetToken, newPassword: values.get('newPassword') }
        })
        window.history.replaceState({}, '', window.location.pathname)
        setResetToken('')
        setRecoveryMessage(result.message)
        return result.message
      }}>
        <PasswordInput label="New password" hint="at least 12 characters" name="newPassword" autoComplete="new-password" minLength="12" required />
      </ActionForm>
      <button type="button" onClick={() => { window.history.replaceState({}, '', window.location.pathname); setResetToken('') }}>Back to sign in</button>
    </> : !session && recoveryMode ? <>
      <h2>Recover account</h2>
      {capabilities.mailConfigured ? <>
        <p>Enter your account email to request a password reset link.</p>
        <ActionForm button="Request reset link" pendingLabel="Sending link..." onSave={async values => {
          const result = await call('/auth/recovery/request', {
            method: 'POST', data: { loginLabel: values.get('email') }
          })
          return result.message
        }}>
          <label>Account email<input name="email" type="email" autoComplete="username" required /></label>
        </ActionForm>
      </> : <StatusBanner kind="info" message="Password reset via email is disabled in this environment. Ask an administrator to issue a temporary password in Setup." />}
      <button type="button" onClick={() => setRecoveryMode(false)}>Back to sign in</button>
    </> : !session ? <>
      <h2>Sign in</h2>
      {recoveryMessage && <StatusBanner kind="success" message={recoveryMessage} onDismiss={() => setRecoveryMessage('')} />}
      <ActionForm button="Sign in" pendingLabel="Signing in..." onSave={async values => {
        const signedIn = await call('/auth/login', {
          method: 'POST', data: { loginLabel: values.get('email'), password: values.get('password') }
        })
        setSession(signedIn)
        const parsed = parseHashState(window.location.hash)
        setSection(parsed.section || (signedIn.user.role === 'ADMIN' ? 'setup' : 'overview'))
      }}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <PasswordInput label="Password" name="password" autoComplete="current-password" required />
      </ActionForm>
      <button type="button" onClick={() => setRecoveryMode(true)}>Forgot password?</button>
    </> : <>
      {sessionExpiringSoon && <StatusBanner kind="info"
        message="Your sign-in session expires in under 5 minutes. Save any edits or sign out and back in."
        actionLabel="Sign out now" onAction={signOut} onDismiss={() => setSessionExpiringSoon(false)} />}
      {projectsError && <StatusBanner kind="error" message={projectsError} actionLabel="Retry" onAction={() => { setProjectsRetry(n => n + 1); setTaskListVersion(n => n + 1) }} onDismiss={() => setProjectsError('')} />}
      {projectsLoading && !projects.length && <section><SkeletonLines count={2} label="Loading projects" /></section>}
      {section !== 'ml' && section !== 'setup' && projects.length > 0 && <div className="project-bar">
        <label className="project-switcher">Project<select value={projectId} onChange={event => { setProjectId(event.target.value); setReportBaselineId(''); setTaskId(''); setPlanningPanel('activity'); setMenuOpen(false) }}>
          {projects.map(project => <option key={project.sharedId} value={project.sharedId}>{project.name} ({project.sharedId})</option>)}
        </select></label>
        {selectedProject && <div className="project-context">
          <StatusBadge tone="brand">Role: {formatRoleLabel(selectedProject.role)}</StatusBadge>
          {latestBaselineVersion != null
            ? <StatusBadge tone="ok">Approved schedule: Version {latestBaselineVersion}</StatusBadge>
            : <StatusBadge tone="warn">Draft schedule (not approved)</StatusBadge>}
        </div>}
      </div>}

      <div className="view-stage">
        {!projectsLoading && !projectsError && !projects.length && !isAdmin && <section className="empty-state">
          <h2>No projects assigned yet</h2>
          <p>Your account is active, but no projects have been assigned to it yet. Ask an administrator to assign your project role in Setup.</p>
        </section>}
        {selectedProject && <>
          {section === 'planning' && canManage && planningPanel === 'activity' && !taskId && <div className="planning-toolbar">
            <div>
              <p className="eyebrow">Step 1 · Draft &amp; lock schedule</p>
              <h2>Planning</h2>
            </div>
            <div className="planning-toolbar-actions">
              <button type="button" onClick={() => setShowAddActivity(true)}><Icon name="plus" />Add activity</button>
              <button type="button" onClick={() => setPlanningPanel('baseline')}><Icon name="check" />Approve schedule</button>
            </div>
          </div>}

          {section === 'workforce' && canManage && !taskId && <div className="planning-toolbar">
            <div>
              <p className="eyebrow">Step 2 · Staff approved activities</p>
              <h2>Workforce</h2>
            </div>
          </div>}

          {section === 'site' && canSite && !taskId && <div className="planning-toolbar">
            <div>
              <p className="eyebrow">{canManage ? 'Step 3 · Review & approve field updates' : 'Field reporting'}</p>
              <h2>Site updates</h2>
            </div>
          </div>}

          {section === 'planning' && canManage && planningPanel !== 'activity' && <button type="button" className="planning-back" onClick={() => { setPlanningPanel('activity'); setTaskId('') }}><Icon name="prev" />Back to activities</button>}

          {section === 'reports' && taskId && <>
            <button type="button" className="task-drawer-backdrop" aria-label="Close activity details" onClick={closeReportTask} />
            <div ref={taskDrawerRef} className="task-detail-panel" role="dialog" aria-labelledby="selected-activity-heading">
              <div className="task-header">
                <p className="eyebrow" id="selected-activity-heading">Selected activity</p>
                <button ref={taskDrawerCloseRef} type="button" onClick={closeReportTask}><Icon name="x" />Close</button>
              </div>
              <TaskWorkspace key={`${projectId}-${taskId}-${visit}`} taskId={taskId} tasks={projectTasks}
                onSelectTask={openTaskById} session={session} section="reports" reportBaselineId={reportBaselineId} syncTick={syncTick}
                onTasksChange={() => setTaskListVersion(current => current + 1)}
                openWorkforce={() => setSection('workforce')} openSite={() => setSection('site')} openBaseline={() => { setPlanningPanel('baseline'); setSection('planning') }} />
            </div>
          </>}

          {(section === 'overview' || section === 'reports') && <ProjectReports key={projectId} session={session} projectId={projectId} mode={section}
            projectRole={selectedProject.role}
            baselineId={reportBaselineId} setBaselineId={setReportBaselineId}
            canManage={canManage} projectTasks={projectTasks} syncTick={syncTick} openPlanning={() => { setTaskId(''); setPlanningPanel('activity'); setSection('planning') }}
            openWorkforce={() => { setTaskId(''); setSection('workforce') }}
            openSite={() => { setTaskId(''); setSection('site') }}
            openReports={() => setSection('reports')}
            openTask={(id, targetSection, trigger) => {
              if (trigger) taskReturnFocusRef.current = trigger
              const task = projectTasks.find(row => row.id === Number(id) || row.sharedId === String(id))
              openTaskById(String(task?.sharedId || id))
              setSection(targetSection || (canSite && !canManage ? 'site' : 'reports'))
            }} />}

          {section === 'planning' && canManage && planningPanel === 'baseline' && <ProjectBaselineApproval key={projectId} projectId={projectId}
            projectName={selectedProject.name} token={session.token} openOverview={() => setSection('overview')}
            openWorkforce={() => { setTaskId(''); setSection('workforce') }}
            onApproved={() => setTaskListVersion(current => current + 1)} />}

          {section === 'site' && canManage && !taskId && <PendingUpdatesQueue projectId={projectId} token={session.token} syncTick={syncTick} onOpenTask={openTaskById} />}

          {section === 'ml' && canManage && <MlStudy key={projectId} projectId={projectId} token={session.token} />}

          {(((section === 'planning' && planningPanel === 'activity') || section === 'workforce') && canManage || (section === 'site' && canSite)) && taskId &&
            <TaskWorkspace key={`${projectId}-${taskId}-${visit}`} taskId={taskId} tasks={projectTasks}
              onSelectTask={openTaskById} session={session} section={section} reportBaselineId={reportBaselineId} syncTick={syncTick}
              onTasksChange={() => setTaskListVersion(current => current + 1)}
              onChangeSection={nextSection => { if (nextSection === 'planning') setPlanningPanel('activity'); setSection(nextSection) }}
              openWorkforce={() => setSection('workforce')} openSite={() => setSection('site')} openBaseline={() => { setPlanningPanel('baseline'); setSection('planning') }} />}

          {section === 'planning' && canManage && planningPanel === 'activity' && !taskId && showAddActivity &&
            <ProjectTaskCreation projectId={projectId} tasks={projectTasks} token={session.token} onCancel={() => setShowAddActivity(false)}
              onCreated={id => { setTaskListVersion(current => current + 1); setShowAddActivity(false); openTaskById(id) }} />}

          {(((section === 'planning' && planningPanel === 'activity') || section === 'workforce') && canManage || (section === 'site' && canSite)) && !taskId &&
            <ActivityListSection section={section} canManage={canManage} projectTasks={projectTasks}
              latestBaselineVersion={latestBaselineVersion} tasksLoading={tasksLoading} onSelectTask={openTaskById}
              openBaseline={() => { setTaskId(''); setPlanningPanel('baseline'); setSection('planning') }} />}
        </>}

        {isAdmin && section === 'setup' && <AdminSetup token={session.token} projects={projects} selectedProjectId={projectId} syncTick={syncTick}
          onProjectCreated={project => {
            setProjects(current => [...current, { ...project, role: 'ADMIN' }])
            setProjectId(project.sharedId)
          }}
          onOpenOverview={targetProjectId => {
            setProjectId(targetProjectId)
            setReportBaselineId('')
            setTaskId('')
            setSection('overview')
          }} />}
      </div>
    </>}
  </main>

  return session ? shell : <div className="auth-page">{shell}</div>
}

if (typeof document !== 'undefined' && document.getElementById('root')) {
  createRoot(document.getElementById('root')).render(<StrictMode><AppErrorBoundary><App /></AppErrorBoundary></StrictMode>)
}
