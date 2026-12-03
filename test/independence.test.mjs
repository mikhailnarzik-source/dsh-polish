/**
 * Независимость dsh-polish от соседних плагинов (задача 94 от 03.12).
 *
 * Проверяется ровно то, что плагин больше не требует заранее известного
 * списка и чужих маршрутов:
 *  - каталог обновлений собирается из установленного профиля (2 плагина —
 *    только они), запасной список — только без профиля;
 *  - маршруты sync/GitHub/браузера проверяются безопасно: 404/405/сбой сети
 *    не бросают исключений и не красят проверки в ошибку;
 *  - плагин не установлен — проверки нейтральные («плагин не установлен»),
 *    экран «Состояние» работает без dsh-sessions и dsh-github-safe;
 *  - неизвестный плагин получает дефолтную иконку («плитку»), а не падает.
 *
 * Все проверки только читают: временный DSH_HOME на каждый тест, никаких
 * обращений к живому `~/.dsh` и никакого интернета (remote/fetch подменены).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  FALLBACK_PLUGIN_REPOS,
  INTEGRATIONS,
  collectHealth,
  collectPluginCatalog,
  collectUpdateRows,
  detectIntegrations,
  parseRepoSpec,
  probeRoute,
  readInstalledPlugins,
  repoFromManifest,
} from '../index.js'

/**
 * Временный профиль DSH: package.json с dependencies и node_modules/плагины.
 * `plugins`: { name, version?, dependency?, bundle?, repo? }.
 */
async function makeProfile(t, plugins) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-polish-independence-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const dir = join(home, 'profiles', 'desktop')
  await mkdir(join(dir, 'node_modules'), { recursive: true })
  const dependencies = {}
  for (const plugin of plugins) {
    dependencies[plugin.name] = plugin.dependency ?? 'github:mikhailnarzik-source/' + plugin.name
    const packageDir = join(dir, 'node_modules', ...plugin.name.split('/'))
    await mkdir(packageDir, { recursive: true })
    const manifest = {
      name: plugin.name,
      version: plugin.version ?? '1.0.0',
    }
    if (plugin.bundle !== false) manifest.dsh = { bundle: { patch: './cordis.patch.yml' } }
    if (plugin.repo !== undefined) manifest.repository = { type: 'git', url: plugin.repo }
    await writeFile(join(packageDir, 'package.json'), JSON.stringify(manifest), 'utf8')
  }
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-desktop',
    private: true,
    dependencies,
    dsh: { profile: { bundles: plugins.map((plugin) => plugin.name) } },
  }), 'utf8')
  return { home, dir }
}

/** Пустой временный DSH_HOME (профиля нет). */
async function makeEmptyHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-polish-nohome-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  return home
}

/* --- Разбор репозитория из манифеста ------------------------------------- */

test('каталог: репозиторий читается из спецификации зависимости и манифеста', () => {
  assert.equal(parseRepoSpec('github:mikhailnarzik-source/dsh-cards'), 'mikhailnarzik-source/dsh-cards')
  assert.equal(parseRepoSpec('github:owner/repo#v1'), 'owner/repo')
  assert.equal(parseRepoSpec('git+https://github.com/owner/repo.git'), 'owner/repo')
  assert.equal(parseRepoSpec('https://github.com/owner/repo'), 'owner/repo')
  assert.equal(parseRepoSpec('git@github.com:owner/repo.git'), 'owner/repo')
  assert.equal(parseRepoSpec('owner/repo'), 'owner/repo')
  assert.equal(parseRepoSpec('1.4.32'), undefined, 'версия без репозитория — не GitHub')
  assert.equal(parseRepoSpec('https://gitlab.com/owner/repo.git'), undefined, 'чужой хост не обновляем')
  assert.equal(parseRepoSpec(undefined), undefined)
  assert.equal(
    repoFromManifest({ repository: 'git+https://github.com/owner/repo.git' }),
    'owner/repo',
    'repository в манифесте',
  )
  assert.equal(
    repoFromManifest({ homepage: 'https://github.com/owner/repo#readme' }),
    'owner/repo',
    'homepage как запасной источник',
  )
  assert.equal(repoFromManifest({ name: 'x' }), undefined)
})

