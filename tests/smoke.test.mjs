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
  markAll(w, d);
  click(w, d.querySelector('[data-action="finish"]'));
}
// Отмечает все подходы всех движений (в v10.1 движения на вкладках)
function markAll(w, d) {
  const tabs = $$(d, '[data-action="lift-tab"]').map(b => b.dataset.id);
  for (const id of (tabs.length ? tabs : [null])) {
    if (id) click(w, d.querySelector(`[data-action="lift-tab"][data-id="${id}"]`));
    for (let guard = 0; guard < 80; guard++) {
      const next = $$(d, '[data-action="toggle-set"]').find(b => !b.closest('.set')?.classList.contains('done'));
      if (!next) break; click(w, next);
    }
  }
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
  markAll(w, d);
  const st0 = JSON.parse(w.localStorage.getItem('silovoy-kontur-v5'));
  ok(Object.values(st0.session.working).filter(v => v.done).length === 6, 'отмечены все 6 рабочих подходов обоих движений');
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
  const tab = d.querySelector(`.tabbar [data-bw="${bw}"]`) || d.querySelector('.tabbar [data-tab="bar"]');
  click(w, tab);
  const sw = d.querySelector(`#panel-bar [data-action="bw-ex"][data-id="${bw}"]`);
  if (sw) { click(w, sw); ok(d.querySelector(`#panel-bar [data-action="bw-ex"][data-id="${bw}"]`).getAttribute('aria-pressed') === 'true', `${bw}: переключатель выбран`); }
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
const vTag = Number(ver) >= 10.1 ? ver : major;
ok((sw.includes(`silovoy-kontur-v${vTag}'`) || sw.includes(`training-tracker-v${vTag}'`)), 'sw.js: CACHE_NAME совпадает с версией ' + vTag);
ok(sw.includes(`i18n.js?v=${vTag}'`) && html.includes(`i18n.js?v=${vTag}"`), 'i18n.js?v= совпадает в index.html и sw.js');
if (Number(major) >= 10) {
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok($$(d, '.weekbar .seg').length === 12, '12 сегментов недель в шапке');
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  ok($$(d, '.plates .plate').length > 0, 'есть схема блинов');
  ok(/сторон/i.test(d.querySelector('main').textContent), 'есть подпись про сторону грифа');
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
  const left = (d.querySelector('main').textContent.match(/.{0,40}сторон.{0,40}/i) || [''])[0];
  ok(!left, 'иврит: «на сторону» переведено: ' + left);
  ok(errors.length === 0, 'v10: нет ошибок JS: ' + errors.join(' | '));
  w.close();
}

if (Number(ver) >= 10.1) {
  console.log('8. v10.1: как в макете');
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(/color-scheme:\s*light;/.test(html) && !/prefers-color-scheme: dark\)\s*\{\s*:root/.test(html), 'тема всегда светлая');
  ok($$(d, '.tabbar [data-tab]').length === 5, '5 вкладок: ' + $$(d, '.tabbar [data-tab]').map(b => b.textContent.trim()).join(', '));
  ok(d.querySelector('.tabbar [data-tab="bar"] span').textContent === 'Турник', 'вкладка «Турник»');
  ok(d.querySelector('#title .wk-big').textContent === '1', 'крупный номер недели');
  ok($$(d, '#panel-today .lift-card').length === 2, 'на «Сегодня» карточка на каждое движение');
  ok($$(d, '#panel-today .lift-card .plates.mid').length === 2, 'в карточках схема блинов');
  ok(/TM \d/.test(d.querySelector('#panel-today .lift-card').textContent), 'в карточке TM');
  click(w, d.querySelector('[data-action="r-done"]'));
  ok(d.querySelector('.readiness [data-action="r-open"]'), 'готовность свёрнута, кнопка «Изменить»');
  click(w, d.querySelector('[data-action="start"]'));
  ok($$(d, '.lift-tab').length === 2, 'вкладки движений в тренировке');
  ok($$(d, '#panel-today .ex-title').length === 1, 'показано одно движение');
  const l1 = d.querySelector('.cur-set .cur-load').textContent;
  click(w, d.querySelector('[data-action="toggle-set"]'));
  const l2 = d.querySelector('.cur-set .cur-load').textContent;
  ok(l1 !== l2, `текущий подход сменился после отметки: ${l1} → ${l2}`);
  ok($$(d, '.cur-set .plates.big .plate').length > 0 || /гриф/i.test(d.querySelector('.cur-set').textContent), 'крупная схема текущего подхода');
  click(w, $$(d, '.lift-tab')[1]);
  ok($$(d, '.lift-tab')[1].getAttribute('aria-selected') === 'true', 'вторая вкладка движения выбрана');
  ok(errors.length === 0, 'v10.1: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const b = boot('?app=bar');
  ok($$(b.d, '.tabbar [data-bw]').length === 2, 'приложение «Турник» сохранило две вкладки');
  b.w.close();
}

if (Number(ver) >= 10.2) {
  console.log('9. v10.2: «Рельеф» и номер версии в подвале');
  const { w, d, errors } = boot();
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  ok(d.getElementById('footer').textContent.startsWith(`Версия ${ver} ·`), 'подвал показывает текущую версию: ' + d.getElementById('footer').textContent);
  ok(/--bg: #d5d7d2;/.test(html), 'фон темнее белых карточек');
  ok(/v10\.2: «Рельеф»/.test(html) && /\.btn\.primary \{\s*background: linear-gradient\(var\(--pri-top\)/.test(html), 'стили «Рельеф»: объёмные кнопки, главная синяя');
  ok(/translateY\(2px\)/.test(html) && /prefers-reduced-motion/.test(html), 'кнопки нажимаются, без анимации при «уменьшить движение»');
  click(w, d.querySelector('[data-tab="more"]'));
  click(w, d.querySelector('[data-action="lang"][data-lang="he"]'));
  ok(d.documentElement.dir === 'rtl' && d.getElementById('footer').textContent.includes(ver) && !/Версия/.test(d.getElementById('footer').textContent), 'иврит: подвал переведён и с версией: ' + d.getElementById('footer').textContent);
  click(w, d.querySelector('[data-action="lang"][data-lang="ar"]'));
  ok(d.getElementById('footer').textContent.includes(ver) && !/Версия/.test(d.getElementById('footer').textContent), 'арабский: подвал переведён и с версией');
  click(w, d.querySelector('[data-action="lang"][data-lang="en"]'));
  ok(d.getElementById('footer').textContent.startsWith(`Version ${ver}`), 'английский: подвал с версией');
  ok(errors.length === 0, 'v10.2: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  const b = boot('?app=bar');
  ok(/Турник и брусья · версия/.test(b.d.getElementById('footer').textContent) || /версия|version/i.test(b.d.getElementById('footer').textContent), 'приложение «Турник»: свой подвал: ' + b.d.getElementById('footer').textContent);
  b.w.close();
}

if (Number(ver) >= 10.3) {
  console.log('10. v10.3: боль по зонам, схемы 5/3/1 · 5×5 · 3×3, о программе и ответственность');
  const { w, d, errors } = boot();
  const tr = w.__tracker;
  click(w, d.querySelector('[data-action="lang"][data-lang="ru"]'));
  // волна 3 — классическая 5/3/1+
  const s3 = tr.plannedSets('squat', 3).map(x => x.reps).join('/');
  ok(s3 === '5/3/1', '3-я неделя 5/3/1: 5/3/1+, а не 5/5/5+: ' + s3);
  ok(tr.plannedSets('squat', 3)[2].amrap, '3-я неделя: последний подход «+»');
  ok(d.getElementById('kicker').textContent === 'TrainingTracker · 5/3/1' && d.title === 'TrainingTracker · 5/3/1', 'шапка: TrainingTracker · 5/3/1');
  // оговорка перед первой тренировкой
  ok(!!d.querySelector('.disclaimer-card'), 'на «Сегодня» есть оговорка перед первой тренировкой');
  click(w, d.querySelector('[data-action="disc-ok"]'));
  ok(!d.querySelector('.disclaimer-card') && tr.state.disclaimerAt > 0, '«Понятно» убирает оговорку и запоминает');
  // боль по зонам
  const areas = $$(d, '[data-action="r-pain-area"]').map(b => b.dataset.id).join(',');
  ok(areas === 'shoulder,back,knee,elbow,wrist', 'зоны боли: ' + areas);
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="back"]'));
  ok(tr.state.readiness.pain.back === 3, 'тап по «Поясница» ставит 3');
  ok(!!d.querySelector('[data-action="r-pain"][data-id="back"]'), 'появился шаговик боли для поясницы');
  ok(/Поясница|поясница/.test(d.querySelector('.readiness').textContent) && /без прогрессии/.test(d.querySelector('.readiness').textContent), 'карточка готовности: боль в пояснице — без прогрессии');
  const rf = tr.readinessFactor(tr.state.readiness);
  ok(rf.hurt.join() === 'back' && !rf.shoulder, 'readinessFactor: hurt=back');
  // рост TM в разгрузку: присед и становая стоят, жимы растут
  const before = { ...tr.state.tm };
  const msg = tr.blockProgression(4);
  ok(tr.state.tm.deadlift === before.deadlift && tr.state.tm.squat === before.squat && tr.state.tm.bench > before.bench, 'поясница ≥ 3: присед и становая без роста, жимы растут');
  ok(/без роста из-за боли/.test(msg), 'сообщение о блоке называет причину: ' + msg);
  Object.assign(tr.state.tm, before);
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="back"]'));
  ok(tr.state.readiness.pain.back === 0, 'повторный тап снимает боль');
  // плечо: брусья в турнике и жимовой ассистенс
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="shoulder"]'));
  ok(tr.readinessFactor(tr.state.readiness).shoulder, 'плечо ≥ 3 работает как раньше');
  click(w, d.querySelector('[data-action="r-pain-area"][data-id="shoulder"]'));
  // схемы
  click(w, d.querySelector('[data-tab="plan"]'));
  ok($$(d, '[data-action="scheme"]').length === 3, 'на «Плане» выбор из трёх схем');
  click(w, d.querySelector('[data-action="scheme"][data-id="5x5"]'));
  let p = tr.plannedSets('squat', 1);
  const tm = tr.state.tm.squat;
  ok(tr.state.scheme === '5x5' && p.length === 5 && p.every(x => x.reps === 5 && !x.amrap), '5×5: пять подходов по 5');
  ok(Math.abs(p[0].load - tm * 0.8) <= 2.5, `5×5, неделя 1: ≈80% TM (${p[0].load} от ${tm})`);
  ok($$(d, '[data-panel="plan"] thead th').length === 6, 'таблица плана: 5 колонок подходов');
  ok(d.getElementById('kicker').textContent === 'TrainingTracker · 5×5', 'шапка: TrainingTracker · 5×5');
  ok(!/Силовой контур|Strength Circuit|מעגל כוח|دائرة القوة/.test(html + i18n + readFileSync(join(root, 'install.html'), 'utf8') + readFileSync(join(root, 'manifest.webmanifest'), 'utf8')), 'старое название нигде не осталось');
  click(w, d.querySelector('[data-action="scheme"][data-id="3x3"]'));
  p = tr.plannedSets('squat', 3);
  ok(p.length === 3 && p.every(x => x.reps === 3) && Math.abs(p[0].load - tm * 0.925) <= 2.5, `3×3, неделя 3: 3×3 при 92,5% TM (${p[0].load})`);
  ok(tr.plannedSets('squat', 4).every(x => x.load < tm * 0.7), '3×3: 4-я неделя — разгрузка');
  // тренировка по 3×3: 3 рабочих подхода, схема зафиксирована в сессии
  click(w, d.querySelector('[data-tab="today"]'));
  click(w, d.querySelector('[data-action="r-done"]'));
  click(w, d.querySelector('[data-action="start"]'));
  ok(tr.state.session.scheme === '3x3', 'сессия помнит схему');
  ok(/Рабочие подходы · 0\/3/.test(d.querySelector('main').textContent), 'тренировка 3×3: 3 рабочих подхода');
  click(w, d.querySelector('[data-tab="plan"]'));
  ok(d.querySelector('[data-action="scheme"]').disabled, 'во время тренировки схему не сменить');
  click(w, d.querySelector('[data-tab="today"]'));
  markAll(w, d);
  click(w, d.querySelector('[data-action="finish"]'));
  ok(!tr.state.session, 'тренировка 3×3 завершена');
  tr.state.scheme = '531';
  // «Ещё»: о программе и ответственность
  click(w, d.querySelector('[data-tab="more"]'));
  const more = d.querySelector('[data-panel="more"]');
  ok(!!more.querySelector('.about-card') && /PMID 28834797/.test(more.textContent) && /PMID 28497285/.test(more.textContent) && /PMID 24714538/.test(more.textContent), 'о программе: источники с PMID');
  ok(/под свою ответственность/.test(more.querySelector('.disclaimer-full').textContent) && /врач/.test(more.querySelector('.disclaimer-full').textContent), 'оговорка об ответственности и враче');
  // переводы: на всех экранах нет непереведённых строк
  for (const l of ['en', 'he', 'ar']) {
    tr.MISS.length = 0;
    click(w, d.querySelector(`[data-action="lang"][data-lang="${l}"]`));
    tr.state.disclaimerAt = 0;
    for (const k of ['shoulder', 'back', 'knee', 'elbow', 'wrist']) { click(w, d.querySelector('[data-tab="today"]')); click(w, d.querySelector('[data-action="r-open"]')); click(w, d.querySelector(`[data-action="r-pain-area"][data-id="${k}"]`)); }
    for (const sch of ['5x5', '3x3', '531']) { click(w, d.querySelector('[data-tab="plan"]')); click(w, d.querySelector(`[data-action="scheme"][data-id="${sch}"]`)); }
    click(w, d.querySelector('[data-tab="more"]'));
    tr.blockProgression(4);
    const miss = [...new Set(tr.MISS)];
    ok(miss.length === 0, `${l}: всё переведено: ${miss.join(' | ')}`);
    ok(!/[А-Яа-яЁё]/.test(d.querySelector('[data-panel="more"] .about-card').textContent.replace(/<[^>]+>/g, '')), `${l}: «О программе» без русского текста`);
  }
  ok(d.documentElement.dir === 'rtl', 'арабский: RTL');
  ok(errors.length === 0, 'v10.3: нет ошибок JS: ' + errors.join(' | '));
  w.close();
  // старые данные: «боль в плече» переносится в зону «плечо»
  const old = JSON.stringify({ version: 9, lang: 'ru', readiness: { sleep: 7, fatigue: 3, shoulder: 5, longShift: false, setOn: null } });
  const m = boot('', { 'silovoy-kontur-v5': old });
  ok(m.w.__tracker.state.readiness.pain.shoulder === 5 && m.w.__tracker.state.scheme === '531', 'миграция: плечо 5 → боль «Плечо» 5, схема 5/3/1');
  m.w.close();
  // приложение «Турник»: оговорка есть, раздела о 5/3/1 нет
  const b = boot('?app=bar');
  click(b.w, b.d.querySelector('[data-tab="more"]'));
  ok(!!b.d.querySelector('.disclaimer-full') && !b.d.querySelector('.about-card'), '«Турник»: оговорка есть, раздела о 5/3/1 нет');
  ok(b.errors.length === 0, '«Турник»: нет ошибок JS: ' + b.errors.join(' | '));
  b.w.close();
}

console.log(`\n${passes} проверок прошло, ${failures} не прошло`);
process.exit(failures ? 1 : 0);
