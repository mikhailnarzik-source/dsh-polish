/**
 * Host-часть `dsh-polish`.
 *
 * Три дела:
 *   1. Проверка версий наших плагинов на GitHub.
 *   2. Экран «Состояние»: семь проверок окружения в одном ответе.
 *   3. Исправления того, что можно починить без человека.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'


/** Файл с последними замеченными версиями плагинов. */
function versionsFile(options = {}) {
  return join(dshHomeOf(options), 'dsh-polish', 'versions.json')
}

/** Сравнить версии с прошлым прогоном и записать изменения в журнал. */
async function noteVersionChanges(rows, options = {}) {
  let previous = {}
  try {
    previous = JSON.parse(await readFile(versionsFile(options), 'utf8'))
  } catch {
    previous = {}
  }
  const next = {}
  for (const row of rows) {
    if (typeof row.installed !== 'string') continue
    next[row.name] = row.installed
    const before = previous[row.name]
    if (typeof before === 'string' && before !== row.installed) {
      await appendLog({ kind: 'update', ok: true, text: `${row.name}: ${before} → ${row.installed}` })
    }
    if (row.behind === true && (before === undefined || before === row.installed)) {
      await appendLog({ kind: 'update-available', ok: true, text: `${row.name}: ${row.installed} → ${row.latest}` })
    }
  }
  try {
    await mkdir(dirname(versionsFile(options)), { recursive: true })
    await writeFile(versionsFile(options), JSON.stringify(next, null, 2) + '\n', 'utf8')
  } catch {
    // снимок версий необязателен
  }
}


/** Путь к CLI DeepSeek Harness. */
function cliPath() {
  const candidates = [
    join(process.env.LOCALAPPDATA ?? '', 'Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'),
    join(process.env.PROGRAMFILES ?? '', 'DeepSeek Harness/resources/runtime/cli/bin/dsh.cmd'),
  ]
  return candidates.find((candidate) => candidate !== '' && existsSync(candidate))
}

/**
 * Обновить установленные плагины через CLI. Список плагинов и их репозитории
 * берутся из профиля (см. `collectPluginCatalog`); строки — только для тех,
 * кто реально установлен. Возвращает по каждому результат.
 */
async function updateAll(apply, options = {}) {
  const { rows: catalogRows } = await collectUpdateRows(options)
  const rows = catalogRows
    .filter((row) => row.behind === true)
    .map((row) => ({ name: row.name, repo: row.repo, from: row.installed, to: row.latest }))

  if (rows.length === 0) return { ok: true, updated: 0, rows, message: 'все плагины актуальны' }

  const profile = profileNameOf(options)
  const commands = rows.flatMap((row) => [
    'dsh plugin --profile ' + profile + ' remove ' + row.name,
    'dsh plugin --profile ' + profile + ' add github:' + row.repo,
  ])
  if (apply !== true) return { ok: true, applied: false, rows, commands, message: 'готово к обновлению: ' + rows.length }

  const cli = cliPath()
  if (cli === undefined) {
    return { ok: false, rows, commands, message: 'CLI DeepSeek Harness не найден — выполни команды вручную' }
  }

  const executeCommand = typeof options.execute === 'function' ? options.execute : execute
  const results = []
  for (const row of rows) {
    // Установка поверх установленного плагина отклоняется — сначала удаляем.
    await executeCommand(cli, ['plugin', '--profile', profile, 'remove', row.name], 120_000)
    const run = await executeCommand(cli, ['plugin', '--profile', profile, 'add', 'github:' + row.repo], 180_000)
    results.push({ name: row.name, to: row.to, ok: run.ok, output: run.output.slice(-300) })
  }
  const failed = results.filter((item) => item.ok !== true)
  await appendLog({
    kind: 'update-all',
    ok: failed.length === 0,
    text: failed.length === 0
      ? 'обновлено плагинов: ' + results.length
      : 'не удалось обновить: ' + failed.map((item) => item.name).join(', '),
  })
  return {
    ok: failed.length === 0,
    applied: true,
    results,
    message: failed.length === 0
      ? 'обновлено: ' + results.map((item) => item.name + (item.to ? ' → ' + item.to : '')).join(', ') + ' — перезапусти DSH'
      : 'часть плагинов не обновилась: ' + failed.map((item) => item.name).join(', '),
  }
}

/** Запустить команду и вернуть вывод.
 *
 * .cmd на Windows нельзя запускать напрямую с путём, где есть пробелы:
 * вызываем через cmd.exe с кавычками вокруг пути.
 */
function execute(command, args, timeout) {
  return new Promise((resolve) => {
    const isScript = /\.(cmd|bat)$/i.test(command)
    const program = isScript ? (process.env.ComSpec ?? 'cmd.exe') : command
    // cmd.exe получает путь и аргументы отдельными элементами — тогда
    // пробелы в пути не ломают разбор.
    const argv = isScript ? ['/c', command, ...args] : args
    execFile(program, argv, { timeout, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: error === null, output: String(stdout ?? '') + String(stderr ?? '') })
    })
  })
}

export const name = 'dsh-polish'
export const inject = ['connection', 'tools']

const UPDATES_PATH = '/api/dsh-polish/updates'
const HEALTH_PATH = '/api/dsh-polish/health'
const FIX_PATH = '/api/dsh-polish/fix'
const LOG_PATH = '/api/dsh-polish/log'
const UPDATE_ALL_PATH = '/api/dsh-polish/update-all'
const RELOAD_PATH = '/api/dsh-polish/reload'

/** Файл журнала: короткая история того, что проверяли и исправляли. */
function logFile() {
  return join(dshHome(), 'dsh-polish', 'log.jsonl')
}

/** Записать событие в журнал; сбои журнала не должны ломать работу. */
async function appendLog(entry) {
  try {
    const file = logFile()
    await mkdir(join(dshHome(), 'dsh-polish'), { recursive: true })
    await appendFile(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8')
  } catch {
    // журнал необязателен
  }
}

/** Прочитать один файл журнала. */
async function readLogFile(file) {
  try {
    const text = await readFile(file, 'utf8')
    return text.split('\n').filter((line) => line.trim() !== '').map((line) => {
      try {
        return JSON.parse(line)
      } catch {
        return undefined
      }
    }).filter(Boolean)
  } catch {
    return []
  }
}

/** Последние записи журнала: все плагины вместе, новые сверху. */
async function readLog(limit = 40) {
  const rows = []
  try {
    const { readdirSync } = await import('node:fs')
    for (const entry of readdirSync(dshHome(), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      for (const line of await readLogFile(join(dshHome(), entry.name, 'log.jsonl'))) {
        rows.push({ ...line, plugin: line.plugin ?? entry.name })
      }
    }
  } catch {
    // каталог профиля недоступен — вернём пустой список
  }
  rows.sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))
  return rows.slice(0, limit)
}