/* --- Каталог: профиль с подмножеством плагинов --------------------------- */

test('каталог: профиль с 2 плагинами — только они, запасной список не используется', async (t) => {
  const { home } = await makeProfile(t, [
    { name: 'dsh-alpha', version: '1.2.3', dependency: 'github:someone/dsh-alpha' },
    { name: 'dsh-beta', version: '0.4.0', dependency: 'git+https://github.com/someone/dsh-beta.git' },
  ])
  const catalog = await collectPluginCatalog({ home })
  assert.equal(catalog.source, 'profile', 'каталог из профиля')
  assert.deepEqual(
    catalog.plugins.map((plugin) => plugin.name),
    ['dsh-alpha', 'dsh-beta'],
    'только установленные плагины, не полный список',
  )
  assert.deepEqual(
    catalog.plugins.map((plugin) => plugin.repo),
    ['someone/dsh-alpha', 'someone/dsh-beta'],
    'адрес обновления из спецификации зависимости',
  )
  for (const fallback of FALLBACK_PLUGIN_REPOS) {
    assert.equal(
      catalog.plugins.some((plugin) => plugin.name === fallback.name && plugin.name !== 'dsh-alpha' && plugin.name !== 'dsh-beta'),
      false,
      'запасного плагина ' + fallback.name + ' в каталоге нет',
    )
  }
})

test('каталог: отсутствующий и безрепозиторный плагин не показываются', async (t) => {
  const { home } = await makeProfile(t, [
    { name: 'dsh-alpha', version: '1.0.0' },
    { name: 'dsh-local', version: '1.0.0', dependency: '1.0.0' },
  ])
  const installed = await readInstalledPlugins({ home })
  assert.ok(installed.some((plugin) => plugin.name === 'dsh-local'), 'безрепозиторный плагин виден для feature-detect')
  const catalog = await collectPluginCatalog({ home })
  assert.deepEqual(catalog.plugins.map((plugin) => plugin.name), ['dsh-alpha'], 'без репозитория обновлять нечем')
  assert.equal(catalog.plugins.some((plugin) => plugin.name === 'dsh-missing'), false, 'неустановленный не появляется')
})

test('каталог: без профиля — запасной список; битый профиль — тоже fallback', async (t) => {
  const home = await makeEmptyHome(t)
  const catalog = await collectPluginCatalog({ home })
  assert.equal(catalog.source, 'fallback', 'профиля нет — запасной список')
  assert.deepEqual(
    catalog.plugins.map((plugin) => plugin.name),
    FALLBACK_PLUGIN_REPOS.map((plugin) => plugin.name),
    'запасной список целиком',
  )

  const broken = await makeEmptyHome(t)
  await mkdir(join(broken, 'profiles', 'desktop'), { recursive: true })
  await writeFile(join(broken, 'profiles', 'desktop', 'package.json'), '{ не json', 'utf8')
  assert.equal(await readInstalledPlugins({ home: broken }), undefined, 'битый манифест — профиль недоступен')
  assert.equal((await collectPluginCatalog({ home: broken })).source, 'fallback', 'битый профиль — fallback')
})

test('каталог: без карты dependencies имена берутся из node_modules с dsh.bundle', async (t) => {
  const home = await makeEmptyHome(t)
  const dir = join(home, 'profiles', 'desktop')
  const packageDir = join(dir, 'node_modules', 'dsh-gamma')
  await mkdir(packageDir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'dsh-profile-desktop', private: true }), 'utf8')
  await writeFile(join(packageDir, 'package.json'), JSON.stringify({
    name: 'dsh-gamma',
    version: '2.1.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
    repository: { type: 'git', url: 'git+https://github.com/someone/dsh-gamma.git' },
  }), 'utf8')
  const catalog = await collectPluginCatalog({ home })
  assert.equal(catalog.source, 'profile')
  assert.deepEqual(catalog.plugins, [{ name: 'dsh-gamma', repo: 'someone/dsh-gamma' }])
})

