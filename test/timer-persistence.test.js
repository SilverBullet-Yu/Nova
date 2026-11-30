'use strict';
/* 批次 2 计时跨刷新持久化 + 数据诚信修复
 *
 * zx.timer（设备级瞬态键）：计时四元组每次变更同步写入；启动 restoreTimer
 * 恢复「回到任务」上下文；跨日 / 任务退役 / 数据无效时丢弃并清键；不进 nova-backup。
 * 数据诚信：无计时时的「结束」一律转补录弹层（分钟与完成度由用户填），
 * 不再代记 100% 完成。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');

function makeClock(sandbox, clock) {
  clock = clock || {};
  if (!Number.isFinite(clock.ms)) {
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    clock.ms = noon.getTime();
  }
  class FixedDate extends Date {
    constructor(...args) { args.length ? super(...args) : super(clock.ms); }
  }
  FixedDate.now = () => clock.ms;
  sandbox.Date = FixedDate;
  return clock;
}

function yesterday(clock) {
  const d = new Date(clock.ms);
  d.setDate(d.getDate() - 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}

/* 完整前端核心装配：util + state + ui + exec + assistant，共享 localStorage disk */
function boot(disk, clock) {
  const store = H.storage(disk);
  const chat = { children: [], appendChild() {}, scrollTop: 0, scrollHeight: 0 };
  const sheetCalls = [];
  const document = {
    querySelector: (key) => (key === '#chat' ? chat : null),
    createElement: () => ({ className: '', innerHTML: '', setAttribute() {}, children: [] }),
    addEventListener(type, fn) { if (type === 'click') document.onClick = fn; },
    onClick: null
  };
  const ZX = {
    ui: {
      toast: () => {},
      sheet: (cfg) => { sheetCalls.push(cfg); return { root: { addEventListener() {} }, $: () => null, close() {} }; }
    },
    render: () => {},
    engine: { feasibilityNow: () => null },
    api: { pendingCount: () => 0 }
  };
  const sandbox = {
    window: { ZX, localStorage: store.localStorage, Rhythm: { seed: { seed: { user: {}, goal: {}, feas: {}, tasks: [], buffer: {}, week: [], weekShift: [], notif: {}, weekStats: {}, subjectColors: {} } } } },
    ZX, document, console: { error: () => {} }
  };
  const fixed = makeClock(sandbox, clock);
  H.installUtil(sandbox);
  const load = (file) => vm.runInNewContext(
    fs.readFileSync(require.resolve('../assets/js/' + file), 'utf8'), sandbox);
  for (const file of ['state.js', 'ui.js', 'flows/exec.js', 'assistant.js']) load(file);
  // ui.js 装载会覆写 ZX.ui：装载后再打桩
  ZX.ui.sheet = (cfg) => { sheetCalls.push(cfg); return { root: { addEventListener() {} }, $: () => null, close() {} }; };
  ZX.ui.toast = () => {};
  ZX.flows.exec.commitRecord = () => { throw new Error('不应直接伪造记录'); };
  return { ZX, disk: store.disk, clock: fixed, sheetCalls, document };
}

/* 今日页暂停/继续按钮的真实委托路径（togglePause 不在 exec 导出里） */
function clickSc(app, sc, id) {
  app.document.onClick({ target: { closest: () => ({ dataset: { sc, id }, closest: () => null }) } });
}

function freshState() {
  return [{ id: 't1', subject: '数学', s: '数学', title: '高数极限', est: 60, weight: 0.9, done: false }];
}

test('startTask 同步写入 zx.timer；新沙箱恢复计时且时长连续', () => {
  const first = boot(new Map(), {});
  first.ZX.state.tasks = freshState();
  first.ZX.assistant.startTask('t1');
  assert.equal(first.ZX.state.running, 't1');
  const saved = JSON.parse(first.disk.get('zx.timer'));
  assert.equal(saved.running, 't1');
  assert.equal(saved.timerStart, first.ZX.state.timerStart);
  assert.ok(Number.isFinite(saved.savedAt));

  // 刷新：新沙箱共享 disk 与时钟；前进 75 分钟（任务表同真实应用由 overlay/种子恢复）
  const second = boot(first.disk, { ms: first.clock.ms + 75 * 60000 });
  second.ZX.state.tasks = freshState();
  const info = second.ZX.state.restoreTimer();
  assert.equal(info.restored, true);
  assert.equal(info.taskId, 't1');
  assert.equal(info.minutes, 75);
  assert.equal(second.ZX.state.running, 't1');
  assert.equal(second.ZX.state.timerStart, saved.timerStart);
  assert.equal(second.ZX.assistant.elapsedMs(), 75 * 60000);
  // 恢复不触发 overlay 落盘：overlay 键保持不存在
  assert.equal(second.disk.has('zx.overlay'), false);
});

