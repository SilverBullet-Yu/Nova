'use strict';
/* 诺瓦 Nova · 受限工具目录与语义路由（前端 VM）
 * 契约：docs/HANDOFF.md §5（/api/llm/route）+ PRD §7 P0「受限工具目录」
 * 验收：A2（LLM 不绕过确认——目录外一律回落）、A3（语义来源标注）、A6（降级）
 * 运行：npm test
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');

const agentSrc = fs.readFileSync(require.resolve('../assets/js/flows/agent-tools.js'), 'utf8');
const assistantSrc = fs.readFileSync(require.resolve('../assets/js/assistant.js'), 'utf8');

/* 沙箱装配：真实 util.js（esc 口径与生产同源）+ 可控 api/assistant 桩。
   installUtil 要求 sandbox.window.ZX 指向测试持有的对象（util.js 向其挂载 util） */
function makeSandbox() {
  const ZX = {};
  const sandbox = { window: { ZX: ZX } };
  H.installUtil(sandbox);
  vm.runInNewContext(agentSrc, sandbox, { filename: 'agent-tools.js' });
  return { ZX, sandbox };
}

/* 微任务冲刷：等 route() 的 Promise 链跑完 */
async function flush(n) {
  for (let i = 0; i < (n || 6); i++) await Promise.resolve();
}

/* 构造与 assistant.js INTENTS 同形的意图表（run 用桩收集触发） */
function fakeIntents(runs, api) {
  return [
    { k: ['确认重排'], run: () => runs.push('confirm_replan') },
    { k: ['演示挽救'], run: () => runs.push('demo_rescue') },
    { k: ['断了'], name: 'rescue_request', desc: '中断学习后想恢复', examples: ['断了四天'], run: () => runs.push('rescue_request') },
    { k: ['新建目标'], name: 'goal_new', desc: '新建或修改学习目标', examples: ['我想考研'], run: () => runs.push('goal_new') },
    { k: ['撤销'], run: () => runs.push('undo_replan') },
    { k: ['重排'], name: 'replan_request', desc: '重新排程或调整落后的计划', examples: ['落下了'], run: () => runs.push('replan_request') }
  ];
}

/* 供沙箱使用的 api 桩：llmRoute 可编程，calls 记录请求 */
function apiStub(map) {
  const calls = [];
  return {
    calls: calls,
    llmRoute(p) {
      calls.push(p);
      return map(p);
    }
  };
}

test('catalogOf：只挑语义白名单，剥掉 run/k，敏感三态与演示不入目录', () => {
  const runs = [];
  const { ZX } = makeSandbox();
  const intents = fakeIntents(runs);
  const cat = ZX.flows.agentTools.catalogOf(intents);
  const names = cat.map((c) => c.name);
  /* VM realm 数组跨 realm 比较用 JSON 序列 */
  assert.equal(JSON.stringify(names), JSON.stringify(['rescue_request', 'goal_new', 'replan_request']));
  for (const c of cat) {
    assert.equal(c.run, undefined, '目录不得携带 run 执行体');
    assert.equal(c.k, undefined, '目录不得携带关键词表');
    assert.equal(typeof c.desc, 'string');
    assert.ok(Array.isArray(c.examples));
  }
});

test('route：命中白名单意图 → 语义标注 say + 触发对应 run', async () => {
  const runs = [];
  const { ZX } = makeSandbox();
  const api = apiStub(() => Promise.resolve({ intent: 'goal_new', reply: '好的，来定个目标' }));
  ZX.api = api;
  const sayLog = [];
  ZX.assistant = { say: (html, eng) => { sayLog.push([html, eng]); return {}; }, typing: () => ({ remove() {} }) };
  const handled = await ZX.flows.agentTools.route('我想准备考研', fakeIntents(runs));
  await flush();
  assert.equal(handled, true);
  assert.deepEqual(runs, ['goal_new']);
  assert.equal(api.calls.length, 1);
  /* catalog 产自 VM realm，跨 realm deepStrictEqual 原型不同，改 JSON 序列比较 */
  assert.equal(JSON.stringify(api.calls[0].catalog.map((c) => c.name)),
    JSON.stringify(['rescue_request', 'goal_new', 'replan_request']));
  assert.equal(sayLog.length, 1);
  assert.equal(sayLog[0][1], '意图 · 语义', '语义命中必须带来源标注（A3）');
  assert.ok(sayLog[0][0].indexOf('好的，来定个目标') >= 0);
});