/**
 * Запасной каталог обновлений: используется только если профиль недоступен
 * (нет или битый `~/.dsh/profiles/<profile>/package.json`). В обычной работе
 * каталог собирается из установленного профиля (см. `collectPluginCatalog`),
 * поэтому отсутствующие плагины в проверке обновлений не появляются.
 */
export const FALLBACK_PLUGIN_REPOS = [
  { name: 'dsh-sessions', repo: 'mikhailnarzik-source/dsh-sessions-plugin' },
  { name: 'dsh-team', repo: 'mikhailnarzik-source/dsh-team' },
  { name: 'dsh-polish', repo: 'mikhailnarzik-source/dsh-polish' },
  { name: 'dsh-cards', repo: 'mikhailnarzik-source/dsh-cards' },
  { name: 'dsh-review', repo: 'mikhailnarzik-source/dsh-review' },
  { name: 'dsh-compact', repo: 'mikhailnarzik-source/dsh-compact' },
  { name: 'dsh-expenses', repo: 'mikhailnarzik-source/dsh-expenses' },
  { name: 'dsh-github-safe', repo: 'mikhailnarzik-source/dsh-github-safe' },
  { name: 'dsh-notify', repo: 'mikhailnarzik-source/dsh-notify' },
  { name: 'dsh-browser-launcher', repo: 'mikhailnarzik-source/dsh-browser-launcher' },
  { name: 'dsh-plugin-whale-pet', repo: 'mikhailnarzik-source/dsh-whale-pet' },
]

/** Имя профиля DSH по умолчанию. */
const DEFAULT_PROFILE = 'desktop'

/** Каталог `.dsh` — там настройки, профили и секреты. */
function dshHome() {
  const explicit = process.env.DSH_HOME
  if (typeof explicit === 'string' && explicit !== '') return explicit
  return join(process.env.USERPROFILE ?? process.env.HOME ?? '', '.dsh')
}

/** Каталог `.dsh` с учётом тестового профиля (options.home). */
function dshHomeOf(options = {}) {
  if (typeof options?.home === 'string' && options.home !== '') return options.home
  return dshHome()
}

/** Имя профиля: options.profile → DSH_PROFILE → desktop. */
function profileNameOf(options = {}) {
  if (typeof options?.profile === 'string' && options.profile !== '') return options.profile
  const explicit = process.env.DSH_PROFILE
  return typeof explicit === 'string' && explicit !== '' ? explicit : DEFAULT_PROFILE
}

/** Каталог профиля: оттуда читаем установленные версии и манифесты. */
function profileDirOf(options = {}) {
  return join(dshHomeOf(options), 'profiles', profileNameOf(options))
}

/** Каталог профиля по умолчанию (совместимость с прежними вызовами). */
function profileDir() {
  return profileDirOf()
}

/** Прочитать и разобрать package.json; любая ошибка — undefined. */
async function readPackageJson(path) {
  try {
    const manifest = JSON.parse(await readFile(path, 'utf8'))
    return manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : undefined
  } catch {
    return undefined
  }
}

/**
 * Имена пакетов в `node_modules` профиля (включая scoped `@scope/name`).
 * Нужны, когда в package.json профиля нет карты dependencies.
 */