test('暂停状态随 zx.timer 持久化，恢复后保持暂停', () => {
  const first = boot(new Map(), {});
  first.ZX.state.tasks = freshState();
  first.ZX.assistant.startTask('t1');
  first.clock.ms += 5000;
  clickSc(first, 'pause', 't1');
  const saved = JSON.parse(first.disk.get('zx.timer'));
  assert.equal(saved.pausedAt, first.clock.ms);

  const second = boot(first.disk, { ms: first.clock.ms + 60000 });
  second.ZX.state.tasks = freshState();
  const info = second.ZX.state.restoreTimer();
  assert.equal(info.restored, true);
  assert.equal(info.paused, true);
  assert.equal(second.ZX.state.pausedAt, saved.pausedAt);
  // 暂停中时长冻结：计时 5 秒 + 暂停 1 分钟后仍冻结在 5 秒
  assert.equal(second.ZX.assistant.elapsedMs(), 5000);
});

test('继续计时写入 pausedTotal 并清 pausedAt，恢复后时长连续', () => {
  const first = boot(new Map(), {});
  first.ZX.state.tasks = freshState();
  first.ZX.assistant.startTask('t1');
  first.clock.ms += 5000;
  clickSc(first, 'pause', 't1');
  first.clock.ms += 5000;
  clickSc(first, 'pause', 't1');
  const saved = JSON.parse(first.disk.get('zx.timer'));
  assert.equal(saved.pausedAt, null);
  assert.equal(saved.pausedTotal, 5000);
  assert.equal(first.ZX.assistant.elapsedMs(), 5000);
});

test('跨日计时丢弃并清键，恢复返回 crossday', () => {
  const app = boot(new Map(), {});
  app.ZX.state.tasks = freshState();
  const stale = { running: 't1', timerStart: yesterday(app.clock), pausedAt: null, pausedTotal: 0, savedAt: yesterday(app.clock) };
  app.disk.set('zx.timer', JSON.stringify(stale));
  const info = app.ZX.state.restoreTimer();
  // restoreTimer 对象产自 VM 沙箱闭包，跨 realm 比较逐字段断言
  assert.equal(info.restored, false);
  assert.equal(info.discarded, true);
  assert.equal(info.reason, 'crossday');
  assert.equal(app.disk.has('zx.timer'), false);
  assert.equal(app.ZX.state.running, null);
});

test('任务已退役或计时数据无效时丢弃并清键', () => {
  const app = boot(new Map(), {});
  const tasks = freshState();
  tasks[0].done = true;
  app.ZX.state.tasks = tasks;
  app.disk.set('zx.timer', JSON.stringify({ running: 't1', timerStart: app.clock.ms, pausedAt: null, pausedTotal: 0, savedAt: app.clock.ms }));
  let info = app.ZX.state.restoreTimer();
  assert.equal(info.restored, false);
  assert.equal(info.discarded, true);
  assert.equal(info.reason, 'gone');
  assert.equal(app.disk.has('zx.timer'), false);

  app.disk.set('zx.timer', '{broken');
  info = app.ZX.state.restoreTimer();
  assert.equal(info.restored, false);
  assert.equal(info.reason, 'invalid');

  // 有效任务 + 无效时间戳：数据校验分支
  app.ZX.state.tasks = freshState();
  app.disk.set('zx.timer', JSON.stringify({ running: 't1', timerStart: -5, pausedAt: null, pausedTotal: 0 }));
  info = app.ZX.state.restoreTimer();
  assert.equal(info.restored, false);
  assert.equal(info.reason, 'invalid');
  assert.equal(app.disk.has('zx.timer'), false);
});

test('resetTimer 清空 zx.timer；记录提交等收尾不再残留计时键', () => {
  const app = boot(new Map(), {});
  app.ZX.state.tasks = freshState();
  app.ZX.assistant.startTask('t1');
  assert.ok(app.disk.get('zx.timer'));
  app.ZX.state.resetTimer();
  assert.equal(app.disk.has('zx.timer'), false);
  assert.equal(app.ZX.state.running, null);
});

test('无计时的「结束」转补录弹层，不代记 100% 完成', () => {
  const app = boot(new Map(), {});
  app.ZX.state.tasks = freshState();
  app.ZX.state.running = null;
  app.ZX.assistant.finishTask('t1');
  assert.equal(app.sheetCalls.length, 1);
  assert.match(app.sheetCalls[0].eyebrow, /补录/);
  // 预选来源任务
  assert.match(app.sheetCalls[0].body, /value="t1" selected/);
  // 不产生任何伪造记录：sessions 空、任务未完成、commitRecord 未被调用（被替换为哨兵）
  assert.equal(app.ZX.state.sessions.length, 0);
  assert.equal(app.ZX.state.tasks[0].done, false);
});

test('「按预估记录」仍是显式 100% 路径，行为不变', () => {
  const app = boot(new Map(), {});
  app.ZX.state.tasks = freshState();
  const rec = [];
  app.ZX.flows.exec.commitRecord = (id, mins, pct) => rec.push([id, mins, pct]);
  app.ZX.assistant.finishTask('t1', true);
  assert.deepEqual(rec, [['t1', 60, 100]]);
  assert.equal(app.sheetCalls.length, 0);
});
