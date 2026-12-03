'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const M = require('../shared/memory-model.js');

function fixture() {
  const now = new Date(2026, 10, 5, 12, 0, 0).getTime();
  const tasks = [{ id: 't1', title: 'secret-title', plannedEst: 60 }];
  const sessions = [1, 2, 3].map((day) => ({
    id: 's' + day,
    taskId: 't1',
    startAt: new Date(2026, 10, day, 9, 0, 0).getTime(),
    endAt: new Date(2026, 10, day, 10, 30, 0).getTime(),
    minutes: 90,
    completion: 100,
    feel: '疲惫'
  }));
  return { now, tasks, sessions };
}

test('generate：近 30 天非补录记录生成候选，证据不含任务标题', () => {
  const f = fixture();
  const out = M.generate(f, [], f.now);
  assert.equal(out.length, 3);
  assert.deepEqual(out.map((item) => item.category).sort(), ['estimate-bias', 'interruption-pattern', 'preferred-slot']);
  for (const item of out) {
    assert.equal(item.status, 'candidate');
    assert.equal(item.sourceType, 'execution-records');
    assert.equal(item.evidence.count, 3);
    assert.equal(item.evidence.windowDays, 30);
    assert.ok(item.evidence.sessionIds.every((id) => /^s[123]$/.test(id)));
    assert.match(item.content, /样本|记录|近期/);
  }
  assert.doesNotMatch(JSON.stringify(out), /secret-title/);
});

test('generate：补录、窗外与不足三条记录不生成候选', () => {
  const f = fixture();
  f.sessions[0].isBackfill = true;
  f.sessions[1].endAt = f.now - 31 * 86400000;
  assert.deepEqual(M.generate(f, [], f.now), []);
});

test('active/forPrompt：候选与过期记忆不进入建议，已采纳且未过期才进入', () => {
  const f = fixture();
  const [candidate] = M.generate(f, [], f.now);
  const pending = Object.assign({}, candidate, { id: 'mem_pending', fingerprint: 'pending' });
  const accepted = Object.assign({}, candidate, { status: 'accepted', sourceType: 'user-confirmed', confirmedAt: f.now, goalType: 'global' });
  const expired = Object.assign({}, accepted, { id: 'mem_expired', fingerprint: 'expired', expiresAt: f.now - 1 });
  assert.deepEqual(M.forPrompt([pending, accepted, expired], f.now), [
    { id: accepted.id, category: accepted.category, content: accepted.content }
  ]);
});

test('generate：同一证据模式使用稳定 ID，不随分析时间变化', () => {
  const f = fixture();
  const first = M.generate(f, [], f.now).find((item) => item.category === 'estimate-bias');
  const second = M.generate(f, [], f.now + 1000).find((item) => item.category === 'estimate-bias');
  assert.equal(first.fingerprint, second.fingerprint);
  assert.equal(first.id, second.id);
});

test('generate：过期 candidate 不得压制同一模式重新生成', () => {
  const f = fixture();
  const [candidate] = M.generate(f, [], f.now);
  const expired = Object.assign({}, candidate, { expiresAt: f.now - 1 });
  const regenerated = M.generate(f, [expired], f.now + 1000);
  assert.ok(regenerated.some((item) => item.fingerprint === candidate.fingerprint));
});

test('generate：部分完成按完成度折算估时证据', () => {
  const f = fixture();
  f.sessions.forEach((session) => {
    session.minutes = 10;
    session.completion = 50;
  });
  const candidate = M.generate(f, [], f.now).find((item) => item.category === 'estimate-bias');
  assert.ok(candidate);
  assert.ok(Math.abs(candidate.evidence.metric.averageRatio - 1 / 3) < 1e-9);
  assert.match(candidate.content, /低约 67%/);
});

test('generate：相反估时证据标记为 conflict，不静默生成普通候选', () => {
  const f = fixture();
  const high = M.generate(f, [], f.now).find((item) => item.category === 'estimate-bias');
  const acceptedHigh = Object.assign({}, high, {
    status: 'accepted', sourceType: 'user-confirmed', confirmedAt: f.now,
    expiresAt: f.now + 90 * 86400000
  });
  f.sessions.forEach((session) => { session.minutes = 30; });
  const low = M.generate(f, [acceptedHigh], f.now + 1000)
    .find((item) => item.category === 'estimate-bias');
  assert.ok(low);
  assert.equal(low.status, 'conflict');
});

