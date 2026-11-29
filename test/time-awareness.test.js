'use strict';
/* 批次 1 时间感知：时间带「现在」活指针 + 计时超预估信号
 *
 * updateNow（views/today.js）：今日页可见期间每分钟重定位「现在」指针，
 * 只改已有 DOM 不触发渲染与落盘；跨入 / 跨出时间带时补插或移除标记。
 * tickTimer（assistant.js）：超过预估把「已超 N 分」并入计时文本持续可见，
 * 每次计时只轻提示一次（过界 toast，不重复打扰）。
 * 沙箱注入 FixedDate 控制时钟，覆盖带内 / 带外 / 跨带 / 同分钟去抖与超预估分支。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');

/* 固定时钟：new Date() 与 Date.now() 都读 clock.ms，测试可自由拨动 */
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

function atHour(hour, minute) {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

/* 最小 DOM 桩：querySelector 按表取元素；createElement 造可挂接节点 */
function el() {
  const node = {
    className: '', style: {}, innerHTML: '', textContent: '',
    parentNode: null, children: [],
    appendChild(child) { child.parentNode = node; node.children.push(child); return child; },
    removeChild(child) {
      const i = node.children.indexOf(child);
      if (i >= 0) node.children.splice(i, 1);
      child.parentNode = null;
      return child;
    }
  };
  return node;
}

function loadToday(clock) {
  const queries = {};
  let queryCount = 0;
  const document = {
    querySelector: (key) => { queryCount++; return queries[key] || null; },
    createElement: () => el()
  };
  const ZX = { SUBJ: { 数学: { c: 'var(--m-math)' } } };
  const sandbox = { window: { ZX }, ZX, document, console: { error: () => {} } };
  const fixed = makeClock(sandbox, clock);
  H.installUtil(sandbox);
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/views/today.js'), 'utf8'), sandbox);
  return { ZX, queries, fixed, count: () => queryCount };
}

function loadAssistant(clock) {
  const toasts = [];
  // 运行行桩：已有 .tt-note 备注行；appendChild 拦截 sc-over 标记供断言
  const note = {
    children: [],
    appendChild(c) {
      c.parentNode = note;
      note.children.push(c);
      if (c.className === 'sc-over') row._mark = c;
    },
    removeChild(c) {
      const i = note.children.indexOf(c);
      if (i >= 0) note.children.splice(i, 1);
      c.parentNode = null;
      if (row._mark === c) row._mark = null;
    }
  };
  const row = {
    _mark: null,
    querySelector(sel) {
      if (sel === '.sc-over') return this._mark;
      if (sel === '.tt-note') return note;
      return null;
    }
  };
  const timerEl = { textContent: '', closest: () => row };
  const document = {
    getElementById: (id) => (id === 'timer' ? timerEl : null),
    createElement: () => ({ className: '', textContent: '', parentNode: null })
  };
  const ZX = { ui: { toast: (text) => toasts.push(text) } };
  const sandbox = { window: { ZX }, ZX, document, console: { error: () => {} } };
  const fixed = makeClock(sandbox, clock);
  H.installUtil(sandbox);
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/assistant.js'), 'utf8'), sandbox);
  return { ZX, timerEl, toasts, clock: fixed, note, row };
}

test('updateNow：今日页带内创建「现在」指针并写入时刻', () => {
  const app = loadToday({});
  app.ZX.state = { tab: 'today' };
  const track = el();
  app.queries['.tl-track'] = track;
  // 10:30 → nowMin 630，位于 07:00–23:00 带内
  app.fixed.ms = atHour(10, 30);
  app.ZX.views.today.updateNow();
  assert.equal(track.children.length, 1);
  const nowEl = track.children[0];
  assert.equal(nowEl.className, 'tl-now');
  assert.match(nowEl.innerHTML, /现在 10:30/);
  assert.equal(nowEl.style.left, ((10 * 60 + 30 - 420) / 960 * 100).toFixed(2) + '%');
});

test('updateNow：同一分钟去抖不重查 DOM，跨分钟后更新时刻', () => {
  const app = loadToday({});
  app.ZX.state = { tab: 'today' };
  const track = el();
  const nowEl = el();
  track.appendChild(nowEl);
  app.queries['.tl-now'] = nowEl;
  app.fixed.ms = atHour(9, 0);
  app.ZX.views.today.updateNow();
  const calls = app.count();
  app.ZX.views.today.updateNow();
  assert.equal(app.count(), calls, '同一分钟不应再次查询 DOM');
  app.fixed.ms = atHour(9, 1);
  app.ZX.views.today.updateNow();
  assert.ok(app.count() > calls, '跨分钟应重新定位');
  assert.match(nowEl.innerHTML, /现在 09:01/);
});

test('updateNow：非今日页跳过；带外移除已有指针；跨带进入补插', () => {
  const app = loadToday({});
  const track = el();
  app.queries['.tl-track'] = track;

  // 非今日页：不触碰 DOM
  app.ZX.state = { tab: 'chat' };
  app.fixed.ms = atHour(10, 0);
  const calls = app.count();
  app.ZX.views.today.updateNow();
  assert.equal(app.count(), calls);
  assert.equal(track.children.length, 0);

  // 带外（06:00）+ 已有指针：移除
  app.ZX.state = { tab: 'today' };
  const existing = el();
  track.appendChild(existing);
  app.queries['.tl-now'] = existing;
  app.fixed.ms = atHour(6, 0);
  app.ZX.views.today.updateNow();
  assert.equal(track.children.length, 0);
  delete app.queries['.tl-now']; // 模拟节点移除后 querySelector 不再命中

  // 跨带进入（09:00，带内非贴边）：补插指针；08:00 属贴边区只留线不带标签
  app.fixed.ms = atHour(9, 0);
  app.ZX.views.today.updateNow();
  assert.equal(track.children.length, 1);
  assert.match(track.children[0].innerHTML, /现在 09:00/);
});

test('tickTimer：超预估写入行内备注标记（不撑计时列），轻提示一次', () => {
  const app = loadAssistant({});
  app.ZX.state = {
    running: 't1',
    // 75 分钟：超过 60 分预估但未到 90 分休息点，隔离超预估分支
    timerStart: app.clock.ms - 75 * 60000,
    pausedAt: null,
    pausedTotal: 0,
    tasks: [{ id: 't1', est: 60 }]
  };
  app.ZX.assistant.tickTimer();
  assert.equal(app.timerEl.textContent, '75:00', '计时文本保持 MM:SS，不并入超时文本');
  const mark = app.note.children.find((c) => c.className === 'sc-over');
  assert.ok(mark, '备注行应出现超预估标记');
  assert.equal(mark.textContent, '已超 15 分');
  assert.equal(app.toasts.length, 1);
  assert.match(app.toasts[0], /已超过预估 15 分钟/);
  assert.match(app.toasts[0], /可以继续，也可以现在收尾记录/);
  app.ZX.assistant.tickTimer();
  assert.equal(app.toasts.length, 1, '同一任务不应重复提示');
  assert.equal(app.note.children.find((c) => c.className === 'sc-over').textContent, '已超 15 分');
});

test('tickTimer：未超预估保持 MM:SS 口径，est=0 不进入超时分支', () => {
  const app = loadAssistant({});
  app.ZX.state = {
    running: 't1',
    timerStart: app.clock.ms - 60 * 60000,
    pausedAt: null,
    pausedTotal: 0,
    tasks: [{ id: 't1', est: 0 }]
  };
  app.ZX.assistant.tickTimer();
  assert.equal(app.timerEl.textContent, '60:00');
  assert.equal(app.toasts.length, 0);
  assert.equal(app.note.children.some((c) => c.className === 'sc-over'), false);
});

test('tickTimer：连续 90 分钟轻提示休息，每次计时只提示一次', () => {
  const app = loadAssistant({});
  app.ZX.state = {
    running: 't1',
    timerStart: app.clock.ms - 90 * 60000,
    pausedAt: null,
    pausedTotal: 0,
    tasks: [{ id: 't1', est: 0 }]
  };
  app.ZX.assistant.tickTimer();
  assert.equal(app.toasts.length, 1);
  assert.match(app.toasts[0], /连续 90 分钟/);
  assert.match(app.toasts[0], /这里不会丢/);
  app.ZX.assistant.tickTimer();
  assert.equal(app.toasts.length, 1, '休息提示不应重复');
});
