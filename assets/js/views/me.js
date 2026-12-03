/* =========================================================
   诺瓦 Nova · 我的视图
   ========================================================= */
window.ZX = window.ZX || {};

(function (ZX) {
  'use strict';

  var U = ZX.util;

  var DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  var SLOTS = ['08–12', '12–18', '18–22', '22–24'];

  /* ---------- 画像与来源（PRD P0 显式画像基础治理） ----------
     只展示用户明确提供或确认的画像项与来源，不展示推断；删除走既有
     remove-goal（source='removed'）与 avail「恢复默认」，无新增写路径。 */
  function goalSourceLabel(goal) {
    if (!goal) return '未标注';
    if (goal.source === 'removed') return '已删除 · 7 天内可恢复';
    if (goal.source === 'user') return '用户设置';
    if (goal.source === 'clarify') return '澄清确认';
    /* 种子示例目标（g_2027 · 考研 demo）：如实标注，不冒充用户设置 */
    if (!goal.source && goal.id === 'g_2027') return '示例数据 · 可清空后换成自己的目标';
    return '未标注';
  }

  function profileRow(n, value, sub, action) {
    return '<div class="row2"><span class="k">' + n + '</span>' +
      '<span class="v">' + U.esc(String(value)) +
      (sub ? '<em style="font-style:normal;color:var(--txt3)"> · ' + U.esc(sub) + '</em>' : '') +
      '</span>' + (action || '') + '</div>';
  }

  function timezoneSourceLabel(S) {
    var current = S.placementModel && S.placementModel.timezone;
    if (!current) return '未记录';
    var local = null;
    try { local = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* 使用系统采集兜底 */ }
    return local && current !== local ? '用户校正 · 参与排程日期计算' : '系统采集 · 参与排程日期计算';
  }

  function me() {
    var S = ZX.state;
    var SET = ZX.flows.settings;
    var grid = SET.grid();
    var sum = SET.summaryHtml();
    var trash = SET.restoreInfo();

    return '<div class="wrap">' +
      '<div class="vhead"><div>' +
        '<div class="eyebrow">关于 · ' + U.esc(S.user.name) + '</div>' +
        '<h1>我的<span class="sub">可用时段与通知策略</span></h1>' +
      '</div><div class="vstats">' +
        '<div class="vs"><span>周可用</span><b>' + U.num(S.feas.weeklyH, 0) + ' h</b></div>' +
        '<div class="vs"><span>每日上限</span><b>' + S.user.dailyCapMin + ' min</b></div>' +
        '<div class="vs"><span>高效时段</span><b>未分析</b></div>' +
      '</div></div>' +

      (S.localLoadError ? '<div class="banner sd-restore" role="alert">' +
        '<div><div class="bt">本地数据加载失败</div>' +
        '<div class="bs">' + U.esc(S.localLoadError.message) + ' · 原数据已保留且暂停覆盖</div></div>' +
        '<span class="spacer"></span>' +
        '<button type="button" class="btn sd-restore-btn" data-act="import-backup">导入完整备份</button>' +
      '</div>' : '') +

      (trash ? '<div class="banner sd-restore">' +
        '<div><div class="bt">删除的数据还能恢复，剩 ' + trash.daysLeft + ' 天</div>' +
        '<div class="bs">计划 / 记录 / 目标 / 可用时段 · 超过 7 天自动清除</div></div>' +
        '<span class="spacer"></span>' +
        '<button class="btn sd-restore-btn" data-act="trash-restore">恢复已删除数据（剩 ' + trash.daysLeft + ' 天）</button>' +
      '</div>' : '') +

      '<div class="sec-h"><span class="n">00</span><span class="t">画像与来源</span><span class="rule"></span><span class="r">只含你确认的内容</span></div>' +
      '<div class="panel"><div class="panel-b">' +
        profileRow('阶段目标',
          (S.goal && S.goal.source !== 'removed' && S.goal.name && String(S.goal.name).trim())
            ? String(S.goal.name) : '未设置',
          goalSourceLabel(S.goal),
          (S.goal && S.goal.source !== 'removed' && S.goal.name && String(S.goal.name).trim())
            ? '<button type="button" class="btn ghost" data-act="edit-goal">编辑</button>' : '') +
        profileRow('每周可用时段',
          ({ default: '默认模板', user: '用户设置', legacy: '旧版设置' }[S.availSource] || '来源未知'),
          '7 × 4 时间带',
          '<button type="button" class="btn ghost" data-act="edit-availability">编辑时段</button>') +
        profileRow('时区',
          (S.placementModel && S.placementModel.timezone) ? S.placementModel.timezone : '未记录',
          timezoneSourceLabel(S),
          S.placementModel ? '<button type="button" class="btn ghost" data-act="edit-timezone">编辑时区</button>' : '') +
        '<p class="pref-note">画像只包含你明确提供或确认的内容，可逐项编辑；删除阶段目标后不再用于排程、挽救与建议（7 天内可经备份恢复）。不会把统计推断写入画像。</p>' +
      '</div></div>' +

      (ZX.flows && ZX.flows.memory ? ZX.flows.memory.calibrationSectionHtml() : '') +
      (ZX.flows && ZX.flows.memory ? ZX.flows.memory.sectionHtml() : '') +

      '<div class="sec-h"><span class="n">03</span><span class="t">可用时段</span><span class="rule"></span><span class="r">7 × 4 时间带</span></div>' +
      '<div class="panel"><div class="panel-b">' +
        '<div class="sd-avail-top"><span class="sd-avail-sum">' + sum + '</span>' +
          '<span class="sd-avail-tag">22–24 静默</span></div>' +
        '<div class="sd-avail-grid" role="group" aria-label="每周可用时段">' +
          '<span class="sd-hd"></span>' +
          SLOTS.map(function (s, i) {
            return '<span class="sd-hd' + (i === 3 ? ' silent' : '') + '">' + s + (i === 3 ? '<em>静默</em>' : '') + '</span>';
          }).join('') +
          grid.map(function (row, d) {
            return '<span class="sd-row-d">' + DAYS[d] + '</span>' +
              row.map(function (on, s) { return cell(d, s, on); }).join('');
          }).join('') +
        '</div>' +
        '<div class="sd-avail-ops">' +
          '<button class="btn" data-act="avail-bulk" data-kind="copy">复制周一到工作日</button>' +
          '<button class="btn" data-act="avail-bulk" data-kind="clear">全部清空</button>' +
          '<button class="btn" data-act="avail-bulk" data-kind="reset">恢复默认</button>' +
        '</div>' +
        '<p class="sd-avail-note">22:00–08:00 为夜间静默，不可开启。</p>' +
      '</div></div>' +

      '<div class="sec-h"><span class="n">04</span><span class="t">通知策略</span><span class="rule"></span><span class="r">分级可关</span></div>' +
      '<div class="panel"><div class="panel-b">' +
        '<div class="notice" style="margin-bottom:10px">提醒都在打开应用时检查，只在对话页说一次，不后台推送。</div>' +
        swRow('每日提醒', '打开时检查 · 19:00 后今日无记录则提示', 'daily') +
        swRow('周报', '周日 20:00 后打开时提示复盘入口', 'weekly') +
        swRow('时段提醒', '任务时段到点未开始时轻提示', 'alert') +
        swRow('中断挽救', '连续 ' + ZX.flows.rescue.THRESHOLD + ' 天无记录 · 今日页横幅，可关', 'rescue') +
        '<div class="sw"><div><span class="n">夜间静默</span><small>22:00–08:00 · 不排程也不提醒</small></div><span class="spacer"></span><span class="tg on lock" aria-hidden="true"></span></div>' +
      '</div></div>' +

      ZX.ui.fold('me:data', {
        title: '数据与隐私',
        meta: S.exportLog ? '上次导出 ' + S.exportLog.rows + ' 行' : '本地主数据 · 完整备份',
        body:
          '<p class="pref-note">计划、执行记录、目标与可用时段只保存在本机浏览器。云模型默认关闭；配置 LLM 服务商并主动开启后，仅发送澄清文本、需求画像、最近 6 轮路由上下文与聚合执行近况，不发送业务主数据、执行正文、token 或旧队列。离线时仍可计算、保存、计时和备份。</p>' +
          cloudLlmRow() +
          '<div class="row2"><span class="k">流程追踪</span><span class="v">本机最近 ' + (ZX.util && ZX.util.traceCount ? ZX.util.traceCount() : 0) + ' 条 · 脱敏</span></div>' +
          '<div class="row2"><span class="k">数据模式</span><span class="v">本地主数据</span></div>' +
          '<div class="row2"><span class="k">服务端角色</span><span class="v">仅计算辅助</span></div>' +
          '<div class="row2"><span class="k">旧队列</span><span class="v" id="opPending">' +
            (ZX.api.legacyPendingCount ? ZX.api.legacyPendingCount() : 0) + ' 项已隔离</span></div>' +
          '<div class="row2"><span class="k">离线可用</span><span class="v">读 / 写 / 计时 / 备份</span></div>' +
          (S.exportLog
            ? '<div class="row2"><span class="k">上次 CSV 导出</span><span class="v">' +
              U.esc(S.exportLog.filename) + ' · ' + S.exportLog.rows + ' 行</span></div>'
            : '') +
          '<div class="sd-data-act"><button type="button" class="btn" data-act="export">导出计划与记录</button>' +
            '<span class="sd-data-n">生成 CSV · 本机下载</span></div>' +
          '<div class="sd-data-act"><button type="button" class="btn" data-act="export-backup">导出完整备份</button>' +
            '<button type="button" class="btn" data-act="import-backup">导入完整备份</button>' +
            '<span class="sd-data-n">JSON · 覆盖前保留 7 天恢复 · 不含凭据与旧队列</span></div>' +
          '<div class="sd-danger">' +
            (ZX.settings && typeof ZX.settings.canRemoveGoal === 'function' && ZX.settings.canRemoveGoal(S.goal) && S.goal.name && String(S.goal.name).trim()
              ? '<button class="btn danger" data-act="remove-goal">删除阶段目标</button>'
              : '') +
            '<button class="btn danger" data-act="wipe">删除全部数据</button>' +
            '<span class="sd-danger-n">删除本机业务数据，旧队列与待复核记录保留隔离 · 7 天内可恢复</span>' +
          '</div>'
      }) +

      ZX.ui.fold('me:display', {
        title: '显示与动效',
        meta: '底纹 · 纸纹 · 动效 · 字号',
        body:
          fontRow() +
          prefRow('日程底纹', '背景方格纸 · 可关闭', 'grid') +
          prefRow('纸面纹理', '纤维质感 · 静纸模式', 'glow') +
          prefRow('界面动效', '弹层过渡 · 打字指示 · 计时刷新', 'motion') +
          '<p class="pref-note">偏好写入浏览器本地（localStorage），仅影响本机视觉；动效开关优先于系统「减少动态效果」——打开即播放，关闭即全部静止。</p>'
      }) +
    '</div>';
  }

  function cell(d, s, on) {
    var silent = s === 3;
    return '<button type="button" class="sd-cell' + (silent ? ' silent' : '') + '"' +
      ' data-act="avail" data-day="' + d + '" data-slot="' + s + '"' +
      ' aria-pressed="' + (on ? 'true' : 'false') + '"' +
      (silent ? ' title="夜间静默，不可排程" disabled aria-disabled="true"' : '') +
      ' aria-label="' + DAYS[d] + ' ' + SLOTS[s] +
      (silent ? '（夜间静默，不可排程）' : (on ? '（可排程）' : '（不可排程）')) + '"></button>';
  }

  function fontRow() {
    var f = ZX.util.prefs().font || '';
    var opts = [['', '标准'], ['m', '稍大'], ['l', '大']];
    return '<div class="sw"><div><span class="n">字号</span><small>正文字号 · 15 / 16 / 17 px</small></div>' +
      '<span class="spacer"></span>' +
      '<span class="seg sd-font" role="group" aria-label="字号">' +
        opts.map(function (o) {
          return '<button type="button" data-act="font" data-v="' + o[0] + '"' +
            ' class="' + (f === o[0] ? 'on' : '') + '"' +
            ' aria-pressed="' + (f === o[0] ? 'true' : 'false') + '">' + o[1] + '</button>';
        }).join('') +
      '</span></div>';
  }

  /* 开关统一用真 button（键盘可达），role=switch 同步状态 */
  function prefRow(n, sub, key) {
    var p = ZX.util.prefs();
    return '<div class="sw"><div><span class="n">' + n + '</span><small>' + sub + '</small></div>' +
      '<span class="spacer"></span><button type="button" class="tg ' + (p[key] ? 'on' : '') + '" data-act="pref" data-key="' + key + '"' +
      ' role="switch" aria-checked="' + (p[key] ? 'true' : 'false') + '" aria-label="' + n + '"></button></div>';
  }

  function swRow(n, sub, key) {
    var S = ZX.state;
    return '<div class="sw"><div><span class="n">' + n + '</span><small>' + sub + '</small></div>' +
      '<span class="spacer"></span><button type="button" class="tg ' + (S.notif[key] ? 'on' : '') + '" data-act="tg" data-key="' + key + '"' +
      ' role="switch" aria-checked="' + (S.notif[key] ? 'true' : 'false') + '" aria-label="' + n + '"></button></div>';
  }

  function cloudLlmRow() {
    var enabled = !!(ZX.util && typeof ZX.util.privacy === 'function' && ZX.util.privacy().cloudLlm);
    return '<div class="sw"><div><span class="n">云模型处理</span><small>默认关闭 · 主动开启后才会发送 LLM 请求</small></div>' +
      '<span class="spacer"></span><button type="button" class="tg ' + (enabled ? 'on' : '') + '" data-act="llm-consent"' +
      ' role="switch" aria-checked="' + (enabled ? 'true' : 'false') + '" aria-label="云模型处理"></button></div>';
  }

  ZX.views = ZX.views || {};
  ZX.views.me = me;

})(window.ZX);