/* --- Строки проверки обновлений ----------------------------------------- */

test('обновления: строки только для установленных, версия GitHub подменяется в тесте', async (t) => {
  const { home } = await makeProfile(t, [
    { name: 'dsh-alpha', version: '1.0.0', dependency: 'github:someone/dsh-alpha' },
    { name: 'dsh-beta', version: '1.0.0', dependency: 'github:someone/dsh-beta' },
  ])
  const calls = []
  const result = await collectUpdateRows({
    home,
    remote: async (repo) => {
      calls.push(repo)
      return repo.endsWith('dsh-alpha') ? { version: '1.2.0' } : { error: 'HTTP 404' }
    },
  })
  assert.equal(result.source, 'profile')
  assert.deepEqual(calls, ['someone/dsh-alpha', 'someone/dsh-beta'], 'запросы только по установленным плагинам')
  assert.deepEqual(result.rows.map((row) => row.name), ['dsh-alpha', 'dsh-beta'])
  assert.equal(result.rows[0].behind, true, 'alpha отстаёт')
  assert.equal(result.rows[0].latest, '1.2.0')
  assert.equal(result.rows[1].error, 'HTTP 404', 'ошибка GitHub видна строкой, а не исключением')
  assert.equal(result.rows.some((row) => row.name === 'dsh-sessions'), false, 'отсутствующий плагин не показан')
})

/* --- Безопасная проверка чужих маршрутов -------------------------------- */

test('маршруты: 404/405 — «нет маршрута» без исключений, 200 — есть, сеть — unknown', async () => {
  const absent = await probeRoute('/api/dsh-sync/state', {
    baseUrl: 'http://127.0.0.1:9',
    fetch: async () => ({ status: 404 }),
  })
  assert.equal(absent.available, false)
  assert.equal(absent.status, 404)

  const wrongMethod = await probeRoute('/api/dsh-sync/state', {
    baseUrl: 'http://127.0.0.1:9',
    fetch: async () => ({ status: 405 }),
  })
  assert.equal(wrongMethod.available, false, '405 — маршрут для POST недоступен, но это не ошибка')
  assert.equal(wrongMethod.status, 405)

  const present = await probeRoute('/api/dsh-sync/state', {
    baseUrl: 'http://127.0.0.1:9',
    fetch: async () => ({ status: 401 }),
  })
  assert.equal(present.available, true, '401 значит маршрут зарегистрирован (нужен вход), а не «нет плагина»')

  const offline = await probeRoute('/api/dsh-sync/state', {
    baseUrl: 'http://127.0.0.1:9',
    fetch: async () => { throw new Error('connect refused') },
  })
  assert.equal(offline.available, null, 'сетевой сбой — unknown, а не «плагина нет»')
  assert.match(offline.reason ?? '', /connect refused/)

  const unknownBase = await probeRoute('/api/dsh-sync/state', { baseUrl: '' })
  assert.equal(unknownBase.available, null, 'адрес API неизвестен — состояние unknown, не ошибка')
})

test('интеграции: профиль с 2 плагинами — sync/GitHub/браузер не установлены, проб нет', async (t) => {
  const { home } = await makeProfile(t, [
    { name: 'dsh-alpha', version: '1.0.0' },
    { name: 'dsh-beta', version: '1.0.0' },
  ])
  let calls = 0
  const integrations = await detectIntegrations({
    home,
    baseUrl: 'http://127.0.0.1:9',
    fetch: async () => { calls += 1; return { status: 200 } },
  })
  assert.equal(integrations.sync.installed, false)
  assert.equal(integrations.github.installed, false)
  assert.equal(integrations.browser.installed, false)
  assert.equal(integrations.sync.available, false, 'плагина нет — не «недоступен», а отсутствует')
  assert.equal(calls, 0, 'чужие маршруты без установленного плагина не дёргаются')
  assert.equal(integrations.mcp.installed, null, 'ядро DSH не определить по профилю — unknown')
})

