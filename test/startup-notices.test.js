'use strict';
/* 批次 3：通知策略名实修复 + 「现在 / 下一个」单一锚点
 *
 * startupNotices（assistant.js）：打开应用时快照检查，会话内至多提示一条
 * （时段 > 每日 > 周报），22:00–08:00 静默；开关可关。
 * rescue banner（flows/rescue.js）：notif.rescue 显式为 false 时隐藏中断横幅。
 * currentSlotTask + home-summary nowNext：对话页单一锚点，开始不离开本页。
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

function atHour(hour, minute, weekdayShift) {
  const d = new Date();
  if (weekdayShift) d.setDate(d.getDate() + weekdayShift);
  d.setHours(hour, minute, 0, 0);
  return d.getTime();
}

function nextWeekday(targetDow) {
  const d = new Date();
  const shift = (targetDow - d.getDay() + 7) % 7;
  return shift;
}

function boot(disk, clock) {
  const store = H.storage(disk);
  const chat = { children: [], appendChild(el) { chat.children.push(el); messages.push(el.innerHTML); }, removeChild() { chat.children.shift(); }, scrollTop: 0, scrollHeight: 0 };
  const messages = [];
  const document = {
    querySelector: (key) => (key === '#chat' ? chat : null),
    createElement: () => ({ className: '', innerHTML: '', setAttribute() {}, children: [] }),
    addEventListener() {}
  };
  const ZX = {
    ui: { toast: () => {} },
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
  for (const file of ['state.js', 'ui.js', 'flows/exec.js', 'flows/rescue.js', 'assistant.js', 'home-summary.js']) load(file);
  ZX.ui.toast = () => {};
  return { ZX, disk: store.disk, clock: fixed, messages };
}

function withTask(app, patch) {
  const t = { id: 't1', subject: '数学', s: '数学', title: '高数极限', est: 60, weight: 0.9, done: false, time: '09:00–10:00' };
  Object.assign(t, patch || {});
  app.ZX.state.tasks = [t];
  return t;
}

test('startupNotices：时段提醒命中当前时段任务，开关关闭则不提示', () => {
  const app = boot(new Map(), { ms: atHour(9, 30) });
  withTask(app);
  app.ZX.assistant.startupNotices();
  assert.equal(app.messages.length, 1);
  assert.match(app.messages[0], /时段现在开始/);
  assert.match(app.messages[0], /高数极限/);

  const quiet = boot(new Map(), { ms: atHour(9, 30) });
  withTask(quiet);
  quiet.ZX.state.notif = { daily: true, weekly: true, alert: false, rescue: true };
  quiet.ZX.assistant.startupNotices();
  assert.equal(quiet.messages.length, 0);
});

test('startupNotices：19:00 后无记录提示每日；已有记录或计时中不提示', () => {
  const app = boot(new Map(), { ms: atHour(19, 30) });
  withTask(app, { time: '' });
  app.ZX.assistant.startupNotices();
  assert.equal(app.messages.length, 1);
  assert.match(app.messages[0], /今天还没有执行记录/);

  const done = boot(new Map(), { ms: atHour(19, 30) });
  withTask(done, { time: '' });
  done.ZX.state.sessions = [{ id: 's1', taskId: 't1', minutes: 20, startAt: atHour(10, 0) }];
  done.ZX.assistant.startupNotices();
  assert.equal(done.messages.length, 0);

  const running = boot(new Map(), { ms: atHour(19, 30) });
  withTask(running, { time: '' });
  running.ZX.state.running = 't1';
  running.ZX.state.timerStart = running.clock.ms;
  running.ZX.assistant.startupNotices();
  assert.equal(running.messages.length, 0);
});

test('startupNotices：周日 20:00 后提示周报入口，其余时间不提示', () => {
  const sunday = nextWeekday(0);
  const app = boot(new Map(), { ms: atHour(20, 30, sunday) });
  withTask(app, { time: '' });
  app.ZX.state.sessions = [{ id: 's1', taskId: 't1', minutes: 20, startAt: atHour(10, 0, sunday) }];
  app.ZX.assistant.startupNotices();
  assert.equal(app.messages.length, 1);
  assert.match(app.messages[0], /本周复盘/);

  const saturday = nextWeekday(6);
  const notSunday = boot(new Map(), { ms: atHour(20, 30, saturday) });
  withTask(notSunday, { time: '' });
  notSunday.ZX.state.sessions = [{ id: 's1', taskId: 't1', minutes: 20, startAt: atHour(10, 0, saturday) }];
  notSunday.ZX.assistant.startupNotices();
  assert.equal(notSunday.messages.length, 0);
});

test('startupNotices：夜间静默 22:00–08:00 不提示', () => {
  for (const [h, m] of [[23, 30], [7, 30]]) {
    const app = boot(new Map(), { ms: atHour(h, m) });
    withTask(app);
    app.ZX.assistant.startupNotices();
    assert.equal(app.messages.length, 0, h + ':' + m + ' 应静默');
  }
});

test('startupNotices：多条件同时满足至多提示一条，时段优先', () => {
  const sunday = nextWeekday(0);
  const app = boot(new Map(), { ms: atHour(20, 30, sunday) });
  withTask(app); // 09:00–10:00 时段在 20:30 已过——时段不命中，落到每日/周报
  app.ZX.assistant.startupNotices();
  assert.equal(app.messages.length, 1);

  const slotFirst = boot(new Map(), { ms: atHour(9, 30, sunday) });
  withTask(slotFirst);
  slotFirst.ZX.assistant.startupNotices();
  assert.equal(slotFirst.messages.length, 1);
  assert.match(slotFirst.messages[0], /时段现在开始/, '时段提醒应优先于每日/周报');
});

test('currentSlotTask：时段内命中、段外为空、计时中任务排除', () => {
  const app = boot(new Map(), { ms: atHour(9, 30) });
  withTask(app);
  assert.equal(app.ZX.assistant.currentSlotTask().id, 't1');

  app.clock.ms = atHour(11, 0);
  assert.equal(app.ZX.assistant.currentSlotTask(), null);

  app.clock.ms = atHour(9, 30);
  app.ZX.state.running = 't1';
  app.ZX.state.timerStart = app.clock.ms;
  assert.equal(app.ZX.assistant.currentSlotTask(), null);
});

test('rescue banner：notif.rescue 显式为 false 时隐藏中断横幅', () => {
  const app = boot(new Map(), {});
  app.ZX.state.interrupted = true;
  app.ZX.state.consecutiveZeroDays = 3;
  app.ZX.state.notif = { daily: true, weekly: true, alert: true, rescue: true };
  assert.match(app.ZX.flows.rescue.banner(), /sb-banner/);

  app.ZX.state.notif.rescue = false;
  assert.equal(app.ZX.flows.rescue.banner(), '');
});

test('home-summary nowNext：计时中锚点 / 下一个开始按钮 / 无 assistant 桩时跳过', () => {
  const app = boot(new Map(), {});
  withTask(app, { id: 't1' });
  app.ZX.state.tasks.push({ id: 't2', subject: '英语', s: '英语', title: '阅读精读', est: 45, weight: 0.8, done: false, time: '' });

  // 计时中：显示正在计时
  app.ZX.state.running = 't1';
  app.ZX.state.timerStart = app.clock.ms;
  let html = app.ZX.homeSummary.render();
  assert.match(html, /正在计时/);
  assert.match(html, /高数极限/);

  // 空闲：下一个 + 开始按钮（委托到 startTask，不离开对话页）
  app.ZX.state.running = null;
  html = app.ZX.homeSummary.render();
  assert.match(html, /下一个/);
  assert.match(html, /data-act="start" data-id="t1"/);

  // 最小桩（无 state/assistant）：不影响统计区块
  const stub = { ZX: { util: { esc: s => String(s) }, flows: { exec: { activeTasks: () => [{ id: 'x', title: 'Y' }], metrics: () => null } } } };
  stub.window = stub;
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/home-summary.js'), 'utf8'), stub);
  assert.match(stub.ZX.homeSummary.render(), /Y/);
  assert.doesNotMatch(stub.ZX.homeSummary.render(), /下一个/);
});
