// DeepSeek Harness sidebar chat webview.
// Receives ExtensionToWebviewMessage via postMessage; sends WebviewToExtensionMessage
// back to the extension host through acquireVsCodeApi().

/// <reference lib="dom" />

const vscode = acquireVsCodeApi()

const messagesEl = /** @type {HTMLDivElement} */ (document.getElementById('messages'))
const inputEl = /** @type {HTMLTextAreaElement} */ (document.getElementById('input'))
const sendBtn = /** @type {HTMLButtonElement} */ (document.getElementById('send'))
const modelSelect = /** @type {HTMLSelectElement} */ (document.getElementById('model-select'))
const thinkingSelect = /** @type {HTMLSelectElement} */ (document.getElementById('thinking-select'))
const effortSelect = /** @type {HTMLSelectElement} */ (document.getElementById('effort-select'))

/**
 * Append one chat message to the view.
 * @param {import('./types').ChatMessage} message
 */
function appendMessage(message) {
  const el = document.createElement('div')
  el.className = `message message-${message.role}`
  el.dataset.id = message.id

  if (message.role === 'reasoning') {
    const toggle = document.createElement('div')
    toggle.className = 'reasoning-toggle'
    toggle.textContent = 'Thinking'
    const body = document.createElement('div')
    body.className = 'reasoning-body'
    body.textContent = message.text
    toggle.addEventListener('click', () => {
      toggle.classList.toggle('open')
      body.classList.toggle('open')
    })
    el.appendChild(toggle)
    el.appendChild(body)
    // Update cached reference for streaming reasoning updates.
    el.dataset.textSelector = '.reasoning-body'
  } else {
    const textEl = document.createElement('div')
    textEl.className = 'message-text'
    textEl.textContent = message.text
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
  messagesEl.appendChild(el)
  messagesEl.scrollTop = messagesEl.scrollHeight
}

/**
 * Update an existing message's text (streaming append).
 * @param {string} id
 * @param {string} text
 */
function updateMessage(id, text) {
  const wrapper = messagesEl.querySelector(`[data-id="${cssEscape(id)}"]`)
  if (wrapper !== null) {
    const selector = wrapper.dataset.textSelector ?? '.message-text'
    const el = wrapper.querySelector(selector)
    if (el !== null) {
      el.textContent = text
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
      updateMessage(msg.id, msg.text)
      break
    case 'approvalResolved':
      approvalResolved(msg.id)
      break
    case 'sessionReady':
      sendBtn.disabled = false
      inputEl.placeholder = 'Ask DeepSeek Harness...'
      break
    case 'sessionEnded':
      sendBtn.disabled = false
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
      break
    default:
      break
  }
})

sendBtn.addEventListener('click', () => {
  const text = inputEl.value.trim()
  if (text === '') return
  vscode.postMessage({ type: 'sendMessage', text })
  inputEl.value = ''
})

inputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    sendBtn.click()
  }
})

modelSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'setModel', model: modelSelect.value })
})

thinkingSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'setThinking', thinking: /** @type {'enabled'|'disabled'} */ (thinkingSelect.value) })
})

effortSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'setReasoningEffort', effort: /** @type {'low'|'medium'|'max'} */ (effortSelect.value) })
})
