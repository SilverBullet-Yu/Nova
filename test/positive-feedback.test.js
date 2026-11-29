'use strict';
/* 批次 4（P1）：正向反馈与首次使用
 *
 * streakDays（flows/exec.js）：连续有记录天数，今天没记录不打断（从昨天起算），
 * 无记录返回 0，不制造「0 天」的刺眼提示。
 * greetingHtml（main.js）：连续天数正向锚点；首次打开（尚无本地数据）如实标注
 * 示例计划并给出换自己的目标入口。
 * goalSourceLabel（views/me.js）：种子示例目标 g_2027 如实标注，不冒充用户设置。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');

function makeClock(sandbox, clock) {
  clock = clock || {};
  if (!Number.isFinite(clock.ms)) clock.ms = Date.now();
  class FixedDate extends Date {
    constructor(...args) { args.length ? super(...args) : super(clock.ms); }
  }
  FixedDate.now = () => clock.ms;
  sandbox.Date = FixedDate;
  return clock;
}

function daysAgoTs(n, hour) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour || 10, 0, 0, 0);
  return d.getTime();
}

function boot(disk, clock) {
  const store = H.storage(disk);
  const chat = { children: [], appendChild() {}, removeChild() {}, scrollTop: 0, scrollHeight: 0 };
  const anyEl = {
    addEventListener() {}, innerHTML: '', textContent: '', children: [],
    dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}
  };
  const document = {
    readyState: 'loading', // main.js 装载即绑事件，boot 延迟到真实 DOM
    documentElement: { dataset: {} },
    querySelector: (key) => (key === '#chat' ? chat : anyEl),
    createElement: () => ({ className: '', innerHTML: '', setAttribute() {}, children: [] }),
    addEventListener() {}
  };
  const ZX = {
    ui: { toast: () => {} },
    render: () => {},
    engine: { feasibilityNow: () => null },
    api: { pendingCount: () => 0, onStatus() {} },
    setTab() {}
  };
  const sandbox = {
    window: { ZX, localStorage: store.localStorage, Rhythm: { seed: { seed: { user: {}, goal: {}, feas: {}, tasks: [], buffer: {}, week: [], weekShift: [], notif: {}, weekStats: {}, subjectColors: {} } } } },
    ZX, document, console: { error: () => {} }
  };
  const fixed = makeClock(sandbox, clock);
  H.installUtil(sandbox);
  const load = (file) => vm.runInNewContext(
    fs.readFileSync(require.resolve('../assets/js/' + file), 'utf8'), sandbox);
  for (const file of ['state.js', 'ui.js', 'flows/exec.js', 'flows/rescue.js', 'assistant.js',
    'views/me.js', 'main.js']) load(file);
  ZX.ui.toast = () => {};
  ZX.flows.settings = { grid: () => [], summaryHtml: () => '', restoreInfo: () => null, init() {} };
  return { ZX, disk: store.disk, clock: fixed };
}

function taskStub(app) {
  app.ZX.state.tasks = [{ id: 't1', subject: '数学', s: '数学', title: '高数极限', est: 60, weight: 0.9, done: false }];
}

test('streakDays：今天有记录含今天；今天没记录从昨天起算；断档归零', () => {
  const app = boot(new Map(), {});
  taskStub(app);
  assert.equal(app.ZX.flows.exec.streakDays(), 0, '无任何记录应为 0');

  // 今天有记录 → 1；再加昨天 → 2；前天断档 → 2
  app.ZX.state.sessions = [{ id: 's1', taskId: 't1', minutes: 20, startAt: daysAgoTs(0) }];
  assert.equal(app.ZX.flows.exec.streakDays(), 1);
  app.ZX.state.sessions.push({ id: 's2', taskId: 't1', minutes: 20, startAt: daysAgoTs(1) });
  assert.equal(app.ZX.flows.exec.streakDays(), 2);

  // 今天没记录：不打断，仍按昨天起算 = 1
  app.ZX.state.sessions = [{ id: 's2', taskId: 't1', minutes: 20, startAt: daysAgoTs(1) }];
  assert.equal(app.ZX.flows.exec.streakDays(), 1);

  // 断档：只有 3 天前有记录
  app.ZX.state.sessions = [{ id: 's3', taskId: 't1', minutes: 20, startAt: daysAgoTs(3) }];
  assert.equal(app.ZX.flows.exec.streakDays(), 0);
});

test('greetingHtml：连续天数正向展示；无记录不显示「0 天」', () => {
  const app = boot(new Map(), {});
  taskStub(app);
  app.ZX.state.sessions = [{ id: 's1', taskId: 't1', minutes: 20, startAt: daysAgoTs(0) }];
  const html = app.ZX.greetingHtml(false);
  assert.match(html, /连续 <b class="hl">1<\/b> 天有记录/);
  assert.doesNotMatch(html, /示例计划/);

  const fresh = boot(new Map(), {});
  taskStub(fresh);
  const plain = fresh.ZX.greetingHtml(false);
  assert.doesNotMatch(plain, /连续/);
  assert.doesNotMatch(plain, /0 天/);
});

test('greetingHtml：首次打开标注示例计划并给出替换入口', () => {
  const app = boot(new Map(), {});
  taskStub(app);
  const seeded = app.ZX.greetingHtml(true);
  assert.match(seeded, /示例计划/);
  assert.match(seeded, /新建目标/);
  assert.match(seeded, /清空示例/);
  assert.doesNotMatch(app.ZX.greetingHtml(false), /示例计划/);
});

test('me 页：种子示例目标如实标注，用户目标不受影响', () => {
  const app = boot(new Map(), {});
  taskStub(app);
  // 种子态 goal（g_2027，无 source）
  app.ZX.state.goal = { id: 'g_2027', name: '2027 考研 · 计算机', deadline: '2027-12-25', weeks: 58 };
  let html = app.ZX.views.me();
  assert.match(html, /示例数据 · 可清空后换成自己的目标/);

  // 用户自己的目标
  app.ZX.state.goal = { id: 'd_mine', name: '我的目标', source: 'user', deadline: '2026-12-01', weeks: 8 };
  html = app.ZX.views.me();
  assert.match(html, /用户设置/);
  assert.doesNotMatch(html, /示例数据/);
});
