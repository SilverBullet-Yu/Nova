/* Nova · 记忆候选管理；只生成候选，采纳前不进入建议上下文。 */
window.ZX = window.ZX || {};

(function (ZX) {
  'use strict';

  var U = ZX.util;
  var M = window.Rhythm && window.Rhythm.memoryModel;

  function currentGoalType() {
    var goal = ZX.state && ZX.state.goal;
    return goal ? (goal.type || goal.goalType || '') : '';
  }

  function memories() {
    var raw = ZX.state && Array.isArray(ZX.state.memory) ? ZX.state.memory : [];
    return M.normalize(raw);
  }

  function trace(id, category, status, action) {
    if (typeof U.agentTrace !== 'function') return;
    U.agentTrace({ tool: 'memory.' + action, stage: 'memory', status: status, draftId: id,
      source: 'local', intent: category, at: Date.now(),
      planVersion: ZX.state && ZX.state.currentPlanVersion ? ZX.state.currentPlanVersion() : null });
  }

  function commit(next, event, onSuccess) {
    var result;
    function complete() {
      if (event) trace(event.id, event.category, event.status, event.action);
      if (onSuccess) onSuccess();
    }
    try { result = ZX.state.transact(function () { ZX.state.memory = next; }); }
    catch (e) { ZX.ui.toast('记忆变更未能保存，已回滚', 'warn'); return false; }
    if (result && typeof result.then === 'function') {
      result.then(complete, function () { ZX.ui.toast('记忆变更未能保存，已回滚', 'warn'); });
    } else complete();
    return true;
  }

  function analyze() {
    var next = M.generate({
      goalType: currentGoalType(),
      sessions: ZX.state.sessions || [],
      tasks: ZX.state.tasks || [],
      attrCounts: ZX.state.attrCounts || {}
    }, memories(), Date.now());
    if (!next.length) {
      ZX.ui.toast('近期记录不足以生成新候选；至少需要 3 条同模式非补录记录', 'warn');
      return;
    }
    var merged = memories();
    next.forEach(function (candidate) {
      var index = merged.findIndex(function (memory) { return memory.id === candidate.id; });
      if (index >= 0) merged[index] = candidate;
      else merged.push(candidate);
    });
    commit(merged, null, function () {
      ZX.ui.toast('已生成 ' + next.length + ' 条候选；采纳前不会用于建议', 'ok');
      ZX.render({ skipOverlaySave: true });
    });
  }

  function find(id) {
    return memories().filter(function (memory) { return memory.id === id; })[0] || null;
  }

  function setStatus(id, status) {
    var current = find(id);
    if (!current || current.status === status) return;
    if (current.status === 'conflict' && status === 'accepted') return replaceConflict(id);
    var now = Date.now();
    var next = memories().map(function (memory) {
      if (memory.id !== id) return memory;
      var updated = Object.assign({}, memory, {
        status: status,
        sourceType: status === 'accepted' ? 'user-confirmed' : memory.sourceType,
        confirmedAt: status === 'accepted' ? now : memory.confirmedAt,
        updatedAt: now
      });
      if (status === 'accepted') {
        updated.goalType = current.goalType || currentGoalType();
        updated.expiresAt = now + M.TTL_DAYS * 86400000;
      }
      return updated;
    });
    commit(next, { id: id, category: current.category, status: status, action: status === 'accepted' ? 'accept' : 'reject' }, function () {
      ZX.ui.toast(status === 'accepted' ? '已采纳；后续建议可引用这条记忆' : '已拒绝；不会进入建议上下文', 'ok');
      ZX.render({ skipOverlaySave: true });
    });
  }

  function replaceConflict(id) {
    var current = find(id);
    if (!current || current.status !== 'conflict') return;
    var now = Date.now();
    var next = memories().filter(function (memory) {
      return memory.id !== current.conflictsWith;
    }).map(function (memory) {
      if (memory.id !== id) return memory;
      return Object.assign({}, memory, {
        status: 'accepted', sourceType: 'user-confirmed', confirmedAt: now,
        updatedAt: now, expiresAt: now + M.TTL_DAYS * 86400000,
        goalType: current.goalType || currentGoalType()
      });
    });
    commit(next, { id: id, category: current.category, status: 'accepted', action: 'replace' }, function () {
      ZX.ui.toast('已用新证据替换冲突记忆', 'ok');
      ZX.render({ skipOverlaySave: true });
    });
  }

  function remove(id) {
    var current = find(id);
    if (!current) return;
    commit(memories().filter(function (memory) { return memory.id !== id; }),
      { id: id, category: current.category, status: 'deleted', action: 'delete' }, function () {
        ZX.ui.toast('记忆已删除', 'ok');
        ZX.render({ skipOverlaySave: true });
      });
  }

  function edit(id) {
    var current = find(id);
    if (!current) return;
    var options = ['global', '考研', '考公', '项目导学'].map(function (type) {
      var selected = (current.goalType || '') === type ? ' selected' : '';
      return '<option value="' + type + '"' + selected + '>' + (type === 'global' ? '全局可用' : type) + '</option>';
    }).join('');
    var ctl = ZX.ui.sheet({
      eyebrow: 'MEMORY / 纠正',
      title: '纠正记忆内容与范围',
      sub: '只修改这条记忆的表述和适用范围，不改变证据记录。',
      body: '<div class="field"><label for="memoryContent">记忆内容</label>' +
        '<input class="input" id="memoryContent" maxlength="200" value="' + U.esc(current.content) + '" autofocus></div>' +
        '<div class="field"><label for="memoryGoalType">适用范围</label><select class="input" id="memoryGoalType">' +
        '<option value=""' + (current.goalType ? '' : ' selected') + '>请确认范围</option>' + options + '</select></div>',
      footer: '<button class="btn ghost" data-memory-edit-cancel>取消</button><button class="btn" data-memory-edit-save>保存纠正</button>'
    });
    ctl.$('[data-memory-edit-cancel]').addEventListener('click', function () { ctl.close('cancelled'); });
    ctl.$('[data-memory-edit-save]').addEventListener('click', function () {
      var content = String(ctl.$('#memoryContent').value || '').trim();
      var goalType = String(ctl.$('#memoryGoalType').value || '');
      if (!content || content.length > 200) { ZX.ui.toast('记忆内容需为 1–200 字', 'warn'); return; }
      if (!goalType) { ZX.ui.toast('请确认记忆的适用范围', 'warn'); return; }
      var now = Date.now();
      var next = memories().map(function (memory) {
        return memory.id === id ? Object.assign({}, memory, {
          content: content, goalType: goalType, sourceType: 'user-confirmed',
          updatedAt: now, expiresAt: now + M.TTL_DAYS * 86400000
        }) : memory;
      });
      commit(next, { id: id, category: current.category, status: current.status, action: 'edit' }, function () {
        ctl.close('saved');
        ZX.ui.toast('记忆内容与范围已纠正', 'ok');
        ZX.render({ skipOverlaySave: true });
      });
    });
  }

  function statusLabel(memory, now) {
    if (memory.expiresAt <= now) return '已过期';
    return { candidate: '待确认', accepted: '已采纳', rejected: '已拒绝', conflict: '冲突' }[memory.status];
  }

  function evidenceLabel(memory) {
    var evidence = memory.evidence;
    var metric = evidence.metric || {};
    var extra = '';
    if (metric.slot) extra = ' · ' + metric.slot;
    else if (metric.feel) extra = ' · ' + metric.feel;
    else if (Number.isFinite(metric.averageRatio)) extra = ' · 平均 ' + Math.round(metric.averageRatio * 100) + '%';
    return evidence.count + ' 条记录 · 近 ' + evidence.windowDays + ' 天' + extra;
  }

  function confidenceLabel(memory) {
    return memory.evidence.count >= 5
      ? '基于 ' + memory.evidence.count + ' 条记录，仍需持续观察'
      : '基于 ' + memory.evidence.count + ' 条记录，样本较少，仅供参考';
  }

  function actionsHtml(memory, now) {
    if (memory.expiresAt <= now) return '<button type="button" class="btn ghost" data-memory-act="delete" data-memory-id="' + U.esc(memory.id) + '">删除</button>';
    if (memory.status === 'conflict') {
      return '<button type="button" class="btn" data-memory-act="replace" data-memory-id="' + U.esc(memory.id) + '">替换旧记忆</button>' +
        '<button type="button" class="btn ghost" data-memory-act="reject" data-memory-id="' + U.esc(memory.id) + '">拒绝</button>' +
        '<button type="button" class="btn ghost" data-memory-act="delete" data-memory-id="' + U.esc(memory.id) + '">删除</button>';
    }
    if (memory.status === 'candidate') {
      return '<button type="button" class="btn" data-memory-act="accept" data-memory-id="' + U.esc(memory.id) + '">采纳</button>' +
        '<button type="button" class="btn ghost" data-memory-act="reject" data-memory-id="' + U.esc(memory.id) + '">拒绝</button>';
    }
    if (memory.status === 'accepted') {
      return '<button type="button" class="btn ghost" data-memory-act="edit" data-memory-id="' + U.esc(memory.id) + '">纠正</button>' +
        '<button type="button" class="btn ghost" data-memory-act="delete" data-memory-id="' + U.esc(memory.id) + '">删除</button>';
    }
    return '<button type="button" class="btn ghost" data-memory-act="delete" data-memory-id="' + U.esc(memory.id) + '">删除</button>';
  }

  function calibrationEvidenceLabel(item) {
    var metric = item.metric || {};
    var evidence = item.evidence || {};
    var label = evidence.count + ' 条记录 · 近 ' + evidence.windowDays + ' 天';
    if (item.type === 'estimate-high' || item.type === 'estimate-low') {
      label += ' · 中位比值 ' + Math.round(metric.medianRatio * 100) + '%';
    } else if (item.type === 'completion-risk') {
      label += ' · 平均完成度 ' + Math.round(metric.averageCompletion) + '%';
    } else if (item.type === 'replan-friction') {
      label = metric.replanTotal + ' 次重排 · ' + metric.replanUndone + ' 次撤销';
    } else if (item.type === 'interruption-risk') {
      label = '连续 ' + metric.consecutiveZeroDays + ' 天无记录';
    }
    if (evidence.planVersions && evidence.planVersions.length) label += ' · ' + evidence.planVersions.length + ' 个计划版本';
    var counts = metric.attributionCounts || {};
    var top = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || a.localeCompare(b); })[0];
    if (top) label += ' · ' + top + ' ' + counts[top] + ' 次';
    return label;
  }

  function calibrationSectionHtml() {
    var suggestions = M.calibrate({
      goalType: currentGoalType(),
      tasks: ZX.state.tasks || [],
      sessions: ZX.state.sessions || [],
      replanHistory: ZX.state.replanHistory || [],
      consecutiveZeroDays: ZX.state.consecutiveZeroDays || 0,
      attrCounts: ZX.state.attrCounts || {}
    }, Date.now());
    var cards = suggestions.map(function (item) {
      return '<div class="ecard" data-calibration-type="' + U.esc(item.type) + '"><div class="ecard-h"><b>' + U.esc(item.title) + '</b>' +
        '<span class="tag warn">只读建议</span></div><div class="ecard-b">' +
        '<div class="erow"><span class="k">依据</span><span class="why">' + U.esc(item.detail) + '</span></div>' +
        '<div class="erow"><span class="k">证据</span><span class="why">' + U.esc(calibrationEvidenceLabel(item)) + '</span></div>' +
        '<div class="erow"><span class="k">下一步</span><span class="why">' + U.esc(item.action) + '</span></div></div>' +
        '<div class="ecard-f"><span class="sd-data-n">不自动修改任务估时、计划或引擎规则</span></div></div>';
    }).join('');
    return '<div class="sec-h"><span class="n">01</span><span class="t">执行校准</span><span class="rule"></span><span class="r">本地 · 只读建议</span></div>' +
      '<div class="panel"><div class="panel-b">' +
      '<p class="pref-note">根据近 30 天非补录执行记录、计划版本与重排撤销历史实时计算。只提供可审查建议，不自动修改任务估时、计划或引擎规则，也不发送到云端。</p>' +
      (cards || '<div class="empty">近期记录不足或暂未发现稳定偏差。继续记录后，可随时回来查看。</div>') +
      '</div></div>';
  }

  function sectionHtml() {
    var now = Date.now();
    var list = memories().slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    var cards = list.map(function (memory) {
      return '<div class="ecard"><div class="ecard-h"><b>' + U.esc(memory.content) + '</b>' +
        '<span class="tag ' + (memory.status === 'accepted' && memory.expiresAt > now ? 'ok' : 'warn') + '">' + statusLabel(memory, now) + '</span></div>' +
        '<div class="ecard-b"><div class="erow"><span class="k">证据</span><span class="why">' + U.esc(evidenceLabel(memory)) + '</span></div>' +
        '<div class="erow"><span class="k">置信说明</span><span class="why">' + U.esc(confidenceLabel(memory)) + '</span></div>' +
        '<div class="erow"><span class="k">来源</span><span class="why">' + (memory.sourceType === 'user-confirmed' ? '用户确认 / 纠正' : '执行记录统计候选') + '</span></div>' +
        '<div class="erow"><span class="k">范围</span><span class="why">' + (memory.goalType === 'global' ? '全局可用' : U.esc(memory.goalType || '待重新确认')) + '</span></div></div>' +
        '<div class="ecard-f">' + actionsHtml(memory, now) + '</div></div>';
    }).join('');
    return '<div class="sec-h"><span class="n">02</span><span class="t">记忆与候选</span><span class="rule"></span><span class="r">本地 · 可撤销</span></div>' +
      '<div class="panel"><div class="panel-b">' +
      '<p class="pref-note">只分析近 30 天非补录执行记录。候选必须由你采纳才会进入后续建议；拒绝、删除或过期后不再使用。开启云模型时，已采纳记忆可能随聚合建议上下文发送。</p>' +
      '<div class="sd-data-act"><button type="button" class="btn" data-memory-act="analyze">分析近期执行记录</button>' +
      '<span class="sd-data-n">样本不足时不生成 · 每条保留证据与时间窗</span></div>' +
      (cards || '<div class="empty">暂无记忆候选。继续记录后，可主动分析近期记录。</div>') +
      '</div></div>';
  }

  document.addEventListener('click', function (event) {
    var button = event.target && event.target.closest ? event.target.closest('[data-memory-act]') : null;
    if (!button) return;
    var act = button.dataset.memoryAct;
    var id = button.dataset.memoryId || '';
    if (act === 'analyze') analyze();
    else if (act === 'accept') setStatus(id, 'accepted');
    else if (act === 'reject') setStatus(id, 'rejected');
    else if (act === 'replace') replaceConflict(id);
    else if (act === 'edit') edit(id);
    else if (act === 'delete') remove(id);
  });

  ZX.flows = ZX.flows || {};
  ZX.flows.memory = {
    analyze: analyze,
    accept: function (id) { setStatus(id, 'accepted'); },
    reject: function (id) { setStatus(id, 'rejected'); },
    replace: replaceConflict,
    edit: edit,
    remove: remove,
    active: function () { return M.active(memories(), Date.now()); },
    forPrompt: function (target) { return M.forPrompt(memories(), Date.now(), target || { goalType: currentGoalType() }); },
    calibrationSectionHtml: calibrationSectionHtml,
    sectionHtml: sectionHtml
  };
})(window.ZX);
