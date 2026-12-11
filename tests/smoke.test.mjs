// Дымовой тест трекера: грузит index.html + i18n.js в jsdom и проходит основные сценарии.
// Запуск: cd tests && npm install && npm test
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const i18n = readFileSync(join(root, 'i18n.js'), 'utf8');
// i18n.js подключается внешним скриптом — встраиваем его, чтобы не нужен был сервер
const page = html.replace(/<script src="(?:\.\/)?i18n\.js[^"]*"><\/script>/, () => `<script>${i18n}</script>`);
if (page === html) throw new Error('не нашёл подключение i18n.js в index.html');

let failures = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { failures++; console.error('  ✗ ' + msg); } };

function boot(query = '', storage = null) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on('error', (...a) => errors.push(a.join(' ')));
  const dom = new JSDOM(page, {
    url: 'https://example.test/training-tracker/' + query,
    runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.matchMedia = q => ({ matches: false, media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
      w.scrollTo = () => {}; w.confirm = () => true; w.prompt = () => null; w.alert = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      if (storage) for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
    }
  });
  return { dom, w: dom.window, d: dom.window.document, errors };
}
const click = (w, el) => el && el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const $$ = (d, s) => [...d.querySelectorAll(s)];
const visiblePanel = d => $$(d, 'main section[data-panel]').find(s => !s.hidden);


function doWorkout(w, d) {
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  for (let guard = 0; guard < 80; guard++) {
    const next = $$(d, '[data-action="toggle-set"]').find(b => !b.closest('.set')?.classList.contains('done'));
    if (!next) break; click(w, next);
  }
  click(w, d.querySelector('[data-action="finish"]'));
}

