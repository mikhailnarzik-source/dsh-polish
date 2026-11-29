/**
 * Headless-стенд cloud-иконок левой панели dsh-polish.
 *
 * Собирает самодостаточный HTML из реальных частей client.js:
 *  - константы иконок (PANEL_GLYPHS, PANEL_ICON_CSS и т.д.);
 *  - CSS-слой левой панели с data-URI фонами;
 *  - JS-функции пометки (markPanelButton/applyPanelIcons/clearPanelIcons).
 * Разметка имитирует хост: nav button[aria-label] > span.panelGlyph > svg.
 *
 * Запуск: node docs/screenshots/gen-panel-icons-stand.mjs
 * Результат: docs/screenshots/panel-icons-stand.html
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pluginDir = path.resolve(here, '..', '..')
const clientPath = path.join(pluginDir, 'client.js')
const outPath = path.join(here, 'panel-icons-stand.html')
const source = await readFile(clientPath, 'utf8')

function sliceBetween(startMarker, endMarker) {
  const start = source.indexOf(startMarker)
  if (start < 0) throw new Error('не найден маркер начала: ' + startMarker)
  const end = source.indexOf(endMarker, start + startMarker.length)
  if (end < 0) throw new Error('не найден маркер конца: ' + endMarker)
  return source.slice(start, end)
}

function functionBlock(name) {
  const start = source.indexOf('function ' + name + '(')
  if (start < 0) throw new Error('не найдена функция ' + name)
  let index = source.indexOf('{', start)
  let depth = 0
  for (; index < source.length; index += 1) {
    const char = source[index]
    if (char === "'" || char === '"' || char === '`') {
      const quote = char
      for (index += 1; index < source.length; index += 1) {
        if (source[index] === '\\') index += 1
        else if (source[index] === quote) break
      }
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }
  throw new Error('не закрыт блок функции ' + name)
}

// Константы иконок: от класса мини-иконки до словарей локали.
const constantsCode = sliceBetween(
  "const PANEL_ICON_CLASS = 'dsh-polish-panel-icon'",
  '    const en = {',
)
// CSS-слой левой панели: от комментария до вставки data-URI.
const panelCssTemplate = sliceBetween(
  '/* Левая панель: единые cloud-мини-иконки 20×20',
  '${PANEL_ICON_CSS}',
)
// JS-механизм пометки: от раздела иконок до раздела описания.
const mechanismCode = sliceBetween(
  '/* --- Единые cloud-иконки левой панели',
  '/* --- Сворачиваемое описание',
)

const iconsApi = new Function(
  constantsCode + '\nreturn { PANEL_GLYPHS, PANEL_ICON_CSS, DEFAULT_PANEL_GLYPH }',
)()
const glyphIds = Object.keys(iconsApi.PANEL_GLYPHS)
const panelCss = panelCssTemplate + '\n' + iconsApi.PANEL_ICON_CSS + '\n'

const ROWS = [
  ['Плагины', 'Плагины'],
  ['Календарь', 'Календарь'],
  ['Расходы', 'Расходы'],
  ['Синхронизация сессий', 'Синхронизация сессий'],
  ['Карточки', 'Карточки'],
  ['Сжатие диалога', 'Сжатие диалога'],
  ['Ревью изменений', 'Ревью изменений'],
  ['Уведомления', 'Уведомления'],
  ['Команда', 'Команда'],
  ['Сейф', 'Сейф'],
  ['Pyrus: мои задачи', 'Pyrus: мои задачи'],
  ['Входящие', 'Входящие'],
  ['Оформление интерфейса', 'Оформление интерфейса'],
  ['Кит-помощник', 'Кит-помощник'],
  ['Запуск браузера', 'Запуск браузера'],
  ['Неизвестная панель', 'Неизвестная панель'],
]

// Рисунок хоста: одноцветный svg, который CSS dsh-polish скрывает.
const HOST_SVG =
  '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" aria-hidden="true">' +
  '<circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.6"/></svg>'

const rowHtml = (label, text, depth = 0) =>
  `        <button type="button" class="wtg9ga_panelRow" aria-label="${label}">` +
  `<span class="wtg9ga_panelGlyph" aria-hidden="true">${HOST_SVG}</span>` +
  `<span class="wtg9ga_panelLabel">${text}</span></button>`

const rowsHtml = ROWS.map(([label, text]) => rowHtml(label, text)).join('\n')
const collapsedRowsHtml = ROWS.map(([label, text]) => rowHtml(label, text)).join('\n')

const html = `<!doctype html>
<html lang="ru" data-stand="dsh-polish-panel-icons">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>dsh-polish — cloud-иконки левой панели 20×20</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  background: radial-gradient(1200px 600px at 20% 0%, #16203300, #0b0f16) #0b0f16;
  color: #e6edf7;
  font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
}
.stand { padding: 26px 30px 34px; display: flex; flex-direction: column; gap: 18px; }
.standTitle { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: .01em; }
.standSub { margin: 0; max-width: 980px; font-size: 12.5px; line-height: 1.5; color: #93a4bd; text-align: justify; hyphens: auto; }
.standRow { display: flex; gap: 26px; align-items: flex-start; flex-wrap: wrap; }
.sidebar {
  width: 236px; padding: 10px; border-radius: 14px;
  background: #121824; border: 1px solid #1f2937;
  box-shadow: 0 10px 30px rgba(0,0,0,.35);
}
.sidebar.collapsed { width: 64px; }
.sidebarCaption { margin: 0 0 8px; padding: 0 8px; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: #7487a3; }
.sidebar.collapsed .sidebarCaption { text-align: center; padding: 0; }
nav { display: flex; flex-direction: column; gap: 2px; }
.wtg9ga_panelRow {
  display: flex; align-items: center; gap: 10px; width: 100%; height: 36px; padding: 0 10px;
  border: 0; border-radius: 10px; background: transparent; color: #cbd5e1;
  font: inherit; font-size: 13.5px; line-height: 1.2; text-align: left; cursor: pointer;
}
.wtg9ga_panelRow:hover { background: #1b2434; }
.wtg9ga_panelGlyph { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; flex: none; }
.wtg9ga_panelGlyph svg { width: 20px; height: 20px; }
.wtg9ga_panelLabel { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sidebar.collapsed .wtg9ga_panelRow { justify-content: center; padding: 0; }
.sidebar.collapsed .wtg9ga_panelLabel { display: none; }
.checkCard {
  flex: 1 1 420px; min-width: 0; padding: 14px 16px; border-radius: 14px;
  background: #101722; border: 1px solid #1f2937;
}
.checkCard h3 { margin: 0 0 8px; font-size: 13.5px; font-weight: 600; }
.checkCard ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; line-height: 1.45; color: #b8c6da; }
.checkCard code { font-family: "Cascadia Code", Consolas, monospace; font-size: 11.5px; color: #8fd3ff; }
.ok { color: #6ee7a0; font-weight: 600; }
.bad { color: #ff8a8a; font-weight: 600; }
.observerDemo { display: flex; align-items: center; gap: 10px; margin-top: 10px; font-size: 12.5px; color: #b8c6da; }
.observerDemo .demoSlot { display: inline-flex; width: 20px; height: 20px; }
</style>
<style id="dsh-polish-panel-css">
${panelCss}
</style>
</head>
<body>
<div class="stand">
  <h1 class="standTitle">Cloud-иконки левой панели dsh-polish — 15 панелей, 20×20</h1>
  <p class="standSub">Стенд имитирует хост-разметку <code>nav button[aria-label] &gt; span.panelGlyph &gt; svg</code>.
  Применены реальные CSS и JS из client.js: штатный одноцветный svg скрыт, вместо него span.panelGlyph
  получает класс <code>dsh-polish-panel-icon</code> и data-URI фон 20×20 с градиентом #6EE2FF→#4882FF
  и белым глифом. Внизу — такая же панель в свёрнутом виде и вывод автопроверки размеров.</p>
  <div class="standRow">
    <div class="sidebar" id="sidebarFull">
      <p class="sidebarCaption">Левая панель</p>
      <nav id="navFull">
${rowsHtml}
      </nav>
    </div>
    <div class="sidebar collapsed" id="sidebarCollapsed">
      <p class="sidebarCaption">Свёрнуто</p>
      <nav id="navCollapsed">
${collapsedRowsHtml}
      </nav>
    </div>
    <div class="checkCard">
      <h3>Автопроверка стенда</h3>
      <ul id="checkList"></ul>
      <div class="observerDemo">observer добавляет строку после загрузки: <span class="demoSlot" id="observerSlot"></span><span id="observerResult">…</span></div>
    </div>
  </div>
</div>
<script>
(() => {
  // Реальные функции dsh-polish (извлечены из client.js при сборке стенда).
${constantsCode}
${functionBlock('isEnabled')}
${functionBlock('childNodesOf')}
${mechanismCode}

  // 1) Первичный проход: ровно как applyPanelIcons в приложении.
  for (const nav of document.querySelectorAll('nav')) {
    for (const button of panelButtonsOf(nav)) markPanelButton(button)
  }
  // 2) Наблюдатель, как в плагине: следит за перерисовкой и aria-label.
  const observer = new MutationObserver(() => {
    for (const nav of document.querySelectorAll('nav')) {
      for (const button of panelButtonsOf(nav)) markPanelButton(button)
    }
  })
  for (const nav of document.querySelectorAll('nav')) {
    observer.observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'] })
  }

  const rows = [...document.querySelectorAll('#navFull .wtg9ga_panelRow')]
  const report = []
  let sizeOk = 0
  let backgroundOk = 0
  let noBeforeOk = 0
  let svgHiddenOk = 0
  for (const row of rows) {
    const glyph = row.querySelector('[class*="panelGlyph"]')
    const style = glyph === null ? null : getComputedStyle(glyph)
    if (style !== null && style.width === '20px' && style.height === '20px') sizeOk += 1
    if (style !== null && /data:image\\/svg\\+xml/.test(style.backgroundImage)) backgroundOk += 1
    const before = glyph === null ? null : getComputedStyle(glyph, '::before')
    if (before !== null && (before.content === 'none' || before.content === 'normal' || before.content === '')) noBeforeOk += 1
    const svg = glyph === null ? null : glyph.querySelector('svg')
    if (svg !== null && getComputedStyle(svg).display === 'none') svgHiddenOk += 1
  }
  const line = (ok, text) => '<li><span class="' + (ok ? 'ok' : 'bad') + '">' + (ok ? 'OK' : 'FAIL') + '</span> — ' + text + '</li>'
  report.push(line(sizeOk === rows.length, 'размер иконок 20×20: ' + sizeOk + ' из ' + rows.length))
  report.push(line(backgroundOk === rows.length, 'фон data:image/svg+xml: ' + backgroundOk + ' из ' + rows.length))
  report.push(line(noBeforeOk === rows.length, 'псевдоэлемента ::before нет: ' + noBeforeOk + ' из ' + rows.length))
  report.push(line(svgHiddenOk === rows.length, 'штатный svg скрыт: ' + svgHiddenOk + ' из ' + rows.length))
  report.push(line(glyphIdsTotal() === ${glyphIds.length}, 'глифов в наборе: ' + glyphIdsTotal() + ' (15 панелей + плитка)'))
  document.getElementById('checkList').innerHTML = report.join('')

  function glyphIdsTotal() {
    return ${JSON.stringify(glyphIds)}.length
  }

  // 3) Observer: строка для «Уведомлений» появляется уже после загрузки.
  const late = document.createElement('button')
  late.type = 'button'
  late.className = 'wtg9ga_panelRow'
  late.setAttribute('aria-label', 'Уведомления')
  late.innerHTML = '<span class="wtg9ga_panelGlyph" aria-hidden="true">' + ${JSON.stringify(HOST_SVG)} +
    '</span><span class="wtg9ga_panelLabel">Уведомления</span>'
  document.getElementById('navCollapsed').appendChild(late)
  setTimeout(() => {
    const glyph = late.querySelector('[class*="panelGlyph"]')
    const ok = glyph !== null && glyph.getAttribute('data-dsh-polish-glyph') === 'notify' && glyph.classList.contains('dsh-polish-panel-icon')
    document.getElementById('observerResult').innerHTML = ok
      ? '<span class="ok">OK</span> — глиф notify, 20×20'
      : '<span class="bad">FAIL</span> — не помечена'
  }, 60)
})()
</script>
</body>
</html>
`

await writeFile(outPath, html, 'utf8')
const rowsLine = `${ROWS.length} строк, ${glyphIds.length} глифов, ${(html.length / 1024).toFixed(1)} КБ`
console.log('стенд собран:', outPath)
console.log(rowsLine)
