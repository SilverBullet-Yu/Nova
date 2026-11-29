/* 首页今日摘要：启动锚点 + 任务时间速览，只读取状态，不改写业务状态。
   统计口径只在今日页 KPI 与数据页展示——这里不再重复同一组数字（exec.metrics）。 */
window.ZX = window.ZX || {};
(function (ZX) {
  'use strict';

  /* 「现在 / 下一个」锚点：对话页单一入口，开始不离开本页（data-act 委托到 startTask）。
     只读取状态；沙箱缺 assistant / state 时静默跳过。 */
  function nowNextHtml(list) {
    var S = ZX.state;
    var A = ZX.assistant;
    if (!S || !A || typeof A.currentSlotTask !== 'function') return '';
    var esc = ZX.util.esc;
    if (S.running) {
      var run = (S.tasks || []).filter(function (x) { return x.id === S.running; })[0];
      if (run) {
        return '<article class="home-task"><span class="home-time">正在计时</span><strong>' +
          esc(run.title || run.s || '任务') + '</strong><span class="home-time">今日页可见计时与暂停</span></article>';
      }
      return '';
    }
    var slot = A.currentSlotTask();
    if (slot) {
      return '<article class="home-task"><span class="home-time">现在时段</span><strong>' +
        esc(slot.title || slot.s || '任务') + '</strong>' +
        '<button type="button" class="btn mini" data-act="start" data-id="' + esc(slot.id) + '">开始计时</button></article>';
    }
    var next = list.filter(function (t) { return !t.skipped && !t.deferred; })[0];
    if (next) {
      return '<article class="home-task"><span class="home-time">下一个</span><strong>' +
        esc(next.title || next.s || '任务') + '</strong>' +
        '<button type="button" class="btn mini" data-act="start" data-id="' + esc(next.id) + '">开始计时</button></article>';
    }
    return '';
  }

  function render() {
    var exec = ZX.flows.exec;
    var list = exec.activeTasks().filter(function (t) { return !t.done; });
    if (!list.length) return nowNextHtml([]) + '<p class="home-empty">今日暂无待办任务</p>';
    return nowNextHtml(list) + list.map(function (t) {
      var title = t.title || t.subject || t.s || '未命名任务';
      var time = t.time ? '<span class="home-time">' + ZX.util.esc(t.time) + '</span>' : '<span class="home-time">时间未设置</span>';
      return '<article class="home-task">' + time + '<strong>' + ZX.util.esc(title) + '</strong></article>';
    }).join('');
  }
  ZX.homeSummary = { render: render };
})(window.ZX);
