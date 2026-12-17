/**
 * Headless-рендер карточки «Состояние» (dsh-polish, задача 94).
 *
 * Проверяем именно UI-поведение feature-detect: когда dsh-sessions,
 * dsh-github-safe и dsh-browser-launcher отсутствуют, проверки не краснеют,
 * а помечаются нейтрально («·», «плагин не установлен»), чип показывает
 * «не установлено: N», настоящая ошибка (MCP) остаётся красной.
 *
 * client.js исполняется в vm с поддельным window/React, как в scroll.test.mjs;
 * React-заглушка запоминает useState и позволяет перерисовать дерево после
 * нажатия «Проверить».
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')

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

/** Загрузить client.js и применить к заглушке контекста; отдать слоты. */
function boot(fetchImpl) {
  let registration
  const store = new Map()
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
  const windowStub = {
    __ModuleLoader__: { load: (options) => { registration = options } },
    localStorage,
    navigator: navigatorStub,
    document: documentStub,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
    fetch: fetchImpl,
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
    fetch: fetchImpl,
    location: windowStub.location,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail } },
    Event: class { constructor(type) { this.type = type } },
    MutationObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
  }
  vm.runInNewContext(SOURCE, sandbox, { filename: 'client.js' })
  assert.ok(registration !== undefined, 'client.js не вызвал window.__ModuleLoader__.load')
  const react = makeReact()
  const module = registration.factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (node) => node, flushSync: (fn) => fn && fn() }
    if (name === 'react/jsx-runtime') {
      return {
        jsx: (type, props) => ({ type, props: props ?? {}, children: [] }),
        jsxs: (type, props) => ({ type, props: props ?? {}, children: [] }),
        Fragment: 'Fragment',
      }
    }
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return new Proxy({}, { get: () => () => null })
    throw new Error('неожиданный require: ' + name)
  })
  const slots = []
  const effect = (callback) => {
    try {
      const dispose = typeof callback === 'function' ? callback() : undefined
      if (typeof dispose === 'function') return dispose
    } catch {}
    return () => {}
  }
  module.apply({
    effect,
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
      inject(_name, callback) { try { callback() } catch {} },
      register(options, component) { slots.push({ options, component }); return () => {} },
    },
    connection: { on() { return () => {} }, get: async () => ({}), request: async () => ({}) },
    settings: { get: () => ({}) },
    sessions: {},
    remote: {},
  })
  return { slots, react }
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

function renderMain(react, slots) {
  const slot = slots.find((item) => item.options?.name === 'main')
  assert.ok(slot, 'main-слот не зарегистрирован')
  // Через expand: так хук-стор привязан к компоненту страницы и состояние
  // сохраняется между перерисовками (в том числе у новых useState страницы).
  return react.render(react.createElement(slot.component, {}))
}

/** Фикстура ровно как ответ хоста, когда соседних плагинов нет. */
function healthPayload() {
  return {
    ok: true,
    checks: [
      { id: 'node', title: 'Node.js', ok: true, detail: 'v24.13.0' },
      { id: 'git', title: 'git', ok: true, detail: '2.50.0' },
      { id: 'sync', title: 'Синхронизация сессий', ok: true, skipped: true, installed: false, detail: 'плагин не установлен' },
      { id: 'backup', title: 'Резерв', ok: true, skipped: true, installed: false, detail: 'плагин не установлен' },
      { id: 'token', title: 'Токен GitHub', ok: true, skipped: true, installed: false, detail: 'плагин не установлен' },
      { id: 'chrome', title: 'Chrome', ok: true, skipped: true, installed: false, detail: 'плагин не установлен' },
      { id: 'port', title: 'Порт отладки 9222', ok: true, skipped: true, installed: false, detail: 'плагин не установлен' },
      { id: 'secrets', title: 'Секреты браузера', ok: true, skipped: true, installed: false, detail: 'плагин не установлен' },
      { id: 'mcp', title: 'MCP-сервер Playwright', ok: false, detail: 'не прописан в профиле', fix: 'mcp' },
      { id: 'versions', title: 'Версии плагинов', ok: true, detail: 'все актуальны' },
    ],
    integrations: {
      sync: { id: 'sync', installed: false, route: '/api/dsh-sync/state', checks: ['sync', 'backup'] },
      github: { id: 'github', installed: false, route: '/api/github-safe/verify', checks: ['token'] },
      browser: { id: 'browser', installed: false, route: '/api/dsh-browser-launcher/status', checks: ['chrome', 'port', 'secrets'] },
    },
    catalog: { source: 'profile', plugins: 2 },
  }
}

