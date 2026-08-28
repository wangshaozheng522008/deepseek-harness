// @vitest-environment jsdom

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const postMessage = vi.fn()

beforeAll(async () => {
  document.body.innerHTML = `
    <div id="messages"></div>
    <textarea id="input"></textarea>
    <button id="send" class="send-button"><span class="action-icon">↑</span></button>
    <button id="plugin-btn"></button>
    <button id="model-menu-button" aria-expanded="false"></button>
    <span id="model-label"></span>
    <span id="effort-label"></span>
    <div id="model-menu" hidden>
      <button data-model="deepseek-v4-flash" aria-checked="true"></button>
      <button data-model="deepseek-v4-pro" aria-checked="false"></button>
      <button data-reasoning-mode="off"></button>
      <button data-reasoning-mode="low"></button>
      <button data-reasoning-mode="medium"></button>
      <button data-reasoning-mode="max"></button>
    </div>
    <select id="session-select"></select>
    <button id="new-session"></button>
    <button id="delete-session"></button>
    <span id="context-usage"></span>
    <span id="context-detail"></span>
    <span id="turn-input-tokens"></span>
    <span id="turn-output-tokens"></span>
    <span id="cache-hit"></span>
    <div id="plugin-dialog" hidden>
      <div id="plugin-list"></div>
      <p id="plugin-summary"></p>
      <p id="plugin-incomplete" hidden></p>
      <button id="plugin-close"></button>
    </div>
  `
  Object.assign(globalThis, { acquireVsCodeApi: () => ({ postMessage }) })
  await import('../media/chat.js')
})

beforeEach(() => {
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'clearMessages' } }))
  postMessage.mockClear()
})

