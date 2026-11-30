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
  const disk = new Map();
  const localStorage = {
    getItem: k => (disk.has(k) ? disk.get(k) : null),
    setItem: (k, v) => disk.set(String(k), String(v)),
    removeItem: k => disk.delete(k)
  };
  const sandbox = { window: { ZX, localStorage } };
  H.installUtil(sandbox);
  vm.runInNewContext(agentSrc, sandbox, { filename: 'agent-tools.js' });
  return { ZX, sandbox, disk };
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

test('route：云模型同意关闭只回落，不锁定 llmDown，开启后仍可重试', async () => {
  const runs = [];
  const { ZX } = makeSandbox();
  let calls = 0;
  ZX.api = { llmRoute: () => { calls++; return Promise.reject({ code: 'LLM_CONSENT_REQUIRED' }); } };
  ZX.assistant = { say: () => {}, typing: () => ({ remove() {} }) };
  const intents = fakeIntents(runs);
  assert.equal(await ZX.flows.agentTools.route('按刚才说的继续', intents), false);
  assert.equal(ZX.flows.agentTools.isDown(), false);
  ZX.api.llmRoute = () => { calls++; return Promise.resolve({ intent: 'goal_new', reply: '' }); };
  assert.equal(await ZX.flows.agentTools.route('换个目标', intents), true);
  assert.equal(calls, 2);
  assert.deepEqual(runs, ['goal_new']);
});

