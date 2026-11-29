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
    window: { ZX, Rhythm: { seed: { seed: JSON.parse(JSON.stringify(seed)) } },
      localStorage: store.localStorage, console: { error: (...args) => errors.push(args) } },
    document, console: { error: (...args) => errors.push(args) },
    requestAnimationFrame: fn => frames.push(fn)
  };
  H.installUtil(sandbox);
  function load(file) {
    vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/' + file), 'utf8'), sandbox);
  }
  for (const file of ['state.js', 'ui.js', 'flows/settings.js', 'flows/exec.js',
    'flows/planedit.js', 'flows/rescue.js', 'views/me.js']) load(file);
  ZX.ui.confirm = async () => true;
  ZX.ui.toast = () => {};
  return { ZX, errors };
}

test('me 页渲染「画像与来源」治理区：user 来源目标 + 来源逐项可见', () => {
  const app = setup();
  app.ZX.state.goal = { name: '2027 考研 · 计算机', deadline: '2027-06-01', weeks: 24, source: 'user' };
  const html = app.ZX.views.me();
  assert.match(html, /画像与来源/, '治理区标题必须渲染');
  assert.match(html, /2027 考研 · 计算机/);
  assert.match(html, /用户设置/, 'user 来源必须标注');
  assert.match(html, /阶段目标/);
  assert.match(html, /每周可用时段/);
  assert.match(html, /时区/);
  assert.match(html, /不会把统计推断写入画像/, '治理边界声明必须可见');
});

test('clarify 来源目标：标注「澄清确认」且拥有删除路径（A4 修复）', () => {
  const app = setup();
  app.ZX.state.goal = { name: '澄清出来的目标', deadline: '2027-03-01', weeks: 10, source: 'clarify' };
  const html = app.ZX.views.me();
  assert.match(html, /澄清确认/);
  assert.match(html, /data-act="remove-goal"/, 'clarify 来源目标必须有删除按钮');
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