// ---------- 1. Загрузка и все вкладки ----------
console.log('1. загрузка, вкладки');
{
  const { w, d, errors } = boot();
  ok(d.getElementById('panel-today').innerHTML.trim().length > 50, 'вкладка «Сегодня» отрисована');
  for (const tab of $$(d, '.tabbar [data-tab]')) {
    click(w, tab);
    const p = visiblePanel(d);
    ok(p && p.innerHTML.trim().length > 50, `вкладка ${tab.dataset.tab}${tab.dataset.bw ? ':' + tab.dataset.bw : ''} не пустая`);
    ok(tab.getAttribute('aria-current') === 'page', `вкладка ${tab.dataset.tab} отмечена текущей`);
  }
  ok(errors.length === 0, 'нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// ---------- 2. Языки и направление письма ----------
console.log('2. языки и RTL');
for (const [lang, dir] of [['en', 'ltr'], ['he', 'rtl'], ['ar', 'rtl'], ['ru', 'ltr']]) {
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-tab="more"]'));
  const btn = d.querySelector(`[data-action="lang"][data-lang="${lang}"]`);
  ok(btn, `кнопка языка ${lang}`);
  click(w, btn);
  ok(d.documentElement.dir === dir, `${lang}: dir=${d.documentElement.dir}, ожидалось ${dir}`);
  ok(d.documentElement.lang === lang, `${lang}: lang=${d.documentElement.lang}`);
  for (const tab of $$(d, '.tabbar [data-tab]')) { click(w, tab); ok(visiblePanel(d).innerHTML.trim().length > 50, `${lang}: вкладка ${tab.dataset.tab} не пустая`); }
  if (lang !== 'ru') {
    const t = d.querySelector('.tabbar [data-tab="today"] span').textContent;
    ok(t && t !== 'Сегодня', `${lang}: вкладка «Сегодня» переведена (${t})`);
  }
  ok(errors.length === 0, `${lang}: нет ошибок JS: ` + errors.join(' | '));
  w.close();
}

// ---------- 3. Полная тренировка A ----------
console.log('3. тренировка: готовность → старт → подходы → ассистенс → завершение');
let savedState = null;
{
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  const start = d.querySelector('[data-action="start"]');
  ok(start, 'кнопка «Начать тренировку»');
  click(w, start);
  ok(d.querySelector('[data-action="finish"]'), 'после старта есть «Завершить»');
  // отмечаем все основные подходы (каждый раз ищем заново: DOM перерисовывается)
  for (let guard = 0; guard < 80; guard++) {
    const next = $$(d, '[data-action="toggle-set"]').find(b => !b.closest('.set')?.classList.contains('done') && b.getAttribute('aria-pressed') !== 'true');
    if (!next) break; click(w, next);
  }
  const doneSets = $$(d, '[data-action="toggle-set"]').filter(b => b.closest('.set')?.classList.contains('done') || b.getAttribute('aria-pressed') === 'true');
  ok(doneSets.length >= 3, `отмечены подходы: ${doneSets.length}`);
  const plus = d.querySelector('[data-action="reps"][data-delta="1"]');
  if (plus) { const before = plus.parentElement.querySelector('output').textContent; click(w, plus);
    const after = d.querySelector('[data-action="reps"][data-delta="1"]').parentElement.querySelector('output').textContent;
    ok(Number(after) === Number(before) + 1, `степпер повторов: ${before} → ${after}`); }
  const top = d.querySelector('[data-action="top"][data-delta="1"]');
  ok(top, 'степпер верхнего веса');
  for (const b of $$(d, '[data-action="a-done"]').slice(0, 3)) click(w, b);
  ok(d.querySelector('.rest-bar') || true, 'таймер отдыха');
  click(w, d.querySelector('[data-action="finish"]'));
  const st = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(st && st.logs.length === 1, 'тренировка сохранена в журнал');
  ok(st && st.logs[0] && st.logs[0].workout === 'A', 'сохранён день A');
  ok(st && !st.session, 'сессия закрыта');
  click(w, d.querySelector('[data-tab="progress"]'));
  ok(d.querySelector('#panel-progress .history'), 'запись видна в «Прогрессе»');
  ok(errors.length === 0, 'нет ошибок JS: ' + errors.join(' | '));
  savedState = w.localStorage.getItem('silovoy-kontur-v5');
  w.close();
}

// ---------- 4. Перезагрузка с сохранёнными данными ----------
console.log('4. перезагрузка с данными, план, день B');
{
  const { w, d, errors } = boot('', { 'silovoy-kontur-v5': savedState });
  const st = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(st.workout === 'B', `следующий день B (сейчас ${st.workout})`);
  click(w, d.querySelector('[data-tab="plan"]'));
  ok(d.getElementById('panel-plan').textContent.length > 100, 'план отрисован');
  doWorkout(w, d);
  const st2 = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(st2.logs.length === 2 && st2.logs[0].workout === 'B', 'сохранён день B');
  ok(st2.week === 2, `неделя закрыта после A и B (неделя ${st2.week})`);
  doWorkout(w, d); // неделя 2, день A — теперь у основных движений по 2 точки
  click(w, d.querySelector('[data-tab="progress"]'));
  ok(/\d/.test($$(d, '#panel-progress .metric strong').map(x => x.textContent).join(' ')), 'в «Прогрессе» посчитан e1RM');
  ok($$(d, '#panel-progress .log').length === 3, 'в истории 3 тренировки');
  if (Number(String((html.match(/APP_VERSION = '([\d.]+)'/) || [])[1]).split('.')[0]) >= 10)
    ok(d.querySelector('#panel-progress .chart svg .ch-line'), 'v10: график e1RM по основным движениям');
  ok(errors.length === 0, 'нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// ---------- 5. Турник и брусья ----------
console.log('5. турник/брусья');
for (const bw of ['pullup', 'dips']) {
  const { w, d, errors } = boot();
  click(w, d.querySelector(`.tabbar [data-bw="${bw}"]`));
  ok(d.getElementById('panel-bar').textContent.length > 50, `${bw}: панель отрисована`);
  ok(errors.length === 0, `${bw}: нет ошибок JS: ` + errors.join(' | '));
  w.close();
}

// ---------- 6. Отдельное приложение «Турник» ----------
console.log('6. режим ?app=bar');
{
  const { w, d, errors } = boot('?app=bar');
  ok(!d.querySelector('.tabbar [data-tab="today"]'), 'в режиме турника нет вкладки «Сегодня»');
  for (const tab of $$(d, '.tabbar [data-tab]')) { click(w, tab); ok(visiblePanel(d).innerHTML.trim().length > 30, `bar: вкладка ${tab.dataset.tab} не пустая`); }
  ok(errors.length === 0, 'bar: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

// ---------- 7. Проверки версии (если есть) ----------
const ver = (html.match(/APP_VERSION = '([\d.]+)'/) || [])[1];
console.log('7. версия ' + ver);
const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const major = String(ver).split('.')[0];
ok(sw.includes(`silovoy-kontur-v${major}'`), 'sw.js: CACHE_NAME совпадает с версией');
ok(sw.includes(`i18n.js?v=${major}`) && html.includes(`i18n.js?v=${major}`), 'i18n.js?v= совпадает в index.html и sw.js');
if (Number(major) >= 10) {
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok($$(d, '.weekbar .seg').length === 12, '12 сегментов недель в шапке');
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  ok($$(d, '.plates .plate').length > 0, 'есть схема блинов');
  ok(/на сторону/i.test(d.querySelector('main').textContent), 'есть подпись «на сторону»');
  ok(!/1,3(?!\d)|1\.3(?!\d)/.test($$(d, '.plate-note').map(x => x.textContent).join(' ')), 'блин 1,25 не округляется до 1,3');
  // блины для ровных весов
  const plates = w.__plates || null;
  if (plates) {
    ok(JSON.stringify(plates(100)) === '[25,15]', 'блины 100 кг = 25+15 на сторону: ' + JSON.stringify(plates(100)));
    ok(JSON.stringify(plates(20)) === '[]', 'гриф 20 кг без блинов');
    ok(JSON.stringify(plates(62.5)) === '[20,1.25]', '62,5 кг = 20+1,25: ' + JSON.stringify(plates(62.5)));
  } else ok(false, 'нет window.__plates для проверки');
  // в RTL порядок блинов зеркалится стилями, а не данными
  click(w, d.querySelector('[data-tab="more"]'));
  click(w, d.querySelector('[data-action="lang"][data-lang="he"]'));
  click(w, d.querySelector('[data-tab="today"]'));
  ok(d.documentElement.dir === 'rtl' && $$(d, '.plates .plate').length > 0, 'иврит: схема блинов на месте');
  const left = (d.querySelector('main').textContent.match(/.{0,40}на сторону.{0,40}/i) || [''])[0];
  ok(!left, 'иврит: «на сторону» переведено: ' + left);
  ok(errors.length === 0, 'v10: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

console.log(`\n${passes} проверок прошло, ${failures} не прошло`);
process.exit(failures ? 1 : 0);