test('forPrompt：按当前目标过滤记忆，且最多返回 3 条', () => {
  const f = fixture();
  const [candidate] = M.generate(f, [], f.now);
  const accepted = (id, goalType) => Object.assign({}, candidate, {
    id, goalType, status: 'accepted', sourceType: 'user-confirmed',
    confirmedAt: f.now, expiresAt: f.now + 90 * 86400000
  });
  const relevant = [accepted('mem_kaoyan_1', '考研'), accepted('mem_kaoyan_2', '考研'), accepted('mem_kaoyan_3', '考研'), accepted('mem_kaoyan_4', '考研')];
  const unrelated = accepted('mem_gongwai', '考公');
  const out = M.forPrompt([unrelated, ...relevant], f.now, { goalType: '考研' });
  assert.deepEqual(out.map((item) => item.id), ['mem_kaoyan_1', 'mem_kaoyan_2', 'mem_kaoyan_3']);
});

test('normalize：拒绝非法状态、重复 ID 与无证据候选', () => {
  const f = fixture();
  const [candidate] = M.generate(f, [], f.now);
  assert.throws(() => M.normalize([Object.assign({}, candidate, { status: 'fact' })]), /状态/);
  assert.throws(() => M.normalize([candidate, candidate]), /重复/);
  assert.throws(() => M.normalize([Object.assign({}, candidate, { evidence: {} })]), /证据/);
  assert.throws(() => M.normalize([Object.assign({}, candidate, { content: 'bad\ncontent' })]), /控制字符/);
  const normalized = M.normalize([Object.assign({}, candidate, { evidence: Object.assign({}, candidate.evidence, { metric: { slot: '08–12', token: 'secret', averageRatio: 1.5 } }) })]);
  assert.deepEqual(normalized[0].evidence.metric, { slot: '08–12', averageRatio: 1.5 });
});