test('интеграции: профиль недоступен — решает проба маршрута, ошибок нет', async (t) => {
  const home = await makeEmptyHome(t)
  const integrations = await detectIntegrations({
    home,
    baseUrl: 'http://127.0.0.1:9',
    fetch: async (url) => ({ status: String(url).includes('/api/dsh-sync/state') ? 404 : 200 }),
  })
  assert.equal(integrations.sync.installed, null, 'профиль недоступен — установленность неизвестна')
  assert.equal(integrations.sync.available, false, '404 — маршрута нет')
  assert.equal(integrations.github.available, true, '200 — маршрут есть')
  assert.equal(integrations.browser.available, true)
})

test('интеграции: установлен, но маршрут 404 — available false, installed остаётся', async (t) => {
  const { home } = await makeProfile(t, [{ name: 'dsh-sessions', version: '1.1.32', dependency: 'github:someone/dsh-sessions-plugin' }])
  const integrations = await detectIntegrations({
    home,
    baseUrl: 'http://127.0.0.1:9',
    fetch: async () => ({ status: 404 }),
  })
  assert.equal(integrations.sync.installed, true)
  assert.equal(integrations.sync.available, false)
  assert.equal(integrations.github.installed, false, 'github-safe не установлен')
})

/* --- Экран «Состояние» без соседних плагинов ---------------------------- */

test('health: без dsh-sessions/dsh-github-safe/браузера панель работает, проверки нейтральны', async (t) => {
  const { home } = await makeProfile(t, [
    { name: 'dsh-polish', version: '1.0.0' },
    { name: 'dsh-cards', version: '1.0.0' },
  ])
  // Чужой конфиг лежит рядом, но плагина нет — читать и «требовать» его нельзя.
  await writeFile(join(home, 'dsh-sync.json'), JSON.stringify({ remote: 'https://example.invalid/sessions.git' }), 'utf8')

  const health = await collectHealth(undefined, {
    home,
    baseUrl: '',
    run: async () => ({ ok: true, output: 'git version 2.49.0' }),
    portOpen: async () => false,
    remote: async () => ({ version: '1.0.0' }),
  })
  assert.equal(health.ok, true, 'экран отвечает без исключений')
  const byId = new Map(health.checks.map((check) => [check.id, check]))
  for (const id of ['sync', 'backup', 'token', 'chrome', 'port', 'secrets']) {
    const check = byId.get(id)
    assert.ok(check !== undefined, 'проверка ' + id + ' есть')
    assert.equal(check.installed, false, id + ': плагин не установлен')
    assert.equal(check.ok, true, id + ': не красная')
    assert.equal(check.skipped, true, id + ': пропущена')
    assert.equal(check.fix, undefined, id + ': чинить нечего')
    assert.match(String(check.detail), /не установлен/)
  }
  assert.equal(health.integrations.sync.installed, false)
  assert.equal(health.integrations.github.installed, false)
  assert.equal(health.integrations.browser.installed, false)
  assert.equal(health.catalog.source, 'profile')
  assert.equal(health.catalog.plugins, 2, 'каталог только из двух установленных')
})

test('health: установленный dsh-sessions без настройки остаётся красной проверкой', async (t) => {
  const { home } = await makeProfile(t, [
    { name: 'dsh-sessions', version: '1.1.32', dependency: 'github:someone/dsh-sessions-plugin' },
    { name: 'dsh-github-safe', version: '1.3.13', dependency: 'github:someone/dsh-github-safe' },
  ])
  const health = await collectHealth(undefined, {
    home,
    baseUrl: '',
    run: async () => ({ ok: true, output: 'git version 2.49.0' }),
    portOpen: async () => false,
    remote: async () => ({ version: '1.1.32' }),
  })
  const sync = health.checks.find((check) => check.id === 'sync')
  assert.equal(sync.installed, undefined, 'плагин установлен — строка обычная')
  assert.equal(sync.ok, false)
  assert.equal(sync.detail, 'плагин не настроен')
})

/* --- Клиент: пробы маршрутов и дефолт для неизвестного плагина ----------- */

