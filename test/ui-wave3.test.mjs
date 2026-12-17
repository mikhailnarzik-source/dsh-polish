/**
 * Волна 3 UI (пункты №29/38 отчёта UI-AUDIT-2026-11-29): страница «Оформление».
 *
 * Проверки по исходнику — они фиксируют именно то, что меняла волна:
 *  - длинные абзацы-подсказки (S.hint) и подзаголовок страницы (S.subtitle)
 *    выровнены по ширине с переносами — каскад от общего правила CSS доходит
 *    до карточек «Панели в левом меню», «Состояние», «Обновления», «Журнал»;
 *  - неочевидные действия получили title: проверка окружения/обновлений,
 *    «Скопировать команды», «Обновить все», «Показать» журнала, «Исправить»,
 *    клик по строке панели и переключатель оформления;
 *  - подписи есть в обоих словарях (ru и en).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const SOURCE = await readFile(new URL('../client.js', import.meta.url), 'utf8')

const TITLE_KEYS = [
  'panelRowHint',
  'appearanceHintTitle',
  'titleCheckHealth',
  'titleCheckUpdates',
  'titleCopyCommands',
  'titleUpdateAll',
  'titleShowJournal',
  'titleFix',
]

test('волна 3: подсказки и подзаголовок выровнены по ширине (№29/38)', () => {
  assert.match(
    SOURCE,
    /hint: \{[^}]*textAlign: 'justify'[^}]*hyphens: 'auto'[^}]*textJustify: 'inter-word'/,
    'S.hint: justify + hyphens + inter-word',
  )
  assert.match(
    SOURCE,
    /subtitle: \{[^}]*textAlign: 'justify'[^}]*hyphens: 'auto'[^}]*textJustify: 'inter-word'/,
    'S.subtitle: justify + hyphens + inter-word',
  )
  // Правило общего слоя (абзацы чата, markdown и описаний плагинов) не тронуто.
  assert.match(SOURCE, /\[class\*="message"\] p,[\s\S]*?\):not\(pre p\)/, 'каскадное правило :is(...) на месте')
  assert.match(SOURCE, /text-align: justify;[\s\S]{0,120}hyphens: auto;/, 'CSS-правило justify/hyphens на месте')
})

test('волна 3: подсказки title у неочевидных действий (№29/38)', () => {
  // Каждая подсказка реально используется в разметке.
  assert.match(SOURCE, /smallButton\([^\n]*t\('titleCheckHealth'\)\)/, 'проверка окружения')
  assert.match(SOURCE, /smallButton\([^\n]*t\('titleCheckUpdates'\)\)/, 'проверка обновлений')
  assert.match(SOURCE, /smallButton\(t\('copyCommands'\), copyCommands, false, t\('titleCopyCommands'\)\)/, 'копировать команды')
  assert.match(SOURCE, /smallButton\(t\('updateAll'\), \(\) => void updateAll\(\), false, t\('titleUpdateAll'\)\)/, 'обновить все')
  assert.match(SOURCE, /smallButton\(t\('show'\), \(\) => void load\(\), false, t\('titleShowJournal'\)\)/, 'показать журнал')
  assert.match(SOURCE, /fmt\(t\('titleFix'\), \{ title: item\.title \}\)/, 'исправить: что именно')
  assert.match(SOURCE, /'data-dsh-polish-panel-row': panel\.pluginId,\s*title: t\('panelRowHint'\)/, 'клик по строке панели')
  assert.match(SOURCE, /title: t\('appearanceHintTitle'\)/, 'переключатель оформления')
})

test('волна 3: подписи подсказок есть в ru и en', () => {
  for (const key of TITLE_KEYS) {
    const uses = SOURCE.split(`${key}:`).length - 1
    assert.ok(uses >= 2, `ключ ${key} описан в обоих словарях`)
    assert.match(SOURCE, new RegExp(`${key}: '[^']{5,}'`), `подпись ${key} не пустая`)
  }
})

test('подсказка «Скопировать команды» не обещает установку поверх старой версии', () => {
  assert.match(SOURCE, /titleCopyCommands: '[^']*remove the installed version first[^']*'/, 'en: сказано сначала удалить установленную версию')
  assert.match(SOURCE, /titleCopyCommands: '[^']*сначала удалите установленную версию[^']*'/, 'ru: сказано сначала удалить установленную версию')
})
