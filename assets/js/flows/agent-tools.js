/* 诺瓦 Nova · 受限 Agent 工具目录 + 语义路由（PRD P0 阶段二）
 *
 * 边界（硬约束）：
 *   · 目录是 LLM 唯一可触发的意图白名单，由 assistant.js 的 INTENTS 生成传入；
 *     目录外 / 格式非法 / 未配置 / 调用失败一律回落关键词兜底，旧路径零变化。
 *   · 本模块不持有任何写路径：命中后触发的是既有 flow，全部自带确认与撤销
 *     （重排三态确认/撤销、演示入口为短关键词场景，有意不在语义目录内）。
 *   · reply 经 esc() 后展示，来源标注「意图 · 语义」，与关键词命中（无标注）、
 *     兜底（意图 · 兜底）可区分（验收 A3）。
 */
(function (ZX) {
  'use strict';

  var U = ZX.util;
  var llmDown = false; /* E5010 未配置：置位后不再打必败请求，与 clarify.js 同策略 */

  /* 语义目录：从 INTENTS 中挑选并附带语义描述与示例。
     有意排除：confirm_replan / undo_replan（敏感三态，短关键词必命中，
     语义路由不提供旁路）；demo_rescue（演示入口仅限显式触发）。 */
  var SEMANTIC_NAMES = [
    'rescue_request', 'goal_new', 'adjust_time', 'replan_request',
    'weekly_report', 'mood_support', 'feasibility_check', 'start_timer', 'today_plan'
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

  /* 语义路由入口：text 为用户输入，intents 为 assistant.js 的完整意图表。
     返回 true 表示已由语义路径处理（命中并触发 / 明确告知不支持）；
     返回 false 表示语义路径不可用或未命中，调用方应走原 fallback。 */
  function route(text, intents) {
    if (llmDown) return false;
    if (!ZX.api || typeof ZX.api.llmRoute !== 'function') return false;
    var cat = catalogOf(intents);
    if (!cat.length) return false;
    var typing = (ZX.assistant && typeof ZX.assistant.typing === 'function') ? ZX.assistant.typing() : null;
    return ZX.api.llmRoute({ text: text, catalog: cat }).then(function (r) {
      if (typing) typing.remove();
      var intent = r && typeof r.intent === 'string' ? r.intent : 'unknown';
      if (intent === 'unknown') return false;
      var hit = null;
      for (var i = 0; i < intents.length; i++) {
        if (intents[i].name === intent) { hit = intents[i]; break; }
      }
      if (!hit) return false;
      var reply = r && typeof r.reply === 'string' ? r.reply.trim() : '';
      if (reply) say('<p>' + U.esc(reply) + '</p>', '意图 · 语义');
      hit.run(text);
      return true;
    }, function () {
      if (typing) typing.remove();
      var e = arguments[0];
      if (e && e.code === 'E5010') llmDown = true;
      return false;
    });
  }

  function say(html, eng) {
    if (ZX.assistant && typeof ZX.assistant.say === 'function') ZX.assistant.say(html, eng);
  }

  /* 测试锚点：重置降级态，不提供绕过白名单的能力 */
  function resetForTest() { llmDown = false; }

  ZX.flows = ZX.flows || {};
  ZX.flows.agentTools = {
    route: route,
    catalogOf: catalogOf,
    isDown: isDown,
    SEMANTIC_NAMES: SEMANTIC_NAMES,
    resetForTest: resetForTest
  };
})(window.ZX);