/** Загрузить client.js как это делает DSH и достать тестовые помощники. */
async function loadClientHelpers() {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let loaded
  globalThis.window = { __ModuleLoader__: { load: (entry) => { loaded = entry } } }
  try {
    new Function(source)()
    const exports = loaded.factory((name) => {
      assert.equal(name, 'react', 'клиенту нужен только react')
      return { createElement: () => null }
    })
    assert.ok(exports.__test !== undefined, 'клиент отдаёт помощников для тестов')
    return exports.__test
  } finally {
    delete globalThis.window
  }
}

test('клиент: healthView доверяет пробе хоста — available:false делает проверку нейтральной', async () => {
  const helpers = await loadClientHelpers()
  const view = helpers.healthView(
    [
      { id: 'sync', ok: false, title: 'Репозиторий сессий', detail: 'нет доступа', fix: 'sync' },
      { id: 'token', ok: false, title: 'Токен GitHub', detail: 'не задан', fix: 'token' },
      { id: 'chrome', ok: false, title: 'Chrome', detail: 'не найден', fix: 'chrome' },
      { id: 'mcp', ok: false, title: 'MCP', detail: 'не прописан', fix: 'mcp' },
      { id: 'node', ok: true, title: 'Node.js', detail: 'v24.13.0' },
    ],
    {
      sync: { installed: true, available: false, checks: ['sync'] },
      github: { installed: true, available: false, checks: ['token'] },
      browser: { installed: true, available: true, checks: ['chrome'] },
    },
  )
  assert.equal(view.checks.find((item) => item.id === 'sync').neutral, true, '404 маршрута — строка нейтральная')
  assert.equal(view.checks.find((item) => item.id === 'token').neutral, true, 'сбой пробы — тоже нейтрально')
  assert.equal(view.checks.find((item) => item.id === 'chrome').neutral, false, 'маршрут доступен — проверка обычная')
  assert.deepEqual(view.bad.map((item) => item.id).sort(), ['chrome', 'mcp'], 'настоящие проблемы остаются')

  const map = helpers.integrationCheckMap({ sync: { installed: false, checks: ['sync', 'backup'] } })
  assert.equal(map.get('sync')?.installed, false, 'проверка sync знает интеграцию')
  assert.equal(map.get('backup')?.installed, false, 'проверка backup знает интеграцию')
  assert.equal(map.get('unknown'), undefined)

  // Пробу маршрутов делает хост (безопасно, без выполнения действий чужого
  // плагина): клиент сам чужие маршруты не дёргает.
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /probePluginRoute|resolveIntegrations/, 'клиент не пробует чужие маршруты сам')
  assert.match(source, /available === false/, 'нейтральность учитывает пробу хоста')
})

test('клиент: неизвестный плагин получает дефолтную «плитку», известный — свой глиф', async () => {
  const helpers = await loadClientHelpers()
  assert.equal(helpers.glyphForPluginId('dsh-unknown-plugin'), 'tile', 'незнакомый — «плитка»')
  assert.equal(helpers.glyphForPluginId('unknown'), 'tile')
  assert.equal(helpers.glyphForPluginId(undefined), 'tile', 'пустой id не падает')
  assert.equal(helpers.glyphForPluginId('cards'), 'cards', 'карта меток по id сохранена')
  assert.equal(helpers.glyphForPluginId('dsh-cards'), 'cards', 'префикс dsh- не мешает')
  assert.equal(helpers.glyphForPluginId('Cards'), 'cards', 'регистр нормализуется')

  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /const PANEL_GLYPH_BY_PLUGIN = \{/, 'карта «известных» плагинов по id осталась картой')
  assert.match(source, /const DEFAULT_PANEL_GLYPH = 'tile'/, 'дефолт — tile')
  assert.match(
    source,
    /Object\.hasOwn\(PANEL_GLYPH_BY_PLUGIN, id\)/,
    'незнакомый id не ломает поиск по карте',
  )
})