test('UMD 导出挂载 Rhythm.memoryModel，且模型不隐式读取时钟', () => {
  const sandbox = { self: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../shared/memory-model.js'), 'utf8'), sandbox);
  assert.equal(typeof sandbox.self.Rhythm.memoryModel.generate, 'function');
  assert.equal(sandbox.self.ZX, undefined);
  assert.throws(() => M.active([], undefined), /明确时间/);
  assert.doesNotMatch(fs.readFileSync(require.resolve('../shared/memory-model.js'), 'utf8'), /Date\.now/);
});

test('forPrompt：旧的无类型记忆必须重新确认范围后才进入建议', () => {
  const f = fixture();
  const [candidate] = M.generate(f, [], f.now);
  const accepted = Object.assign({}, candidate, { status: 'accepted', sourceType: 'user-confirmed', confirmedAt: f.now });
  assert.deepEqual(M.forPrompt([accepted], f.now, { goalType: '考研' }), []);
  accepted.goalType = 'global';
  assert.equal(M.forPrompt([accepted], f.now, { goalType: '考研' }).length, 1);
});

test('generate：不同感受模式使用不同稳定 ID', () => {
  const f = fixture();
  f.sessions.forEach((session) => { session.feel = '顺利'; });
  const first = M.generate(f, [], f.now).find((item) => item.category === 'interruption-pattern');
  f.sessions.forEach((session) => { session.feel = '分心'; });
  const second = M.generate(f, [], f.now + 1000).find((item) => item.category === 'interruption-pattern');
  assert.notEqual(first.id, second.id);
});

function calibrationFixture() {
  const now = new Date(2026, 10, 30, 12, 0, 0).getTime();
  const tasks = [{ id: 't1', title: 'secret-title', plannedEst: 60 }];
  const sessions = [1, 2, 3].map((day) => ({
    id: 'cal-s' + day,
    taskId: 't1',
    planVersion: 'plan-calibration',
    startAt: new Date(2026, 10, 30 - day, 9, 0, 0).getTime(),
    endAt: new Date(2026, 10, 30 - day, 10, 30, 0).getTime(),
    minutes: 90,
    completion: 100
  }));
  return { now, tasks, sessions };
}

test('calibrate：估时建议关联计划版本，保留证据且不包含任务标题', () => {
  const f = calibrationFixture();
  const out = M.calibrate({ goalType: '考研', tasks: f.tasks, sessions: f.sessions, replanHistory: [], attrCounts: { '计划过载': 2, '私密类型': 9 } }, f.now);
  const item = out.find((suggestion) => suggestion.type === 'estimate-high');
  assert.ok(item);
  assert.equal(item.evidence.count, 3);
  assert.deepEqual(item.evidence.planVersions, ['plan-calibration']);
  assert.equal(item.metric.medianRatio, 1.5);
  assert.equal(item.metric.suggestedMultiplier, 1.5);
  assert.deepEqual(item.metric.attributionCounts, { '计划过载': 2 });
  assert.match(item.detail, /高约 50%/);
  assert.doesNotMatch(JSON.stringify(out), /secret-title/);
});

test('calibrate：补录、窗外与未来记录不进入校准', () => {
  const f = calibrationFixture();
  f.sessions[0].isBackfill = true;
  f.sessions[1].endAt = f.now - 31 * 86400000;
  f.sessions[2].endAt = f.now + 1000;
  assert.deepEqual(M.calibrate({ tasks: f.tasks, sessions: f.sessions }, f.now), []);
});

test('calibrate：优先使用会话计划工时，部分完成按完成度折算', () => {
  const f = calibrationFixture();
  f.tasks[0].plannedEst = 30;
  f.sessions.forEach((session) => {
    session.plannedEst = 120;
    session.minutes = 60;
    session.completion = 50;
  });
  const out = M.calibrate({ tasks: f.tasks, sessions: f.sessions }, f.now);
  assert.equal(out.some((item) => item.type === 'estimate-high' || item.type === 'estimate-low'), false);
  assert.ok(out.some((item) => item.type === 'completion-risk'));
});

test('calibrate：建议稳定、排序确定且最多三条', () => {
  const f = calibrationFixture();
  f.sessions.forEach((session) => { session.completion = 50; });
  const input = {
    goalType: '考研',
    tasks: f.tasks,
    sessions: f.sessions,
    consecutiveZeroDays: 2,
    replanHistory: [1, 2, 3].map((day) => ({
      at: f.now - day * 86400000,
      undone: day < 3,
      planVersionAfterUndo: day < 3 ? 'plan-undone-' + day : null
    }))
  };
  const first = M.calibrate(input, f.now);
  const second = M.calibrate(input, f.now + 1000);
  assert.deepEqual(first.map((item) => item.type), ['estimate-high', 'completion-risk', 'replan-friction']);
  assert.deepEqual(first.map((item) => item.id), second.map((item) => item.id));
});

test('calibrate：重排撤销建议需要至少三次且撤销率达到 40%', () => {
  const f = calibrationFixture();
  const history = [1, 2, 3].map((day) => ({
    at: f.now - day * 86400000,
    undone: day === 1,
    planVersionAfterUndo: day <= 2 ? 'plan-undone-' + day : null
  }));
  assert.equal(M.calibrate({ tasks: f.tasks, sessions: f.sessions, replanHistory: history.slice(0, 2) }, f.now)
    .some((item) => item.type === 'replan-friction'), false);
  assert.equal(M.calibrate({ tasks: f.tasks, sessions: f.sessions, replanHistory: history }, f.now)
    .some((item) => item.type === 'replan-friction'), false);
  history[2].undone = true;
  const item = M.calibrate({ tasks: f.tasks, sessions: f.sessions, replanHistory: history }, f.now)
    .find((suggestion) => suggestion.type === 'replan-friction');
  assert.ok(item);
  assert.equal(item.metric.replanTotal, 3);
  assert.equal(item.metric.replanUndone, 2);
  assert.deepEqual(item.evidence.planVersions, ['plan-undone-1', 'plan-undone-2']);
});

test('calibrate：UMD 导出且不隐式读取时钟', () => {
  const sandbox = { self: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../shared/memory-model.js'), 'utf8'), sandbox);
  assert.equal(typeof sandbox.self.Rhythm.memoryModel.calibrate, 'function');
  assert.throws(() => M.calibrate({}, undefined), /明确时间/);
  assert.doesNotMatch(fs.readFileSync(require.resolve('../shared/memory-model.js'), 'utf8'), /Date\.now/);
});