async function scanNodeModuleNames(dir) {
  const root = join(dir, 'node_modules')
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const names = []
  for (const entry of entries) {
    if (entry.isDirectory() !== true || entry.name.startsWith('.')) continue
    if (entry.name.startsWith('@')) {
      let inner
      try {
        inner = await readdir(join(root, entry.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const child of inner) {
        if (child.isDirectory() === true) names.push(entry.name + '/' + child.name)
      }
    } else {
      names.push(entry.name)
    }
  }
  return names
}

/**
 * Владелец/репозиторий GitHub из строки спецификации пакета:
 * `github:owner/repo`, `git+https://github.com/owner/repo.git`,
 * `git@github.com:owner/repo.git`, `owner/repo`. Версия/URL другого хоста —
 * undefined: такой пакет в проверку обновлений не попадает.
 */
export function parseRepoSpec(spec) {
  if (typeof spec !== 'string') return undefined
  const text = spec.trim()
  if (text === '') return undefined
  const github = /^github:([^/\s#]+)\/([^/\s#]+?)(?:#.*)?$/i.exec(text)
  if (github !== null) return `${github[1]}/${github[2]}`
  const url = /github\.com[/:]([^/\s#]+)\/([^/\s#]+?)(?:\.git)?(?:[#?].*)?$/i.exec(text)
  if (url !== null) return `${url[1]}/${url[2]}`
  if (!text.includes(':') && !text.includes(' ')) {
    const short = /^([^/\s#]+)\/([^/\s#]+?)(?:#.*)?$/.exec(text)
    if (short !== null) return `${short[1]}/${short[2]}`
  }
  return undefined
}

/** Репозиторий из манифеста плагина: repository, затем homepage/bugs. */
export function repoFromManifest(manifest) {
  if (manifest === null || typeof manifest !== 'object') return undefined
  const repository = manifest.repository
  const repositoryUrl = typeof repository === 'string'
    ? repository
    : typeof repository?.url === 'string' ? repository.url : undefined
  const fromRepository = parseRepoSpec(repositoryUrl)
  if (fromRepository !== undefined) return fromRepository
  for (const field of ['homepage', 'bugs']) {
    const value = typeof manifest[field] === 'string'
      ? manifest[field]
      : typeof manifest[field]?.url === 'string' ? manifest[field].url : undefined
    const parsed = parseRepoSpec(value)
    if (parsed !== undefined) return parsed
  }
  return undefined
}

/**
 * Установленные плагины DSH из профиля — без импорта их кода, только манифесты.
 * Источник — карта `dependencies` профиля (в ней же лежит адрес обновления
 * `github:owner/repo`); если её нет — обход `node_modules/*` с `dsh.bundle`.
 * `undefined` — профиль недоступен: вызывающий берёт запасной список.
 * Плагин без репозитория остаётся в списке (нужен feature-detect), но в
 * проверку обновлений не попадает.
 */
export async function readInstalledPlugins(options = {}) {
  const dir = profileDirOf(options)
  const manifest = await readPackageJson(join(dir, 'package.json'))
  if (manifest === undefined) return undefined
  const bundled = Array.isArray(manifest?.dsh?.profile?.bundles)
    ? manifest.dsh.profile.bundles.filter((item) => typeof item === 'string')
    : []
  const bundleNames = new Set(bundled)
  const dependencies = manifest.dependencies !== null && typeof manifest.dependencies === 'object'
    ? manifest.dependencies
    : {}
  const dependencyNames = Object.keys(dependencies)
  const names = dependencyNames.length > 0 ? dependencyNames : await scanNodeModuleNames(dir)
  const plugins = []
  const seen = new Set()
  for (const name of names) {
    if (typeof name !== 'string' || name === '' || seen.has(name)) continue
    seen.add(name)
    const pkg = await readPackageJson(join(dir, 'node_modules', ...name.split('/'), 'package.json'))
    if (pkg === undefined) continue
    const dsh = pkg.dsh !== null && typeof pkg.dsh === 'object' ? pkg.dsh : undefined
    const isPlugin = bundleNames.has(name) || (dsh !== undefined && (dsh.bundle !== undefined || dsh.client !== undefined))
    if (isPlugin !== true) continue
    const dependency = typeof dependencies[name] === 'string' ? dependencies[name] : undefined
    plugins.push({
      name: typeof pkg.name === 'string' && pkg.name !== '' ? pkg.name : name,
      version: typeof pkg.version === 'string' ? pkg.version : undefined,
      repo: parseRepoSpec(dependency) ?? repoFromManifest(pkg),
    })
  }
  return plugins
}

/**
 * Каталог плагинов для проверки обновлений.
 * `source: 'profile'` — из установленного профиля; `'fallback'` — запасной
 * список (только когда профиль недоступен). Плагины без репозитория
 * отбрасываются: их нечем обновлять.
 */
export async function collectPluginCatalog(options = {}) {
  const installed = await readInstalledPlugins(options)
  if (installed === undefined) {
    return {
      source: 'fallback',
      plugins: FALLBACK_PLUGIN_REPOS.map((item) => ({ name: item.name, repo: item.repo })),
    }
  }
  return {
    source: 'profile',
    plugins: installed
      .filter((item) => typeof item.repo === 'string' && item.repo !== '')
      .map((item) => ({ name: item.name, repo: item.repo })),
  }
}

/** Версия установленного пакета или undefined. */
async function installedVersion(name, options = {}) {
  const pkg = await readPackageJson(join(profileDirOf(options), 'node_modules', ...String(name).split('/'), 'package.json'))
  return typeof pkg?.version === 'string' ? pkg.version : undefined
}

/**
 * Строки проверки обновлений: каталог из профиля + установленная версия +
 * версия из GitHub. Только чтение; отсутствующие плагины не показываются.
 */
export async function collectUpdateRows(options = {}) {
  const catalog = await collectPluginCatalog(options)
  const remote = typeof options.remote === 'function' ? options.remote : remoteVersion
  const rows = []
  for (const item of catalog.plugins) {
    const installed = await installedVersion(item.name, options)
    if (installed === undefined) continue
    const remoteInfo = await remote(item.repo)
    if (remoteInfo?.version === undefined) {
      rows.push({ name: item.name, repo: item.repo, installed, error: remoteInfo?.error ?? 'версия не прочитана' })
      continue
    }
    rows.push({
      name: item.name,
      repo: item.repo,
      installed,
      latest: remoteInfo.version,
      behind: compareVersions(remoteInfo.version, installed) > 0,
    })
  }
  return { source: catalog.source, rows }
}

/** Сравнить версии вида 1.2.3; -1/0/1. */
function compareVersions(a, b) {
  const left = String(a).split(/[.-]/).map((part) => Number(part) || 0)
  const right = String(b).split(/[.-]/).map((part) => Number(part) || 0)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  return 0
}

/** Версия из GitHub (main). */
async function remoteVersion(repo) {
  try {
    // Кэш CDN держит файл несколько минут: подмешиваем метку времени.
    const response = await fetch(`https://raw.githubusercontent.com/${repo}/main/package.json?t=${Date.now()}`, {
      signal: AbortSignal.timeout(15_000),
      headers: { 'user-agent': 'dsh-polish' },
    })
    if (!response.ok) return { error: `HTTP ${response.status}` }
    const manifest = await response.json()
    return { version: typeof manifest.version === 'string' ? manifest.version : undefined }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Чужие интеграции, которые показывает экран «Состояние». Свой плагин
 * определяем по установленному профилю, маршрут плагина — безопасной пробой
 * (`probeRoute`). Плагин не установлен — проверки становятся нейтральными,
 * а не красными, и панель работает без него.
 */
export const INTEGRATIONS = [
  {
    id: 'sync',
    plugin: 'dsh-sessions',
    title: 'Синхронизация сессий',
    route: '/api/dsh-sync/state',
    checks: ['sync', 'backup'],
  },
  {
    id: 'github',
    plugin: 'dsh-github-safe',
    title: 'GitHub',
    route: '/api/github-safe/verify',
    checks: ['token'],
  },
  {
    id: 'browser',
    plugin: 'dsh-browser-launcher',
    title: 'Браузер агента',
    route: '/api/dsh-browser-launcher/status',
    checks: ['chrome', 'port', 'secrets'],
  },
  {
    // Часть ядра DSH: в зависимостях профиля её нет, поэтому «установлено»
    // остаётся неизвестным и проверка MCP работает как раньше.
    id: 'mcp',
    plugin: '@deepseek-ai/dsh-mcp-manager',
    title: 'MCP',
    core: true,
    checks: ['mcp'],
  },
]

/** Адрес API приложения из окружения; нет — undefined. */
function apiBaseUrl() {
  for (const key of ['DSH_POLISH_API_BASE', 'DSH_WEB_URL']) {
    const value = process.env[key]
    if (typeof value === 'string' && /^https?:\/\//i.test(value)) return value.replace(/\/+$/, '')
  }
  return undefined
}

/** Адрес API из контекста плагина: пробуем известные поля, ошибок не бросаем. */
function connectionBaseUrl(ctx) {
  try {
    const connection = ctx?.connection
    const candidates = [connection?.baseUrl, connection?.url, connection?.origin, connection?.server?.url]
    if (typeof connection?.address === 'function') {
      try {
        const address = connection.address()
        candidates.push(typeof address === 'string' ? address : address?.url)
      } catch {
        // адрес недоступен — пробу маршрутов пропускаем
      }
    }
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) return candidate.replace(/\/+$/, '')
    }
  } catch {
    // контекст без connection — обычная ситуация в тестах
  }
  return undefined
}

/** Базовый адрес API для проверки маршрутов: env, затем контекст. */
function integrationBaseUrl(ctx, options = {}) {
  // Пустая строка/null — пробу отключить явно (тесты, отладка).
  if (typeof options.baseUrl === 'string') return options.baseUrl === '' ? undefined : options.baseUrl.replace(/\/+$/, '')
  if (options.baseUrl === null) return undefined
  return apiBaseUrl() ?? connectionBaseUrl(ctx)
}

/**
 * Проверить маршрут чужого плагина без исключений и без «красного»:
 * 404/405 — маршрута нет; сетевой сбой — «неизвестно» (не выдаём сеть за
 * отсутствие плагина); любой другой ответ — маршрут зарегистрирован.
 * Возвращает `{ available: true|false|null, status?, reason? }`.
 */
export async function probeRoute(path, options = {}) {
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl.replace(/\/+$/, '') : ''
  if (baseUrl === '') return { available: null, reason: 'base-url-unknown' }
  const fetchImpl = typeof options.fetch === 'function' ? options.fetch : globalThis.fetch
  if (typeof fetchImpl !== 'function') return { available: null, reason: 'fetch-unavailable' }
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 1500
  try {
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
    if (typeof AbortSignal?.timeout === 'function') init.signal = AbortSignal.timeout(timeoutMs)
    const response = await fetchImpl(baseUrl + path, init)
    const status = Number(response?.status ?? 0)
    // 404 — маршрута нет; 405 — путь есть, но не для POST: для нашей проверки
    // это тоже «маршрут недоступен», а не ошибка.
    if (status === 404 || status === 405) return { available: false, status }
    try {
      await response?.body?.cancel?.()
    } catch {
      // тело не обязательно читать
    }
    return { available: true, status }
  } catch (error) {
    return { available: null, reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Состояние чужих интеграций: установлен ли плагин (по профилю) и отвечает ли
 * его маршрут. `installed: null` — профиль недоступен, решает проба маршрута.
 * `available: false` при `installed: false` — плагина нет, это норма.
 */
export async function detectIntegrations(options = {}) {
  const plugins = options.plugins !== undefined ? options.plugins : await readInstalledPlugins(options)
  const names = Array.isArray(plugins)
    ? new Set(plugins.map((item) => item?.name).filter((name) => typeof name === 'string' && name !== ''))
    : undefined
  const configuredBase = options.baseUrl !== undefined ? options.baseUrl : apiBaseUrl()
  const baseUrl = typeof configuredBase === 'string' && configuredBase !== '' ? configuredBase : undefined
  const result = {}
  for (const integration of INTEGRATIONS) {
    const installed = integration.core === true || names === undefined ? null : names.has(integration.plugin)
    let probe
    if (installed !== false && typeof baseUrl === 'string' && baseUrl !== '' && typeof integration.route === 'string') {
      probe = await probeRoute(integration.route, {
        baseUrl,
        fetch: options.fetch,
        timeoutMs: options.timeoutMs,
      })
    }
    const row = {
      id: integration.id,
      plugin: integration.plugin,
      title: integration.title,
      route: integration.route ?? null,
      checks: Array.isArray(integration.checks) ? [...integration.checks] : [],
      installed,
      available: installed === false ? false : (probe?.available ?? null),
    }
    if (probe?.status !== undefined) row.status = probe.status
    if (probe?.reason !== undefined) row.reason = probe.reason
    result[integration.id] = row
  }
  return result
}

function json(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

/** Выполнить команду и вернуть её вывод; ошибки не бросаем. */
function run(command, args, timeout = 15_000) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, windowsHide: true }, (error, stdout) => {
      resolve({ ok: error === null, output: String(stdout ?? '').trim(), error })
    })
  })
}

/** Занят ли порт: используется для проверки браузера агента. */
function portOpen(port, host = '127.0.0.1', timeout = 1200) {
  return new Promise((resolve) => {
    const socket = connect({ port, host })
    const finish = (value) => {
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

/** Путь к Chrome на этой платформе. */
function chromePath() {
  const candidates = [
    join(process.env.PROGRAMFILES ?? '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? '', 'Google/Chrome/Application/chrome.exe'),
    join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
  ]
  return candidates.find((candidate) => candidate !== '' && existsSync(candidate))
}

/** Настройки синхронизации сессий, если плагин стоит. */
async function syncConfig(options = {}) {
  try {
    return JSON.parse(await readFile(join(dshHomeOf(options), 'dsh-sync.json'), 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * Состояние резерва.
 *
 * Учёт прогресса хранит карту «файл → размер», процент из неё не выводится.
 * Надёжнее читать итоговый статус, который пишет dsh-sessions после выгрузки.
 */
async function backupSummary(options = {}) {
  try {
    const status = JSON.parse(await readFile(join(dshHomeOf(options), 'dsh-sync', 'secondary-status.json'), 'utf8'))
    let total = 0
    try {
      const progress = JSON.parse(await readFile(join(dshHomeOf(options), 'dsh-sync', 'upload-progress.json'), 'utf8'))
      total = Object.keys(progress?.files ?? {}).length
    } catch {
      total = 0
    }
    const percent = Number.isFinite(status?.percent)
      ? Math.round(status.percent)
      : typeof status?.message === 'string' && /100%/.test(status.message)
        ? 100
        : 0
    return {
      ok: status?.ok === true,
      percent,
      total,
      message: typeof status?.message === 'string' ? status.message : '',
      at: typeof status?.at === 'string' ? status.at : '',
    }
  } catch {
    return undefined
  }
}

/** Есть ли MCP-сервер playwright в профиле. */
async function mcpConfigured(options = {}) {
  try {
    const patch = await readFile(join(profileDirOf(options), 'cordis.patch.yml'), 'utf8')
    return /^\s+playwright:/m.test(patch)
  } catch {
    return false
  }
}

/** Токен GitHub из хранилища секретов. */
async function githubToken(ctx) {
  try {
    const hit = await ctx?.get?.('credentials')?.resolve?.('GITHUB_TOKEN')
    return typeof hit?.value === 'string' && hit.value !== ''
  } catch {
    return false
  }
}

/**
 * Собрать состояние окружения: только чтение.
 *
 * Чужие интеграции (sync, GitHub, браузер) сначала определяются по профилю:
 * плагина нет — соответствующие проверки нейтральные («плагин не установлен»,
 * не красные), а тяжёлые запросы к его файлам не выполняются. Маршруты при
 * известном адресе API проверяются безопасно (`probeRoute`); неизвестный
 * адрес — не ошибка, просто состояние `unknown`.
 */
export async function collectHealth(ctx, options = {}) {
  const runCommand = typeof options.run === 'function' ? options.run : run
  const portOpenFn = typeof options.portOpen === 'function' ? options.portOpen : portOpen
  const plugins = await readInstalledPlugins(options)
  const integrations = await detectIntegrations({
    ...options,
    plugins,
    baseUrl: integrationBaseUrl(ctx, options),
  })
  const checks = []

  /** Интеграция для проверки (по массиву checks в её описании). */
  const integrationOf = (checkId) => INTEGRATIONS.find(
    (item) => item.core !== true && Array.isArray(item.checks) && item.checks.includes(checkId),
  )
  const missing = (checkId) => {
    const integration = integrationOf(checkId)
    if (integration === undefined) return false
    return integrations[integration.id]?.installed === false
  }
  const skipped = (id, title) => ({
    id,
    title,
    ok: true,
    skipped: true,
    installed: false,
    detail: 'плагин не установлен',
  })

  checks.push({
    id: 'node',
    title: 'Node.js',
    ok: Number(process.versions.node.split('.')[0]) >= 22,
    detail: `v${process.versions.node}`,
  })

  const git = await runCommand('git', ['--version'])
  checks.push({ id: 'git', title: 'git', ok: git.ok, detail: String(git.output ?? '').replace(/^git version\s*/, '') || 'не найден' })

  if (missing('sync')) {
    checks.push(skipped('sync', 'Синхронизация сессий'))
    checks.push(skipped('backup', 'Резерв'))
  } else {
    const config = await syncConfig(options)
    if (config === undefined) {
      checks.push({ id: 'sync', title: 'Синхронизация сессий', ok: false, detail: 'плагин не настроен', fix: 'sync' })
    } else {
      const remote = config.remote ?? config.secondary?.remote ?? ''
      const probe = remote === '' ? { ok: false, output: 'адрес не задан' } : await runCommand('git', ['ls-remote', '--heads', remote], 20_000)
      checks.push({
        id: 'sync',
        title: 'Репозиторий сессий',
        ok: probe.ok && String(probe.output ?? '').includes('refs/heads'),
        detail: probe.ok ? 'доступен' : 'нет доступа — войдите в GitHub',
        fix: 'sync',
      })

      const backup = await backupSummary(options)
      if (config.secondary?.backend === undefined || config.secondary.backend === 'none') {
        checks.push({ id: 'backup', title: 'Резерв', ok: true, detail: 'не используется' })
      } else {
        checks.push({
          id: 'backup',
          title: 'Резерв',
          ok: backup !== undefined && backup.ok === true && backup.percent >= 100,
          detail: backup === undefined
            ? 'нет данных'
            : backup.ok === true
              ? `${backup.percent}%${backup.total > 0 ? ` · ${backup.total} файлов` : ''}`
              : backup.message || 'последняя выгрузка не удалась',
          fix: 'backup',
        })
      }
    }
  }

  if (missing('token')) {
    checks.push(skipped('token', 'Токен GitHub'))
  } else {
    const tokenOk = await githubToken(ctx)
    checks.push({
      id: 'token',
      title: 'Токен GitHub',
      ok: tokenOk,
      detail: tokenOk ? 'сохранён' : 'не задан — Настройки → Плагины → GitHub',
      fix: 'token',
    })
  }

  if (missing('chrome') || missing('port') || missing('secrets')) {
    checks.push(skipped('chrome', 'Chrome'))
    checks.push(skipped('port', 'Порт отладки 9222'))
    checks.push(skipped('secrets', 'Секреты браузера'))
  } else {
    const chrome = chromePath()
    const browserUp = await portOpenFn(9222)
    checks.push({
      id: 'chrome',
      title: 'Chrome',
      ok: chrome !== undefined,
      detail: chrome ?? 'не найден',
      fix: 'chrome',
    })
    checks.push({
      id: 'port',
      title: 'Порт отладки 9222',
      ok: browserUp,
      detail: browserUp ? 'браузер агента запущен' : 'не слушает — нажми «Запустить браузер»',
      fix: 'browser',
    })

    // Файл секретов браузера: он существует и в нём есть хотя бы одна строка.
    const secretsPath = join(dshHomeOf(options), 'browser-secrets.env')
    let secretsLines = -1
    try {
      secretsLines = (await readFile(secretsPath, 'utf8'))
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => /^[A-Za-z0-9_]+=.+$/.test(line)).length
    } catch {
      secretsLines = -1
    }
    checks.push({
      id: 'secrets',
      title: 'Секреты браузера',
      ok: secretsLines > 0,
      detail: secretsLines === -1
        ? 'нет файла browser-secrets.env'
        : secretsLines === 0
          ? 'файл пуст — впиши логины сайтов'
          : `заполнен: ${secretsLines} строк`,
      fix: 'secrets',
    })
  }

  const mcp = await mcpConfigured(options)
  checks.push({
    id: 'mcp',
    title: 'MCP-сервер Playwright',
    ok: mcp,
    detail: mcp ? 'настроен' : 'не прописан в профиле',
    fix: 'mcp',
  })

  // Версии: каталог — только установленные плагины профиля; подробности —
  // в маршруте обновлений.
  const updateRows = await collectUpdateRows(options)
  const versions = updateRows.rows.map((row) => ({
    name: row.name,
    installed: row.installed,
    latest: row.latest,
    behind: row.behind === true,
  }))
  const behind = versions.filter((row) => row.behind)
  checks.push({
    id: 'versions',
    title: 'Версии плагинов',
    ok: behind.length === 0,
    detail: behind.length === 0 ? 'все актуальны' : `отстают: ${behind.map((row) => row.name).join(', ')}`,
    fix: 'versions',
  })

  return {
    ok: true,
    checks,
    versions,
    integrations,
    catalog: { source: updateRows.source, plugins: updateRows.rows.length },
    at: new Date().toISOString(),
  }
}

/** Дописать MCP-сервер playwright в профиль, если его нет. */
async function fixMcp() {
  const patchPath = join(profileDir(), 'cordis.patch.yml')
  if (!existsSync(patchPath)) return { ok: false, message: 'профиль не найден' }
  const original = await readFile(patchPath, 'utf8')
  if (/^\s+playwright:/m.test(original)) return { ok: true, message: 'уже настроен' }

  const secrets = join(dshHome(), 'browser-secrets.env')
  const block = [
    '      playwright:',
    '        transport: stdio',
    '        command: cmd',
    '        args:',
    '          - /c',
    '          - npx',
    '          - -y',
    '          - "@playwright/mcp@0.0.86"',
    '          - --cdp-endpoint',
    '          - http://127.0.0.1:9222',
    '          - --secrets',
    `          - '${secrets}'`,
    '        enabled: true',
    '        startupTimeoutMs: 121000',
  ].join('\n')

  let updated
  if (/^- id: mcp-manager\s*$/m.test(original)) {
    const lines = original.split('\n')
    const start = lines.findIndex((line) => /^- id: mcp-manager\s*$/.test(line))
    let end = lines.length
    for (let index = start + 1; index < lines.length; index += 1) {
      if (/^- /.test(lines[index])) { end = index; break }
    }
    const serversAt = lines.slice(start, end).findIndex((line) => /^\s+servers:\s*$/.test(line))
    const insertAt = start + (serversAt >= 0 ? serversAt + 1 : end - start)
    lines.splice(insertAt, 0, ...block.split('\n'))
    updated = lines.join('\n')
  } else {
    updated = `${original.replace(/\s*$/, '')}\n\n- id: mcp-manager\n  name: "@deepseek-ai/dsh-mcp-manager"\n  config:\n    servers:\n${block}\n`
  }

  await writeFile(`${patchPath}.bak-mcp-${Date.now()}`, original, 'utf8')
  await writeFile(patchPath, updated, 'utf8')
  return { ok: true, message: 'сервер добавлен, перезапусти DSH' }
}

/** Создать шаблон файла секретов браузера. */
async function fixSecrets() {
  const path = join(dshHome(), 'browser-secrets.env')
  if (existsSync(path)) return { ok: true, message: 'файл уже есть' }
  await mkdir(dshHome(), { recursive: true })
  const template = [
    '# Логины и пароли для сайтов, куда агент заходит через браузер.',
    '# Формат: имя=значение, по одному на строку. Файл не попадает в git.',
    '',
    '# EXAMPLE_LOGIN=user@example.com',
    '# EXAMPLE_PASSWORD=secret',
    '',
  ].join('\n')
  await writeFile(path, template, 'utf8')
  return { ok: true, message: 'шаблон создан: browser-secrets.env' }
}

/** Первая проверка после старта DSH и период повторных проверок. */
export const AUTO_UPDATE_DELAY_MS = 90_000
export const AUTO_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1_000

/**
 * Перезагрузить окна приложения, ответив клиенту ДО перезагрузки: кнопка
 * «Обновить» в подвале левой панели успевает показать «Готово», а окно
 * перезагружается через `delayMs`. Возвращает `{ ok, windows, delayMs }` или
 * `{ ok:false, message }`. Используется маршрутом `/api/dsh-polish/reload`.
 */
async function scheduleWindowReload(delayMs = 800) {
  let windows = 0
  try {
    const electron = await import('electron')
    const BrowserWindow = electron.BrowserWindow ?? electron.default?.BrowserWindow
    if (BrowserWindow === undefined) return { ok: false, message: 'Electron недоступен' }
    for (const win of BrowserWindow.getAllWindows()) {
      const contents = win?.webContents
      if (contents === undefined || contents === null) continue
      windows += 1
      const timer = setTimeout(() => {
        try { contents.reload() } catch { /* окно уже закрыто */ }
      }, delayMs)
      if (typeof timer.unref === 'function') timer.unref()
    }
  } catch (error) {
    return { ok: false, message: String(error?.message ?? error).slice(0, 200) }
  }
  if (windows === 0) return { ok: false, message: 'окна приложения не найдены' }
  return { ok: true, windows, delayMs }
}

/* --- Защита от перезапуска во время активной работы ----------------------
   Перезапуск посреди работы даёт дубли сессий, обрезанные логи и
   полуприменённый профиль. Поэтому маршрут и кнопка «Обновить» сначала
   спрашивают хост, чем занят DSH; занято — вернуть busy со списком активных
   сессий и не перезагружать. Принудительно — только явный force с клиента
   (второй клик «Всё равно перезапустить»). */

/** Сообщение о занятости: его показывает клиент и получает инструмент app_reload. */
export const RELOAD_BUSY_MESSAGE = 'Идёт работа: дождитесь завершения'

/** Сколько ждём заголовки активных сессий, чтобы не тормозить проверку. */
export const ACTIVE_TITLES_TIMEOUT_MS = 1500

/** Сколько сообщений ждёт в очереди агента (`next-turn` + `next-step`). */
function queuedMessageCount(agent) {
  try {
    const inbox = agent?.inbox
    const nextTurn = Array.isArray(inbox?.nextTurn) ? inbox.nextTurn.length : 0
    const nextStep = Array.isArray(inbox?.nextStep) ? inbox.nextStep.length : 0
    return nextTurn + nextStep
  } catch {
    return 0
  }
}

/**
 * Запущенные фоновые задачи по всем живым сессиям. `jobs.list()` без
 * вызывающего видит только бесхозные задачи, поэтому своих спрашиваем по
 * каждой живой сессии и убираем повторы по id.
 * @param jobs - реестр задач `ctx.jobs`.
 * @param sessionIds - id живых сессий (владельцы задач).
 * @returns строки активных задач в форме активной работы.
 */
function collectActiveJobs(jobs, sessionIds) {
  const rows = []
  const seen = new Set()
  const consider = (view) => {
    if (view === null || view === undefined) return
    const jobId = String(view.id ?? '')
    if (jobId !== '') {
      if (seen.has(jobId)) return
      seen.add(jobId)
    }
    const status = String(view.status ?? '')
    if (status !== 'running' && status !== 'stopping') return
    rows.push({
      sessionId: String(view.owner ?? ''),
      title: String(view.label ?? ''),
      kind: 'job',
      status,
      jobId,
    })
  }
  try {
    for (const view of jobs.list()) consider(view)
  } catch {
    // часть реестра недоступна — активность агентов проверим отдельно
  }
  for (const sessionId of sessionIds) {
    try {
      for (const view of jobs.list(sessionId)) consider(view)
    } catch {
      // задача чужой сессии не должна ломать проверку
    }
  }
  return rows
}

/**
 * Подставить активным строкам заголовки сессий. Заголовок — украшение:
 * любая ошибка чтения оставляет строку без названия, запрет не снимает.
 * @param ctx - контекст плагина (в нём живёт `sessionQuery`).
 * @param rows - строки активной работы, изменяются на месте.
 */
async function fillActiveTitles(ctx, rows) {
  const ids = [...new Set(rows.filter((row) => row.title === '').map((row) => row.sessionId).filter((id) => id !== ''))]
  if (ids.length === 0) return
  let results
  try {
    const sessionQuery = typeof ctx?.get === 'function' ? ctx.get('sessionQuery') : undefined
    if (typeof sessionQuery?.readTitleSnapshots !== 'function') return
    const read = Promise.resolve(sessionQuery.readTitleSnapshots(ids))
    const timeout = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(undefined), ACTIVE_TITLES_TIMEOUT_MS)
      if (typeof timer?.unref === 'function') timer.unref()
    })
    results = await Promise.race([read, timeout])
  } catch {
    return
  }
  const titles = new Map()
  for (const entry of Array.isArray(results) ? results : []) {
    if (entry?.status !== 'fulfilled') continue
    const title = entry?.value?.title?.title
    if (typeof title === 'string' && title !== '') titles.set(String(entry.sessionId ?? ''), title)
  }
  for (const row of rows) {
    if (row.title !== '') continue
    const title = titles.get(row.sessionId)
    if (typeof title === 'string' && title !== '') row.title = title
  }
}

/**
 * Собрать активную работу DSH: открытые ходы и ожидание ответа (агент
 * `running`), непустую очередь агента и запущенные фоновые задачи.
 * Ошибка любого источника не отменяет проверку остальных.
 * @param ctx - контекст плагина.
 * @returns строки `{ sessionId, title, kind, status }`; title может быть пустым.
 */
export async function collectActiveWork(ctx) {
  const rows = []
  let liveSessions = []
  try {
    const sessions = typeof ctx?.get === 'function' ? ctx.get('sessions') : undefined
    if (typeof sessions?.list === 'function') liveSessions = sessions.list()
  } catch {
    liveSessions = []
  }

  try {
    const agents = typeof ctx?.get === 'function' ? ctx.get('agents') : undefined
    if (typeof agents?.list === 'function') {
      for (const agent of agents.list()) {
        const sessionId = String(agent?.id ?? '')
        if (sessionId === '') continue
        const status = String(agent?.status ?? '')
        const queued = queuedMessageCount(agent)
        if (status !== 'running' && queued === 0) continue
        const header = agent?.session?.header ?? {}
        rows.push({
          sessionId,
          title: '',
          kind: header?.origin === 'subagent' ? 'subagent' : 'session',
          status: status === 'running' ? 'running' : 'queued',
          queued,
        })
      }
    }
  } catch {
    // без реестра агентов остаются ещё задачи и очередь ниже
  }

  try {
    const jobs = typeof ctx?.get === 'function' ? ctx.get('jobs') : undefined
    if (typeof jobs?.list === 'function') {
      // Владельцы задач: живые сессии и сессии работающих агентов (даже если
      // реестр сессий недоступен — id агента и сессии совпадают).
      const sessionIds = [...new Set([
        ...liveSessions.map((session) => String(session?.id ?? '')),
        ...rows.map((row) => row.sessionId),
      ])].filter((id) => id !== '')
      rows.push(...collectActiveJobs(jobs, sessionIds))
    }
  } catch {
    // реестр задач недоступен — активность агентов уже собрана
  }

  if (rows.length > 0) await fillActiveTitles(ctx, rows)
  return rows
}

/**
 * Решение о перезагрузке без побочных эффектов.
 * @param ctx - контекст плагина.
 * @param force - явное подтверждение пользователя (второй клик).
 * @returns `{ busy, active, allowed }`.
 */
export async function reloadGuard(ctx, force = false) {
  const active = await collectActiveWork(ctx)
  const busy = active.length > 0
  return { busy, active, allowed: busy === false || force === true }
}

/**
 * Обработать запрос перезагрузки. `check: true` — только проверка (окно не
 * трогается), `force: true` — перезагрузка при активной работе по явному
 * подтверждению. Перезагрузка вызывается только когда проверка разрешила.
 * @param ctx - контекст плагина.
 * @param body - тело запроса клиента/инструмента.
 * @param reload - как перезагрузить окна (подменяется в тестах).
 * @returns ответ маршрута: `{ ok, busy, active, message }` + поля перезагрузки.
 */
export async function handleReloadRequest(ctx, body, reload = scheduleWindowReload) {
  const options = body !== null && typeof body === 'object' ? body : {}
  const force = options.force === true
  const check = options.check === true
  const guard = await reloadGuard(ctx, force)
  if (check === true) {
    return {
      ok: true,
      busy: guard.busy,
      active: guard.active,
      message: guard.busy ? RELOAD_BUSY_MESSAGE : '',
    }
  }
  if (guard.busy === true && guard.allowed !== true) {
    return { ok: false, busy: true, active: guard.active, message: RELOAD_BUSY_MESSAGE }
  }
  const scheduled = await reload()
  return {
    ...scheduled,
    busy: guard.busy,
    active: guard.active,
    ...(guard.busy === true ? { forced: true } : {}),
  }
}

/** Событие клиента: перезагрузка отложена, показать предупреждение. */
export const RELOAD_BLOCKED_EVENT = 'dsh-polish:reload-blocked'

/**
 * Сообщить странице, что перезагрузка отложена из-за активной работы: клиент
 * покажет предупреждение со списком. Ошибка доставки не ломает обработку клавиши.
 * @param contents - webContents окна.
 * @param active - активные строки для списка.
 */
function notifyReloadBlocked(contents, active) {
  try {
    const detail = JSON.stringify({ active: Array.isArray(active) ? active.slice(0, 8) : [] })
    const script = 'window.dispatchEvent(new CustomEvent(' + JSON.stringify(RELOAD_BLOCKED_EVENT) + ', { detail: ' + detail + ' }))'
    const sent = contents.executeJavaScript(script, true)
    if (sent !== null && typeof sent?.catch === 'function') sent.catch(() => {})
  } catch {
    // страница уже закрыта
  }
}

/**
 * Перезагрузить окно, только если DSH свободен. Занято — окно не трогаем, а
 * странице отправляем событие: она покажет предупреждение и force-кнопку.
 * @param contents - webContents окна.
 * @param ctx - контекст плагина (для проверки занятости).
 */
async function guardedWindowReload(contents, ctx) {
  if (contents === undefined || contents === null) return { ok: false, message: 'окна приложения не найдены' }
  if (contents.__dshPolishReloadChecking === true) return { ok: false, busy: true }
  contents.__dshPolishReloadChecking = true
  try {
    const guard = await reloadGuard(ctx)
    if (guard.busy === true) {
      notifyReloadBlocked(contents, guard.active)
      return { ok: false, busy: true, active: guard.active, message: RELOAD_BUSY_MESSAGE }
    }
    try {
      contents.reload()
    } catch {
      return { ok: false, message: 'окно уже закрыто' }
    }
    return { ok: true }
  } finally {
    contents.__dshPolishReloadChecking = false
  }
}

/** Открыть инструмент «обновить приложение» и перехват сочетаний в окнах. */
async function installReloadSupport(tool, ctx) {
  let windows = []
  let listener = null
  try {
    const electron = await import('electron')
    const BrowserWindow = electron.BrowserWindow ?? electron.default?.BrowserWindow
    const app = electron.app ?? electron.default?.app
    if (BrowserWindow === undefined) return
    windows = BrowserWindow.getAllWindows()

    /** Перехват Ctrl+R и F5 в окне. */
    const attach = (win) => {
      const contents = win?.webContents
      if (contents === undefined || contents === null) return
      if (contents.__dshReloadHooked === true) return
      contents.__dshReloadHooked = true
      contents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown' || input.isAutoRepeat === true) return
        const key = String(input.key ?? '').toLowerCase()
        const code = String(input.code ?? '')
        const withControl = input.control === true || input.meta === true
        // code важнее key: на русской раскладке физическая R даёт другой символ.
        const isReload = (withControl && (key === 'r' || key === 'к' || code === 'KeyR')) || input.key === 'F5' || code === 'F5'
        if (!isReload) return
        event.preventDefault()
        // Защита: при активной работе окно не перезагружаем, а странице
        // отправляем событие — она покажет предупреждение и force-кнопку.
        void guardedWindowReload(contents, ctx)
      })
      if (typeof contents.once === 'function') contents.once('destroyed', () => { contents.__dshReloadHooked = false })
    }

    // Меню приложения: Ctrl+R должен обновлять окно, даже если страница занята.
    const Menu = electron.Menu ?? electron.default?.Menu
    const MenuItem = electron.MenuItem ?? electron.default?.MenuItem
    if (Menu !== undefined && MenuItem !== undefined) {
      try {
        const menu = Menu.getApplicationMenu()
        if (menu !== null && menu !== undefined && menu.__dshReloadHooked !== true) {
          menu.__dshReloadHooked = true
          menu.append(new MenuItem({
            label: 'Обновить страницу',
            visible: false,
            accelerator: 'CmdOrCtrl+R',
            click: () => {
              const target = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
              const contents = target?.webContents
              if (contents === undefined || contents === null) return
              void guardedWindowReload(contents, ctx)
            },
          }))
          Menu.setApplicationMenu(menu)
          console.log('[dsh-polish] сочетание Ctrl+R назначено через меню приложения')
        }
      } catch (error) {
        console.error('[dsh-polish] меню недоступно:', error)
      }
    }

    for (const win of windows) attach(win)
    if (app !== undefined && typeof app.on === 'function') {
      listener = (_event, win) => attach(win)
      app.on('browser-window-created', listener)
    }
  } catch (error) {
    console.error('[dsh-polish] перехват сочетаний недоступен:', error)
  }

  tool({
    name: 'app_reload',
    description: 'Обновляет окно приложения DeepSeek Harness (аналог Ctrl+R). Полезно, если интерфейс завис или нужно подхватить новую версию плагина. При активной работе (открытый ход, субагенты, очередь, фоновые задачи) возвращает busy со списком; перезагрузка — только с force: true.',
    parameters: {
      type: 'object',
      properties: {
        force: {
          type: 'boolean',
          description: 'Перезагрузить, даже если идёт работа: только по явному подтверждению пользователя.',
        },
      },
      additionalProperties: false,
    },
    async execute(input) {
      const force = input !== null && typeof input === 'object' && input.force === true
      if (force !== true) {
        const guard = await reloadGuard(ctx)
        if (guard.busy === true) {
          return JSON.stringify({ ok: false, busy: true, active: guard.active, message: RELOAD_BUSY_MESSAGE })
        }
      }
      try {
        const electron = await import('electron')
        const BrowserWindow = electron.BrowserWindow ?? electron.default?.BrowserWindow
        const all = BrowserWindow === undefined ? [] : BrowserWindow.getAllWindows()
        if (all.length === 0) return '{"ok":false,"message":"окна приложения не найдены"}'
        for (const win of all) {
          try { win.webContents.reload() } catch { /* окно могло закрыться */ }
        }
        return JSON.stringify({ ok: true, windows: all.length })
      } catch (error) {
        return JSON.stringify({ ok: false, message: String(error?.message ?? error).slice(0, 160) })
      }
    },
  })
}

export function apply(ctx) {
  // Инструменты для агента: обновление окна приложения.
  const tool = (definition) => {
    try {
      if (ctx.tools !== undefined && typeof ctx.tools.register === 'function') ctx.tools.register(definition)
    } catch (error) {
      console.error('[dsh-polish] инструмент не зарегистрирован:', definition.name, error)
    }
  }
  void installReloadSupport(tool, ctx)

  try {
    ctx.effect(() => {
      ctx.connection.fetch.register({
        path: UPDATES_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => {
          const result = await collectUpdateRows()
          await noteVersionChanges(result.rows)
          return json({ ok: true, rows: result.rows, source: result.source })
        },
      })

      ctx.connection.fetch.register({
        path: HEALTH_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => {
          try {
            const health = await collectHealth(ctx)
            const bad = health.checks.filter((check) => check.ok !== true && check.installed !== false)
            await appendLog({ kind: 'health', ok: bad.length === 0, text: bad.length === 0 ? 'все проверки пройдены' : 'требуют внимания: ' + bad.map((check) => check.title).join(', ') })
            return json(health)
        
    // Спящий планировщик: блок остаётся после return обработчика health и в
    // текущем выпуске не активен. Обновления запускаются только вручную.
    ctx.effect(() => {
      let stopped = false
      const tick = async () => {
        if (stopped) return
        if (process.env.DSH_AUTO_UPDATE === 'off') return
        try {
          const result = await updateAll(true)
          const updated = Number(result?.updated ?? 0)
          if (updated > 0) await appendLog({ kind: 'auto-update', ok: true, text: 'обновлено плагинов: ' + updated })
        } catch (error) {
          await appendLog({ kind: 'auto-update', ok: false, text: String(error?.message ?? error).slice(0, 200) })
        }
      }
      const first = setTimeout(() => { void tick() }, AUTO_UPDATE_DELAY_MS)
      const periodic = setInterval(() => { void tick() }, AUTO_UPDATE_INTERVAL_MS)
      if (typeof first.unref === 'function') first.unref()
      if (typeof periodic.unref === 'function') periodic.unref()
      return () => {
        stopped = true
        clearTimeout(first)
        clearInterval(periodic)
      }
    }, 'dsh-polish: auto update')
  } catch (error) {
            return json({ ok: false, message: error instanceof Error ? error.message : String(error) })
          }
        },
      })

      ctx.connection.fetch.register({
        path: LOG_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => json({ ok: true, rows: await readLog() }),
      })

      ctx.connection.fetch.register({
        path: UPDATE_ALL_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body = {}
          try {
            body = await request.json()
          } catch {
            body = {}
          }
          return json(await updateAll(body?.apply === true))
        },
      })

      ctx.connection.fetch.register({
        path: RELOAD_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body = {}
          try {
            body = (await request.json()) ?? {}
          } catch {
            body = {}
          }
          const result = await handleReloadRequest(ctx, body)
          // Проверку не журналируем — она бывает частой; перезагрузку и отказ — да.
          if (body?.check !== true) {
            const text = result?.ok === true
              ? (result?.forced === true ? 'принудительно, окон: ' : 'окон: ') + String(result.windows ?? '')
              : result?.busy === true
                ? 'отложено: активных ' + String(Array.isArray(result.active) ? result.active.length : 0)
                : String(result?.message ?? 'ошибка')
            await appendLog({ kind: 'reload', ok: result?.ok === true, text })
          }
          return json(result)
        },
      })

      ctx.connection.fetch.register({
        path: FIX_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async (request) => {
          let body = {}
          try {
            body = await request.json()
          } catch {
            body = {}
          }
          const action = typeof body?.action === 'string' ? body.action : ''
          if (action === 'mcp') {
            const result = await fixMcp()
            await appendLog({ kind: 'fix', ok: result.ok === true, text: 'MCP: ' + result.message })
            return json(result)
          }
          if (action === 'secrets') {
            const result = await fixSecrets()
            await appendLog({ kind: 'fix', ok: result.ok === true, text: 'секреты: ' + result.message })
            return json(result)
          }
          return json({ ok: false, message: 'неизвестное действие' })
        },
      })
    }, 'dsh-polish: routes')
  } catch (error) {
    console.error('[dsh-polish] маршруты недоступны:', error)
  }
}
