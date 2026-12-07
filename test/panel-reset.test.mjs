/**
 * Задача 50 (P4): кнопка «Сбросить панель».
 *
 * Панель — свойство устройства: профиль её состав не возит. Если локально
 * панели скрыты/откреплены, кнопка сброса возвращает полный состав (пустое
 * состояние = все известные панели видимы и закреплены) и отправляет
 * dsh-polish:panels-changed, чтобы плагины вернули строки сами.
 *
 * Рендер — headless в vm с поддельным window/React, как в compact-render.test.mjs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const PANEL_KEY = 'dsh-polish:panel-visibility'

/** React-заглушка с сохранением состояния хуков между перерисовками. */
function makeReact() {
  const hookStore = new Map()
  let activeComponent = null
  let cursor = 0
  const react = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const list = hookStore.get(activeComponent) ?? []
      hookStore.set(activeComponent, list)
      const slot = cursor
      cursor += 1
      if (!(slot in list)) list[slot] = typeof initial === 'function' ? initial() : initial
      const set = (next) => {
        list[slot] = typeof next === 'function' ? next(list[slot]) : next
      }
      return [list[slot], set]
    },
    useEffect() {},
    useLayoutEffect() {},
    useInsertionEffect() {},
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useRef(value) { return { current: value } },
    useReducer(_reducer, initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useContext() { return {} },
    useSyncExternalStore() { return undefined },
    createContext(value) { return { Provider: null, Consumer: null, defaultValue: value } },
    forwardRef(fn) { return fn },
    memo(fn) { return fn },
    Component: class { constructor(props) { this.props = props ?? {}; this.state = {} } setState() {} },
    PureComponent: class { constructor(props) { this.props = props ?? {}; this.state = {} } setState() {} },
    Fragment: 'Fragment',
    createRef() { return { current: null } },
    useId() { return 'id' },
    Children: {
      map(children, fn) { return [children].flat(Infinity).map(fn) },
      toArray(children) { return [children].flat(Infinity) },
    },
  }
  function expand(node, depth = 0) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map((item) => expand(item, depth))
    assert.ok(depth < 100, 'слишком глубокая вложенность компонентов')
    if (typeof node.type === 'function') {
      const previousComponent = activeComponent
      const previousCursor = cursor
      activeComponent = node.type
      cursor = 0
      let rendered
      try {
        rendered = node.type(node.props ?? {})
      } finally {
        activeComponent = previousComponent
        cursor = previousCursor
      }
      return expand(rendered, depth + 1)
    }
    const raw = node.props?.children ?? node.children
    const list = raw === undefined ? [] : Array.isArray(raw) ? raw.flat(Infinity) : [raw]
    return { type: node.type, props: node.props ?? {}, children: list.map((child) => expand(child, depth + 1)) }
  }
  react.render = (element) => expand(element)
  return react
}

function boot(initialStorage = {}) {
  let registration
  const store = new Map(Object.entries(initialStorage))
  const events = []
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  }
  const navigatorStub = {
    clipboard: { writeText: async () => {} },
    language: 'ru-RU',
    platform: 'Win32',
    userAgentData: { platform: 'Windows' },
    credentials: { get: async () => null },
  }
  const documentStub = {
    createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '' }) }),
    addEventListener() {},
    removeEventListener() {},
    visibilityState: 'visible',
    documentElement: {},
    body: {},
    head: { appendChild() {} },
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  class FakeCustomEvent {
    constructor(type, init) {
      this.type = type
      this.detail = init?.detail
    }
  }
  const listeners = new Map()
  const windowStub = {
    __ModuleLoader__: { load: (options) => { registration = options } },
    localStorage,
    navigator: navigatorStub,
    document: documentStub,
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(handler)
    },
    removeEventListener(type, handler) {
      listeners.get(type)?.delete(handler)
    },
    dispatchEvent: (event) => {
      events.push(event)
      for (const handler of listeners.get(event.type) ?? []) {
        try {
          handler(event)
        } catch {
          // обработчик теста не мешает
        }
      }
      return true
    },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    location: { href: 'http://localhost/', search: '' },
  }
  const sandbox = {
    window: windowStub,
    localStorage,
    navigator: navigatorStub,
    document: documentStub,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout: () => 0,
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    queueMicrotask() {},
    AbortController,
    URL,
    TextEncoder,
    TextDecoder,
    fetch: windowStub.fetch,
    location: windowStub.location,
    CustomEvent: FakeCustomEvent,
    Event: class { constructor(type) { this.type = type } },
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  }
  vm.runInNewContext(SOURCE, sandbox, { filename: 'client.js' })
  assert.ok(registration !== undefined, 'client.js не вызвал window.__ModuleLoader__.load')
  const react = makeReact()
  const modules = {
    react,
    'react-dom': { createPortal: (node) => node, flushSync: (fn) => fn && fn() },
    '@deepseek-ai/dsh-client-ui-primitives': new Proxy({}, { get: () => () => null }),
  }
  const module = registration.factory((name) => {
    if (modules[name] !== undefined) return modules[name]
    if (name === 'react/jsx-runtime') {
      return {
        jsx: (type, props) => ({ type, props: props ?? {}, children: [] }),
        jsxs: (type, props) => ({ type, props: props ?? {}, children: [] }),
        Fragment: 'Fragment',
      }
    }
    throw new Error('неожиданный require: ' + name)
  })
  const slots = []
  const registrations = []
  const subscribers = new Map()
  const notify = (name) => {
    for (const callback of subscribers.get(name) ?? []) {
      try {
        callback()
      } catch {
        // подписчик теста не мешает
      }
    }
  }
  module.apply({
    effect: (callback) => {
      try {
        const dispose = typeof callback === 'function' ? callback() : undefined
        if (typeof dispose === 'function') return dispose
      } catch {
        // эффект тесту не нужен
      }
      return () => {}
    },
    on() { return () => {} },
    emit() {},
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    locale: {
      register() {},
      bind() { return (key) => key },
      getSnapshot: () => ({ active: 'ru' }),
      subscribe: () => () => {},
    },
    i18n: { register() {}, bind() { return (key) => key } },
    slots: {
      inject(_name, callback) { try { return callback() } catch { return undefined } },
      register(options, component) {
        registrations.push({ options, component })
        slots.push({ options, component })
        notify(options?.name)
        return () => {}
      },
      entriesOfSlot(name) {
        return registrations.filter((item) => item.options?.name === name)
      },
      subscribe(name, callback) {
        if (!subscribers.has(name)) subscribers.set(name, new Set())
        subscribers.get(name).add(callback)
        return () => subscribers.get(name)?.delete(callback)
      },
    },
    connection: { on() { return () => {} }, get: async () => ({}), request: async () => ({}) },
    settings: { get: () => ({}) },
    sessions: {},
    remote: {},
  })
  return { slots, react, storage: store, events }
}

