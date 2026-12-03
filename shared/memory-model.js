/* Nova · 本地记忆候选领域模型；候选不是事实，采纳前不进入建议上下文。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    root.Rhythm = root.Rhythm || {};
    root.Rhythm.memoryModel = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CATEGORIES = ['preferred-slot', 'estimate-bias', 'interruption-pattern'];
  var STATUSES = ['candidate', 'accepted', 'rejected', 'conflict'];
  var SOURCES = ['execution-records', 'user-confirmed'];
  var FEELS = ['顺利', '吃力', '分心', '疲惫'];
  var SLOTS = ['08–12', '12–18', '18–22'];
  var WINDOW_MS = 30 * 86400000;
  var TTL_MS = 90 * 86400000;
  var SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
  var UNSAFE_TEXT = /[\u0000-\u001F\u007F]/;

  function isObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
  }

  function finite(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  }

  function normalizeOne(raw) {
    if (!isObject(raw)) throw new TypeError('记忆条目必须是对象');
    if (typeof raw.id !== 'string' || !SAFE_ID.test(raw.id)) throw new TypeError('记忆 ID 非法');
    if (CATEGORIES.indexOf(raw.category) < 0) throw new TypeError('记忆类别非法');
    if (STATUSES.indexOf(raw.status) < 0) throw new TypeError('记忆状态非法');
    if (SOURCES.indexOf(raw.sourceType) < 0) throw new TypeError('记忆来源非法');
    var content = typeof raw.content === 'string' ? raw.content.trim() : '';
    if (!content || content.length > 200 || UNSAFE_TEXT.test(content)) throw new TypeError('记忆内容必须为 1–200 字且不含控制字符');
    if (!isObject(raw.evidence) || !Array.isArray(raw.evidence.sessionIds) || raw.evidence.sessionIds.length > 50) {
      throw new TypeError('记忆证据结构非法');
    }
    var sessionIds = raw.evidence.sessionIds.map(function (id) {
      if (typeof id !== 'string' || !SAFE_ID.test(id)) throw new TypeError('证据会话 ID 非法');
      return id;
    });
    if (!Number.isSafeInteger(raw.evidence.count) || raw.evidence.count < 0 || raw.evidence.count > 1000 ||
        !Number.isSafeInteger(raw.evidence.windowDays) || raw.evidence.windowDays < 1 || raw.evidence.windowDays > 365) {
      throw new TypeError('记忆证据计数或时间窗非法');
    }
    if (!finite(raw.createdAt) || !finite(raw.updatedAt) || !finite(raw.expiresAt)) {
      throw new TypeError('记忆时间字段非法');
    }
    var metric = {};
    var sourceMetric = raw.evidence.metric || {};
    if (typeof sourceMetric.slot === 'string' && sourceMetric.slot && sourceMetric.slot.length <= 20 && !UNSAFE_TEXT.test(sourceMetric.slot)) metric.slot = sourceMetric.slot;
    if (FEELS.indexOf(sourceMetric.feel) >= 0) metric.feel = sourceMetric.feel;
    if (finite(sourceMetric.averageRatio)) metric.averageRatio = sourceMetric.averageRatio;
    if (typeof sourceMetric.share === 'number' && Number.isFinite(sourceMetric.share) && sourceMetric.share >= 0 && sourceMetric.share <= 1) metric.share = sourceMetric.share;
    var out = {
      id: raw.id,
      category: raw.category,
      content: content,
      sourceType: raw.sourceType,
      status: raw.status,
      evidence: {
        sessionIds: sessionIds,
        count: raw.evidence.count,
        windowDays: raw.evidence.windowDays,
        metric: metric
      },
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
      expiresAt: raw.expiresAt
    };
    if (typeof raw.fingerprint === 'string' && raw.fingerprint) {
      if (raw.fingerprint.length > 120 || UNSAFE_TEXT.test(raw.fingerprint)) throw new TypeError('记忆指纹非法');
      out.fingerprint = raw.fingerprint;
    }
    if (raw.goalType !== undefined) {
      if (typeof raw.goalType !== 'string' || !raw.goalType.trim() || raw.goalType.trim().length > 40 || UNSAFE_TEXT.test(raw.goalType)) {
        throw new TypeError('记忆目标类型非法');
      }
      out.goalType = raw.goalType.trim();
    }
    if (raw.conflictsWith !== undefined) {
      if (typeof raw.conflictsWith !== 'string' || !SAFE_ID.test(raw.conflictsWith)) throw new TypeError('冲突记忆引用非法');
      out.conflictsWith = raw.conflictsWith;
    }
    if (finite(raw.confirmedAt)) out.confirmedAt = raw.confirmedAt;
    return out;
  }

  function normalize(raw) {
    if (!Array.isArray(raw)) throw new TypeError('记忆必须是数组');
    var seen = Object.create(null);
    return raw.map(function (item) {
      var memory = normalizeOne(item);
      if (seen[memory.id]) throw new TypeError('记忆 ID 重复');
      seen[memory.id] = true;
      return memory;
    });
  }

  function active(raw, now) {
    if (!finite(now)) throw new TypeError('active 需要明确时间');
    return normalize(raw).filter(function (memory) {
      return memory.status === 'accepted' && memory.expiresAt > now;
    });
  }

  function forPrompt(raw, now, target) {
    if (!finite(now)) throw new TypeError('forPrompt 需要明确时间');
    var goalType = target && typeof target.goalType === 'string' ? target.goalType.trim() : '';
    return active(raw, now).filter(function (memory) {
      return memory.goalType === 'global' || (!!goalType && memory.goalType === goalType);
    }).slice(0, 3).map(function (memory) {
      return { id: memory.id, category: memory.category, content: memory.content };
    });
  }

  function slotOf(timestamp) {
    var hour = new Date(timestamp).getHours();
    if (hour >= 8 && hour < 12) return 0;
    if (hour >= 12 && hour < 18) return 1;
    if (hour >= 18 && hour < 22) return 2;
    return -1;
  }

  function scopeId(goalType) {
    if (!goalType) return 'unscoped';
    return 'scope_' + goalType.split('').map(function (char) {
      return char.charCodeAt(0).toString(16);
    }).join('_');
  }

  function stableHash(value) {
    var hash = 2166136261;
    for (var i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }

  function makeCandidate(fingerprint, category, content, evidence, metric, now, goalType, status, conflictsWith) {
    var out = {
      id: 'mem_' + fingerprint.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 80) + '_' + stableHash(fingerprint),
      category: category,
      content: content,
      sourceType: 'execution-records',
      status: status || 'candidate',
      evidence: {
        sessionIds: evidence.sessionIds,
        count: evidence.count,
        windowDays: 30,
        metric: metric
      },
      fingerprint: fingerprint,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + TTL_MS
    };
    if (goalType) out.goalType = goalType;
    if (conflictsWith) out.conflictsWith = conflictsWith;
    return out;
  }

  function round(value, digits) {
    var factor = Math.pow(10, digits);
    return Math.round(value * factor) / factor;
  }

  function median(values) {
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function uniqueVersions(rows) {
    var seen = Object.create(null);
    var out = [];
    rows.forEach(function (row) {
      var value = row.session && row.session.planVersion;
      if (typeof value !== 'string' || !value || value.length > 80 || UNSAFE_TEXT.test(value) || seen[value]) return;
      seen[value] = true;
      out.push(value);
    });
    return out.sort();
  }

  function attributionCounts(raw) {
    var out = {};
    if (!isObject(raw)) return out;
    ['计划过载', '执行中断', '效率不足', '外部干扰'].forEach(function (type) {
      var count = Number(raw[type]);
      if (Number.isSafeInteger(count) && count > 0) out[type] = Math.min(count, 100000);
    });
    return out;
  }

  function calibrationCard(id, type, title, detail, action, evidence, metric, rank) {
    return {
      id: id,
      type: type,
      title: title,
      detail: detail,
      action: action,
      evidence: evidence,
      metric: metric,
      rank: rank
    };
  }

  function calibrate(input, now) {
    if (!finite(now)) throw new TypeError('calibrate 需要明确时间');
    var src = input || {};
    var goalType = typeof src.goalType === 'string' ? src.goalType.trim() : '';
    var tasks = Array.isArray(src.tasks) ? src.tasks : [];
    var sessions = Array.isArray(src.sessions) ? src.sessions : [];
    var replanHistory = Array.isArray(src.replanHistory) ? src.replanHistory : [];
    var byId = Object.create(null);
    tasks.forEach(function (task) { if (task && task.id) byId[task.id] = task; });
    var valid = [];
    sessions.forEach(function (session) {
      if (!session || session.isBackfill || !SAFE_ID.test(session.id || '') || !byId[session.taskId]) return;
      var endAt = session.endAt !== undefined && session.endAt !== null ? session.endAt : session.startAt;
      if (!finite(endAt) || endAt < now - WINDOW_MS || endAt > now) return;
      var minutes = Number(session.minutes);
      var completion = Number(session.completion);
      if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(completion) || completion <= 0) return;
      var task = byId[session.taskId];
      var planned = [session.plannedEst, task.plannedEst, task.originalEst, task.est].filter(function (value) {
        return finite(value) && value > 0;
      })[0];
      var expected = planned ? planned * completion / 100 : 0;
      valid.push({
        session: session,
        endAt: endAt,
        minutes: minutes,
        completion: completion,
        ratio: expected > 0 ? minutes / expected : null
      });
    });

    var out = [];
    var scope = scopeId(goalType);
    var attribution = attributionCounts(src.attrCounts);
    var versions = uniqueVersions(valid);
    var ratios = valid.filter(function (row) { return row.ratio !== null; });
    if (ratios.length >= 3) {
      var values = ratios.map(function (row) { return row.ratio; });
      var average = values.reduce(function (total, value) { return total + value; }, 0) / values.length;
      var middle = median(values);
      var direction = middle >= 1.2 ? 'high' : middle <= 0.8 ? 'low' : '';
      if (direction) {
        var percent = Math.round(Math.abs(middle - 1) * 100);
        var fingerprint = 'calibration:estimate:' + direction + ':' + scope;
        var multiplier = direction === 'high'
          ? Math.min(1.5, Math.max(1.05, middle))
          : Math.max(0.75, Math.min(0.95, middle));
        out.push(calibrationCard(
          'cal_' + stableHash(fingerprint), 'estimate-' + direction,
          direction === 'high' ? '任务预估可能偏紧' : '任务预估可能偏松',
          '近 30 天 ' + ratios.length + ' 条记录的实际用时中位数比完成度折算预估' +
            (direction === 'high' ? '高约 ' : '低约 ') + percent + '%。',
          direction === 'high'
            ? '先在计划页逐项核对预估；确认后可手动上调相关任务工时。系统不会自动修改。'
            : '可在计划页收紧预估，把时间留给其他目标。系统不会自动修改。',
          { sessionIds: ratios.map(function (row) { return row.session.id; }).slice(0, 50), count: ratios.length, windowDays: 30, planVersions: versions },
          { averageRatio: round(average, 3), medianRatio: round(middle, 3), suggestedMultiplier: round(multiplier, 2), attributionCounts: attribution },
          direction === 'high' ? 1 : 4
        ));
      }
    }

    if (valid.length >= 3) {
      var completionAverage = valid.reduce(function (total, row) { return total + row.completion; }, 0) / valid.length;
      if (completionAverage < 60) {
        var completionFingerprint = 'calibration:completion:' + scope;
        out.push(calibrationCard(
          'cal_' + stableHash(completionFingerprint), 'completion-risk', '完成率偏低，计划可能过载',
          '近 30 天 ' + valid.length + ' 条记录的平均完成度为 ' + Math.round(completionAverage) + '%，低于 60%。',
          '优先减少每周任务量或拆小单次任务，不要直接用重排填补。',
          { sessionIds: valid.map(function (row) { return row.session.id; }).slice(0, 50), count: valid.length, windowDays: 30, planVersions: versions },
          { averageCompletion: round(completionAverage, 1), attributionCounts: attribution }, 2
        ));
      }
    }

    var replans = replanHistory.filter(function (entry) {
      return entry && finite(entry.at) && entry.at >= now - WINDOW_MS && entry.at <= now;
    });
    var undone = replans.filter(function (entry) { return entry.undone === true; }).length;
    if (replans.length >= 3 && undone / replans.length >= 0.4) {
      var replanFingerprint = 'calibration:replan:' + scope;
      var replanVersions = uniqueVersions(replans.map(function (entry) {
        return { session: { planVersion: entry.planVersionAfterUndo } };
      }));
      out.push(calibrationCard(
        'cal_' + stableHash(replanFingerprint), 'replan-friction', '重排撤销偏多，先校准约束',
        '近 30 天重排 ' + replans.length + ' 次，其中 ' + undone + ' 次被撤销（' + Math.round(undone / replans.length * 100) + '%）。',
        '检查可用时段、锁定任务与估时，再决定是否调整每周投入。',
        { sessionIds: [], count: replans.length, windowDays: 30, planVersions: replanVersions },
        { replanTotal: replans.length, replanUndone: undone, undoRate: round(undone / replans.length, 3), attributionCounts: attribution }, 3
      ));
    }

    var zeroDays = Number(src.consecutiveZeroDays);
    if (Number.isSafeInteger(zeroDays) && zeroDays >= 2) {
      var interruptionFingerprint = 'calibration:interruption:' + scope;
      out.push(calibrationCard(
        'cal_' + stableHash(interruptionFingerprint), 'interruption-risk', '连续中断，先降载再重排',
        '已连续 ' + zeroDays + ' 天无有效执行记录。',
        '优先使用挽救流程压缩或顺延，避免继续增加任务。',
        { sessionIds: [], count: zeroDays, windowDays: 30, planVersions: [] },
        { consecutiveZeroDays: zeroDays, attributionCounts: attribution }, 5
      ));
    }

    return out.sort(function (a, b) { return a.rank - b.rank || a.id.localeCompare(b.id); }).slice(0, 3);
  }

  function generate(input, existing, now) {
    if (!finite(now)) throw new TypeError('generate 需要明确时间');
    var src = input || {};
    var at = now;
    var goalType = typeof src.goalType === 'string' ? src.goalType.trim() : '';
    var tasks = Array.isArray(src.tasks) ? src.tasks : [];
    var sessions = Array.isArray(src.sessions) ? src.sessions : [];
    var byId = Object.create(null);
    tasks.forEach(function (task) { if (task && task.id) byId[task.id] = task; });
    var valid = [];
    sessions.forEach(function (session) {
      if (!session || session.isBackfill || !SAFE_ID.test(session.id || '') || !byId[session.taskId]) return;
      var endAt = session.endAt !== undefined && session.endAt !== null ? session.endAt : session.startAt;
      if (!finite(endAt) || endAt < at - WINDOW_MS || endAt > at) return;
      var minutes = Number(session.minutes);
      var completion = Number(session.completion);
      if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(completion) || completion <= 0) return;
      valid.push({ session: session, task: byId[session.taskId], endAt: endAt, minutes: minutes });
    });
    var current = normalize(existing || []);
    var known = Object.create(null);
    current.forEach(function (memory) {
      if (memory.fingerprint && memory.expiresAt > at && memory.status !== 'rejected') known[memory.fingerprint] = true;
    });
    var out = [];
    var scope = scopeId(goalType);

    var slotCounts = [{ count: 0, ids: [] }, { count: 0, ids: [] }, { count: 0, ids: [] }];
    valid.forEach(function (row) {
      var slot = slotOf(row.session.startAt !== undefined ? row.session.startAt : row.endAt);
      if (slot < 0) return;
      slotCounts[slot].count++;
      slotCounts[slot].ids.push(row.session.id);
    });
    var topSlot = 0;
    for (var i = 1; i < slotCounts.length; i++) if (slotCounts[i].count > slotCounts[topSlot].count) topSlot = i;
    var slotEvidence = slotCounts[topSlot];
    var slotFingerprint = 'preferred-slot:' + topSlot + ':' + scope;
    if (!known[slotFingerprint] && slotEvidence.count >= 3 && slotEvidence.count / valid.length >= 0.6) {
      out.push(makeCandidate(slotFingerprint, 'preferred-slot',
        '近期在 ' + SLOTS[topSlot] + ' 时段的执行记录较多（' + slotEvidence.count + '/' + valid.length + '）',
        { sessionIds: slotEvidence.ids, count: slotEvidence.count }, { slot: SLOTS[topSlot], share: slotEvidence.count / valid.length }, at, goalType));
    }

    var ratios = [];
    valid.forEach(function (row) {
      var planned = Number(row.task.plannedEst);
      var completion = Number(row.session.completion);
      var expected = planned > 0 && completion > 0 ? planned * completion / 100 : 0;
      if (Number.isFinite(expected) && expected > 0) ratios.push({ id: row.session.id, ratio: row.minutes / expected });
    });
    if (ratios.length >= 3) {
      var sum = ratios.reduce(function (total, row) { return total + row.ratio; }, 0);
      var average = sum / ratios.length;
      var direction = average >= 1.2 ? 'high' : average <= 0.8 ? 'low' : '';
      var estimateFingerprint = direction ? 'estimate-bias:' + direction + ':' + scope : '';
      var conflictWith = null;
      if (direction) {
        current.some(function (memory) {
          if (memory.status !== 'accepted' || memory.expiresAt <= at || memory.category !== 'estimate-bias') return false;
          var ratio = memory.evidence.metric.averageRatio;
          var opposite = direction === 'high' ? ratio <= 0.8 : ratio >= 1.2;
          if (!opposite) return false;
          conflictWith = memory.id;
          return true;
        });
      }
      if (direction && !known[estimateFingerprint]) {
        var percent = Math.round(Math.abs(average - 1) * 100);
        out.push(makeCandidate(estimateFingerprint, 'estimate-bias',
          direction === 'high'
            ? '近期实际用时平均比预估高约 ' + percent + '%（' + ratios.length + ' 条记录）'
            : '近期实际用时平均比预估低约 ' + percent + '%（' + ratios.length + ' 条记录）',
          { sessionIds: ratios.map(function (row) { return row.id; }), count: ratios.length }, { averageRatio: average }, at, goalType,
          conflictWith ? 'conflict' : 'candidate', conflictWith));
      }
    }

    var feelCounts = Object.create(null);
    FEELS.forEach(function (feel) { feelCounts[feel] = { count: 0, ids: [] }; });
    valid.forEach(function (row) {
      var feel = row.session.feel;
      if (feelCounts[feel]) {
        feelCounts[feel].count++;
        feelCounts[feel].ids.push(row.session.id);
      }
    });
    var topFeel = '';
    for (var f = 0; f < FEELS.length; f++) {
      var feel = FEELS[f];
      if (feelCounts[feel].count >= 3 && (!topFeel || feelCounts[feel].count > feelCounts[topFeel].count)) topFeel = feel;
    }
    var feelFingerprint = topFeel ? 'interruption-pattern:' + topFeel + ':' + scope : '';
    if (topFeel && !known[feelFingerprint] && feelCounts[topFeel].count / valid.length >= 0.5) {
      out.push(makeCandidate(feelFingerprint, 'interruption-pattern',
        '近期「' + topFeel + '」出现 ' + feelCounts[topFeel].count + ' 次（' + feelCounts[topFeel].count + '/' + valid.length + '）',
        { sessionIds: feelCounts[topFeel].ids, count: feelCounts[topFeel].count }, { feel: topFeel }, at, goalType));
    }

    return out.slice(0, 3);
  }

  return {
    CATEGORIES: CATEGORIES,
    STATUSES: STATUSES,
    SOURCES: SOURCES,
    WINDOW_DAYS: 30,
    TTL_DAYS: 90,
    normalize: normalize,
    active: active,
    forPrompt: forPrompt,
    calibrate: calibrate,
    generate: generate
  };
});
