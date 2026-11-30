'use strict';
/* 诺瓦 Nova · 显式画像基础治理（PRD P0，验收 A4）
 * 契约：docs/PRD-NOVA-AGENT-EVOLUTION.md §7「显式画像基础治理」
 * 断言：me 页画像与来源区只含用户明确提供/确认的项；来源逐项可见；
 * clarify 与 user 来源的目标都有删除路径；removed 目标不再可编辑删除。
 * 运行：npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');
const { seed } = require('../shared/data/seed');

function setup() {
  const store = H.storage(new Map());
  const errors = [], frames = [];
  const elements = {};
  for (const key of ['#view', '#chat']) {
    elements[key] = { dataset: {}, textContent: '', innerHTML: '', addEventListener() {} };
  }
  const document = {
    readyState: 'loading', documentElement: { dataset: {} }, addEventListener() {},
    querySelector: key => elements[key] || null
  };
  const ZX = {
    engine: { feasibilityNow: () => ({ R: 1, verdict: '合理' }) },
    api: { pendingCount: () => 0 },
    assistant: { tickTimer() {} }
  };
  const sandbox = {
    window: { ZX, Rhythm: { seed: { seed: JSON.parse(JSON.stringify(seed)) }, memoryModel: require('../shared/memory-model.js') },
      localStorage: store.localStorage, console: { error: (...args) => errors.push(args) } },
    document, console: { error: (...args) => errors.push(args) },
    requestAnimationFrame: fn => frames.push(fn)
  };
  H.installUtil(sandbox);
  function load(file) {
    vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/' + file), 'utf8'), sandbox);
  }
  for (const file of ['state.js', 'ui.js', 'flows/settings.js', 'flows/exec.js',
    'flows/planedit.js', 'flows/rescue.js', 'flows/memory.js', 'views/me.js']) load(file);
  ZX.ui.confirm = async () => true;
  ZX.ui.toast = () => {};
  return { ZX, errors };
}

test('me 页渲染「画像与来源」治理区：user 来源目标 + 来源逐项可见', () => {
  const app = setup();
  app.ZX.state.goal = { name: '2027 考研 · 计算机', deadline: '2027-06-01', weeks: 24, source: 'user' };
  app.ZX.state.feas.weeklyH = 32;
  const html = app.ZX.views.me();
  assert.match(html, /画像与来源/, '治理区标题必须渲染');
  assert.match(html, /记忆与候选/);
  assert.match(html, /data-memory-act="analyze"/);
  assert.match(html, /2027 考研 · 计算机/);
  assert.match(html, /用户设置/, 'user 来源必须标注');
  assert.match(html, /阶段目标/);
  assert.match(html, /每周可用时段/);
  assert.match(html, /时区/);
  assert.match(html, /data-act="edit-goal"/);
  assert.match(html, /data-act="edit-availability"/);
  assert.match(html, /data-act="llm-consent"/, '数据与隐私必须提供云模型同意开关');
  assert.match(html, /aria-checked="false"/, '云模型同意默认关闭');
  assert.match(html, /流程追踪/);
  assert.match(html, /32 h/, '周可用必须取当前 feas，不得回落到种子 user.weeklyH');
  assert.match(html, /不会把统计推断写入画像/, '治理边界声明必须可见');
});

test('clarify 来源目标：标注「澄清确认」且拥有删除路径（A4 修复）', () => {
  const app = setup();
  app.ZX.state.goal = { name: '澄清出来的目标', deadline: '2027-03-01', weeks: 10, source: 'clarify' };
  const html = app.ZX.views.me();
  assert.match(html, /澄清确认/);
  assert.match(html, /data-act="remove-goal"/, 'clarify 来源目标必须有删除按钮');
});

test('clarify 与 legacy 目标：删除动作真实生效并保留计划记录', async () => {
  for (const source of ['clarify', undefined]) {
    const app = setup();
    app.ZX.render = () => {};
    app.ZX.state.goal = {
      name: source === 'clarify' ? '澄清目标' : '旧版目标',
      deadline: '2027-03-01', weeks: 10, source
    };
    const tasksBefore = JSON.stringify(app.ZX.state.tasks);
    const result = await app.ZX.flows.settings.confirmRemoveGoal();
    assert.equal(result, true, '删除动作必须完成，不能静默拒绝');
    assert.equal(app.ZX.state.goal.source, 'removed');
    assert.equal(JSON.stringify(app.ZX.state.tasks), tasksBefore, '删除目标不得改写既有计划');
  }
});

test('removed 目标：显示「未设置」+ 已删除来源，且不再提供删除按钮', () => {
  const app = setup();
  app.ZX.state.goal = { name: '未设置阶段目标', deadline: '', weeks: 0, source: 'removed' };
  const html = app.ZX.views.me();
  assert.match(html, /已删除 · 7 天内可恢复/);
  assert.doesNotMatch(html, /data-act="remove-goal"/, 'removed 目标不得再次提供删除按钮');
  assert.match(html, /未设置/);
});

test('时区行来自 placementModel；旧数据无 source 标注为「未标注」且仍有删除路径', () => {
  const app = setup();
  app.ZX.state.placementModel = { timezone: 'Asia/Shanghai' };
  app.ZX.state.goal = { name: '旧版本遗留目标', deadline: '2026-12-31', weeks: 4 };
  const html = app.ZX.views.me();
  assert.match(html, /Asia\/Shanghai/);
  assert.match(html, /系统采集/);
  assert.match(html, /未标注/);
  assert.match(html, /data-act="remove-goal"/, '旧数据目标同样必须有删除路径');
});

function sheetHarness(app) {
  const controls = Object.create(null);
  const input = (selector, value) => {
    controls[selector] = { value };
    return controls[selector];
  };
  const button = selector => {
    controls[selector] = {
      addEventListener(type, fn) { if (type === 'click') this.click = fn; }
    };
    return controls[selector];
  };
  app.ZX.render = () => {};
  app.ZX.ui.sheet = () => ({ $: selector => controls[selector], close() {} });
  return { input, button, controls };
}

test('画像字段级编辑：目标参数独立保存，非法日期不写入', () => {
  const app = setup();
  const h = sheetHarness(app);
  h.input('#profileGoalName', '2027 考研 · 新目标');
  h.input('#profileGoalDeadline', '2027-06-01');
  h.input('#profileGoalWeekly', '28');
  h.button('[data-profile-goal-cancel]');
  h.button('[data-profile-goal-save]');
  app.ZX.flows.settings.editGoal();
  h.controls['[data-profile-goal-save]'].click();
  assert.equal(app.ZX.state.goal.name, '2027 考研 · 新目标');
  assert.equal(app.ZX.state.goal.source, 'user');
  assert.equal(app.ZX.state.feas.weeklyH, 28);
  assert.ok(app.ZX.state.goal.weeks >= 1);

  h.controls['#profileGoalDeadline'].value = '2020-01-01';
  app.ZX.flows.settings.editGoal();
  h.controls['[data-profile-goal-save]'].click();
  assert.equal(app.ZX.state.goal.name, '2027 考研 · 新目标', '非法编辑不得覆盖已保存目标');
});

test('画像字段级编辑：时区独立校验与保存，非法 IANA 名称拒绝', () => {
  const app = setup();
  const h = sheetHarness(app);
  app.ZX.state.placementModel = { timezone: 'Asia/Shanghai' };
  app.ZX.state.syncPlacementProjection = null;
  h.input('#profileTimezone', 'Asia/Tokyo');
  h.button('[data-profile-timezone-cancel]');
  h.button('[data-profile-timezone-save]');
  app.ZX.flows.settings.editTimezone();
  h.controls['[data-profile-timezone-save]'].click();
  assert.equal(app.ZX.state.placementModel.timezone, 'Asia/Tokyo');

  h.controls['#profileTimezone'].value = 'Not/A_Timezone';
  app.ZX.flows.settings.editTimezone();
  h.controls['[data-profile-timezone-save]'].click();
  assert.equal(app.ZX.state.placementModel.timezone, 'Asia/Tokyo');
});

test('云模型同意：取消不开启，确认后开启，关闭无需二次确认', async () => {
  const app = setup();
  app.ZX.render = () => {};
  app.ZX.ui.confirm = async () => false;
  await app.ZX.flows.settings.toggleCloudLlm();
  assert.equal(app.ZX.util.privacy().cloudLlm, false);
  app.ZX.ui.confirm = async () => true;
  await app.ZX.flows.settings.toggleCloudLlm();
  assert.equal(app.ZX.util.privacy().cloudLlm, true);
  await app.ZX.flows.settings.toggleCloudLlm();
  assert.equal(app.ZX.util.privacy().cloudLlm, false);
});
