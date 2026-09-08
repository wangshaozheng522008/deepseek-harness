// DeepSeek Harness sidebar chat webview.
// Receives ExtensionToWebviewMessage via postMessage; sends WebviewToExtensionMessage
// back to the extension host through acquireVsCodeApi().

/// <reference lib="dom" />

const vscode = acquireVsCodeApi()

const messagesEl = /** @type {HTMLDivElement} */ (document.getElementById('messages'))
const inputEl = /** @type {HTMLTextAreaElement} */ (document.getElementById('input'))
const sendBtn = /** @type {HTMLButtonElement} */ (document.getElementById('send'))
const pluginBtn = /** @type {HTMLButtonElement} */ (document.getElementById('plugin-btn'))
const modelMenuBtn = /** @type {HTMLButtonElement} */ (document.getElementById('model-menu-button'))
const modelMenu = /** @type {HTMLDivElement} */ (document.getElementById('model-menu'))
const modelLabel = /** @type {HTMLElement} */ (document.getElementById('model-label'))
const effortLabel = /** @type {HTMLElement} */ (document.getElementById('effort-label'))
const sessionSelect = /** @type {HTMLSelectElement} */ (document.getElementById('session-select'))
const newSessionBtn = /** @type {HTMLButtonElement} */ (document.getElementById('new-session'))
const deleteSessionBtn = /** @type {HTMLButtonElement} */ (document.getElementById('delete-session'))
const pluginDialog = /** @type {HTMLDivElement} */ (document.getElementById('plugin-dialog'))
const pluginList = /** @type {HTMLDivElement} */ (document.getElementById('plugin-list'))
const pluginSummary = /** @type {HTMLParagraphElement} */ (document.getElementById('plugin-summary'))
const pluginIncomplete = /** @type {HTMLParagraphElement} */ (document.getElementById('plugin-incomplete'))
const pluginCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById('plugin-close'))
const contextUsageEl = /** @type {HTMLElement} */ (document.getElementById('context-usage'))
const contextDetailEl = /** @type {HTMLElement} */ (document.getElementById('context-detail'))
const sessionInputTokensEl = /** @type {HTMLElement} */ (document.getElementById('session-input-tokens'))
const sessionOutputTokensEl = /** @type {HTMLElement} */ (document.getElementById('session-output-tokens'))
const cacheHitEl = /** @type {HTMLElement} */ (document.getElementById('cache-hit'))

// Deduplication: prevent rendering the same message twice even if we get duplicate events
const renderedMessageIds = new Set()
let activeSessionId
let sessionRunning = false
let sessionLoading = false
let sessionCount = 0

function updateSessionControls() {
  const hasActiveSession = activeSessionId !== undefined && activeSessionId !== ''
  const busy = sessionRunning || sessionLoading
  sessionSelect.disabled = busy || sessionCount === 0
  newSessionBtn.disabled = busy
  deleteSessionBtn.disabled = busy || !hasActiveSession
}

/** @param {Array<{ id: string, title: string, updatedAt: number }>} sessions */
function setSessions(sessions) {
  sessionCount = sessions.length
  sessionSelect.replaceChildren()
  if (sessions.length === 0) {
    const option = document.createElement('option')
    option.value = ''
    option.textContent = 'No conversations'
    sessionSelect.appendChild(option)
    activeSessionId = undefined
  } else {
    for (const session of sessions) {
      const option = document.createElement('option')
      option.value = session.id
      option.textContent = session.title
      option.title = session.id
      sessionSelect.appendChild(option)
    }
    if (activeSessionId !== undefined && sessions.some(session => session.id === activeSessionId)) {
      sessionSelect.value = activeSessionId
    } else {
      sessionSelect.selectedIndex = -1
    }
  }
  updateSessionControls()
}

/** @param {Array<import('./types').ChatMessage>} messages */
function renderMessages(messages) {
  messagesEl.replaceChildren()
  renderedMessageIds.clear()
  for (const message of messages) appendMessage(message)
}

