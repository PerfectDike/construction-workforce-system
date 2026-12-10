const api = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) ?? '/api'

export const day = value => value?.slice(0, 10) ?? ''

export function readableDay(value) {
  const iso = day(value)
  if (!validDay(iso)) return ''
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${iso}T00:00:00Z`))
}

export function formatVarianceLabel(varianceDays) {
  if (varianceDays == null) return 'Pending finish'
  const count = Number(varianceDays)
  if (count === 0) return 'On time'
  const abs = Math.abs(count)
  const unit = abs === 1 ? 'day' : 'days'
  return count > 0 ? `${abs} ${unit} late` : `${abs} ${unit} early`
}

const SYNC_CHANNEL_NAME = 'cws-live-sync'
let syncChannel = null
function getSyncChannel() {
  if (syncChannel || typeof BroadcastChannel === 'undefined') return syncChannel
  try {
    syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME)
  } catch {
    syncChannel = null
  }
  return syncChannel
}

export function notifyLiveSync() {
  const stamp = String(Date.now())
  try { getSyncChannel()?.postMessage({ stamp }) } catch {}
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SYNC_CHANNEL_NAME, stamp)
  } catch {}
}

export function subscribeLiveSync(onSync, intervalMs = 10000) {
  if (typeof window === 'undefined') return () => {}
  let lastRun = 0
  const trigger = () => {
    const now = Date.now()
    if (now - lastRun < 400) return
    lastRun = now
    onSync()
  }
  const onVisibility = () => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') trigger()
  }
  const onStorage = event => {
    if (event.key === SYNC_CHANNEL_NAME) trigger()
  }
  const channel = getSyncChannel()
  const onMessage = () => trigger()
  channel?.addEventListener?.('message', onMessage)
  window.addEventListener('focus', trigger)
  window.addEventListener('storage', onStorage)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
  const timer = intervalMs > 0 ? window.setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') trigger()
  }, intervalMs) : null
  return () => {
    channel?.removeEventListener?.('message', onMessage)
    window.removeEventListener('focus', trigger)
    window.removeEventListener('storage', onStorage)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    if (timer) window.clearInterval(timer)
  }
}

export function friendlyError(error) {
  const details = error?.details || {}
  if (error?.code === 'DEPENDENCY_DATE_CONFLICT' && details.predecessor && details.successor) {
    const before = details.predecessor
    const after = details.successor
    return `${after.id} · ${after.title} starts on ${readableDay(after.startDate)}, but it follows ${before.id} · ${before.title}, which finishes on ${readableDay(before.finishDate)}. Start ${after.id} on ${readableDay(details.earliestStart)} or later, or change the activity order.`
  }
  if (error?.code === 'CIRCULAR_DEPENDENCY') {
    const route = details.activities?.map(row => row.id).join(' → ')
    return route
      ? `These activities would depend on each other in a loop: ${route}. Remove one “Must follow” link so there is a clear first activity.`
      : 'These activities would depend on each other in a loop. Remove one “Must follow” link so there is a clear first activity.'
  }
  const messages = {
    SELF_DEPENDENCY: 'An activity cannot follow itself. Choose a different activity.',
    TASK_INACTIVE: 'This activity is inactive. Reactivate it in Planning before assigning or editing worker hours.',
    OUTSIDE_APPROVED_DATES: 'Pick a date within this activity’s approved dates. Checkpoint milestones cannot take worker hours.',
    SKILL_MISMATCH: 'This worker is missing a skill required for the activity. Choose another worker or review the required skills.',
    AVAILABILITY_UNKNOWN: 'No availability is recorded for this worker on this date. Set their availability before allocating hours.',
    OVER_CAPACITY: 'These hours exceed the worker’s remaining availability on this date. Reduce the hours or choose another worker or date.',
    ALLOCATION_UNCHANGED: 'Change the worker, work date, or hours before saving.',
    ALLOCATION_CHANGED: 'Someone already changed or cancelled this worker booking. Refresh the page to see the latest bookings.',
    ALLOCATION_HAS_UPDATES: 'A site report is linked to this worker booking. Reject or withdraw that report in Site updates first, then change the booking.',
    DUPLICATE_UPDATE: details.status === 'APPROVED'
      ? 'This work already has an approved report. To change it, send a correction and choose that report as the one you are correcting.'
      : 'A report for this work is already waiting for the project manager. Wait for their decision before sending another.',
    STALE_CORRECTION: 'The report you are correcting was changed by someone else. Refresh the page, then try again.',
    INVALID_CORRECTION: 'Choose the current approved report for this activity and day as the one you are correcting.',
    BASELINE_UNCHANGED: 'The working schedule has not changed. Edit and save an activity before approving another version.',
    BASELINE_REQUIRED: 'This activity is not on the approved schedule yet. A project manager needs to approve the schedule before anyone can report on it.',
    SELF_APPROVAL: 'You sent this report, so another manager must approve it.',
    UNAUTHENTICATED: 'Please sign in again.',
    INVALID_CREDENTIALS: 'Email or password is incorrect.',
    TOO_MANY_ATTEMPTS: 'Too many tries. Please wait 15 minutes, then try again.',
    FORBIDDEN: 'Your account does not have access to this. Ask your administrator if you need it.',
    NOT_FOUND: 'We could not find that. It may have been removed. Refresh the page.',
    TASK_NOT_FOUND: 'This activity could not be found. It may have been removed. Refresh the page.',
    PROJECT_NOT_FOUND: 'This project could not be found, or you are no longer on it. Refresh the page.',
    WORKER_NOT_FOUND: 'This worker is no longer in the directory. Refresh the page and choose another worker.',
    ALLOCATION_NOT_FOUND: 'This worker booking no longer exists. Refresh the page.',
    BASELINE_NOT_FOUND: 'That schedule version no longer exists. Choose another version.',
    INVALID_BASELINE: 'That schedule version no longer exists. Choose another version.',
    ACCOUNT_EXISTS: 'An account with this email already exists.',
    TASK_EXISTS: 'An activity with this ID already exists. Use a different ID.',
    TASK_WORKING: 'This activity is already active.',
    INVALID_JSON: 'Something went wrong. Refresh the page and try again.',
    INVALID_PROJECT: 'Something went wrong. Refresh the page and try again.'
  }
  return messages[error?.code] || error?.message || 'Something went wrong. Try again.'
}

const ROLE_LABELS = {
  ADMIN: 'Administrator',
  PROJECT_MANAGER: 'Project manager',
  SITE_OFFICER: 'Site officer',
  VIEWER: 'Viewer'
}

const STATUS_LABELS = {
  APPROVED: 'Approved',
  SUBMITTED: 'Awaiting approval',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  SUPERSEDED: 'Superseded',
  REVISED: 'Revised',
  CANCELLED: 'Cancelled',
  WORKING: 'Working',
  INACTIVE: 'Inactive'
}

export function formatRoleLabel(role) {
  if (!role) return ''
  if (ROLE_LABELS[role]) return ROLE_LABELS[role]
  const plain = String(role).replaceAll('_', ' ').toLowerCase()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

export function formatStatusLabel(status) {
  if (!status) return ''
  if (STATUS_LABELS[status]) return STATUS_LABELS[status]
  const plain = String(status).replaceAll('_', ' ').toLowerCase()
  return plain.charAt(0).toUpperCase() + plain.slice(1)
}

export const validDay = value =>
  /^\d{4}-\d{2}-\d{2}$/.test(value || '') &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

export async function call(path, { token, method = 'GET', data, signal } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (data !== undefined) headers['Content-Type'] = 'application/json'
  let response
  try {
    response = await fetch(`${api}${path}`, {
      method,
      headers,
      signal,
      cache: 'no-store',
      body: data === undefined ? undefined : JSON.stringify(data)
    })
  } catch (err) {
    // Preserve cancellation for component cleanup; surface other network failures to the UI.
    if (err?.name === 'AbortError') throw err
    throw new Error('Unable to reach the server. Check your connection and try again.')
  }
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = null
  }
  if (!response.ok) {
    if (response.status === 401 && token && !path.startsWith('/auth/login')) {
      throw new Error('Your session has expired. Sign in again.')
    }
    if (!body?.error) {
      console.error(`Request to ${path} failed with ${response.status}`, text.slice(0, 500))
      throw new Error(response.status >= 500 || response.status === 404
        ? 'Something went wrong on our side. Your last change may not have saved. Refresh the page and check.'
        : 'Something went wrong. Refresh the page and try again.')
    }
    const error = new Error(body.error.message || 'Something went wrong. Refresh the page and try again.')
    error.code = body.error.code
    error.details = body.error.details
    error.message = friendlyError(error)
    throw error
  }
  if (body === null) throw new Error('Something went wrong on our side. Refresh the page and try again.')
  if (method !== 'GET' && method !== 'HEAD' && !path.startsWith('/auth/login') && !path.endsWith('/ml/estimate')) {
    notifyLiveSync()
  }
  return body
}

export function validateWorkingPlan(values, taskId) {
  const errors = {}
  const start = values.get('startDate')
  const finish = values.get('finishDate')
  if (!values.get('title')?.trim()) errors.title = 'Enter an activity title.'
  if (!validDay(start)) errors.startDate = 'Enter a valid start date.'
  if (!validDay(finish)) errors.finishDate = 'Enter a valid finish date.'
  else if (validDay(start) && finish < start) errors.finishDate = 'Finish date must not precede start date.'
  else if (values.has('isMilestone') && validDay(start) && finish !== start) errors.finishDate = 'A milestone uses one date.'
  const ids = (values.get('predecessors') || '').split(',').map(id => id.trim().toUpperCase()).filter(Boolean)
  if (new Set(ids).size !== ids.length) errors.predecessors = 'List each predecessor once.'
  else if (ids.includes(String(taskId).toUpperCase())) errors.predecessors = 'An activity cannot depend on itself.'
  return errors
}

export function validateNewTask(values) {
  const errors = {}
  const code = values.get('taskCode')?.trim().toUpperCase() || ''
  if (!/^T\d{3,}$/.test(code)) errors.taskCode = 'Use T followed by 3 or more digits (for example T107).'
  const start = values.get('newStartDate')
  const finish = values.get('newFinishDate')
  if (!values.get('newTitle')?.trim()) errors.newTitle = 'Enter an activity title.'
  if (!validDay(start)) errors.newStartDate = 'Enter a valid start date.'
  if (!validDay(finish)) errors.newFinishDate = 'Enter a valid finish date.'
  else if (validDay(start) && finish < start) errors.newFinishDate = 'Finish date must not precede start date.'
  else if (values.has('newMilestone') && validDay(start) && finish !== start) errors.newFinishDate = 'A milestone uses one date.'
  const ids = (values.get('newPredecessors') || '').split(',').map(id => id.trim().toUpperCase()).filter(Boolean)
  if (new Set(ids).size !== ids.length) errors.newPredecessors = 'List each predecessor once.'
  else if (code && ids.includes(code)) errors.newPredecessors = 'An activity cannot depend on itself.'
  return errors
}

export function planChangeSummary(beforeText, afterText) {
  try {
    const before = JSON.parse(beforeText)
    const after = JSON.parse(afterText)
    const labels = {
      title: 'title',
      startDate: 'start date',
      finishDate: 'finish date',
      isMilestone: 'milestone status'
    }
    const changed = Object.entries(labels)
      .filter(([key]) => before[key] !== after[key])
      .map(([, label]) => label)
    if (JSON.stringify(before.predecessorIds || []) !== JSON.stringify(after.predecessorIds || [])) {
      changed.push('predecessor links')
    }
    const prevSkills = [...(before.skillIds || [])].sort((a, b) => a - b)
    const nextSkills = [...(after.skillIds || [])].sort((a, b) => a - b)
    if (JSON.stringify(prevSkills) !== JSON.stringify(nextSkills)) {
      changed.push('required skills')
    }
    return changed.length ? `Changed ${changed.join(', ')}` : 'Saved without field changes'
  } catch {
    return 'Plan changed'
  }
}

export function baselineScheduleChanges(workingTasks = [], baseline) {
  const active = workingTasks.filter(task => task.status === 'WORKING')
  if (!baseline) return {
    hasChanges: active.length > 0,
    items: active.length ? [`Initial baseline with ${active.length} working ${active.length === 1 ? 'activity' : 'activities'}.`] : []
  }

  const previous = baseline.tasks || []
  const currentById = new Map(active.map(task => [Number(task.id), task]))
  const previousById = new Map(previous.map(task => [Number(task.taskId), task]))
  const items = []
  for (const task of active) {
    const code = task.sharedId || task.taskCode
    const before = previousById.get(Number(task.id))
    if (!before) { items.push(`${code} will be added.`); continue }
    const changed = []
    if (task.title !== before.title) changed.push('title')
    if (day(task.startDate) !== day(before.startDate)) changed.push('start date')
    if (day(task.finishDate) !== day(before.finishDate)) changed.push('finish date')
    if (Boolean(task.isMilestone) !== Boolean(before.isMilestone)) changed.push('milestone status')
    if (changed.length) items.push(`${code}: ${changed.join(', ')} changed.`)
  }
  for (const task of previous) {
    if (!currentById.has(Number(task.taskId))) items.push(`${task.taskCode} will be removed from the baseline.`)
  }

  const taskRef = new Map([...active.map(task => [Number(task.id), task.sharedId || task.taskCode]), ...previous.map(task => [Number(task.taskId), task.taskCode])])
  const currentDependencies = active.flatMap(task => (task.predecessorIds || []).map(predecessor => `${predecessor}>${task.sharedId || task.taskCode}`)).sort()
  const previousDependencies = (baseline.dependencies || []).map(edge => `${taskRef.get(Number(edge.predecessorId)) || edge.predecessorId}>${taskRef.get(Number(edge.successorId)) || edge.successorId}`).sort()
  if (JSON.stringify(currentDependencies) !== JSON.stringify(previousDependencies)) items.push('Activity dependency links changed.')
  return { hasChanges: items.length > 0, items }
}

export function safeCsvCell(value) {
  const raw = value == null ? '' : String(value)
  const isNumber = typeof value === 'number' && Number.isFinite(value)
  const protectedText = !isNumber && /^[=+@\-\t\r]/.test(raw) ? `'${raw}` : raw
  return `"${protectedText.replaceAll('"', '""')}"`
}

