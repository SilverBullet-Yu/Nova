'use strict';
/* 视觉偏好（zx.ui_prefs）VM 单测：真实 util.js + 最小 document/localStorage 桩。
   回归 A-01：布尔白名单（PREF_KEYS）内键互不覆盖，保存其他偏好不得抹掉已有 false 值；
   白名单外键 toggle 必须拒绝。2026-11-28 裁决：3D 舞台开关撤下（五页 DOM-first，
   舞台休眠，偏好层无可见效果），gl3d 回归白名单外键口径。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');

function makeSandbox() {
  const disk = new Map();
  const root = { dataset: {} };
  const ZX = {};
  const localStorage = {
    getItem: (k) => (disk.has(k) ? disk.get(k) : null),
    setItem: (k, v) => disk.set(String(k), String(v)),
    removeItem: (k) => disk.delete(k)
  };
  const sandbox = {
    window: { ZX, localStorage },
    ZX,
    document: { documentElement: root },
    localStorage
  };
  H.installUtil(sandbox);
  return { ZX, root, disk };
}

test('布尔偏好缺省开启：prefs 默认 true，applyPrefs 写三个 data 属性', () => {
  const { ZX, root } = makeSandbox();
  const p = ZX.util.prefs();
  assert.equal(p.grid, true);
  assert.equal(p.glow, true);
  assert.equal(p.motion, true);
  assert.equal(p.font, '');
  ZX.util.applyPrefs();
  assert.equal(root.dataset.grid, 'on');
  assert.equal(root.dataset.glow, 'on');
  assert.equal(root.dataset.motion, 'on');
});

test('togglePref 往返：落盘 zx.ui_prefs 并同步 data-*', () => {
  const { ZX, root, disk } = makeSandbox();
  ZX.util.togglePref('glow');
  assert.equal(ZX.util.prefs().glow, false);
  assert.equal(root.dataset.glow, 'off');
  assert.match(disk.get('zx.ui_prefs'), /"glow":false/);
  ZX.util.togglePref('glow');
  assert.equal(ZX.util.prefs().glow, true);
  assert.equal(root.dataset.glow, 'on');
});

test('A-01 回归：保存其他偏好不得抹掉已有 false 值', () => {
  const { ZX, root } = makeSandbox();
  ZX.util.setPref('grid', false);
  assert.equal(root.dataset.grid, 'off');
  ZX.util.togglePref('glow');   // 改别的偏好（true → false，切换本身生效）
  assert.equal(ZX.util.prefs().glow, false);
  assert.equal(ZX.util.prefs().grid, false, 'grid:false 必须原样保留');
  assert.equal(root.dataset.grid, 'off');
});

test('白名单外键 toggle 拒绝：gl3d 已撤开关（2026-11-28），不得落盘或写属性', () => {
  const { ZX, root, disk } = makeSandbox();
  const before = disk.get('zx.ui_prefs') || null;
  ZX.util.togglePref('gl3d');
  ZX.util.togglePref('font');   // font 走 setPref 单值路径，toggle 必须拒绝
  assert.equal(disk.get('zx.ui_prefs') || null, before);
  assert.equal(root.dataset.gl3d, undefined);
});

test('云模型同意默认关闭，显式开启与关闭持久化到设备级隐私键', () => {
  const { ZX, disk } = makeSandbox();
  assert.equal(ZX.util.privacy().cloudLlm, false);
  assert.equal(ZX.util.setCloudLlm(true).cloudLlm, true);
  assert.equal(JSON.parse(disk.get('zx.privacy')).cloudLlm, true);
  assert.equal(ZX.util.privacy().cloudLlm, true);
  ZX.util.setCloudLlm(false);
  assert.equal(ZX.util.privacy().cloudLlm, false);
});

test('agentTrace：白名单脱敏、保留最近 100 条且 traceCount 可读', () => {
  const { ZX, disk } = makeSandbox();
  ZX.util.agentTrace({ tool: 'plan.read', status: 'completed', prompt: 'secret-prompt', token: 'secret-token', title: 'secret-title' });
  const first = JSON.parse(disk.get('zx.agentTrace'))[0];
  assert.equal(first.tool, 'plan.read');
  assert.equal(first.status, 'completed');
  assert.equal('prompt' in first, false);
  assert.equal('token' in first, false);
  assert.equal('title' in first, false);
  assert.doesNotMatch(JSON.stringify(first), /secret-/);
  for (let i = 0; i < 105; i++) ZX.util.agentTrace({ tool: 'test', status: 'completed', at: i });
  assert.equal(ZX.util.traceCount(), 100);
});