/** @param {Array<{ id: string, enabled: boolean }>} plugins @param {boolean} complete */
function showPlugins(plugins, complete) {
  pluginList.replaceChildren()
  const enabledCount = plugins.filter(plugin => plugin.enabled).length
  const disabledCount = plugins.length - enabledCount
  pluginSummary.textContent = `${enabledCount} enabled · ${disabledCount} disabled`
  pluginIncomplete.hidden = complete

  for (const enabled of [true, false]) {
    const entries = plugins.filter(plugin => plugin.enabled === enabled)
    const group = document.createElement('section')
    group.className = 'plugin-group'
    const heading = document.createElement('h3')
    heading.textContent = enabled ? `Enabled (${entries.length})` : `Disabled (${entries.length})`
    group.appendChild(heading)
    if (entries.length === 0) {
      const empty = document.createElement('p')
      empty.className = 'plugin-empty'
      empty.textContent = 'None'
      group.appendChild(empty)
    } else {
      for (const plugin of entries) {
        const row = document.createElement('div')
        row.className = `plugin-row ${enabled ? 'plugin-enabled' : 'plugin-disabled'}`
        const indicator = document.createElement('span')
        indicator.className = 'plugin-indicator'
        indicator.setAttribute('aria-hidden', 'true')
        const name = document.createElement('span')
        name.className = 'plugin-name'
        name.textContent = plugin.id
        const status = document.createElement('span')
        status.className = 'plugin-status'
        status.textContent = enabled ? 'Enabled' : 'Disabled'
        row.append(indicator, name, status)
        group.appendChild(row)
      }
    }
    pluginList.appendChild(group)
  }
  pluginDialog.hidden = false
  pluginCloseBtn.focus()
}

function closePluginDialog() {
  pluginDialog.hidden = true
  pluginBtn.focus()
}

/** @param {HTMLElement | undefined} except */
function closeControlMenus(except) {
  for (const [button, menu] of [[modelMenuBtn, modelMenu]]) {
    if (menu === except) continue
    menu.hidden = true
    button.setAttribute('aria-expanded', 'false')
  }
}

/** @param {HTMLButtonElement} button @param {HTMLElement} menu */
function toggleControlMenu(button, menu) {
  const willOpen = menu.hidden
  closeControlMenus(willOpen ? menu : undefined)
  menu.hidden = !willOpen
  button.setAttribute('aria-expanded', String(willOpen))
}

/** @param {HTMLElement} menu @param {HTMLElement} selected */
function markSelected(menu, selected) {
  for (const option of menu.querySelectorAll('[aria-checked]')) {
    option.classList.toggle('selected', option === selected)
    option.setAttribute('aria-checked', String(option === selected))
  }
}

