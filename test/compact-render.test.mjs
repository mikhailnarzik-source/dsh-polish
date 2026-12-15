/**
 * Headless-рендер страницы «Оформление» (задача 97).
 *
 * Фиксирует компактную структуру: основное (переключатель оформления и
 * карточка «Состояние» с одной primary-кнопкой «Проверить») видно сразу,
 * а панели, проверки, обновления и журнал свёрнуты в «Дополнительно».
 * Рендер идёт в vm с поддельным window/React, как в health-render.test.mjs.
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

function boot(fetchImpl, extra = {}) {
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
  if (extra.window !== undefined) Object.assign(windowStub, extra.window)
  if (extra.document !== undefined) Object.assign(documentStub, extra.document)
  if (extra.navigator !== undefined) Object.assign(navigatorStub, extra.navigator)
  const sandbox = {
    window: windowStub,
    localStorage,
    navigator: navigatorStub,
    document: documentStub,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout: extra.setTimeout ?? (() => 0),
    clearTimeout: extra.clearTimeout ?? (() => {}),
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
  const effect = (callback) => {
    try {
      const dispose = typeof callback === 'function' ? callback() : undefined
      if (typeof dispose === 'function') return dispose
    } catch {
      // эффект недоступен — тесту он не нужен
    }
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
  return { slots, react, storage: store, module }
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

function renderPage(boot1) {
  const slot = boot1.slots.find((item) => item.options?.name === 'main')
  assert.ok(slot, 'main-слот не зарегистрирован')
  return boot1.react.render(boot1.react.createElement(slot.component, {}))
}

const fetchStub = () => {
  const calls = []
  const fetchImpl = async (url) => {
    const path = String(url)
    calls.push(path)
    if (path.includes('/api/dsh-polish/health')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          checks: [{ id: 'node', title: 'Node.js', ok: true, detail: 'v24.13.0' }],
          integrations: {},
        }),
      }
    }
    if (path.includes('/api/dsh-polish/updates')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ rows: [{ name: 'dsh-test', installed: '1.0.0', latest: '1.1.0', behind: true }] }),
      }
    }
    return { ok: true, status: 200, json: async () => ({}) }
  }
  return { fetchImpl, calls }
}

test('компактные настройки: основное видно, служебное — в «Дополнительно»', () => {
  const { fetchImpl } = fetchStub()
  const boot1 = boot(fetchImpl)
  const page = renderPage(boot1)

  // Карточки верхнего уровня страницы — то, что видно без раскрытия.
  const visibleIds = (page.children ?? [])
    .filter((child) => typeof child?.props?.['data-dsh-polish-card'] === 'string')
    .map((child) => child.props['data-dsh-polish-card'])
  assert.deepEqual(visibleIds, ['appearance', 'health'], 'на виду переключатель и «Состояние»')

  const advanced = findAll(page, (element) => element.props?.['data-dsh-polish-acc'] === 'advanced')[0]
  assert.ok(advanced, 'блок «Дополнительно» отрисован')
  const toggle = findAll(advanced, (element) => element.type === 'button' && element.props['aria-expanded'] !== undefined)[0]
  assert.ok(toggle, 'кнопка-заголовок «Дополнительно»')
  assert.equal(toggle.props['aria-expanded'], 'false', 'по умолчанию свёрнуто')
  const body = findAll(advanced, (element) => element.props?.['data-dsh-polish-acc-body'] === 'advanced')[0]
  assert.ok(body, 'тело «Дополнительно»')
  assert.equal(body.props.hidden, true, 'тело скрыто атрибутом hidden')
  const insideIds = findAll(body, (element) => typeof element.props?.['data-dsh-polish-card'] === 'string')
    .map((card) => card.props['data-dsh-polish-card'])
  assert.deepEqual(insideIds, ['panels', 'healthDetails', 'updates', 'journal'], 'служебные карточки — внутри')

  // Основное состояние: переключатель оформления и одна primary-кнопка.
  const checkboxes = findAll(page, (element) => element.type === 'input' && element.props.type === 'checkbox')
  assert.equal(checkboxes.length, 1, 'на виду один переключатель — оформление')
  const primaries = findAll(page, (element) => element.type === 'button' && element.props['data-dsh-polish-button'] === 'primary')
  assert.equal(primaries.length, 1, 'на виду одна primary-кнопка')
  assert.equal(textOf(primaries[0]), 'check', 'это «Проверить»')
  // Подзаголовок — одна короткая строка, полное описание осталось в title.
  const subtitle = findAll(page, (element) => element.type === 'p' && element.props?.style?.maxWidth === '70ch')[0]
  assert.ok(subtitle, 'подзаголовок шапки')
  assert.equal(textOf(subtitle), 'summary', 'короткая строка вместо длинного абзаца')
  assert.equal(subtitle.props.title, 'hint', 'полное описание — в подсказке')
})

test('«Проверить» запускает проверки окружения и обновлений, статус виден на виду', async () => {
  const { fetchImpl, calls } = fetchStub()
  const boot1 = boot(fetchImpl)
  let page = renderPage(boot1)
  const check = findAll(page, (element) => element.type === 'button' && element.props['data-dsh-polish-health-check'] === 'primary')[0]
  assert.ok(check, 'primary-кнопка «Проверить»')
  check.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  page = renderPage(boot1)

  assert.ok(calls.includes('/api/dsh-polish/health'), 'проверка окружения запущена')
  assert.ok(calls.includes('/api/dsh-polish/updates'), 'проверка обновлений запущена')
  const healthCard = findAll(page, (element) => element.props?.['data-dsh-polish-card'] === 'health')[0]
  const chips = findAll(healthCard, (element) => element.props?.['data-dsh-polish-chip'] === 'status').map(textOf)
  assert.ok(chips.includes('allOk'), 'чип состояния окружения')
  assert.ok(chips.includes('available'), 'чип доступных обновлений')
  const updateAll = findAll(healthCard, (element) => element.type === 'button' && textOf(element) === 'updatesBehindCTA')[0]
  assert.ok(updateAll, 'secondary «Обновить всё» на виду, когда обновления есть')

  // Строки проверок и список версий появились в свёрнутом блоке.
  const details = findAll(page, (element) => element.props?.['data-dsh-polish-card'] === 'healthDetails')[0]
  assert.match(textOf(details), /Node\.js/, 'строка проверки в «Дополнительно»')
  const updates = findAll(page, (element) => element.props?.['data-dsh-polish-card'] === 'updates')[0]
  assert.match(textOf(updates), /dsh-test/, 'список обновлений в «Дополнительно»')
})

test('«Дополнительно» раскрывается и запоминает состояние', () => {
  const { fetchImpl } = fetchStub()
  const boot1 = boot(fetchImpl)
  const page = renderPage(boot1)
  const advanced = findAll(page, (element) => element.props?.['data-dsh-polish-acc'] === 'advanced')[0]
  const toggle = findAll(advanced, (element) => element.type === 'button' && element.props['aria-expanded'] !== undefined)[0]
  toggle.props.onClick()
  const next = renderPage(boot1)
  const nextAdvanced = findAll(next, (element) => element.props?.['data-dsh-polish-acc'] === 'advanced')[0]
  const nextToggle = findAll(nextAdvanced, (element) => element.type === 'button' && element.props['aria-expanded'] !== undefined)[0]
  const nextBody = findAll(nextAdvanced, (element) => element.props?.['data-dsh-polish-acc-body'] === 'advanced')[0]
  assert.equal(nextToggle.props['aria-expanded'], 'true', 'раздел раскрыт')
  assert.equal(nextBody.props.hidden, false, 'тело показано')
  assert.equal(boot1.storage.get('dsh-polish:more-open'), '1', 'состояние запомнено в localStorage')
})

test('«Исправить»: итог исправления остаётся виден после перечитывания проверок', async () => {
  let fixed = false
  const calls = []
  const fetchImpl = async (url) => {
    const path = String(url)
    calls.push(path)
    if (path.includes('/api/dsh-polish/health')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          checks: [{ id: 'mcp', title: 'MCP', ok: fixed, detail: fixed ? 'готово' : 'нет связи', fix: 'mcp' }],
          integrations: {},
        }),
      }
    }
    if (path.includes('/api/dsh-polish/fix')) {
      fixed = true
      return { ok: true, status: 200, json: async () => ({ ok: true, message: 'MCP починен' }) }
    }
    return { ok: true, status: 200, json: async () => ({ rows: [] }) }
  }
  const boot1 = boot(fetchImpl)
  let page = renderPage(boot1)
  const check = findAll(page, (element) => element.type === 'button' && element.props['data-dsh-polish-health-check'] === 'primary')[0]
  check.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  page = renderPage(boot1)
  const fix = findAll(page, (element) => element.type === 'button' && textOf(element) === 'fix')[0]
  assert.ok(fix, 'кнопка «Исправить» у упавшей проверки')
  fix.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  page = renderPage(boot1)

  assert.ok(calls.includes('/api/dsh-polish/fix'), 'запрос исправления отправлен')
  const details = findAll(page, (element) => element.props?.['data-dsh-polish-card'] === 'healthDetails')[0]
  assert.match(textOf(details), /MCP починен/, 'итог исправления не стёрт перечитыванием проверок')
})

test('«Скопировать команды»: при отказе буфера показываются сами команды, а не ложное «скопировано»', async () => {
  const { fetchImpl } = fetchStub()
  const boot1 = boot(fetchImpl, {
    navigator: {
      clipboard: { writeText: async () => { throw new Error('clipboard denied') } },
    },
  })
  let page = renderPage(boot1)
  const check = findAll(page, (element) => element.type === 'button' && element.props['data-dsh-polish-health-check'] === 'primary')[0]
  check.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  page = renderPage(boot1)
  const copy = findAll(page, (element) => element.type === 'button' && textOf(element) === 'copyCommands')[0]
  assert.ok(copy, 'кнопка «Скопировать команды» при доступных обновлениях')
  await copy.props.onClick()
  page = renderPage(boot1)
  const updates = findAll(page, (element) => element.props?.['data-dsh-polish-card'] === 'updates')[0]
  const text = textOf(updates)
  assert.match(text, /dsh plugin --profile desktop add github:/, 'команды показаны для ручного копирования')
  assert.equal(text.includes('commandsCopied'), false, 'ложного сообщения об успехе нет')
})

test('«Скопировать команды»: при рабочем буфере показывается подтверждение', async () => {
  const { fetchImpl } = fetchStub()
  const written = []
  const boot1 = boot(fetchImpl, {
    navigator: {
      clipboard: { writeText: async (text) => { written.push(text) } },
    },
  })
  let page = renderPage(boot1)
  const check = findAll(page, (element) => element.type === 'button' && element.props['data-dsh-polish-health-check'] === 'primary')[0]
  check.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  page = renderPage(boot1)
  const copy = findAll(page, (element) => element.type === 'button' && textOf(element) === 'copyCommands')[0]
  await copy.props.onClick()
  page = renderPage(boot1)
  const updates = findAll(page, (element) => element.props?.['data-dsh-polish-card'] === 'updates')[0]
  assert.equal(written.length, 1, 'команда записана в буфер один раз')
  assert.match(written[0], /^dsh plugin --profile desktop add github:/, 'в буфер уходят команды dsh plugin')
  assert.match(textOf(updates), /commandsCopied/, 'показано подтверждение копирования')
})

/** Мини-DOM для проверки предупреждения о перезапуске во время работы. */
function makeDom() {
  class FakeNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase()
      this.attributes = {}
      this.children = []
      this.listeners = {}
      this.parent = null
      this.textContent = ''
      this.id = ''
      this.ownerDocument = null
      this.focused = false
    }
    setAttribute(name, value) { this.attributes[name] = String(value) }
    getAttribute(name) { return this.attributes[name] ?? null }
    appendChild(child) { this.children.push(child); child.parent = this; return child }
    remove() {
      if (this.parent !== null) {
        this.parent.children = this.parent.children.filter((item) => item !== this)
        this.parent = null
      }
    }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn) }
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((item) => item !== fn) }
    dispatch(type, extra = {}) {
      for (const fn of [...(this.listeners[type] ?? [])]) fn({ type, currentTarget: this, preventDefault() {}, ...extra })
    }
    contains(node) {
      if (node === this) return true
      return this.children.some((child) => child.contains(node))
    }
    focus() { this.focused = true; if (this.ownerDocument !== null) this.ownerDocument.activeElement = this }
  }
  const doc = {
    activeElement: null,
    listeners: {},
    body: new FakeNode('body'),
    createElement(tag) {
      const node = new FakeNode(tag)
      node.ownerDocument = doc
      return node
    },
    addEventListener(type, fn) { (doc.listeners[type] ??= []).push(fn) },
    removeEventListener(type, fn) { doc.listeners[type] = (doc.listeners[type] ?? []).filter((item) => item !== fn) },
    dispatch(type, extra = {}) {
      for (const fn of [...(doc.listeners[type] ?? [])]) fn({ type, preventDefault() {}, ...extra })
    },
  }
  doc.body.ownerDocument = doc
  return doc
}

