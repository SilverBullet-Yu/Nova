/* =========================================================
   诺瓦 Nova · 执行记录（Stage C-1 / F-4.1 F-4.2 F-4.3）
   ---------------------------------------------------------
   · 暂停 / 继续：pausedAt + pausedTotal 存在 state，计时冻结不依赖 DOM
   · 部分完成：结束 → 「记录这次执行」弹层（25/50/75/100 + 状态）
   · 跳过：原因弹层 → skipped=true，折叠区可恢复，不计入欠账
   · 补录：只写 sessions，不改任务的 done / est / actual
   · 经典 script，IIFE 挂 ZX.flows.exec，支持 file:// 双击
   · 弹层 / 轻提示只用 ZX.ui 原语，不另造弹窗
   ========================================================= */
window.ZX = window.ZX || {};

(function (ZX) {
  'use strict';

  var U = ZX.util;

  function commitState(mutate) {
    return typeof ZX.state.transact === 'function' ? ZX.state.transact(mutate) : mutate();
  }

  function settleCommit(mutate, onSuccess, onError) {
    var result;
    try { result = commitState(mutate); }
    catch (e) { if (onError) onError(); return; }
    if (result && typeof result.then === 'function') result.then(onSuccess, onError);
    else if (onSuccess) onSuccess();
  }

  var PCTS = [25, 50, 75, 100];              /* 完成度四档 */
  var FEELS = ['顺利', '吃力', '分心', '疲惫']; /* 执行状态，可选 */
  var REASONS = ['临时有事', '状态不好', '任务过难', '其他']; /* 跳过原因 */
  var MIN_EST = 15;                          /* 部分完成后剩余工时下限 */

  /* ---------- 计划基准 ----------
     plannedEst 是统计分母的原始计划工时；originalEst 是状态已有的兼容来源。
     新任务在归一化时冻结 est，之后压缩 / 部分完成只改 est，不改分母。
     旧部分任务可能只剩剩余 est，禁止用 completion 反推原计划。 */
  function numberOrNull(value) {
    if (value === undefined || value === null || value === '') return null;
    var n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function completionOf(t) {
    if (!t) return 0;
    if (t.done) return 100;
    var value = t.partial;
    if (numberOrNull(value) === null) value = t.completion;
    return Math.min(100, Math.max(0, U.num(value, 0)));
  }

  function hasPartialRecord(t) {
    if (!t) return false;
    if (numberOrNull(t.partial) !== null && U.num(t.partial, 0) > 0) return true;
    var completion = numberOrNull(t.completion);
    return completion !== null && completion > 0 && completion < 100;
  }

  function isPartial(t) {
    var completion = completionOf(t);
    return !t.done && completion > 0 && completion < 100;
  }

  function ensurePlanBasis(t) {
    if (!t || numberOrNull(t.plannedEst) !== null) return t;
    var original = numberOrNull(t.originalEst);
    if (original !== null) {
      t.plannedEst = original;
    } else if (!hasPartialRecord(t)) {
      t.plannedEst = Math.max(0, U.num(t.est, 0));
    }
    return t;
  }

  /* ---------- 状态初始化 ----------
     只新增契约第 4 节预留字段（sessions / pausedAt）与阶段内视图标记：
     · pausedAt    本次暂停起点（ms）；null 表示未暂停
     · pausedTotal 累计暂停毫秒
     · sessions    执行记录数组
     · skippedOpen 「已跳过」折叠区是否展开（纯视图状态，仍放 state 以跨 render 保留）
     normTask 的包装只在本模块初始化计划基准，不修改 state.js。 */
  (function initState() {
    var S = ZX.state;
    if (S.pausedAt === undefined) S.pausedAt = null;
    if (typeof S.pausedTotal !== 'number') S.pausedTotal = 0;
    if (!Array.isArray(S.sessions)) S.sessions = [];
    if (typeof S.skippedOpen !== 'boolean') S.skippedOpen = false;
    tasks().forEach(ensurePlanBasis);
    if (typeof S.normTask === 'function') {
      var normalizeTask = S.normTask;
      S.normTask = function (raw) {
        return ensurePlanBasis(normalizeTask(raw));
      };
    }
  })();

  /* ---------- 基础 ---------- */
  function tasks() { return ZX.state.tasks || []; }

  function task(id) {
    return U.findById(tasks(), id);
  }

  function tasksToday() {
    var S = ZX.state;
    return S.tasksOnDate ? S.tasksOnDate(U.todayKey()) : tasks();
  }

  function isActive(t) {
    return !t.skipped && !t.deferred && (t.done || (!t.abandoned && !t.substituted));
  }

  /* 退役待办不再参与今日计划；已完成历史仍保留在统计中。 */
  function activeTasks() {
    return tasksToday().filter(isActive);
  }

  /* 连续有记录天数（正向锚点）：从今天往回数连续有 session 的日子。
     今天还没有记录不打断（从昨天起算，今天还没过完）；
     补录也算记录；无任何记录返回 0，不制造「0 天」的刺眼提示。 */
  function streakDays() {
    var S = ZX.state;
    var days = {};
    (S.sessions || []).forEach(function (s) {
      if (!s) return;
      var key = U.dayKey(s.startAt || s.endAt);
      if (key) days[key] = true;
    });
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    if (!days[U.isoDay(d)]) d.setDate(d.getDate() - 1);
    var n = 0;
    while (n < 365 && days[U.isoDay(d)]) {
      n++;
      d.setDate(d.getDate() - 1);
    }
    return n;
  }

  function colorOf(t) {
    var S = ZX.SUBJ || {};
    return (S[t.s] && S[t.s].c) ? S[t.s].c : 'var(--txt3)';
  }

  /* 对话输出统一走 assistant（exec.js 在 assistant.js 之后加载） */
  function say(html, eng) {
    if (ZX.assistant && typeof ZX.assistant.say === 'function') ZX.assistant.say(html, eng);
  }

  function dayKey(ts) { return U.dayKey(ts); }

  function todayKey() { return U.todayKey(); }

  /* 今日补录分钟（只统计当天写入的补录，不计入达成率） */
  function backfillMin() {
    var k = todayKey();
    return ZX.state.sessions.reduce(function (a, s) {
      if (!s || !s.isBackfill) return a;
      return a + (dayKey(s.endAt || s.startAt) === k ? U.num(s.minutes, 0) : 0);
    }, 0);
  }

  /* R8 / S2：任务数、计划工时、实际投入、剩余预估分列。
     total / planned / remain 取 activeTasks；worked 取今日任务 actual，
     因此跳过 / 暂缓前已投入的 actual 不会随待办过滤消失。
     所有率均为 0..1；rate 仅保留为 plannedRate 的旧别名。 */
  function metrics() {
    var S = ZX.state;
    var today = tasksToday();
    var list = today.filter(isActive);
    var planned = 0, completedPlanned = 0, worked = 0, remain = 0;
    var done = 0, partialCount = 0, known = true;
    var locks = S.locks || {};

    list.forEach(function (t) {
      ensurePlanBasis(t);
      var basis = numberOrNull(t.plannedEst);
      if (basis === null) {
        known = false;
      } else {
        planned += basis;
        if (t.done) completedPlanned += basis;
        else if (isPartial(t)) completedPlanned += basis * completionOf(t) / 100;
      }
      if (t.done) done += 1;
      else {
        remain += Math.max(0, U.num(t.est, 0));
        if (isPartial(t)) partialCount += 1;
      }
    });

    today.forEach(function (t) {
      worked += Math.max(0, U.num(t.actual, 0));
    });

    var total = list.length;
    var plannedBasis = known ? 'known' : 'unknown';
    var plannedRate = known && planned > 0
      ? Math.min(1, Math.max(0, completedPlanned / planned))
      : null;
    return {
      total: total,
      done: done,
      taskRate: total ? done / total : 0,
      planned: planned,
      plannedBasis: plannedBasis,
      completedPlanned: completedPlanned,
      plannedRate: plannedRate,
      worked: worked,
      remain: remain,
      partialCount: partialCount,
      skipped: today.filter(function (t) { return !!t.skipped; }).length,
      deferred: today.filter(function (t) { return !!t.deferred; }).length,
      abandoned: today.filter(function (t) { return !!t.abandoned; }).length,
      substituted: today.filter(function (t) { return !!t.substituted; }).length,
      locked: today.filter(function (t) { return !!locks[t.id]; }).length,
      backfill: backfillMin(),
      rate: plannedRate
    };
  }

  function rateText(rate, basis) {
    if (rate === null || rate === undefined || !Number.isFinite(rate)) return basis === 'unknown' ? '未知' : '—';
    return Math.round(Math.min(1, Math.max(0, rate)) * 100) + '%';
  }

  function partialEst(est, completion) {
    return Math.max(MIN_EST, Math.round(U.num(est, 0) * (1 - U.num(completion, 0) / 100)));
  }

  function remainingEst(task, completion) {
    ensurePlanBasis(task);
    var basis = numberOrNull(task.plannedEst);
    return basis === null ? partialEst(task.est, completion)
      : Math.max(MIN_EST, Math.round(basis * (1 - U.num(completion, 0) / 100)));
  }

  /* ---------- 记录写入 ----------
     status 只承载记录类型（done / partial / skip / backfill，契约第 4 节枚举）；
     感受词（顺利/吃力/分心/疲惫）独立存 feel 字段——不再与类型混用同一字段。 */
  function record(o) {
    var S = ZX.state;
    var now = Date.now();
    var completion = Math.round(U.num(o.completion, 0));
    var sess = {
      id: 's_' + now.toString(36) + '_' + (S.sessions.length + 1),
      taskId: o.taskId,
      planVersion: o.isBackfill ? null : S.currentPlanVersion(),
      startAt: U.num(o.startAt, now),
      endAt: U.num(o.endAt, now),
      minutes: Math.max(0, Math.round(U.num(o.minutes, 0))),
      completion: completion,
      status: o.status || (completion >= 100 ? 'done' : 'partial'),
      feel: o.feel || null,
      isBackfill: !!o.isBackfill
    };
    if (o.plannedEst !== undefined) sess.plannedEst = Math.max(0, Math.round(U.num(o.plannedEst, 0)));
    S.sessions.push(sess);
    var trace = {
      id: sess.id, tool: 'execution', at: sess.endAt, planVersion: sess.planVersion,
      rulesVersion: 'nova-execution-p0-1', status: 'recorded-local'
    };
    U.appendTrace('zx.executionTrace', trace);
    if (typeof U.agentTrace === 'function') U.agentTrace(trace);
    try {
      ZX.api.queueOp({ entity: 'session', entityId: o.taskId, field: 'recorded', value: sess });
    } catch (e) { /* 离线写队列失败不影响本地记录 */ }
    return sess;
  }

  function placementTime(S, taskId) {
    var segments = S.taskSegments ? S.taskSegments(taskId) : [];
    if (!segments.length) return '';
    var first = segments[0];
    var last = segments[segments.length - 1];
    var pad = U.pad2;
    var from = pad(Math.floor(first.startMin / 60)) + ':' + pad(first.startMin % 60);
    var to = pad(Math.floor((last.startMin + last.durMin) / 60)) + ':' + pad((last.startMin + last.durMin) % 60);
    return first.date === last.date ? from + '–' + to : first.date.slice(5) + ' ' + from + '–' + last.date.slice(5) + ' ' + to;
  }

  /* 把一次执行落到任务上：100% → 完成；<100% → 累计实际并更新剩余预估 */
  function applyRecord(id, o) {
    var S = ZX.state;
    var t = task(id);
    if (!t) return null;
    ensurePlanBasis(t);
    var now = Date.now();
    var minutes = Math.max(1, Math.round(U.num(o.minutes, 1)));
    var completion = Math.min(100, Math.max(1, Math.round(U.num(o.completion, 100))));
    var startAt = U.num(o.startAt, now - minutes * 60000);
    var beforeEst = U.num(t.est, 0);
    var nextEst = completion >= 100 ? beforeEst : remainingEst(t, completion);
    var resized = null;
    if (S.placementModel) {
      var P = window.Rhythm && window.Rhythm.placementModel;
      resized = P.resizeTask(S.placementModel, id, completion >= 100 ? 0 : nextEst, 'pm_exec_' + now.toString(36) + '_');
      if (!resized.ok) throw new Error(resized.reason || '无法同步任务落点');
    }

    var sess = record({
      taskId: id,
      startAt: startAt,
      endAt: U.num(o.endAt, now),
      minutes: minutes,
      completion: completion,
      plannedEst: beforeEst,
      feel: o.feel || null,
      isBackfill: !!o.isBackfill
    });

    if (resized) {
      S.placementModel = resized.model;
      S.syncPlacementProjection();
    }
    if (completion >= 100) {
      t.done = true;
      t.completedAt = now;
      t.actual = U.num(t.actual, 0) + minutes;
      t.completion = 100;
      t.partial = null;
    } else {
      t.done = false;
      t.actual = U.num(t.actual, 0) + minutes;
      t.est = nextEst;
      t.time = resized ? placementTime(S, id) : U.retime(t.time, t.est);
      t.partial = completion;
      t.completion = completion;
    }

    if (id === S.running) S.resetTimer();
    return sess;
  }

  /* 时段重算用 util.js 共用的 U.retime（部分完成后避免「45m」与「10:30–12:00」矛盾） */

  /* ---------- 内在 loop：执行 → 偏差识别 → 归因回写（环节⑥⑧） ----------
     每次记录执行后自动跑一遍：输入全部由本地状态推导，不读种子摆拍数据。
     归因结果计入 state.attrCounts（数据页「偏差归因」卡片的真实数据源）。 */
  function timeoutCount() {
    var sessions = (ZX.state.sessions || []).filter(function (s) {
      return s && !s.isBackfill && typeof s.endAt === 'number' && isFinite(s.endAt);
    }).sort(function (a, b) { return b.endAt - a.endAt; });
    var n = 0;
    for (var i = 0; i < sessions.length; i++) {
      var s = sessions[i];
      var t = task(s.taskId);
      var baseline = typeof s.plannedEst === 'number' && isFinite(s.plannedEst) ? s.plannedEst : (t ? U.num(t.est, 0) : 0);
      if (U.num(s.minutes, 0) <= baseline) break;
      n++;
    }
    return n;
  }

  function externalRatio() {
    var skipped = ZX.state.tasks.filter(function (t) { return t.skipped; });
    if (!skipped.length) return 0;
    var ext = skipped.filter(function (t) { return t.skipReason === '临时有事'; }).length;
    return ext / skipped.length;
  }

  function runAttribution(t, sess, beforeEst, consecutiveZeroDays) {
    var S = ZX.state;
    var m = metrics();
    var input = {
      planLoadRatio: m.planned / Math.max(1, U.num(S.user.dailyCapMin, 300)),
      consecutiveZeroDays: consecutiveZeroDays,
      consecutiveTimeoutCount: timeoutCount(),
      efficiencyRatio: U.num(sess.minutes, 0) / Math.max(1, U.num(beforeEst, 1)),
      completion: U.num(sess.completion, 0) / 100,
      externalRatio: externalRatio()
    };
    var res = ZX.engine.attributeNow(input);
    if (res && res.type && res.type !== '无偏差') {
      S.attrCounts[res.type] = U.num(S.attrCounts[res.type], 0) + 1;
    }
    return res;
  }

  /* 归因结果卡片：一句依据 + 一条可执行的下一步（反焦虑：不命中阻断不给按钮） */
  function attributionHtml(attr, interrupted) {
    if (!attr) return '';
    var btn = '';
    if (interrupted) {
      btn = '<button class="btn" data-say="我断了四天">进入挽救</button>';
    } else if (attr.type === '计划过载') {
      btn = '<button class="btn" data-say="这周太乱，帮我重排">重新安排本周</button>';
    } else if (attr.type === '效率不足') {
      btn = '<button class="btn" data-say="今天有点累">降载一点</button>';
    }
    var evidence = attr.evidence || {};
    var matched = Array.isArray(evidence.matched) ? evidence.matched.join('；') : '';
    var values = [
      ['计划负载比', 'planLoadRatio'], ['无记录天数', 'consecutiveZeroDays'],
      ['超时次数', 'consecutiveTimeoutCount'], ['用时／原估时', 'efficiencyRatio'],
      ['完成度（比例）', 'completion'], ['外部原因跳过占比', 'externalRatio']
    ].filter(function (field) { return Number.isFinite(evidence[field[1]]); })
      .map(function (field) { return field[0] + ' ' + evidence[field[1]]; }).join('；');
    return '<div class="ecard sc-attr">' +
      '<div class="ecard-h"><b>偏差归因</b>' +
        '<span class="tag ' + (attr.type === '无偏差' ? 'ok' : 'warn') + '">' + U.esc(attr.type) + '</span></div>' +
      '<div class="ecard-b">' +
        '<p class="note">来源：当前计划与执行记录，由固定规则计算，不是模型推断。</p>' +
        '<p class="note">' + U.esc(values) + '</p>' +
        '<div class="erow"><span class="k">命中规则</span><span class="why">' + U.esc(matched) + '</span>' +
          '<span class="v">规则评分 ' + Math.round(U.num(attr.confidence, 0) * 100) + '%</span></div>' +
        '<div class="ecard-f">' + (btn || '<span class="note">' + U.esc(attr.actions[0] || '保持当前节奏') + '</span>') + '</div>' +
      '</div></div>';
  }

  /* ---------- 计时口径（与 assistant.tickTimer 同源） ---------- */
  function elapsedMin() {
    var ms = (ZX.assistant && ZX.assistant.elapsedMs)
      ? ZX.assistant.elapsedMs()
      : 0;
    return Math.max(1, Math.floor(ms / 60000));
  }

  /* ---------- 暂停 / 继续 ---------- */
  function togglePause(id) {
    var S = ZX.state;
    if (S.running !== id || !S.timerStart) return;
    if (S.pausedAt) {
      S.pausedTotal = U.num(S.pausedTotal, 0) + (Date.now() - S.pausedAt);
      S.pausedAt = null;
    } else {
      S.pausedAt = Date.now();
    }
    if (typeof S.saveTimer === 'function') S.saveTimer();
    ZX.render();
  }

  /* ---------- 部分完成：记录弹层 ---------- */
  /* 分段控件同步：pct 走数值比较 + aria-checked；feel 走字符串比较 + aria-pressed（两处弹层共用） */
  function syncSeg(root, sel, val, checked) {
    var seg = root.querySelector(sel);
    if (!seg) return;
    Array.prototype.forEach.call(seg.querySelectorAll('button'), function (x) {
      var on = checked ? U.num(x.dataset.v, 0) === U.num(val, 0) : x.dataset.v === val;
      x.classList.toggle('on', on);
      x.setAttribute(checked ? 'aria-checked' : 'aria-pressed', String(on));
    });
  }

  function segPct(cur) {
    return '<div class="seg sc-seg" id="sc-pct" role="radiogroup" aria-label="完成度">' +
      PCTS.map(function (p) {
        var on = p === cur;
        return '<button type="button" role="radio" aria-checked="' + on + '"' +
          (on ? ' class="on"' : '') + ' data-sc="pct" data-v="' + p + '">' + p + '%</button>';
      }).join('') + '</div>';
  }

  function segFeel(cur) {
    return '<div class="seg sc-seg sc-feel" id="sc-feel" role="group" aria-label="状态（可选）">' +
      FEELS.map(function (f) {
        var on = f === cur;
        return '<button type="button" aria-pressed="' + on + '"' +
          (on ? ' class="on"' : '') + ' data-sc="feel" data-v="' + f + '">' + f + '</button>';
      }).join('') + '</div>';
  }

  function recordNote(task, completion) {
    if (completion >= 100) return '记为完成：任务数与计划工时分别统计，实际投入不改变原始计划分母。';
    return '记为 ' + completion + '%：剩余预估 ' + U.hm(remainingEst(task, completion)) +
      '，不会自动移入弹性位；任务留在今日，可继续计时。';
  }

  function recordBody(t, mins, completion, feel) {
    return '<div class="sc-rec-h">' +
        '<span class="subj" style="--c:' + colorOf(t) + '">' + U.esc(t.s) + '</span>' +
        '<b>' + U.esc(t.title) + '</b>' +
      '</div>' +
      '<div class="sc-rec-kv"><span>本次计时</span><b>' + mins + '</b>' +
        '<i>min 实测 · 已扣除暂停</i></div>' +
      '<div class="field"><label>完成度</label>' + segPct(completion) + '</div>' +
      '<div class="field"><label>状态 <em class="sc-opt-i">可选</em></label>' + segFeel(feel) + '</div>' +
      '<div class="notice sc-note" id="sc-rec-note">' + recordNote(t, completion) + '</div>';
  }

  function openRecord(id) {
    var S = ZX.state;
    var t = task(id);
    if (!t || !ZX.ui || t.skipped || t.deferred || t.abandoned || t.substituted) return;
    if (S.running !== id || !S.timerStart) {
      /* 没有在计时（未开始 / 计时丢失且未恢复）→ 转补录：分钟与完成度由用户填，不代记 100% */
      openBackfill(id);
      return;
    }

    var mins = elapsedMin();
    var completion = 100;
    var feel = '';
    var startAt = S.timerStart;
    var endAt = Date.now();
    var ctl = null;

    ctl = ZX.ui.sheet({
      eyebrow: 'EXEC / 记录',
      title: '记录这次执行',
      sub: '完成度与状态都可以改，默认按 100% 记。',
      body: recordBody(t, mins, completion, feel),
      footer: ZX.ui.footNav({ ns: 'sc', act: 'save-record', label: '记录' }),
      onClose: function () { ctl = null; }
    });

    ctl.root.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-sc]') : null;
      if (!b || !ctl) return;   /* 已关闭：忽略淡出期间的重复点击 */
      var act = b.dataset.sc;

      if (act === 'pct') {
        completion = U.num(b.dataset.v, 100);
        syncSeg(ctl.root, '#sc-pct', completion, true);
        var note = ctl.$('#sc-rec-note');
        if (note) note.textContent = recordNote(t, completion);
        return;
      }

      if (act === 'feel') {
        feel = (feel === b.dataset.v) ? '' : b.dataset.v;
        syncSeg(ctl.root, '#sc-feel', feel, false);
        return;
      }

      if (act === 'save-record') {
        var box = ctl;
        ctl = null;
        if (box) box.close('saved');
        commitRecord(id, mins, completion, feel, startAt, endAt);
      }
    });
  }

  function commitRecord(id, mins, completion, feel, startAt, endAt, isBackfill) {
    var S = ZX.state;
    var t = task(id);
    if (!t || t.done || t.skipped || t.deferred || t.abandoned || t.substituted) return false;
    var beforeEst = U.num(t.est, 0);
    var sess, attr, interrupted, consecutiveZeroDays;
    function fail() {
      ZX.ui.toast('执行记录未能保存，本次变更已回滚', 'warn');
      return false;
    }
    if (isBackfill === true) {
      var backfillTransaction;
      try {
        backfillTransaction = commitState(function () {
          sess = record({
            taskId: id, startAt: startAt, endAt: endAt,
            minutes: mins, completion: completion, feel: feel,
            status: 'backfill', isBackfill: true
          });
        });
      } catch (e) { return fail(); }
      function finishBackfill() {
        ZX.render({ skipOverlaySave: true });
        ZX.ui.toast('已补录 ' + U.hm(mins), 'ok');
        return sess;
      }
      if (backfillTransaction && typeof backfillTransaction.then === 'function') {
        return backfillTransaction.then(finishBackfill, fail);
      }
      return finishBackfill();
    }
    var commit = function () {
      /* 本次 session 会补齐今天；归因仍使用写入前的断更事实。 */
      consecutiveZeroDays = ZX.flows.rescue ? ZX.flows.rescue.zeroDaysFromSessions() : 0;
      sess = applyRecord(id, {
        minutes: mins, completion: completion, feel: feel,
        startAt: startAt, endAt: endAt
      });
      interrupted = ZX.flows.rescue ? ZX.flows.rescue.detect() : false;
      attr = runAttribution(t, sess, beforeEst, consecutiveZeroDays);
    };
    function finish() {
    ZX.render({ skipOverlaySave: true });
    ZX.ui.toast(completion >= 100 ? '已记录 ' + U.hm(mins) : '已记录 ' + completion + '%', 'ok');

    var m = metrics();
    var left = m.total - m.done;
    var head = '已记录：<b>' + U.esc(t.title) + '</b>，' + U.hm(mins) +
      (completion < 100 ? ' · 完成度 ' + completion + '%' : '') +
      (feel ? ' · ' + U.esc(feel) : '') + '。';

    var rates = '任务完成率 <b class="ac">' + rateText(m.taskRate) + '</b>，计划工时完成率 <b class="ac">' +
      rateText(m.plannedRate, m.plannedBasis) + '</b>';
    var tail;
    if (completion < 100) {
      tail = '剩余预估 ' + U.hm(t.est) + '，未自动移入弹性位（' + beforeEst + ' → ' + t.est +
        ' min），' + rates + '，还留着 ' + left + ' 项（部分完成 ' + m.partialCount + ' 项）。';
    } else {
      tail = left
        ? rates + '，还剩 ' + left + ' 项。'
        : '今天 ' + m.total + ' 项全部记录，' + rates + '，累计实际投入 <b class="ac">' + U.hm(m.worked) + '</b>。弹性位留空 60 分钟。';
    }

    say((completion >= 100 ? '<img class="msg-state state-done" src="assets/img/mascot-v4-done.svg" width="32" height="28" alt="" />' : '') +
      '<p>' + head + tail + '</p>' +
      (completion < 100
        ? '<p style="color:var(--txt3);font-size:11px">已更新任务的剩余预估，未自动安排新的时段。</p>' +
          '<div class="ecard-f"><button class="btn" data-say="这周太乱，帮我重排">重新安排本周</button>' +
          '<span class="note">需要时可预览重排，再确认是否应用</span></div>'
        : (left ? '' : '<p style="color:var(--txt3);font-size:11px">没有追加任务。按计划结束，比多学 20 分钟更重要。</p>')) +
      attributionHtml(attr, interrupted),
      '执行 · 完成 ' + (sess ? sess.completion : 100) + '%');
      return sess;
    }
    var transaction;
    try { transaction = commitState(commit); }
    catch (e) { return fail(); }
    if (transaction && typeof transaction.then === 'function') return transaction.then(finish, fail);
    finish();
    return sess;
  }

  /* ---------- 跳过 ---------- */
  function openSkip(id) {
    var S = ZX.state;
    var t = task(id);
    if (!t || !ZX.ui) return;
    if (t.done || t.skipped || t.deferred || t.abandoned || t.substituted || S.running === id) return;

    var reason = REASONS[0];
    var ctl = null;

    var opts = REASONS.map(function (r, i) {
      return '<button type="button" class="sc-opt' + (i === 0 ? ' on' : '') + '"' +
        ' role="radio" aria-checked="' + (i === 0) + '" data-sc="reason" data-v="' + U.esc(r) + '">' +
        '<i class="sc-dot" aria-hidden="true"></i><span>' + r + '</span></button>';
    }).join('');

    ctl = ZX.ui.sheet({
      eyebrow: 'EXEC / 跳过',
      title: '跳过这一项',
      sub: U.esc(t.s) + ' · ' + U.esc(t.title) + ' · ' + U.hm(t.est),
      body: '<div class="field"><label>原因</label>' +
          '<div class="sc-opts" role="radiogroup" aria-label="跳过原因">' + opts + '</div></div>' +
        '<div class="notice sc-note">跳过不计入欠账，也不占今日剩余时长。之后可以在「已跳过」里恢复。</div>',
      footer: ZX.ui.footNav({ ns: 'sc', act: 'save-skip', label: '记入跳过' }),
      onClose: function () { ctl = null; }
    });

    ctl.root.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-sc]') : null;
      if (!b || !ctl) return;
      var act = b.dataset.sc;

      if (act === 'reason') {
        reason = b.dataset.v || REASONS[0];
        /* 与记录弹层共用同一分段同步原语（aria-checked / .on 切换一致） */
        syncSeg(ctl.root, '.sc-opts', reason, false);
        return;
      }

      if (act === 'save-skip') {
        var box = ctl;
        ctl = null;
        if (box) box.close('skipped');
        commitSkip(id, reason);
      }
    });
  }

  function commitSkip(id, reason) {
    var S = ZX.state;
    var t = task(id);
    if (!t || t.done || t.skipped || t.deferred || t.abandoned || t.substituted) return;
    var now = Date.now();
    var released = null;
    if (S.placementModel) {
      var P = window.Rhythm && window.Rhythm.placementModel;
      released = P.releaseTask(S.placementModel, id, '已跳过', 'pm_skip_' + now.toString(36) + '_');
    }
    settleCommit(function () {
      if (released) {
        S.placementModel = released.model;
        S.syncPlacementProjection();
      }
      t.skipped = true;
      t.skipReason = reason;
      t.skippedAt = now;
      record({
        taskId: id, startAt: now, endAt: now,
        minutes: 0, completion: 0, status: 'skip', isBackfill: false
      });
    }, function () {
      ZX.render({ skipOverlaySave: true });
      ZX.ui.toast('已跳过 · 不计入欠账');
      say('<p>已跳过：<b>' + U.esc(t.title) + '</b>（' + U.esc(reason) + '）。' +
        '<b>不计入欠账</b>，也不占今日剩余；需要时在「已跳过」里恢复即可。</p>', '执行 · 跳过');
    }, function () {
      ZX.ui.toast('跳过未能保存，本次变更已回滚', 'warn');
    });
  }

  function restoreTask(id) {
    var S = ZX.state;
    var t = task(id);
    if (!t || !t.skipped) return;
    var restored = null;
    if (S.placementModel) {
      var P = window.Rhythm && window.Rhythm.placementModel;
      restored = P.restoreTask(S.placementModel, id, 'pm_restore_' + Date.now().toString(36) + '_', t.est);
      if (!restored.ok) {
        ZX.ui.toast(restored.reason, 'warn');
        return;
      }
    }
    settleCommit(function () {
      if (restored) {
        S.placementModel = restored.model;
        S.syncPlacementProjection();
      }
      t.skipped = false;
      t.skipReason = null;
      t.skippedAt = null;
    }, function () {
      ZX.render({ skipOverlaySave: true });
      /* 全量重绘会丢焦点：放回同项的「恢复」按钮（该按钮存在时） */
      U.refocus(U.$('[data-sc="restore"][data-id="' + id + '"]'));
      ZX.ui.toast('已恢复', 'ok');
    }, function () {
      ZX.ui.toast('恢复未能保存，本次变更已回滚', 'warn');
    });
  }

  /* 今日暂缓的统一恢复：只清暂缓元数据，不改任务、计划日期或其他退役保护。 */
  function restoreDeferred(id) {
    var t = task(id);
    if (!t || !t.deferred) return false;
    function success() {
      ZX.render({ skipOverlaySave: true });
      ZX.ui.toast('已恢复 · 计划日期未变', 'ok');
      say('<p>已恢复：<b>' + U.esc(t.title) + '</b>。仅清除今日暂缓，未修改计划日期。</p>', '执行 · 恢复');
      return true;
    }
    function fail() {
      ZX.ui.toast('恢复未能保存，本次变更已回滚', 'warn');
      return false;
    }
    var transaction;
    try {
      transaction = commitState(function () {
        delete t.deferred;
        delete t.deferredTo;
        delete t.deferredAt;
        delete t.deferredReason;
      });
    } catch (e) { return fail(); }
    if (transaction && typeof transaction.then === 'function') return transaction.then(success, fail);
    return success();
  }

  function toggleSkipped() {
    var S = ZX.state;
    S.skippedOpen = !S.skippedOpen;
    ZX.render();
    U.refocus(U.$('[data-sc="skipped-toggle"]'));
  }

  /* ---------- 补录 ---------- */
  /* preferId：来源任务（如无计时的「结束」转入），在待办中时预选 */
  function openBackfill(preferId) {
    var S = ZX.state;
    if (!ZX.ui) return;
    var todo = activeTasks().filter(function (t) { return !t.done; });
    if (!todo.length) {
      ZX.ui.toast('今天的任务都已记录，无需补录', 'warn');
      return;
    }

    var taskId = todo.filter(function (t) { return t.id === preferId; })[0] ? preferId : todo[0].id;
    var date = todayKey();
    var mins = 30;
    var completion = 100;
    var ctl = null;

    var options = todo.map(function (t) {
      return '<option value="' + t.id + '"' + (t.id === taskId ? ' selected' : '') + '>' +
        U.esc(t.s) + ' · ' + U.esc(t.title) + '（' + U.hm(t.est) + '）</option>';
    }).join('');

    ctl = ZX.ui.sheet({
      eyebrow: 'EXEC / 补录',
      title: '补录一次执行',
      sub: '补录只写执行记录，不改任务的预估与达成率。',
      body: '<div class="field"><label>任务</label>' +
          '<select class="input sc-select" id="sc-bf-task">' + options + '</select></div>' +
        '<div class="row2f">' +
          '<div class="field"><label>日期</label>' +
            '<input class="input mono" type="date" id="sc-bf-date" value="' + date + '" max="' + date + '"></div>' +
          '<div class="field"><label>实际分钟</label>' +
            '<input class="input mono" type="number" id="sc-bf-min" min="1" max="600" step="5" value="' + mins + '"></div>' +
        '</div>' +
        '<div class="field"><label>完成度</label>' + segPct(100) + '</div>' +
        '<div class="notice sc-note">补录记为「补录」，不计入今日达成率，也不改任务工时。</div>',
      footer: ZX.ui.footNav({ ns: 'sc', act: 'save-backfill', label: '记录补录' }),
      onClose: function () { ctl = null; }
    });

    ctl.root.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-sc]') : null;
      if (!b || !ctl) return;

      if (b.dataset.sc === 'pct') {
        completion = U.num(b.dataset.v, 100);
        syncSeg(ctl.root, '#sc-pct', completion, true);
        return;
      }

      if (b.dataset.sc === 'save-backfill') {
        var selT = ctl.$('#sc-bf-task');
        var selD = ctl.$('#sc-bf-date');
        var selM = ctl.$('#sc-bf-min');
        taskId = (selT && selT.value) ? selT.value : taskId;
        date = (selD && selD.value) ? selD.value : date;
        mins = Math.min(600, Math.max(1, Math.round(U.num(selM && selM.value, 30))));

        var box = ctl;
        ctl = null;
        if (box) box.close('backfilled');
        commitBackfill(taskId, date, mins, completion);
      }
    });
  }

  function commitBackfill(taskId, date, mins, completion) {
    var t = task(taskId);
    var day = U.parseDay(date);
    mins = Math.round(Number(mins));
    completion = Math.round(Number(completion));
    if (!t || !day || day > U.today0() || !isFinite(mins) || mins < 1 || mins > 600 ||
        !isFinite(completion) || completion < 1 || completion > 100) {
      ZX.ui.toast('补录日期必须有效且不晚于今天，分钟和完成度需在范围内', 'warn');
      return false;
    }
    var startAt = day.getTime();
    var endAt = startAt + mins * 60000;

    function success() {
      ZX.render({ skipOverlaySave: true });
      ZX.ui.toast('已补录 ' + U.hm(mins));
      say('<p>已补录：<b>' + (t ? U.esc(t.title) : U.esc(taskId)) + '</b>，' + U.hm(mins) +
        ' · 完成度 ' + completion + '%。' +
        '<b>不计入达成率</b>，任务工时也保持不变。</p>', '执行 · 补录');
      return true;
    }
    function fail() {
      ZX.ui.toast('补录未能保存，本次变更已回滚', 'warn');
      return false;
    }
    var transaction;
    try {
      transaction = commitState(function () {
        record({
          taskId: taskId, startAt: startAt, endAt: endAt,
          minutes: mins, completion: completion,
          status: 'backfill', isBackfill: true
        });
      });
    } catch (e) { return fail(); }
    if (transaction && typeof transaction.then === 'function') return transaction.then(success, fail);
    return success();
  }

  /* ---------- 今日页按钮委托（不改 main.js） ---------- */
  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    var b = e.target.closest('[data-sc]');
    if (!b || b.closest('.ovl')) return;   /* 弹层内部事件由各自 sheet 处理 */
    var act = b.dataset.sc;

    if (act === 'pause') { togglePause(b.dataset.id); return; }
    if (act === 'skip') { openSkip(b.dataset.id); return; }
    if (act === 'restore') { restoreTask(b.dataset.id); return; }
    if (act === 'skipped-toggle') { toggleSkipped(); return; }
    if (act === 'backfill') { openBackfill(); return; }
  });

  ZX.flows = ZX.flows || {};
  /* 仅导出跨模块消费面（视图 / assistant / 测试锚点 record）；
     弹层装配件（openSkip / commitSkip / 补录族）由本文件 [data-sc] 委托内部使用 */
  ZX.flows.exec = {
    metrics: metrics,
    activeTasks: activeTasks,
    streakDays: streakDays,
    elapsedMin: elapsedMin,
    record: record,
    openRecord: openRecord,
    commitRecord: commitRecord,
    restoreDeferred: restoreDeferred
  };

  /* 供其他模块（assistant）复用的小工具 */
  ZX.exec = ZX.flows.exec;

})(window.ZX);