/** @param {number} value */
function formatTokens(value) {
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

/** @param {{ contextTokens?: number, contextWindow?: number, sessionInputTokens: number, sessionOutputTokens: number, cacheHitRate?: number }} metrics */
function showUsageMetrics(metrics) {
  const hasContext = metrics.contextTokens !== undefined && metrics.contextWindow !== undefined
    && metrics.contextWindow > 0
  contextUsageEl.textContent = hasContext
    ? `${(metrics.contextTokens / metrics.contextWindow * 100).toFixed(1)}%`
    : '--'
  contextDetailEl.textContent = metrics.contextTokens === undefined
    ? '-- / --'
    : `${formatTokens(metrics.contextTokens)} / ${metrics.contextWindow === undefined ? '--' : formatTokens(metrics.contextWindow)}`
  sessionInputTokensEl.textContent = metrics.sessionInputTokens > 0 ? formatTokens(metrics.sessionInputTokens) : '--'
  sessionOutputTokensEl.textContent = metrics.sessionOutputTokens > 0 ? formatTokens(metrics.sessionOutputTokens) : '--'
  cacheHitEl.textContent = metrics.cacheHitRate === undefined
    ? '--'
    : `${(metrics.cacheHitRate * 100).toFixed(1)}%`
}

/** @param {HTMLElement} element @param {string} text */
function renderMarkdown(element, text) {
  const markdown = globalThis.marked
  const purifier = globalThis.DOMPurify
  if (typeof markdown?.parse !== 'function' || typeof purifier?.sanitize !== 'function') {
    element.textContent = text
    return
  }
  const rendered = markdown.parse(text, { async: false, breaks: true, gfm: true })
  element.innerHTML = purifier.sanitize(rendered, {
    FORBID_ATTR: ['style'],
    FORBID_TAGS: ['button', 'embed', 'form', 'iframe', 'object', 'option', 'select', 'style', 'textarea'],
    USE_PROFILES: { html: true },
  })
  for (const link of element.querySelectorAll('a[href]')) {
    link.setAttribute('target', '_blank')
    link.setAttribute('rel', 'noopener noreferrer')
  }
}

messagesEl.addEventListener('click', (event) => {
  const link = event.target instanceof Element ? event.target.closest('.markdown-body a[href]') : null
  if (!(link instanceof HTMLAnchorElement)) return
  const href = link.getAttribute('href')
  if (href === null || !/^(https?:|mailto:)/iu.test(href)) return
  event.preventDefault()
  vscode.postMessage({ type: 'openExternal', href })
})

/** @param {HTMLElement} card @param {string[]} selected @param {string|undefined} custom */
function showQuestionAnswer(card, selected, custom) {
  const controls = card.querySelector('.question-controls')
  if (controls !== null) controls.remove()
  const answerText = custom ?? (selected.join(', ') || 'No selection')
  const answer = document.createElement('div')
  answer.className = 'question-answer'
  answer.textContent = answerText
  card.querySelector('.question-body')?.appendChild(answer)
  const summary = card.querySelector('.question-summary')
  const summaryAnswer = card.querySelector('.question-summary-answer')
  if (summary instanceof HTMLButtonElement && summaryAnswer !== null) {
    summary.hidden = false
    summary.setAttribute('aria-expanded', 'false')
    summaryAnswer.textContent = answerText
  }
  card.classList.add('answered', 'collapsed')
}

/** @param {import('./types').UserQuestion} question */
function renderUserQuestion(question) {
  const card = document.createElement('section')
  card.className = 'question-card'
  card.dataset.questionId = question.id

  const summary = document.createElement('button')
  summary.type = 'button'
  summary.className = 'question-summary'
  summary.hidden = true
  const summaryLabel = document.createElement('span')
  summaryLabel.className = 'question-summary-label'
  summaryLabel.textContent = question.header ?? question.question
  const summaryAnswer = document.createElement('span')
  summaryAnswer.className = 'question-summary-answer'
  summary.append(summaryLabel, summaryAnswer)
  summary.addEventListener('click', () => {
    const collapsed = card.classList.toggle('collapsed')
    summary.setAttribute('aria-expanded', String(!collapsed))
  })
  const body = document.createElement('div')
  body.className = 'question-body'
  card.append(summary, body)

  if (question.header !== undefined) {
    const header = document.createElement('div')
    header.className = 'question-header'
    header.textContent = question.header
    body.appendChild(header)
  }
  const title = document.createElement('div')
  title.className = 'question-title'
  title.textContent = question.question
  body.appendChild(title)
  if (question.detail !== undefined) {
    const detail = document.createElement('div')
    detail.className = 'question-detail'
    detail.textContent = question.detail
    body.appendChild(detail)
  }
  if (question.answer !== undefined) {
    showQuestionAnswer(card, question.answer.selected, question.answer.custom)
    return card
  }

  const controls = document.createElement('div')
  controls.className = 'question-controls'
  const submit = (selected, custom) => {
    for (const control of controls.querySelectorAll('button, input, textarea')) control.disabled = true
    vscode.postMessage({
      type: 'answerQuestion',
      id: question.id,
      selected,
      ...(custom === undefined ? {} : { custom }),
    })
  }

  if (question.options !== undefined && question.options.length > 0) {
    const selected = new Set()
    const customInput = document.createElement('input')
    const confirm = document.createElement('button')
    const updateConfirm = () => {
      confirm.disabled = selected.size === 0 && customInput.value.trim() === ''
    }
    for (const option of question.options) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'question-option'
      button.setAttribute('aria-pressed', 'false')
      const label = document.createElement('span')
      label.className = 'question-option-label'
      label.textContent = option.label
      button.appendChild(label)
      if (option.description !== undefined) {
        const description = document.createElement('span')
        description.className = 'question-option-description'
        description.textContent = option.description
        button.appendChild(description)
      }
      button.addEventListener('click', () => {
        if (!question.multiSelect) {
          submit([option.label])
          return
        }
        if (selected.has(option.label)) selected.delete(option.label)
        else selected.add(option.label)
        button.classList.toggle('selected', selected.has(option.label))
        button.setAttribute('aria-pressed', String(selected.has(option.label)))
        updateConfirm()
      })
      controls.appendChild(button)
    }
    customInput.type = 'text'
    customInput.className = 'question-custom-input'
    customInput.placeholder = 'Other answer'
    customInput.addEventListener('input', updateConfirm)
    confirm.type = 'button'
    confirm.className = 'question-submit'
    confirm.textContent = question.multiSelect ? 'Confirm selection' : 'Submit answer'
    confirm.disabled = true
    confirm.addEventListener('click', () => {
      const custom = customInput.value.trim()
      submit([...selected], custom === '' ? undefined : custom)
    })
    customInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || confirm.disabled) return
      event.preventDefault()
      confirm.click()
    })
    controls.append(customInput, confirm)
  } else {
    const input = document.createElement('textarea')
    input.className = 'question-input'
    input.rows = 2
    input.placeholder = 'Type your answer'
    const confirm = document.createElement('button')
    confirm.type = 'button'
    confirm.className = 'question-submit'
    confirm.textContent = 'Submit answer'
    confirm.disabled = true
    input.addEventListener('input', () => {
      confirm.disabled = input.value.trim() === ''
    })
    confirm.addEventListener('click', () => submit([], input.value.trim()))
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || confirm.disabled) return
      event.preventDefault()
      confirm.click()
    })
    controls.append(input, confirm)
  }
  body.appendChild(controls)
  return card
}

