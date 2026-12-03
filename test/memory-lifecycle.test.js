'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');
const M = require('../shared/memory-model.js');

function boot() {
  const listeners = [];
  const toasts = [];
  const controls = Object.create(null);
  const now = new Date(2026, 10, 5, 12, 0, 0).getTime();
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const ZX = {
    state: {
      memory: [],
      goal: { type: '考研' },
      tasks: [{ id: 't1', title: 'secret-title', plannedEst: 60 }],
      sessions: [1, 2, 3].map((day) => ({
        id: 's' + day, taskId: 't1', planVersion: 'plan-memory',
        startAt: new Date(2026, 10, day, 9, 0, 0).getTime(),
        endAt: new Date(2026, 10, day, 10, 30, 0).getTime(),
        minutes: 90, completion: 100, feel: '疲惫'
      })),
      replanHistory: [],
      attrCounts: { '计划过载': 2 },
      currentPlanVersion: () => 'plan-memory',
      transact(fn) { fn(); return true; }
    },
    ui: {
      toast: (message) => toasts.push(message),
      sheet: () => ({
        $: (selector) => {
          if (!controls[selector]) controls[selector] = { value: '', addEventListener(type, fn) { this.click = fn; } };
          return controls[selector];
        },
        close() {}
      })
    },
    render() {}
  };
  const document = { addEventListener(type, fn) { listeners.push([type, fn]); } };
  const sandbox = { window: { ZX, Rhythm: { memoryModel: M } }, document, localStorage: new Map(), Date: FixedDate };
  H.installUtil(sandbox);
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/flows/memory.js'), 'utf8'), sandbox);
  return { ZX, listeners, toasts, controls, now };
}

test('memory flow：主动分析才生成候选，采纳前不进入建议上下文', () => {
  const app = boot();
  assert.equal(app.ZX.state.memory.length, 0);
  app.ZX.flows.memory.analyze();
  assert.equal(app.ZX.state.memory.length, 3);
  assert.ok(app.ZX.state.memory.every((memory) => memory.status === 'candidate'));
  assert.deepEqual(app.ZX.flows.memory.forPrompt(), []);
  assert.ok(app.toasts.some((message) => /采纳前/.test(message)));
});

test('memory flow：采纳、拒绝、纠正、删除与过期停用', () => {
  const app = boot();
  app.ZX.flows.memory.analyze();
  const first = app.ZX.state.memory[0];
  const second = app.ZX.state.memory[1];
  app.ZX.flows.memory.accept(first.id);
  assert.equal(app.ZX.flows.memory.forPrompt().length, 1);
  app.ZX.flows.memory.reject(second.id);
  assert.equal(app.ZX.flows.memory.forPrompt().length, 1);

  app.ZX.flows.memory.edit(first.id);
  app.controls['#memoryContent'] = { value: '用户纠正后的记忆' };
  app.controls['#memoryGoalType'] = { value: 'global' };
  app.controls['[data-memory-edit-save]'].click();
  assert.equal(app.ZX.state.memory.find((memory) => memory.id === first.id).content, '用户纠正后的记忆');
  assert.equal(app.ZX.state.memory.find((memory) => memory.id === first.id).sourceType, 'user-confirmed');

  app.ZX.state.memory.find((memory) => memory.id === first.id).expiresAt = app.now - 1;
  assert.deepEqual(app.ZX.flows.memory.forPrompt(), []);
  app.ZX.flows.memory.remove(first.id);
  assert.equal(app.ZX.state.memory.some((memory) => memory.id === first.id), false);
});

test('采纳记忆从采纳时间重置 90 天 TTL', () => {
  const app = boot();
  app.ZX.flows.memory.analyze();
  const first = app.ZX.state.memory[0];
  first.expiresAt = app.now + 1000;
  app.ZX.flows.memory.accept(first.id);
  assert.ok(app.ZX.state.memory[0].expiresAt >= app.now + 89 * 86400000);
});

test('conflict 记忆：界面显示冲突且不提供直接采纳', () => {
  const app = boot();
  app.ZX.flows.memory.analyze();
  app.ZX.state.memory.forEach((memory, index) => { memory.status = index === 0 ? 'conflict' : 'rejected'; });
  const html = app.ZX.flows.memory.sectionHtml();
  assert.match(html, /冲突/);
  assert.doesNotMatch(html, /data-memory-act="accept"/);
});

test('冲突替换：显式用新证据替换旧记忆后才恢复建议上下文', () => {
  const app = boot();
  app.ZX.flows.memory.analyze();
  const high = app.ZX.state.memory.find((memory) => memory.category === 'estimate-bias');
  high.status = 'accepted';
  high.sourceType = 'user-confirmed';
  high.confirmedAt = app.now;
  app.ZX.state.sessions.forEach((session) => { session.minutes = 30; });
  const conflict = M.generate({
    goalType: '考研', tasks: app.ZX.state.tasks, sessions: app.ZX.state.sessions
  }, [high], app.now).find((memory) => memory.status === 'conflict');
  app.ZX.state.memory = [high, conflict];
  app.ZX.flows.memory.replace(conflict.id);
  assert.equal(app.ZX.state.memory.length, 1);
  assert.equal(app.ZX.state.memory[0].id, conflict.id);
  assert.equal(app.ZX.state.memory[0].status, 'accepted');
  assert.equal(app.ZX.flows.memory.forPrompt().length, 1);
});

test('契约：index.html 在 state 前加载记忆模型，在 main 前加载管理流程', () => {
  const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const model = html.indexOf('shared/memory-model.js');
  const state = html.indexOf('assets/js/state.js');
  const flow = html.indexOf('assets/js/flows/memory.js');
  const main = html.indexOf('assets/js/main.js');
  assert.ok(model > 0 && model < state);
  assert.ok(flow > state && flow < main);
});

test('memory section：展示证据、状态与候选操作，不泄露任务标题', () => {
  const app = boot();
  app.ZX.flows.memory.analyze();
  const html = app.ZX.flows.memory.sectionHtml();
  assert.match(html, /记忆与候选/);
  assert.match(html, /分析近期执行记录/);
  assert.match(html, /data-memory-act="accept"/);
  assert.match(html, /data-memory-act="reject"/);
  assert.match(html, /证据/);
  assert.doesNotMatch(html, /secret-title/);
});

test('calibration section：展示计划版本与只读边界，不修改业务状态', () => {
  const app = boot();
  app.ZX.state.replanHistory = [1, 2, 3].map((day) => ({
    at: app.now - day * 86400000,
    undone: day < 3,
    planVersionAfterUndo: day < 3 ? 'plan-undo-' + day : null
  }));
  const before = JSON.stringify({
    tasks: app.ZX.state.tasks,
    sessions: app.ZX.state.sessions,
    replanHistory: app.ZX.state.replanHistory,
    memory: app.ZX.state.memory
  });
  const html = app.ZX.flows.memory.calibrationSectionHtml();
  assert.match(html, /执行校准/);
  assert.match(html, /data-calibration-type="estimate-high"/);
  assert.match(html, /data-calibration-type="replan-friction"/);
  assert.match(html, /只读建议/);
  assert.match(html, /不自动修改/);
  assert.match(html, /计划版本/);
  assert.doesNotMatch(html, /secret-title/);
  assert.equal(JSON.stringify({
    tasks: app.ZX.state.tasks,
    sessions: app.ZX.state.sessions,
    replanHistory: app.ZX.state.replanHistory,
    memory: app.ZX.state.memory
  }), before);
});