function findAllDom(node, predicate, found = []) {
  if (predicate(node)) found.push(node)
  for (const child of node.children ?? []) findAllDom(child, predicate, found)
  return found
}

test('предупреждение о работе: alertdialog, фокус на «Не сейчас», Escape и пауза автоскрытия', () => {
  const doc = makeDom()
  const timers = new Map()
  let nextTimer = 1
  const previous = doc.createElement('button')
  previous.id = 'previous'
  doc.body.appendChild(previous)
  previous.focus()
  const { fetchImpl } = fetchStub()
  const boot1 = boot(fetchImpl, {
    document: doc,
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id },
    clearTimeout: (id) => { timers.delete(id) },
  })
  const { showReloadWarning } = boot1.module.__test
  let forced = 0
  showReloadWarning({ message: 'Идёт работа', active: [{ kind: 'session', title: 'Сессия A', sessionId: 's1' }] }, () => { forced += 1 })

  const box = doc.body.children.find((node) => node.getAttribute('data-dsh-polish-reload-warning') === 'busy')
  assert.ok(box, 'предупреждение добавлено в документ')
  assert.equal(box.getAttribute('role'), 'alertdialog', 'роль alertdialog для озвучивания и фокуса')
  assert.equal(box.getAttribute('aria-modal'), 'false', 'предупреждение не блокирует интерфейс модально')
  const title = findAllDom(box, (node) => node.getAttribute('data-dsh-polish-reload-warning-title') === 'title')[0]
  const note = findAllDom(box, (node) => node.getAttribute('data-dsh-polish-reload-warning-note') === 'note')[0]
  assert.equal(box.getAttribute('aria-labelledby'), title.id, 'заголовок связан через aria-labelledby')
  assert.equal(box.getAttribute('aria-describedby'), note.id, 'пояснение связано через aria-describedby')
  const cancel = findAllDom(box, (node) => node.getAttribute('data-dsh-polish-reload-cancel') === 'button')[0]
  const force = findAllDom(box, (node) => node.getAttribute('data-dsh-polish-reload-force') === 'button')[0]
  assert.ok(cancel, 'есть безопасная кнопка «Не сейчас»')
  assert.ok(force, 'есть кнопка принудительного перезапуска')
  assert.equal(doc.activeElement, cancel, 'фокус переведён на «Не сейчас», а не на опасное действие')
  assert.equal(timers.size, 1, 'автоскрытие запланировано')

  box.dispatch('mouseenter')
  assert.equal(timers.size, 0, 'наведение курсора останавливает автоскрытие')
  box.dispatch('mouseleave')
  assert.equal(timers.size, 1, 'после ухода курсора автоскрытие возобновляется')
  box.dispatch('focusin')
  assert.equal(timers.size, 0, 'фокус внутри останавливает автоскрытие')
  box.dispatch('focusout', { relatedTarget: force })
  assert.equal(timers.size, 0, 'переход фокуса между кнопками не возобновляет таймер')
  box.dispatch('focusout', { relatedTarget: previous })
  assert.equal(timers.size, 1, 'после ухода фокуса таймер снова работает')

  let prevented = false
  doc.dispatch('keydown', { key: 'Escape', preventDefault() { prevented = true } })
  assert.equal(prevented, true, 'Escape обработан')
  assert.equal(doc.body.children.includes(box), false, 'Escape закрывает предупреждение')
  assert.equal(doc.activeElement, previous, 'фокус возвращён на прежний элемент')
  assert.equal(timers.size, 0, 'таймер снят вместе с предупреждением')

  // Повторное открытие: «Не сейчас» закрывает без перезапуска, force вызывает onForce один раз.
  showReloadWarning({ message: 'Идёт работа', active: [] }, () => { forced += 1 })
  const box2 = doc.body.children.find((node) => node.getAttribute('data-dsh-polish-reload-warning') === 'busy')
  assert.ok(box2, 'предупреждение открыто повторно')
  const cancel2 = findAllDom(box2, (node) => node.getAttribute('data-dsh-polish-reload-cancel') === 'button')[0]
  cancel2.dispatch('click')
  assert.equal(doc.body.children.includes(box2), false, '«Не сейчас» закрывает предупреждение')
  assert.equal(forced, 0, 'отмена не запускает принудительный перезапуск')

  showReloadWarning({ message: 'Идёт работа', active: [] }, () => { forced += 1 })
  const box3 = doc.body.children.find((node) => node.getAttribute('data-dsh-polish-reload-warning') === 'busy')
  const force3 = findAllDom(box3, (node) => node.getAttribute('data-dsh-polish-reload-force') === 'button')[0]
  force3.dispatch('click')
  assert.equal(forced, 1, 'force вызывает перезапуск ровно один раз')
  assert.equal(doc.body.children.includes(box3), false, 'после force предупреждение убрано')
})

test('предупреждение о работе: стили кнопки отмены и клавиатурного фокуса', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /\[data-dsh-polish-reload-cancel\]:focus-visible\s*\{[^}]*outline:\s*2px solid/u, 'у «Не сейчас» видимый фокус')
  assert.match(source, /\[data-dsh-polish-reload-cancel\]:hover\s*\{/u, 'у «Не сейчас» есть hover')
  assert.match(source, /reloadCancel:\s*'Не сейчас'/u, 'подпись отмены на русском')
  assert.match(source, /reloadCancel:\s*'Not now'/u, 'подпись отмены на английском')
})