/** Insert a question immediately below the latest Thinking block. */
function insertQuestionMessage(message) {
  const reasoningMessages = messagesEl.querySelectorAll('.message-reasoning')
  let anchor = reasoningMessages.item(reasoningMessages.length - 1)
  if (!(anchor instanceof HTMLElement)) {
    messagesEl.appendChild(message)
    return
  }
  while (anchor.nextElementSibling?.classList.contains('message-question') === true) {
    anchor = /** @type {HTMLElement} */ (anchor.nextElementSibling)
  }
  anchor.after(message)
}

/**
 * Append one chat message to the view.
 * @param {import('./types').ChatMessage} message
 */
function appendMessage(message) {
  // Skip if this message id was already rendered, fix duplicate messages from session tree replay
  if (renderedMessageIds.has(message.id)) {
    return
  }
  renderedMessageIds.add(message.id)

  const el = document.createElement('div')
  el.className = `message message-${message.role}`
  el.dataset.id = message.id

  if (message.userQuestion !== undefined) {
    el.classList.add('message-question')
    el.appendChild(renderUserQuestion(message.userQuestion))
  } else if (message.role === 'reasoning') {
    const toggle = document.createElement('div')
    toggle.className = 'reasoning-toggle collapsed'
    toggle.dataset.status = message.reasoningStatus ?? 'completed'
    const status = document.createElement('span')
    status.className = 'reasoning-status'
    status.textContent = toggle.dataset.status === 'thinking' ? 'Thinking' : 'Thinking 已完成'
    toggle.setAttribute('role', 'button')
    toggle.setAttribute('tabindex', '0')
    toggle.setAttribute('aria-expanded', 'false')
    const body = document.createElement('div')
    body.className = 'reasoning-body markdown-body collapsed'
    renderMarkdown(body, message.text)
    const toggleReasoning = () => {
      toggle.classList.toggle('collapsed')
      body.classList.toggle('collapsed')
      toggle.setAttribute('aria-expanded', String(!body.classList.contains('collapsed')))
    }
    toggle.addEventListener('click', toggleReasoning)
    toggle.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      toggleReasoning()
    })
    toggle.appendChild(status)
    el.appendChild(toggle)
    el.appendChild(body)
    // Update cached reference for streaming reasoning updates.
    el.dataset.textSelector = '.reasoning-body'
  } else {
    const textEl = document.createElement('div')
    textEl.className = 'message-text'
    if (message.role === 'assistant' || message.role === 'user') {
      textEl.classList.add('markdown-body')
      renderMarkdown(textEl, message.text)
    } else {
      textEl.textContent = message.text
    }
    el.appendChild(textEl)
    el.dataset.textSelector = '.message-text'
  }

  if (message.pendingApproval !== undefined) {
    const bar = document.createElement('div')
    bar.className = 'approval-bar'
    bar.dataset.approvalId = message.pendingApproval.id
    const allow = document.createElement('button')
    allow.type = 'button'
    allow.textContent = 'Allow once'
    allow.addEventListener('click', () => vscode.postMessage({ type: 'approve', id: message.pendingApproval.id }))
    const deny = document.createElement('button')
    deny.type = 'button'
    deny.textContent = 'Deny'
    deny.addEventListener('click', () => vscode.postMessage({ type: 'deny', id: message.pendingApproval.id }))
    bar.appendChild(allow)
    bar.appendChild(deny)
    el.appendChild(bar)
  }
  if (message.userQuestion !== undefined) insertQuestionMessage(el)
  else messagesEl.appendChild(el)
  messagesEl.scrollTop = messagesEl.scrollHeight
}