test('клиент: healthView прячет нейтральные строки и не считает их ошибками', async () => {
  const helpers = await loadClientHelpers()
  const neutralIds = ['sync', 'backup', 'token', 'chrome', 'port', 'secrets']
  const checks = [
    { id: 'node', ok: true, title: 'Node.js', detail: 'v24.13.0' },
    ...neutralIds.map((id) => ({ id, ok: true, skipped: true, installed: false, title: id, detail: 'плагин не установлен' })),
    { id: 'mcp', ok: true, title: 'MCP-сервер Playwright', detail: 'настроен' },
    { id: 'versions', ok: true, title: 'Версии плагинов', detail: 'все актуальны' },
  ]
  const integrations = {
    sync: { installed: false, checks: ['sync', 'backup'] },
    github: { installed: false, checks: ['token'] },
    browser: { installed: false, checks: ['chrome', 'port', 'secrets'] },
  }
  const view = helpers.healthView(checks, integrations)
  assert.equal(view.bad.length, 0, 'нейтральные не считаются ошибками')
  assert.equal(view.neutral.length, 6, 'шесть нейтральных строк')
  assert.deepEqual(view.steps, { done: 1, total: 1 }, 'в «Быстром старте» остаются только применимые шаги')
  for (const item of view.checks.filter((check) => check.neutral === true)) {
    assert.equal(item.installed, false, item.id + ': помечен как «не установлен»')
  }

  // Проба маршрута нашла 404: хост считал плагин установленным, а проверка
  // всё равно становится нейтральной.
  const routed = helpers.healthView(
    [
      { id: 'sync', ok: false, title: 'Репозиторий сессий', detail: 'нет доступа', fix: 'sync' },
      { id: 'node', ok: true, title: 'Node.js', detail: 'v24.13.0' },
    ],
    { sync: { installed: false, checks: ['sync'] } },
  )
  assert.equal(routed.bad.length, 0, '404 маршрута не красит проверку в ошибку')
  assert.equal(routed.checks.find((item) => item.id === 'sync').neutral, true)

  // Настоящая ошибка (MCP) остаётся красной.
  const real = helpers.healthView([{ id: 'mcp', ok: false, title: 'MCP', detail: 'не прописан', fix: 'mcp' }], {})
  assert.equal(real.bad.length, 1)
  assert.equal(real.checks[0].neutral, false)

  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /'data-dsh-polish-neutral': neutralItem \? 'true' : undefined/, 'нейтральная строка размечена в DOM')
  assert.match(source, /neutralItem \? '·' : item\.ok === true \? '✓' : '✗'/, 'нейтральная строка — точка, не крест')
  assert.match(source, /notInstalled: /, 'подпись «не установлено» есть в словарях')
})

/* --- Независимость исходников ------------------------------------------- */

test('исходники: нет жёсткого REPOS, нет импорта чужих плагинов, маршруты — в карте интеграций', async () => {
  const host = await readFile(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(host, /export async function readInstalledPlugins/, 'каталог читается из профиля')
  assert.match(host, /export async function collectPluginCatalog/, 'каталог с источником profile/fallback')
  assert.match(host, /export const FALLBACK_PLUGIN_REPOS/, 'запасной список существует')
  assert.doesNotMatch(host, /const REPOS = \[/, 'жёсткого списка больше нет')
  assert.doesNotMatch(host, /from ['"]dsh-(sessions|github-safe|browser-launcher|notify)/, 'чужие модули не импортируются')
  assert.doesNotMatch(host, /require\(['"]dsh-(sessions|github-safe|browser-launcher|notify)/, 'чужие модули не требуются')
  const routes = INTEGRATIONS.map((integration) => integration.route).filter(Boolean)
  assert.ok(routes.includes('/api/dsh-sync/state'), 'маршрут dsh-sync в карте интеграций')
  assert.ok(routes.includes('/api/github-safe/verify'), 'маршрут dsh-github-safe в карте интеграций')
  assert.match(host, /export async function probeRoute/, 'маршруты проверяются безопасной пробой')
  assert.match(host, /status === 404 \|\| status === 405/, '404/405 — «маршрута нет», а не ошибка')
  assert.match(host, /installed: false/, 'отсутствующий плагин помечается нейтрально')
})
