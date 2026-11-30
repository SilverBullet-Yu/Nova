/* 诺瓦 Nova · 受限语义路由与窄接口工具；所有写操作必须经显式确认。 */
(function (ZX) {
  'use strict';

  var U = ZX.util;
  var llmDown = false;
  var context = [];
  var drafts = Object.create(null);
  var draftSeq = 0;
  var MAX_CONTEXT = 8;
  var MAX_SENT_CONTEXT = 6;
  var MAX_TEXT = 500;
  var MAX_DRAFTS = 8;
  var FEELS = ['顺利', '吃力', '分心', '疲惫'];

  var SEMANTIC_NAMES = [
    'rescue_request', 'goal_new', 'adjust_time', 'replan_request',
    'weekly_report', 'mood_support', 'feasibility_check', 'start_timer', 'today_plan'
  ];

  var TOOL_NAMES = [
    'plan.read', 'feasibility.evaluate', 'replan.preview',
    'schedule.preview', 'execution.prepare', 'execution.commit'
  ];

  function catalogOf(intents) {
    var out = [];
    for (var i = 0; i < intents.length; i++) {
      var it = intents[i];
      if (it.name && SEMANTIC_NAMES.indexOf(it.name) >= 0) {
        out.push({ name: it.name, desc: it.desc || '', examples: it.examples || [] });
      }
    }
    return out;
  }

  function isDown() { return llmDown; }

  function observe(role, content) {
    if (role !== 'user' && role !== 'assistant') return;
    var text = String(content || '').trim();
    if (!text) return;
    context.push({ role: role, content: text.slice(0, MAX_TEXT) });
    while (context.length > MAX_CONTEXT) context.shift();
  }

  function contextSnapshot() {
    return context.slice(-MAX_SENT_CONTEXT).map(function (m) {
      return { role: m.role, content: m.content };
    });
  }

  function route(text, intents) {
    if (llmDown) return false;
    if (!ZX.api || typeof ZX.api.llmRoute !== 'function') return false;
    var cat = catalogOf(intents);
    if (!cat.length) return false;
    var prior = contextSnapshot();
    var requestId = typeof U.traceId === 'function' ? U.traceId('intent') : null;
    observe('user', text);
    var typing = (ZX.assistant && typeof ZX.assistant.typing === 'function') ? ZX.assistant.typing() : null;
    return ZX.api.llmRoute({ text: text, catalog: cat, context: prior }, requestId).then(function (r) {
      if (typing) typing.remove();
      var intent = r && typeof r.intent === 'string' ? r.intent : 'unknown';
      traceEvent({ requestId: requestId, tool: 'intent.route', stage: 'result', status: intent === 'unknown' ? 'unknown' : 'completed', intent: intent, source: 'semantic' });
      if (intent === 'unknown') {
        observe('assistant', '未识别该意图，已回落关键词兜底');
        return false;
      }
      var hit = null;
      for (var i = 0; i < intents.length; i++) {
        if (intents[i].name === intent) { hit = intents[i]; break; }
      }
      if (!hit) {
        observe('assistant', '意图不在白名单内，已回落关键词兜底');
        return false;
      }
      var reply = r && typeof r.reply === 'string' ? r.reply.trim() : '';
      if (reply) say('<p>' + U.esc(reply) + '</p>', '意图 · 语义');
      try {
        hit.run(text);
      } catch (e) {
        observe('assistant', '意图执行失败，已回落关键词兜底');
        return false;
      }
      observe('assistant', reply || ('已执行：' + (hit.desc || hit.name)));
      return true;
    }, function () {
      if (typing) typing.remove();
      var e = arguments[0];
      if (e && e.code === 'E5010') llmDown = true;
      traceEvent({ requestId: requestId, tool: 'intent.route', stage: 'result', status: 'failed', errorCode: e && e.code, source: 'semantic' });
      observe('assistant', '语义路由不可用，已回落关键词兜底');
      return false;
    });
  }

  function say(html, eng) {
    if (ZX.assistant && typeof ZX.assistant.say === 'function') ZX.assistant.say(html, eng);
  }

  function traceEvent(event) {
    if (typeof U.agentTrace === 'function') U.agentTrace(event);
  }

  function safePlanVersion() {
    try { return planVersion(state()); } catch (e) { return null; }
  }

  function state() {
    if (!ZX.state || !Array.isArray(ZX.state.tasks)) throw new TypeError('应用状态尚未加载');
    return ZX.state;
  }

  function planVersion(S) {
    return typeof S.currentPlanVersion === 'function' ? S.currentPlanVersion() : null;
  }

  function findTask(S, id) {
    for (var i = 0; i < S.tasks.length; i++) if (S.tasks[i].id === id) return S.tasks[i];
    return null;
  }

  function taskStatus(t) {
    if (t.done) return 'done';
    if (t.skipped) return 'skipped';
    if (t.deferred) return 'deferred';
    if (t.abandoned) return 'abandoned';
    if (t.substituted) return 'substituted';
    return 'active';
  }

  function readPlan() {
    var S = state();
    var locks = S.locks || {};
    return {
      planVersion: planVersion(S),
      goal: S.goal ? {
        name: String(S.goal.name || '').slice(0, 200),
        deadline: S.goal.deadline || null,
        weeklyH: U.num(S.goal.weeklyH, 0)
      } : null,
      tasks: S.tasks.map(function (t) {
        return {
          id: t.id,
          subject: String(t.subject || t.s || '').slice(0, 80),
          title: String(t.title || '').slice(0, 200),
          estMin: U.num(t.est, 0),
          weight: U.num(t.weight, 0),
          date: t.date || null,
          time: String(t.time || '').slice(0, 80),
          status: taskStatus(t),
          locked: locks[t.id] === true
        };
      })
    };
  }

  function evaluateFeasibility(args) {
    var S = state();
    if (typeof S.feasInput !== 'function') throw new TypeError('可行性输入不可用');
    var input = args && Object.prototype.hasOwnProperty.call(args, 'input') ? args.input : S.feasInput();
    if (!ZX.engine || typeof ZX.engine.feasibility !== 'function') throw new TypeError('可行性引擎不可用');
    return Promise.resolve(ZX.engine.feasibility(input)).then(function (result) {
      return { tool: 'feasibility.evaluate', source: ZX.engine.source, result: result };
    });
  }

  function previewReplan() {
    var S = state();
    if (typeof S.replanInput !== 'function') throw new TypeError('重排输入不可用');
    if (!ZX.engine || typeof ZX.engine.replan !== 'function') throw new TypeError('重排引擎不可用');
    return Promise.resolve(ZX.engine.replan(S.replanInput())).then(function (result) {
      return { tool: 'replan.preview', source: ZX.engine.source, result: result };
    });
  }

  function previewSchedule(args) {
    var a = args || {};
    if (!Array.isArray(a.tasks) || !Array.isArray(a.slots)) throw new TypeError('排程预览需要 tasks 与 slots 数组');
    if (a.tasks.length > 500 || a.slots.length > 2000) throw new TypeError('排程预览超过任务或时段上限');
    if (!ZX.engine || typeof ZX.engine.schedule !== 'function') throw new TypeError('排程引擎不可用');
    return Promise.resolve(ZX.engine.schedule({ tasks: a.tasks, slots: a.slots, params: a.params || {} })).then(function (result) {
      return { tool: 'schedule.preview', source: ZX.engine.source, result: result };
    });
  }

  function prepareExecution(args) {
    var S = state();
    var a = args || {};
    var id = String(a.taskId || '');
    var t = findTask(S, id);
    if (!t || taskStatus(t) !== 'active') throw new TypeError('任务不存在或当前不可记录');
    var minutes = Number(a.minutes);
    var completion = Number(a.completion);
    if (a.minutes === null || a.minutes === '' || !Number.isFinite(minutes) || minutes < 0 || minutes > 1440) throw new TypeError('实际用时需为 0–1440 分钟');
    if (a.completion === null || a.completion === '' || !Number.isFinite(completion) || completion < 0 || completion > 100) throw new TypeError('完成度需为 0–100');
    var feel = FEELS.indexOf(a.feel) >= 0 ? a.feel : '';
    var now = Date.now();
    var startAt = a.startAt === undefined ? now : Number(a.startAt);
    var endAt = a.endAt === undefined ? now : Number(a.endAt);
    if (a.startAt === null || a.endAt === null || !Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt < startAt) throw new TypeError('执行时间范围非法');
    if (startAt > now || endAt > now) throw new TypeError('执行时间不能位于未来');
    if (a.isBackfill !== undefined && typeof a.isBackfill !== 'boolean') throw new TypeError('isBackfill 必须为布尔值');
    var token = 'adt_' + now.toString(36) + '_' + (++draftSeq).toString(36);
    var draft = {
      draftId: token,
      taskId: id,
      minutes: Math.round(minutes),
      completion: Math.round(completion),
      feel: feel,
      startAt: startAt,
      endAt: endAt,
      isBackfill: a.isBackfill === true,
      planVersion: planVersion(S),
      createdAt: now
    };
    drafts[token] = draft;
    var keys = Object.keys(drafts);
    if (keys.length > MAX_DRAFTS) {
      keys.sort(function (x, y) { return drafts[x].createdAt - drafts[y].createdAt; });
      delete drafts[keys[0]];
    }
    return { token: token, draft: Object.assign({}, draft) };
  }

  function commitExecution(args) {
    var S = state();
    var a = args || {};
    if (a.confirmed !== true) throw new TypeError('执行记录必须显式确认');
    var token = String(a.token || '');
    var draft = drafts[token];
    if (!draft) throw new TypeError('执行草案不存在或已使用');
    delete drafts[token];
    if (draft.planVersion !== planVersion(S)) throw new TypeError('计划已变化，执行草案已失效');
    var t = findTask(S, draft.taskId);
    if (!t || taskStatus(t) !== 'active') throw new TypeError('任务状态已变化，执行草案已失效');
    if (!ZX.flows || !ZX.flows.exec || typeof ZX.flows.exec.commitRecord !== 'function') throw new TypeError('执行记录流程不可用');
    return Promise.resolve(ZX.flows.exec.commitRecord(
      draft.taskId, draft.minutes, draft.completion, draft.feel,
      draft.startAt, draft.endAt, draft.isBackfill
    )).then(function (session) {
      if (!session) throw new Error('执行记录未保存');
      return { ok: true, session: Object.assign({}, session) };
    });
  }

  function call(name, args) {
    var requestId = typeof U.traceId === 'function' ? U.traceId('tool') : null;
    var startedAt = Date.now();
    var base = { requestId: requestId, tool: TOOL_NAMES.indexOf(name) >= 0 ? name : 'unknown', planVersion: safePlanVersion(), at: startedAt, source: 'local' };
    traceEvent(Object.assign({}, base, { stage: 'call', status: 'started' }));
    return Promise.resolve().then(function () {
      switch (name) {
        case 'plan.read': return { tool: name, result: readPlan() };
        case 'feasibility.evaluate': return evaluateFeasibility(args);
        case 'replan.preview': return previewReplan();
        case 'schedule.preview': return previewSchedule(args);
        case 'execution.prepare': return { tool: name, result: prepareExecution(args) };
        case 'execution.commit': return commitExecution(args).then(function (committed) {
          return { tool: name, result: committed };
        });
        default: throw new TypeError('未知或未授权的工具：' + name);
      }
    }).then(function (result) {
      var draft = result && result.result && result.result.draft;
      traceEvent(Object.assign({}, base, { stage: 'call', status: 'completed', durationMs: Date.now() - startedAt,
        draftId: draft && draft.draftId, confirmed: name === 'execution.commit' ? true : undefined,
        engineVersion: name === 'schedule.preview' && result.result ? result.result.version : undefined }));
      return result;
    }, function (error) {
      traceEvent(Object.assign({}, base, { stage: 'call', status: 'failed', durationMs: Date.now() - startedAt,
        errorCode: error && error.code ? error.code : error.name }));
      throw error;
    });
  }

  function resetForTest() {
    llmDown = false;
    context = [];
    drafts = Object.create(null);
    draftSeq = 0;
  }

  ZX.flows = ZX.flows || {};
  ZX.flows.agentTools = {
    route: route,
    call: call,
    observe: observe,
    catalogOf: catalogOf,
    isDown: isDown,
    SEMANTIC_NAMES: SEMANTIC_NAMES,
    TOOL_NAMES: TOOL_NAMES,
    resetForTest: resetForTest
  };
})(window.ZX);