test('工具调用留痕只含白名单元数据，不记录计划标题或输入正文', async () => {
  const { ZX, disk } = makeSandbox();
  ZX.state = {
    tasks: [{ id: 't1', title: 'secret-title', est: 60 }],
    goal: { name: 'secret-goal' },
    currentPlanVersion: () => 'plan-test'
  };
  await ZX.flows.agentTools.call('plan.read');
  const events = JSON.parse(disk.get('zx.agentTrace') || '[]');
  assert.ok(events.length >= 2);
  assert.equal(events[0].tool, 'plan.read');
  assert.equal(events[0].status, 'started');
  assert.equal(events.at(-1).status, 'completed');
  assert.equal(events.at(-1).planVersion, 'plan-test');
  assert.doesNotMatch(JSON.stringify(events), /secret-title|secret-goal/);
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

test('route：只发送最近 6 轮内存上下文，当前文本不重复进入 context', async () => {
  const runs = [];
  const { ZX } = makeSandbox();
  const api = apiStub(() => Promise.resolve({ intent: 'goal_new', reply: '' }));
  ZX.api = api;
  ZX.assistant = { say: () => {}, typing: () => ({ remove() {} }) };
  const tools = ZX.flows.agentTools;
  for (let i = 1; i <= 10; i++) tools.observe('user', '历史消息 ' + i);
  await tools.route('按刚才说的继续', fakeIntents(runs));
  assert.equal(api.calls[0].context.length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(api.calls[0].context.map((m) => m.content))),
    ['历史消息 5', '历史消息 6', '历史消息 7', '历史消息 8', '历史消息 9', '历史消息 10']);
  assert.equal(api.calls[0].context.some((m) => m.content === '按刚才说的继续'), false);
  tools.resetForTest();
});

test('工具目录：只暴露窄接口，确认、撤销、演示与任意 Shell 不在目录', async () => {
  const { ZX } = makeSandbox();
  const names = ZX.flows.agentTools.TOOL_NAMES;
  assert.deepEqual(JSON.parse(JSON.stringify(names)), [
    'plan.read', 'feasibility.evaluate', 'replan.preview',
    'schedule.preview', 'execution.prepare', 'execution.commit'
  ]);
  await assert.rejects(() => ZX.flows.agentTools.call('shell.exec', { command: 'rm -rf x' }), /未授权/);
  await assert.rejects(() => ZX.flows.agentTools.call('replan.confirm', {}), /未授权/);
});

test('plan.read：返回裁剪后的只读计划，不修改状态', async () => {
  const { ZX } = makeSandbox();
  ZX.state = {
    tasks: [{ id: 't1', subject: '数学', s: '数学', title: '极限', est: 60, weight: 0.8, date: '2026-12-01', time: '08:00–09:00' }],
    goal: { name: '考研', deadline: '2027-12-20', weeklyH: 20 },
    locks: { t1: true },
    currentPlanVersion: () => 'plan-1'
  };
  const before = JSON.stringify(ZX.state);
  const out = await ZX.flows.agentTools.call('plan.read');
  assert.equal(out.result.planVersion, 'plan-1');
  assert.equal(out.result.tasks[0].locked, true);
  assert.equal(out.result.tasks[0].status, 'active');
  assert.equal(JSON.stringify(ZX.state), before);
});

test('feasibility.evaluate 与 replan.preview：复用统一引擎且预览不写状态', async () => {
  const { ZX } = makeSandbox();
  const calls = [];
  ZX.state = {
    tasks: [{ id: 't1', est: 60 }],
    feasInput: () => ({ weeklyH: 20, weeks: 10, discount: 0.85, demand: 100 }),
    replanInput: () => ({ tasks: [{ id: 't1', est: 60 }], week: [] })
  };
  ZX.engine = {
    source: 'local',
    feasibility: (input) => { calls.push(['feas', input]); return Promise.resolve({ R: 1.7 }); },
    replan: (input) => { calls.push(['replan', input]); return Promise.resolve({ verdict: 'ok', diff: [] }); }
  };
  const before = JSON.stringify(ZX.state);
  const f = await ZX.flows.agentTools.call('feasibility.evaluate');
  const r = await ZX.flows.agentTools.call('replan.preview');
  assert.equal(f.result.R, 1.7);
  assert.equal(r.result.verdict, 'ok');
  assert.equal(calls.length, 2);
  assert.equal(JSON.stringify(ZX.state), before);
});

test('schedule.preview：拒绝超限输入，合法输入只返回引擎结果', async () => {
  const { ZX } = makeSandbox();
  let seen = null;
  ZX.engine = { source: 'local', schedule: (input) => { seen = input; return Promise.resolve({ blocks: [], unplanned: [], version: 'planner-1.0.0' }); } };
  await assert.rejects(() => ZX.flows.agentTools.call('schedule.preview', {
    tasks: Array.from({ length: 501 }, () => ({})), slots: []
  }), /超过/);
  const out = await ZX.flows.agentTools.call('schedule.preview', { tasks: [], slots: [] });
  assert.equal(out.result.version, 'planner-1.0.0');
  assert.equal(seen.tasks.length, 0);
});

test('execution.prepare/commit：准备阶段不写入，显式确认后只写一次', async () => {
  const { ZX } = makeSandbox();
  let version = 'plan-1';
  ZX.state = {
    tasks: [{ id: 't1', title: '极限', est: 60, done: false }],
    sessions: [],
    currentPlanVersion: () => version
  };
  ZX.flows.exec = {
    commitRecord: (id, minutes, completion, feel, startAt, endAt) => {
      const session = { id: 's1', taskId: id, minutes, completion, feel, startAt, endAt };
      ZX.state.sessions.push(session);
      return session;
    }
  };
  await assert.rejects(() => ZX.flows.agentTools.call('execution.prepare', {
    taskId: 't1', minutes: null, completion: 75
  }), /实际用时/);
  const prepared = await ZX.flows.agentTools.call('execution.prepare', {
    taskId: 't1', minutes: 45, completion: 75, feel: '顺利', startAt: 1000, endAt: 3700000
  });
  assert.equal(ZX.state.sessions.length, 0, '准备草案不得写执行记录');
  await assert.rejects(() => ZX.flows.agentTools.call('execution.commit', { token: prepared.result.token }), /显式确认/);
  const committed = await ZX.flows.agentTools.call('execution.commit', { token: prepared.result.token, confirmed: true });
  assert.equal(committed.result.ok, true);
  assert.equal(ZX.state.sessions.length, 1);
  assert.equal(ZX.state.sessions[0].completion, 75);
  await assert.rejects(() => ZX.flows.agentTools.call('execution.commit', { token: prepared.result.token, confirmed: true }), /不存在或已使用/);
});

test('execution.commit：底层异步保存失败时拒绝提交且 trace 记为 failed', async () => {
  const { ZX, disk } = makeSandbox();
  ZX.state = {
    tasks: [{ id: 't1', title: '极限', est: 60, done: false }],
    sessions: [],
    currentPlanVersion: () => 'plan-1'
  };
  ZX.flows.exec = {
    commitRecord: () => Promise.reject(new Error('SYNTHETIC_CAS_FAILURE'))
  };
  const prepared = await ZX.flows.agentTools.call('execution.prepare', {
    taskId: 't1', minutes: 30, completion: 50
  });
  await assert.rejects(
    () => ZX.flows.agentTools.call('execution.commit', { token: prepared.result.token, confirmed: true }),
    /SYNTHETIC_CAS_FAILURE/
  );
  assert.equal(ZX.state.sessions.length, 0);
  const events = JSON.parse(disk.get('zx.agentTrace') || '[]');
  assert.equal(events.filter((event) => event.tool === 'execution.commit').at(-1).status, 'failed');
});

test('execution.prepare：未来执行时间不得进入当前计划执行草案', async () => {
  const { ZX } = makeSandbox();
  ZX.state = {
    tasks: [{ id: 't1', title: '极限', est: 60, done: false }],
    sessions: [],
    currentPlanVersion: () => 'plan-1'
  };
  const future = Date.now() + 86400000;
  await assert.rejects(() => ZX.flows.agentTools.call('execution.prepare', {
    taskId: 't1', minutes: 30, completion: 50, startAt: future, endAt: future + 1800000
  }), /未来|时间/);
  assert.equal(ZX.state.sessions.length, 0);
});

test('execution.prepare/commit：显式补录草案保留 isBackfill', async () => {
  const { ZX } = makeSandbox();
  ZX.state = {
    tasks: [{ id: 't1', title: '极限', est: 60, done: false }],
    sessions: [],
    currentPlanVersion: () => 'plan-1'
  };
  let seen = null;
  ZX.flows.exec = {
    commitRecord: (...args) => {
      seen = args;
      const session = { id: 's-backfill', taskId: args[0], minutes: args[1], completion: args[2],
        startAt: args[4], endAt: args[5], isBackfill: args[6] === true, planVersion: null };
      ZX.state.sessions.push(session);
      return session;
    }
  };
  const prepared = await ZX.flows.agentTools.call('execution.prepare', {
    taskId: 't1', minutes: 30, completion: 100, isBackfill: true,
    startAt: Date.now() - 3600000, endAt: Date.now() - 1800000
  });
  assert.equal(prepared.result.draft.isBackfill, true);
  const committed = await ZX.flows.agentTools.call('execution.commit', { token: prepared.result.token, confirmed: true });
  assert.equal(seen[6], true);
  assert.equal(committed.result.session.isBackfill, true);
  assert.equal(committed.result.session.planVersion, null);
});

test('execution.commit：计划版本变化后拒绝旧草案且不写入', async () => {
  const { ZX } = makeSandbox();
  let version = 'plan-1';
  let writes = 0;
  ZX.state = {
    tasks: [{ id: 't1', est: 60 }],
    sessions: [],
    currentPlanVersion: () => version
  };
  ZX.flows.exec = { commitRecord: () => { writes++; } };
  const prepared = await ZX.flows.agentTools.call('execution.prepare', { taskId: 't1', minutes: 30, completion: 50 });
  version = 'plan-2';
  await assert.rejects(() => ZX.flows.agentTools.call('execution.commit', { token: prepared.result.token, confirmed: true }), /计划已变化/);
  assert.equal(writes, 0);
  assert.equal(ZX.state.sessions.length, 0);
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
