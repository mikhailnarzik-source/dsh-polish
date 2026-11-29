/**
 * Cloud-мини-иконки левой панели (задача UI-D, релиз 1.4.31).
 *
 * Поведение (классы на живой разметке, observer, снятие при выключении)
 * проверяет `test/smoke.mjs`; этот файл держит состав иконок и CSS:
 *  - 15 глифов плагинов + нейтральная «плитка» вместо эмодзи;
 *  - data-URI SVG 20×20 с градиентом #6EE2FF→#4882FF и белым глифом;
 *  - класс `dsh-polish-panel-icon`, фон без inline-стилей и без ::before;
 *  - наблюдатель за перерисовками/языком и чистое снятие при выключении.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')

/**
 * Тело JS-объекта по имени константы: считаем скобки, строки и шаблоны, чтобы
 * не оборвать блок на вложенной фигурной скобке.
 */
function objectBlockOf(name) {
  const marker = `const ${name} = {`
  const start = SOURCE.indexOf(marker)
  assert.ok(start >= 0, `в исходнике есть ${name}`)
  let index = start + marker.length
  let depth = 1
  for (; index < SOURCE.length; index += 1) {
    const char = SOURCE[index]
    if (char === "'" || char === '"') {
      const quote = char
      for (index += 1; index < SOURCE.length; index += 1) {
        if (SOURCE[index] === '\\') index += 1
        else if (SOURCE[index] === quote) break
      }
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) return SOURCE.slice(start + marker.length, index)
    }
  }
  assert.fail(`${name}: блок не закрыт`)
}

/** Слой стилей: шаблонная строка `const CSS = ...` без вычисленных data-URI. */
function cssTemplate() {
  const start = SOURCE.indexOf('const CSS = `')
  assert.ok(start >= 0, 'в исходнике есть слой CSS')
  const from = start + 'const CSS = `'.length
  let index = from
  while (index < SOURCE.length) {
    if (SOURCE[index] === '\\') {
      index += 2
      continue
    }
    if (SOURCE[index] === '`') return SOURCE.slice(from, index)
    index += 1
  }
  assert.fail('CSS: шаблонная строка не закрыта')
}

const GLYPHS = [
  'plugins',
  'calendar',
  'expenses',
  'sessions',
  'cards',
  'compact',
  'review',
  'notify',
  'team',
  'vault',
  'pyrus',
  'inbox',
  'polish',
  'whale',
  'browser',
  'tile',
]

const LABEL_CASES = [
  ["плагины", 'plugins'],
  [ 'plugins', 'plugins'],
  [ 'календарь', 'calendar'],
  [ 'calendar', 'calendar'],
  [ 'расходы', 'expenses'],
  [ 'expenses', 'expenses'],
  [ 'синхронизация сессий', 'sessions'],
  [ 'session sync', 'sessions'],
  [ 'карточки', 'cards'],
  [ 'cards', 'cards'],
  [ 'сжатие диалога', 'compact'],
  [ 'dialog compaction', 'compact'],
  [ 'ревью изменений', 'review'],
  [ 'changes review', 'review'],
  [ 'уведомления', 'notify'],
  [ 'notifications', 'notify'],
  [ 'команда', 'team'],
  [ 'team', 'team'],
  [ 'сейф', 'vault'],
  [ 'vault', 'vault'],
  [ 'pyrus: мои задачи', 'pyrus'],
  [ 'входящие', 'inbox'],
  [ 'inbox', 'inbox'],
  [ 'оформление интерфейса', 'polish'],
  [ 'appearance', 'polish'],
  [ 'кит-помощник', 'whale'],
  [ 'whale companion', 'whale'],
  [ 'запуск браузера', 'browser'],
  [ 'browser', 'browser'],
]

test('иконки: 15 глифов плагинов + нейтральная «плитка»', () => {
  const glyphs = objectBlockOf('PANEL_GLYPHS')
  for (const glyphId of GLYPHS) {
    assert.match(glyphs, new RegExp(`(^|\\n)\\s{6}${glyphId}:`), `глиф ${glyphId} нарисован`)
  }
  assert.equal(
    (glyphs.match(/\n {6}[a-z-]+:/g) ?? []).length,
    GLYPHS.length,
    'лишних/недостающих глифов нет: ровно 16',
  )
  assert.match(SOURCE, /const DEFAULT_PANEL_GLYPH = 'tile'/, 'fallback — нейтральная «плитка», не эмодзи')
})