describe('chat stream rendering', () => {
  it('updates an existing assistant placeholder', () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'appendMessage', message: { id: 'assistant-1', role: 'assistant', text: '' } },
    }))
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'updateMessage', id: 'assistant-1', text: 'done' },
    }))

    expect(document.querySelector('[data-id="assistant-1"]')?.textContent).toBe('done')
  })

  it('renders conversation usage metrics', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'showUsageMetrics',
      metrics: { contextTokens: 32_000, contextWindow: 128_000, turnInputTokens: 32_000, turnOutputTokens: 2_500, cacheHitRate: 0.625 },
    } }))

    expect(document.querySelector('#context-usage')?.textContent).toBe('25.0%')
    expect(document.querySelector('#context-detail')?.textContent).toBe('32K / 128K')
    expect(document.querySelector('#turn-input-tokens')?.textContent).toBe('32K')
    expect(document.querySelector('#turn-output-tokens')?.textContent).toBe('2.5K')
    expect(document.querySelector('#cache-hit')?.textContent).toBe('62.5%')
  })

  it('posts model and combined reasoning mode changes from one menu', () => {
    document.querySelector<HTMLButtonElement>('#model-menu-button')!.click()
    document.querySelector<HTMLButtonElement>('[data-model="deepseek-v4-pro"]')!.click()
    expect(document.querySelector('#model-label')?.textContent).toBe('DeepSeek-V4-Pro')
    expect(postMessage).toHaveBeenCalledWith({ type: 'setModel', model: 'deepseek-v4-pro' })

    document.querySelector<HTMLButtonElement>('#model-menu-button')!.click()
    document.querySelector<HTMLButtonElement>('[data-reasoning-mode="off"]')!.click()
    expect(document.querySelector('#effort-label')?.textContent).toBe('Off')
    expect(postMessage).toHaveBeenCalledWith({ type: 'setReasoningMode', mode: 'off' })

    document.querySelector<HTMLButtonElement>('#model-menu-button')!.click()
    document.querySelector<HTMLButtonElement>('[data-reasoning-mode="max"]')!.click()
    expect(document.querySelector('#effort-label')?.textContent).toBe('Max')
    expect(postMessage).toHaveBeenCalledWith({ type: 'setReasoningMode', mode: 'max' })
  })

  it('creates a fallback assistant message when an update arrives first', () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'updateMessage', id: 'assistant-2', text: 'early chunk' },
    }))

    expect(document.querySelector('[data-id="assistant-2"]')?.textContent).toBe('early chunk')
  })

  it('keeps Thinking collapsed until the user opens it', () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'appendMessage', message: { id: 'reasoning-1', role: 'reasoning', text: 'internal reasoning', reasoningStatus: 'thinking' } },
    }))

    const toggle = document.querySelector<HTMLElement>('[data-id="reasoning-1"] .reasoning-toggle')!
    const body = document.querySelector<HTMLElement>('[data-id="reasoning-1"] .reasoning-body')!
    expect(toggle.classList.contains('collapsed')).toBe(true)
    expect(body.classList.contains('collapsed')).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.dataset.status).toBe('thinking')
    expect(toggle.textContent).toBe('Thinking')

    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'updateMessage', id: 'reasoning-1', text: 'internal reasoning', reasoningStatus: 'completed' },
    }))
    expect(toggle.dataset.status).toBe('completed')
    expect(toggle.textContent).toBe('Thinking 已完成')

    toggle.click()
    expect(body.classList.contains('collapsed')).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('allows an id to render again after clearing the view', () => {
    const append = (): void => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'appendMessage', message: { id: 'same-id', role: 'system', text: 'visible' } },
    }))
    append()
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'clearMessages' } }))
    append()

    expect(document.querySelectorAll('[data-id="same-id"]')).toHaveLength(1)
  })

  it('turns the send button into Stop while running', () => {
    const send = document.querySelector<HTMLButtonElement>('#send')!
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'sessionRunning' } }))
    expect(send.disabled).toBe(false)
    expect(send.classList.contains('stop-button')).toBe(true)
    expect(send.getAttribute('aria-label')).toBe('Stop')

    document.querySelector<HTMLTextAreaElement>('#input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(postMessage).not.toHaveBeenCalledWith({ type: 'stop' })

    send.click()
    expect(postMessage).toHaveBeenCalledWith({ type: 'stop' })
    expect(send.disabled).toBe(true)
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'sessionEnded' } }))
    expect(send.disabled).toBe(false)
    expect(send.classList.contains('send-button')).toBe(true)
    expect(send.getAttribute('aria-label')).toBe('Send')
  })

  it('switches between independently rendered conversations', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'setSessions',
      sessions: [
        { id: 'session-a', title: 'First task', updatedAt: 2 },
        { id: 'session-b', title: 'Second task', updatedAt: 1 },
      ],
      activeSessionId: 'session-a',
    } }))
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'renderMessages',
      messages: [{ id: 'message-a', role: 'user', text: 'first window' }],
    } }))

    const select = document.querySelector<HTMLSelectElement>('#session-select')!
    expect(select.value).toBe('session-a')
    expect(document.querySelector('[data-id="message-a"]')?.textContent).toBe('first window')
    select.value = 'session-b'
    select.dispatchEvent(new Event('change'))
    expect(postMessage).toHaveBeenCalledWith({ type: 'switchSession', sessionId: 'session-b' })
  })

  it('posts new and delete actions for the active conversation', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'setSessions',
      sessions: [{ id: 'session-a', title: 'First task', updatedAt: 1 }],
      activeSessionId: 'session-a',
    } }))
    document.querySelector<HTMLButtonElement>('#new-session')!.click()
    document.querySelector<HTMLButtonElement>('#delete-session')!.click()

    expect(postMessage).toHaveBeenCalledWith({ type: 'newSession' })
    expect(postMessage).toHaveBeenCalledWith({ type: 'deleteSession', sessionId: 'session-a' })
  })

  it('locks session management while a turn is running', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'setSessions',
      sessions: [{ id: 'session-a', title: 'First task', updatedAt: 1 }],
      activeSessionId: 'session-a',
    } }))
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'sessionRunning' } }))

    expect(document.querySelector<HTMLSelectElement>('#session-select')!.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#new-session')!.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#delete-session')!.disabled).toBe(true)
  })

  it('locks input and session controls while history is loading', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'setSessions',
      sessions: [{ id: 'session-a', title: 'First task', updatedAt: 1 }],
    } }))
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'sessionLoading', sessionId: 'session-a' } }))

    expect(document.querySelector<HTMLButtonElement>('#send')!.disabled).toBe(true)
    expect(document.querySelector<HTMLSelectElement>('#session-select')!.disabled).toBe(true)
    expect(document.querySelector<HTMLButtonElement>('#new-session')!.disabled).toBe(true)
  })

  it('shows enabled plugins in green and disabled plugins in gray', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'showPlugins',
      plugins: [
        { id: 'tool-fs', enabled: true },
        { id: 'tool-web', enabled: false },
      ],
      complete: true,
    } }))

    const dialog = document.querySelector<HTMLDivElement>('#plugin-dialog')!
    expect(dialog.hidden).toBe(false)
    expect(document.querySelector('#plugin-summary')?.textContent).toBe('1 enabled · 1 disabled')
    expect(document.querySelector('.plugin-enabled .plugin-name')?.textContent).toBe('tool-fs')
    expect(document.querySelector('.plugin-disabled .plugin-name')?.textContent).toBe('tool-web')
    expect(document.querySelector<HTMLParagraphElement>('#plugin-incomplete')!.hidden).toBe(true)

    document.querySelector<HTMLButtonElement>('#plugin-close')!.click()
    expect(dialog.hidden).toBe(true)
  })

  it('marks an incomplete inventory from a custom runtime', () => {
    window.dispatchEvent(new MessageEvent('message', { data: {
      type: 'showPlugins',
      plugins: [{ id: 'runtime-only', enabled: true }],
      complete: false,
    } }))

    expect(document.querySelector<HTMLParagraphElement>('#plugin-incomplete')!.hidden).toBe(false)
  })
})