function walk(node, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  visit(node)
  for (const child of node.children ?? []) walk(child, visit)
}

function findAll(node, predicate) {
  const found = []
  walk(node, (element) => { if (predicate(element)) found.push(element) })
  return found
}

function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  return (node.children ?? []).map(textOf).join('')
}

function renderPage(booted) {
  const slot = booted.slots.find((item) => item.options?.name === 'main')
  assert.ok(slot, 'main-слот не зарегистрирован')
  return booted.react.render(booted.react.createElement(slot.component, {}))
}

function resetButtonOf(page) {
  const buttons = findAll(page, (node) => node.props?.['data-dsh-polish-reset-panels'] === 'button')
  assert.equal(buttons.length, 1, 'кнопка «Сбросить панель» ровно одна')
  return buttons[0]
}

function toggleStates(page) {
  return findAll(page, (node) => node.type === 'input' && node.props?.['data-dsh-polish-panel-toggle'] !== undefined)
    .map((node) => ({ id: node.props['data-dsh-polish-panel-toggle'], checked: node.props.checked }))
}

test('кнопка «Сбросить панель» есть в карточке панелей и оформлена по системе', () => {
  const booted = boot()
  const page = renderPage(booted)
  const button = resetButtonOf(page)
  assert.equal(button.type, 'button')
  assert.equal(textOf(button), 'panelsReset', 'подпись берётся из словаря')
  assert.match(String(button.props.title), /^panelsResetTitle$/, 'подсказка объясняет действие')
  assert.equal(button.props.style.height, 32, 'secondary-кнопка 32 px')
  assert.equal(button.props.style.borderRadius, 10, 'радиус 10')
  assert.equal(button.props.style.whiteSpace, 'nowrap', 'ширина по тексту')
  assert.equal(button.props.style.background, 'transparent', 'без заливки, secondary')
  // Контейнер действий переносит кнопку на узких экранах.
  const head = findAll(page, (node) => node.props?.['data-dsh-polish-card'] === 'panels')[0]
  assert.ok(head !== undefined, 'карточка панелей отрисована')
  assert.match(JSON.stringify(head), /"flexWrap":"wrap"/, 'действия карточки переносятся (flex-wrap)')
})

test('подписи сброса есть в обоих словарях плагина', () => {
  assert.match(SOURCE, /panelsReset: 'Сбросить панель'/, 'русская подпись')
  assert.match(SOURCE, /panelsResetTitle: 'Вернуть все известные панели/, 'русская подсказка')
  assert.match(SOURCE, /panelsReset: 'Reset the panel'/, 'английская подпись')
  assert.match(SOURCE, /panelsResetTitle: 'Bring back all known panels/, 'английская подсказка')
})

test('сброс возвращает полный состав панелей и не оставляет записей', () => {
  // Локально своя панель скрыта: это и должен отменить сброс.
  const booted = boot({
    [PANEL_KEY]: JSON.stringify({ visible: [], pinned: [], known: ['polish'] }),
  })
  const page = renderPage(booted)
  const hiddenBefore = toggleStates(page).filter((toggle) => toggle.checked === false)
  assert.ok(hiddenBefore.length > 0, 'до сброса есть скрытые панели')

  const button = resetButtonOf(page)
  button.props.onClick()

  assert.equal(booted.storage.has(PANEL_KEY), false, 'записи видимости/закрепления удалены')
  const panelsEvents = booted.events.filter((event) => event.type === 'dsh-polish:panels-changed')
  assert.equal(panelsEvents.length, 1, 'отправлено одно событие панелей')
  const detail = panelsEvents[0].detail ?? {}
  assert.ok(Array.isArray(detail.visible) && Array.isArray(detail.pinned), 'в событии снимок состава панелей')

  const after = renderPage(booted)
  const hiddenAfter = toggleStates(after).filter((toggle) => toggle.checked === false)
  assert.deepEqual(hiddenAfter, [], 'после сброса скрытых панелей нет')
  assert.ok(resetButtonOf(after), 'кнопка сброса остаётся доступной')
})