const CSV_STATUS = { finished: 'Finished', unfinished: 'In progress', not_reported: 'No update yet' }

export function buildProjectCsv(report) {
  const columns = [
    'Project', 'Plan version', 'Status as at', 'Hours counted from', 'Hours counted to',
    'Activity ID', 'Activity', 'Status', 'Progress %', 'Planned finish', 'Actual finish',
    'Days late (negative = early)', 'Hours booked', 'Hours worked (approved)'
  ]
  const rows = report.tasks.map(row => [
    report.project.name || report.project.sharedId,
    report.baseline.versionNo,
    report.reportDate,
    report.from,
    report.to,
    row.taskId,
    row.title,
    row.overdue && row.status === 'unfinished' ? 'Overdue' : (CSV_STATUS[row.status] || row.status),
    row.progressPercent == null ? '' : row.progressPercent,
    day(row.baselineFinish),
    day(row.actualFinish),
    row.finishVarianceDays,
    row.plannedHours,
    row.recordedHours
  ])
  return [columns, ...rows].map(row => row.map(safeCsvCell).join(',')).join('\r\n')
}

export function parseHashState(hashText) {
  const clean = (hashText || '').replace(/^#/, '')
  const params = new URLSearchParams(clean)
  const validSections = new Set(['setup', 'overview', 'planning', 'workforce', 'site', 'reports', 'ml'])
  const validPanels = new Set(['activity', 'baseline', 'accounts'])
  const tab = params.get('tab')
  const panel = params.get('panel')
  return {
    projectId: params.get('project') || '',
    section: validSections.has(tab) ? tab : '',
    planningPanel: validPanels.has(panel) ? panel : 'activity',
    taskId: params.get('task') || ''
  }
}

export function formatHashState({ projectId, section, planningPanel, taskId }) {
  const params = new URLSearchParams()
  if (projectId) params.set('project', projectId)
  if (section) params.set('tab', section)
  if (section === 'planning' && planningPanel && planningPanel !== 'activity') params.set('panel', planningPanel)
  if (taskId && ['planning', 'workforce', 'site', 'reports'].includes(section)) params.set('task', taskId)
  const encoded = params.toString()
  return encoded ? `#${encoded}` : ''
}