/**
 * Update an existing message's text (streaming append).
 * @param {string} id
 * @param {string} text
 * @param {'thinking'|'completed'|undefined} reasoningStatus
 */
function updateMessage(id, text, reasoningStatus) {
  const wrapper = messagesEl.querySelector(`[data-id="${cssEscape(id)}"]`)
  if (wrapper !== null) {
    if (reasoningStatus !== undefined) {
      const toggle = wrapper.querySelector('.reasoning-toggle')
      const status = wrapper.querySelector('.reasoning-status')
      if (toggle instanceof HTMLElement) toggle.dataset.status = reasoningStatus
      if (status !== null) status.textContent = reasoningStatus === 'thinking' ? 'Thinking' : 'Thinking 已完成'
    }
    const selector = wrapper.dataset.textSelector ?? '.message-text'
    const el = wrapper.querySelector(selector)
    if (el !== null) {
      if (el.classList.contains('markdown-body')) renderMarkdown(/** @type {HTMLElement} */ (el), text)
      else el.textContent = text
      messagesEl.scrollTop = messagesEl.scrollHeight
      return
    }
  }
  appendMessage({ id, role: 'assistant', text })
}

/**
 * Dismiss a resolved approval card.
 * @param {string} id
 */
function approvalResolved(id) {
  const bar = messagesEl.querySelector(`[data-approval-id="${cssEscape(id)}"]`)
  if (bar !== null) bar.remove()
}

/** @param {string} id @param {string[]} selected @param {string|undefined} custom */
function userQuestionResolved(id, selected, custom) {
  const card = messagesEl.querySelector(`[data-question-id="${cssEscape(id)}"]`)
  if (card instanceof HTMLElement) showQuestionAnswer(card, selected, custom)
}