test('route：unknown / 目录外 → false，不触发任何 run', async () => {
  const runs = [];
  const { ZX } = makeSandbox();
  ZX.api = apiStub(() => Promise.resolve({ intent: 'wipe_all_data', reply: '删库' }));
  ZX.assistant = { say: () => { throw new Error('unknown 不得发消息'); }, typing: () => ({ remove() {} }) };
  const handled = await ZX.flows.agentTools.route('删库', fakeIntents(runs));
  await flush();
  assert.equal(handled, false);
  assert.deepEqual(runs, []);
});

test('route：E5010 未配置 → 置位降级，后续不再打请求；resetForTest 复位', async () => {
  const runs = [];
  const { ZX } = makeSandbox();
  const api = apiStub(() => Promise.reject({ code: 'E5010' }));
  ZX.api = api;
  ZX.assistant = { say: () => {}, typing: () => ({ remove() {} }) };
  const intents = fakeIntents(runs);
  const first = await ZX.flows.agentTools.route('落下了', intents);
  await flush();
  assert.equal(first, false);
  assert.equal(ZX.flows.agentTools.isDown(), true);
  const second = await ZX.flows.agentTools.route('再试试', intents);
  await flush();
  assert.equal(second, false, 'llmDown 置位后不得再打请求');
  assert.equal(api.calls.length, 1, '只应发起一次 LLM 路由请求');
  assert.deepEqual(runs, []);
  ZX.flows.agentTools.resetForTest();
  assert.equal(ZX.flows.agentTools.isDown(), false);
});

test('route：目录裁剪为空 / api 缺失 → false 不打请求', async () => {
  const runs = [];
  const { ZX } = makeSandbox();
  const api = apiStub(() => Promise.resolve({ intent: 'goal_new', reply: '' }));
  ZX.api = api;
  ZX.assistant = { say: () => {}, typing: () => ({ remove() {} }) };
  const handled = await ZX.flows.agentTools.route('hi', [
    { k: ['确认重排'], run: () => runs.push('x') }
  ]);
  await flush();
  assert.equal(handled, false);
  assert.equal(api.calls.length, 0, '目录为空不得发起请求');
});

test('契约：assistant INTENTS 语义名与 agent-tools 白名单完全一致', () => {
  const names = [...assistantSrc.matchAll(/name: '([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(names.length >= 8, '语义意图应至少覆盖 8 项');
  assert.equal(names.indexOf('confirm_replan'), -1, '敏感三态不得进入语义目录');
  assert.equal(names.indexOf('undo_replan'), -1, '敏感三态不得进入语义目录');
  assert.equal(names.indexOf('demo_rescue'), -1, '演示入口不得进入语义目录');
  const vmSandbox = { window: { ZX: {} } };
  H.installUtil(vmSandbox);
  vm.runInNewContext(agentSrc, vmSandbox, { filename: 'agent-tools.js' });
  /* SEMANTIC_NAMES 产自 VM realm，deepStrictEqual 跨 realm 原型不同，改 JSON 序列比较 */
  assert.equal(
    JSON.stringify(names),
    JSON.stringify(vmSandbox.window.ZX.flows.agentTools.SEMANTIC_NAMES),
    'INTENTS 的语义名集合必须与 agent-tools 白名单一致'
  );
});

test('契约：index.html 已装配 agent-tools（在 main.js 之前）', () => {
  const shell = fs.readFileSync(require.resolve('../index.html'), 'utf8');
  const at = shell.indexOf('assets/js/flows/agent-tools.js');
  const main = shell.indexOf('assets/js/main.js');
  assert.ok(at > 0, 'index.html 必须装载 agent-tools.js');
  assert.ok(at < main, 'agent-tools.js 必须在 main.js 启动前装载');
});