test('рендер «Состояние»: без соседних плагинов проверки нейтральны, MCP красный', async () => {
  const payload = healthPayload()
  const calls = []
  const fetchImpl = async (url) => {
    const path = String(url)
    calls.push(path)
    if (path.includes('/api/dsh-polish/health')) {
      return { ok: true, status: 200, json: async () => payload }
    }
    // Пробы маршрутов отсутствующих плагинов — 404, как в живом DSH.
    return { ok: false, status: 404, json: async () => ({ ok: false }) }
  }
  const { slots, react } = boot(fetchImpl)
  let tree = renderMain(react, slots)

  const healthCard = () => findAll(tree, (element) => element.props?.['data-dsh-polish-card'] === 'health')[0]
  // Строки проверок живут в свёрнутой карточке «Проверки и исправления».
  const detailsCard = () => findAll(tree, (element) => element.props?.['data-dsh-polish-card'] === 'healthDetails')[0]
  assert.ok(healthCard() !== undefined, 'карточка «Состояние» отрисована')
  assert.ok(detailsCard() !== undefined, 'подробности проверок — в «Дополнительно»')
  assert.equal(findAll(detailsCard(), (element) => element.props?.['data-dsh-polish-neutral'] === 'true').length, 0, 'до проверки строк нет')

  const checkButton = findAll(healthCard(), (element) => element.type === 'button' && textOf(element) === 'check')[0]
  assert.ok(checkButton !== undefined, 'кнопка «Проверить» на месте')
  checkButton.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  tree = renderMain(react, slots)

  const card = detailsCard()
  const neutralRows = findAll(card, (element) => element.props?.['data-dsh-polish-neutral'] === 'true')
  assert.equal(neutralRows.length, 6, 'шесть нейтральных строк: sync, backup, token, chrome, port, secrets')
  for (const row of neutralRows) {
    const text = textOf(row)
    assert.match(text, /плагин не установлен/, 'нейтральная строка объясняет: плагина нет')
    assert.match(text, /·/, 'нейтральная строка помечена точкой')
    assert.doesNotMatch(text, /✗/, 'нейтральная строка не красная')
  }
  const marks = findAll(card, (element) => element.props?.role === 'img' && typeof element.props?.['aria-label'] === 'string')
  assert.equal(marks.length, 10, 'у каждой проверки есть текстовый статус для экранного диктора')
  assert.equal(marks.filter((element) => element.props['aria-label'] === 'healthStatusNeutral').length, 6)
  assert.equal(marks.filter((element) => element.props['aria-label'] === 'healthStatusFail').length, 1)
  assert.equal(marks.filter((element) => element.props['aria-label'] === 'healthStatusOk').length, 3)

  // Настоящая ошибка MCP остаётся красной.
  const redRows = findAll(card, (element) => textOf(element) === '✗')
  assert.equal(redRows.length, 1, 'красная только настоящая ошибка MCP')

  let chipTexts = findAll(healthCard(), (element) => element.props?.['data-dsh-polish-chip'] === 'status').map(textOf)
  assert.ok(chipTexts.includes('needsAttention'), 'настоящая ошибка — «требует внимания», как раньше')
  assert.equal(chipTexts.includes('notInstalled'), false, 'нейтральные не перебивают настоящую ошибку')

  // Тот же экран без настоящих ошибок: чип переключается на «не установлено».
  for (const check of payload.checks) if (check.id === 'mcp') check.ok = true
  const againButton = findAll(healthCard(), (element) => element.type === 'button' && textOf(element) === 'check')[0]
  assert.ok(againButton !== undefined, 'кнопка «Проверить» доступна повторно')
  againButton.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  tree = renderMain(react, slots)

  const cleanCard = detailsCard()
  chipTexts = findAll(healthCard(), (element) => element.props?.['data-dsh-polish-chip'] === 'status').map(textOf)
  assert.ok(chipTexts.includes('notInstalled'), 'без ошибок — «не установлено: N»')
  assert.equal(chipTexts.includes('needsAttention'), false, 'нейтральные не считаются проблемой')
  assert.equal(findAll(cleanCard, (element) => textOf(element) === '✗').length, 0, 'красных строк нет')
  assert.equal(findAll(cleanCard, (element) => element.props?.['data-dsh-polish-neutral'] === 'true').length, 6, 'все шесть строк нейтральные')
  const cleanMarks = findAll(cleanCard, (element) => element.props?.role === 'img')
  assert.equal(cleanMarks.filter((element) => element.props['aria-label'] === 'healthStatusFail').length, 0, 'после исправления ошибок нет')
  assert.equal(cleanMarks.filter((element) => element.props['aria-label'] === 'healthStatusOk').length, 4, 'успешные проверки названы словами')

  // Пробы маршрутов отсутствующих плагинов не выполняются.
  assert.equal(calls.filter((path) => path.includes('/api/dsh-sync/state')).length, 0, 'отсутствующий плагин не дёргаем')
})