test('иконки: карта меток ru/en покрывает все панели плагинов', () => {
  const labels = objectBlockOf('PANEL_GLYPH_BY_LABEL')
  // Записи вида `ключ: 'глиф'` или `'ключ с пробелом': 'глиф'`.
  const entries = new Map()
  const pattern = /(?:'([^']+)'|([A-Za-zА-Яа-яЁё][\wА-Яа-яЁё]*))\s*:\s*'([^']+)'/g
  for (const match of labels.matchAll(pattern)) entries.set(match[1] ?? match[2], match[3])
  assert.ok(entries.size >= 39, `в карте меток достаточно записей: ${entries.size}`)
  for (const [label, glyphId] of LABEL_CASES) {
    assert.equal(entries.get(label), glyphId, `метка «${label}» → глиф ${glyphId}`)
  }
  for (const glyphId of GLYPHS.filter((id) => id !== 'tile')) {
    assert.ok([...entries.values()].includes(glyphId), `глиф ${glyphId} встречается в карте меток`)
  }
  assert.match(
    SOURCE,
    /return Object\.hasOwn\(PANEL_GLYPH_BY_LABEL, key\) \? PANEL_GLYPH_BY_LABEL\[key\] : DEFAULT_PANEL_GLYPH/,
    'незнакомой метке — «плитка»',
  )
})

test('иконки: data-URI SVG 20×20 с облачным градиентом', () => {
  assert.match(SOURCE, /width="20" height="20" viewBox="0 0 20 20"/, 'canvas 20×20')
  assert.match(SOURCE, /<rect width="20" height="20" rx="5"/, 'rounded rect rx≈5')
  assert.match(SOURCE, /x1="0" y1="0" x2="20" y2="20"/, 'диагональный градиент')
  assert.match(SOURCE, /<stop stop-color="#6EE2FF"\/>/, 'первая точка градиента #6EE2FF')
  assert.match(SOURCE, /<stop offset="1" stop-color="#4882FF"\/>/, 'вторая точка градиента #4882FF')
  assert.match(SOURCE, /stroke="#FFFFFF"/, 'белый глиф')
  assert.match(SOURCE, /stroke-width="2.4"/, 'штрих глифа 2.4')
  assert.match(SOURCE, /transform="translate\(2\.8 2\.8\) scale\(0\.6\)"/, 'глиф 24×24 вписан в 20×20')
  assert.match(SOURCE, /'data:image\/svg\+xml,' \+ encodeURIComponent\(panelIconSvg\(glyphId\)\)/, 'background — data-URI SVG')
})

test('CSS: класс мини-иконки 20×20, штатный svg скрыт', () => {
  const css = cssTemplate()
  assert.match(css, /\.dsh-polish-panel-icon \{/, 'базовый класс .dsh-polish-panel-icon')
  assert.match(css, /width: 20px;/, 'ширина 20 px')
  assert.match(css, /height: 20px;/, 'высота 20 px')
  assert.match(css, /background-repeat: no-repeat;/, 'фон без повторов')
  assert.match(css, /background-position: center;/, 'фон по центру')
  assert.match(css, /background-size: contain;/, 'фон вписан (contain)')
  assert.match(css, /\[class\*="panelGlyph"\]\.dsh-polish-panel-icon svg \{\s*display: none !important;/, 'штатный svg скрыт')
  assert.match(css, /\[class\*="collapsed"\] \[class\*="panelGlyph"\]\.dsh-polish-panel-icon \{[^}]*width: 20px;/, 'свёрнутая панель — тоже 20 px')
  assert.match(css, /\$\{PANEL_ICON_CSS\}/, 'data-URI фонов подставляются из JS')
})

test('CSS: эмодзи-механика удалена', () => {
  const css = cssTemplate()
  assert.doesNotMatch(css, /::before/, 'нет ::before с content: attr(...)')
  assert.doesNotMatch(css, /Segoe UI Emoji/, 'нет эмодзи-шрифта')
  assert.doesNotMatch(css, /content: attr\(data-dsh-panel-emoji\)/, 'нет эмодзи из атрибута')
  assert.doesNotMatch(SOURCE, /data-dsh-panel-emoji/, 'старый атрибут data-dsh-panel-emoji убран')
  assert.doesNotMatch(SOURCE, /PANEL_EMOJI_BY_LABEL|DEFAULT_PANEL_EMOJI|emojiPanelIcon/, 'старая эмодзи-карта убрана')
})

test('JS: класс и id глифа ставятся на span.panelGlyph, маркер — на кнопку', () => {
  assert.match(SOURCE, /const PANEL_ICON_CLASS = 'dsh-polish-panel-icon'/, 'имя класса')
  assert.match(SOURCE, /const PANEL_GLYPH_ATTR = 'data-dsh-polish-glyph'/, 'id глифа на глифе')
  assert.match(SOURCE, /const PANEL_BUTTON_ATTR = 'data-dsh-polish-panel-icon'/, 'маркер на кнопке')
  assert.match(SOURCE, /if \(glyph\.getAttribute\?\.\(PANEL_GLYPH_ATTR\) !== glyphId\) glyph\.setAttribute\(PANEL_GLYPH_ATTR, glyphId\)/, 'id глифа на span.panelGlyph')
  assert.match(SOURCE, /addPanelIconClass\(glyph\)/, 'класс добавляется к глифу')
  assert.match(SOURCE, /classList\.add\(PANEL_ICON_CLASS\)/, 'хешированные классы хоста не теряются')
})

test('JS: observer, перерисовки и смена языка сохранены', () => {
  assert.match(SOURCE, /observer\.observe\(root, \{\s*childList: true,\s*subtree: true,\s*attributes: true,\s*attributeFilter: \['aria-label'\],/, 'observer следит за nav, перерисовками и aria-label')
  assert.match(SOURCE, /function applyPanelIcons\(ctx\)/, 'эффект иконок на месте')
  assert.match(SOURCE, /for \(const button of panelButtonsOf\(nav\)\) markPanelButton\(button\)/, 'первичный проход по кнопкам панели')
  assert.match(SOURCE, /const glyphId = glyphForPanelLabel\(label\)/, 'метка панели → глиф')
})

test('JS: при выключении классы и фон снимаются, svg возвращается', () => {
  assert.match(SOURCE, /function clearPanelIcons\(\)/, 'есть очистка при выключении')
  assert.match(SOURCE, /button\.removeAttribute\(PANEL_BUTTON_ATTR\)/, 'маркер кнопки снимается')
  assert.match(SOURCE, /glyph\.removeAttribute\(PANEL_GLYPH_ATTR\)/, 'id глифа снимается')
  assert.match(SOURCE, /classList\.remove\(PANEL_ICON_CLASS\)/, 'класс мини-иконки снимается')
  assert.match(SOURCE, /clearPanelIcons\(\)/, 'cleanup эффекта вызывает очистку')
})

test('иконки: своя строка и страховочные строки — тот же cloud-стиль', () => {
  assert.match(SOURCE, /return panelIconNode\('polish', 'polish'\)/, 'своя строка — карандаш polish')
  assert.match(SOURCE, /const icon = panelIconComponent\(glyphForPluginId\(pluginId\), 'fallback'\)/, 'страховочная строка — по id плагина')
  assert.match(SOURCE, /return glyphForPluginId\(panel\.pluginId\)/, 'список панелей в настройках — тот же глиф')
  assert.match(SOURCE, /panelIconNode\(glyphId, 'settings'\)/, 'в списке настроек рисуется мини-иконка')
  assert.match(SOURCE, /'data-dsh-polish-icon': marker/, 'маркер компонента иконки на месте')
  // Слой иконок не переписывает aria-label и не вешает своих обработчиков.
  const sectionStart = SOURCE.indexOf('/* --- Единые cloud-иконки левой панели')
  const sectionEnd = SOURCE.indexOf('/* --- Сворачиваемое описание')
  assert.ok(sectionStart > 0 && sectionEnd > sectionStart, 'слой иконок найден в исходнике')
  const iconSection = SOURCE.slice(sectionStart, sectionEnd)
  assert.doesNotMatch(iconSection, /setAttribute\('aria-label'/, 'aria-label панели не переписывается')
  assert.doesNotMatch(iconSection, /addEventListener\('click'/, 'своих обработчиков на иконку не вешаем')
})
