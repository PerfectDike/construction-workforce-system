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
  if (!projectTasks.length) return <p className="empty-state">{section === 'planning' ? 'No activities yet. Select \u201cAdd activity\u201d above to create the first one.' : 'No activities yet. A project manager adds them in Planning.'}</p>

  return <section>
    {section === 'planning' && <div className={`plan-version-status${latestBaselineVersion == null || draftChangedCount > 0 ? ' has-changes' : ''}`}>
      <strong>
        {latestBaselineVersion == null
          ? 'Draft schedule (not approved yet)'
          : draftChangedCount > 0
            ? `Version ${latestBaselineVersion} is approved. ${draftChangedCount} ${draftChangedCount === 1 ? 'activity has' : 'activities have'} unapproved changes.`
            : `Version ${latestBaselineVersion} is approved. No unapproved changes.`}
      </strong>
      <span>
        {latestBaselineVersion == null
          ? 'Add or edit your activities below, then select \u201cApprove schedule\u201d to make Version 1 official.'
          : draftChangedCount > 0
            ? 'Review your changes below, then select \u201cApprove schedule\u201d to save them as a new version.'
            : 'If dates change, edit the activity below, then approve a new version.'}
      </span>
      {(latestBaselineVersion == null || draftChangedCount > 0) && openBaseline &&
        <button type="button" onClick={openBaseline}>Approve schedule</button>}
    </div>}

    {section === 'workforce' && latestBaselineVersion == null && <div className="next-step">
      <strong>Approve the schedule first</strong>
      <p>You can book workers once the project schedule is approved.</p>
      {openBaseline && <button type="button" onClick={openBaseline}><Icon name="arrowRight" />Approve project schedule</button>}
    </div>}

    <div className="section-head-row">
      <div>
        <h3>{section === 'planning' ? 'Activities' : section === 'site' && canManage ? 'All activities' : 'Choose an activity'} ({filtered.length}{showInactive || !inactiveCount ? '' : ` active of ${projectTasks.length}`})</h3>
        {section === 'workforce' && latestBaselineVersion != null && <p className="explanation">Choose an activity to book workers or set availability. Workers are booked against the dates in Version {latestBaselineVersion}.</p>}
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
          {section === 'planning' && <th scope="col">Starts after</th>}
          {(section === 'planning' || section === 'workforce') && <th scope="col">Trades needed</th>}
          {section === 'planning' && <th scope="col">Schedule state</th>}
          {(section === 'workforce' || section === 'site') && <th scope="col">Booked workers</th>}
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
            {section === 'planning' && <td data-label="Starts after"><ExpandableText text={task.predecessorIds?.join(', ')} fallback="None" /></td>}
            {(section === 'planning' || section === 'workforce') && <td data-label="Trades needed"><ExpandableText text={task.skillNames?.join(', ')} fallback="None" /></td>}
            {section === 'planning' && <td data-label="Schedule state" className="nowrap">
              {task.status !== 'WORKING'
                ? <StatusBadge tone="muted">Inactive</StatusBadge>
                : !task.approvedSchedule
                  ? <StatusBadge tone="warn">Draft only</StatusBadge>
                  : isDraftEdited
                    ? <StatusBadge tone="warn">Draft edited</StatusBadge>
                    : <StatusBadge tone="ok">Approved (v{latestBaselineVersion})</StatusBadge>}
            </td>}
            {(section === 'workforce' || section === 'site') && <td data-label="Booked workers" className="nowrap">
              {task.approvedAllocationCount
                ? <StatusBadge tone="ok">{task.approvedAllocationCount} booked{task.approvedAllocationHours ? ` · ${task.approvedAllocationHours} h` : ''}</StatusBadge>
                : isMilestoneTask
                  ? <StatusBadge tone="muted">Milestone</StatusBadge>
                  : section === 'workforce' && notInBaseline
                    ? <StatusBadge tone="warn">Approve schedule first</StatusBadge>
                    : section === 'workforce'
                      ? <StatusBadge tone="warn">Needs workers</StatusBadge>
                      : <StatusBadge tone="muted">None booked</StatusBadge>}
            </td>}
            {section === 'site' && canManage && <td data-label="Pending" className="nowrap">
              {task.pendingUpdateCount ? <StatusBadge tone="warn">{task.pendingUpdateCount} pending</StatusBadge> : '0'}
            </td>}
            {showInactive && <td data-label="Status" className="nowrap">
              <StatusBadge tone={task.status === 'WORKING' ? 'ok' : 'muted'}>{formatStatusLabel(task.status)}</StatusBadge>
            </td>}
            <td data-label="Action">
              {section === 'workforce' && isMilestoneTask ? (
                <span className="explanation">Milestone, no hours</span>
              ) : (
                <button type="button" onClick={() => onSelectTask(task.sharedId || String(task.id))}>
                  <Icon name="arrowRight" />{section === 'planning' ? (task.status === 'WORKING' ? 'Edit plan' : 'View plan')
                    : section === 'workforce' ? (task.approvedAllocationCount ? 'Manage bookings' : 'Book workers')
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
  const [syncFailed, setSyncFailed] = useState(false)
  const [sessionExpiringSoon, setSessionExpiringSoon] = useState(false)
  const [resetToken, setResetToken] = useState(() => new URLSearchParams(window.location.search).get('resetToken') || '')
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [recoveryMessage, setRecoveryMessage] = useState('')
  const menuButtonRef = useRef(null)
  const navigationRef = useRef(null)
  const taskReturnFocusRef = useRef(null)
  const taskDrawerRef = useRef(null)
  const taskDrawerCloseRef = useRef(null)
  const pickLandingRef = useRef(!initialHash.section)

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
        setSyncFailed(false)
        setProjects(result.projects)
        setProjectId(current => result.projects.some(p => p.sharedId === current) ? current : (result.projects[0]?.sharedId || ''))
        setProjectsError('')
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (isInitial) setProjectsError(error.message)
        else setSyncFailed(true)
      })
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
    if (!session || !selectedProject || !pickLandingRef.current) return
    pickLandingRef.current = false
    if (canSite && !canManage && section === 'overview') setSection('site')
  }, [session, selectedProject, canSite, canManage, section])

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
    <header className="app-header"><div className="brand"><BrandMark /><h1><span aria-hidden="true">CWS</span><span className="sr-only">Construction Workforce System</span></h1></div>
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
    {session && syncFailed && <StatusBanner kind="info" message="Can't reach the server to check for new changes. What you see may be out of date. We'll keep trying." />}
    {session && menuOpen && <button type="button" className="nav-backdrop" aria-label="Close navigation menu" onClick={() => closeMenu(true)} />}

    {!session && resetToken ? <>
      <h2>Choose a new password</h2>
      <ActionForm button="Save password" pendingLabel="Saving password..." onSave={async values => {
        const result = await call('/auth/recovery/reset', {
          method: 'POST', data: { token: resetToken, newPassword: values.get('newPassword') }
        })
        window.history.replaceState({}, '', window.location.pathname)
        setResetToken('')
        setRecoveryMessage(result.message)
        return result.message
      }}>
        <PasswordInput label="New password" hint="12 or more characters" name="newPassword" autoComplete="new-password" minLength="12" required />
      </ActionForm>
      <button type="button" onClick={() => { window.history.replaceState({}, '', window.location.pathname); setResetToken('') }}>Back to sign in</button>
    </> : !session && recoveryMode ? <>
      <h2>Forgot your password?</h2>
      {capabilities.mailConfigured ? <>
        <p>Enter the email you sign in with and we will send you a link to choose a new password. The link works for 30 minutes.</p>
        <ActionForm button="Send me a reset link" pendingLabel="Sending..." onSave={async values => {
          const result = await call('/auth/recovery/request', {
            method: 'POST', data: { loginLabel: values.get('email') }
          })
          return result.message
        }}>
          <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        </ActionForm>
      </> : <StatusBanner kind="info" message="Reset links by email are not available here. Ask your administrator for a new temporary password." />}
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
        pickLandingRef.current = !parsed.section
        setSection(parsed.section || (signedIn.user.role === 'ADMIN' ? 'setup' : 'overview'))
      }}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <PasswordInput label="Password" name="password" autoComplete="current-password" required />
      </ActionForm>
      <button type="button" onClick={() => setRecoveryMode(true)}>Forgot password?</button>
    </> : <>
      {sessionExpiringSoon && <StatusBanner kind="info"
        message="You will be signed out in under 5 minutes. Finish what you are doing, then sign in again."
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
              <p className="eyebrow">Step 1 · Plan the activities</p>
              <h2>Planning</h2>
            </div>
            <div className="planning-toolbar-actions">
              <button type="button" onClick={() => setShowAddActivity(true)}><Icon name="plus" />Add activity</button>
              <button type="button" onClick={() => setPlanningPanel('baseline')}><Icon name="check" />Approve schedule</button>
            </div>
          </div>}

          {section === 'workforce' && canManage && !taskId && <div className="planning-toolbar">
            <div>
              <p className="eyebrow">Step 3 · Book workers</p>
              <h2>Workforce</h2>
            </div>
          </div>}

          {section === 'site' && canSite && !taskId && <div className="planning-toolbar">
            <div>
              {canManage && <p className="eyebrow">Step 4 · Review site reports</p>}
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
          onProjectsChanged={() => setSyncTick(n => n + 1)}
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