/** @param {string} str */
function cssEscape(str) {
  return str.replace(/["\\]/g, '\\$&')
}

window.addEventListener('message', (event) => {
  const msg = event.data
  switch (msg.type) {
    case 'appendMessage':
      appendMessage(msg.message)
      break
    case 'updateMessage':
      updateMessage(msg.id, msg.text, msg.reasoningStatus)
      break
    case 'approvalResolved':
      approvalResolved(msg.id)
      break
    case 'userQuestionResolved':
      userQuestionResolved(msg.id, msg.selected, msg.custom)
      break
    case 'showUsageMetrics':
      showUsageMetrics(msg.metrics)
      break
    case 'showPlugins':
      showPlugins(msg.plugins, msg.complete)
      break
    case 'setSessions':
      activeSessionId = msg.activeSessionId
      setSessions(msg.sessions)
      break
    case 'renderMessages':
      renderMessages(msg.messages)
      break
    case 'sessionLoading':
      activeSessionId = msg.sessionId
      sessionLoading = true
      sessionSelect.value = msg.sessionId
      sendBtn.disabled = true
      updateSessionControls()
      break
    case 'sessionReady':
      activeSessionId = msg.sessionId
      sessionRunning = false
      sessionLoading = false
      sessionSelect.value = msg.sessionId
      sendBtn.disabled = false
      sendBtn.classList.remove('stop-button')
      sendBtn.classList.add('send-button')
      sendBtn.title = 'Send'
      sendBtn.setAttribute('aria-label', 'Send')
      sendBtn.querySelector('.action-icon').textContent = '↑'
      inputEl.placeholder = 'Ask DeepSeek Harness...'
      updateSessionControls()
      break
    case 'sessionRunning':
      sessionRunning = true
      sessionLoading = false
      sendBtn.disabled = false
      sendBtn.classList.remove('send-button')
      sendBtn.classList.add('stop-button')
      sendBtn.title = 'Stop the current turn'
      sendBtn.setAttribute('aria-label', 'Stop')
      sendBtn.querySelector('.action-icon').textContent = ''
      updateSessionControls()
      break
    case 'sessionEnded':
      sessionRunning = false
      sessionLoading = false
      sendBtn.disabled = false
      sendBtn.classList.remove('stop-button')
      sendBtn.classList.add('send-button')
      sendBtn.title = 'Send'
      sendBtn.setAttribute('aria-label', 'Send')
      sendBtn.querySelector('.action-icon').textContent = '↑'
      updateSessionControls()
      break
    case 'showContext':
      // Preview the context prefix in a system message.
      appendMessage({ id: `ctx-${Date.now()}`, role: 'system', text: `Context:\n${msg.text}` })
      break
    case 'error':
      appendMessage({ id: `err-${Date.now()}`, role: 'system', text: msg.message })
      break
    case 'clearMessages':
      messagesEl.innerHTML = ''
      renderedMessageIds.clear()
      break
    default:
      break
  }
})

sendBtn.addEventListener('click', () => {
  if (sessionRunning) {
    sendBtn.disabled = true
    vscode.postMessage({ type: 'stop' })
    return
  }
  const text = inputEl.value.trim()
  if (text === '') return
  vscode.postMessage({ type: 'sendMessage', text })
  inputEl.value = ''
})

inputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !sessionRunning) {
    event.preventDefault()
    sendBtn.click()
  }
})

modelMenuBtn.addEventListener('click', (event) => {
  event.stopPropagation()
  toggleControlMenu(modelMenuBtn, modelMenu)
})

modelMenu.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target.closest('button') : null
  if (!(target instanceof HTMLElement)) return
  const model = target.dataset.model
  if (model !== undefined) {
    modelLabel.textContent = model === 'deepseek-v4-pro' ? 'DeepSeek-V4-Pro' : 'DeepSeek-V4-Flash'
    markSelected(modelMenu, target)
    closeControlMenus()
    vscode.postMessage({ type: 'setModel', model })
    return
  }
  const mode = target.dataset.reasoningMode
  if (mode !== 'off' && mode !== 'low' && mode !== 'medium' && mode !== 'max') return
  effortLabel.textContent = mode[0].toUpperCase() + mode.slice(1)
  for (const option of modelMenu.querySelectorAll('[data-reasoning-mode]')) {
    option.classList.toggle('selected', option === target)
  }
  closeControlMenus()
  vscode.postMessage({ type: 'setReasoningMode', mode })
})

pluginBtn.addEventListener('click', () => {
  vscode.postMessage({ type: 'listPlugins' })
})

pluginCloseBtn.addEventListener('click', closePluginDialog)
pluginDialog.addEventListener('click', (event) => {
  if (event.target === pluginDialog) closePluginDialog()
})
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  if (!pluginDialog.hidden) closePluginDialog()
  closeControlMenus()
})
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element) || event.target.closest('.menu-anchor') === null) closeControlMenus()
})

sessionSelect.addEventListener('change', () => {
  if (sessionSelect.value === '' || sessionSelect.value === activeSessionId) return
  vscode.postMessage({ type: 'switchSession', sessionId: sessionSelect.value })
})

newSessionBtn.addEventListener('click', () => {
  vscode.postMessage({ type: 'newSession' })
})

deleteSessionBtn.addEventListener('click', () => {
  if (activeSessionId === undefined) return
  vscode.postMessage({ type: 'deleteSession', sessionId: activeSessionId })
})

vscode.postMessage({ type: 'ready' })
