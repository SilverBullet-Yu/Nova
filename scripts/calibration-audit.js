'use strict';

const fs = require('node:fs');
const path = require('node:path');
const M = require('../shared/memory-model.js');

const MAX_BYTES = 32 * 1024 * 1024;

function fail(message) {
  process.stderr.write('calibration-audit: ' + message + '\n');
  process.exitCode = 2;
}

function argsOf(argv) {
  const out = { file: '', now: null };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key === '--file' && argv[i + 1] && !argv[i + 1].startsWith('--')) out.file = argv[++i];
    else if (key === '--now' && argv[i + 1] && !argv[i + 1].startsWith('--')) out.now = argv[++i];
    else if (key === '--help' || key === '-h') out.help = true;
    else fail('未知参数或缺少值：' + key);
  }
  return out;
}

function help() {
  process.stdout.write([
    '用法：node scripts/calibration-audit.js --file <nova-backup.json|nova-overlay.json> [--now <毫秒时间戳>]',
    '',
    '只读分析本地导出文件，输出近 30 天执行校准建议；不输出任务标题、会话 ID 或计划版本原值。',
    '退出码：0 成功；2 参数、文件或格式无效。'
  ].join('\n') + '\n');
}

function main() {
  const args = argsOf(process.argv.slice(2));
  if (args.help) {
    help();
    return;
  }
  if (!args.file) {
    help();
    fail('必须提供 --file');
    return;
  }
  const file = path.resolve(args.file);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    fail('无法读取文件：' + error.message);
    return;
  }
  if (!stat.isFile() || stat.size > MAX_BYTES) {
    fail('文件必须是普通文件且不超过 32 MiB');
    return;
  }
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail('JSON 解析失败：' + error.message);
    return;
  }
  let snapshot;
  if (doc && doc.format === 'nova-backup' && doc.version === 1) snapshot = doc.snapshot;
  else if (doc && doc.format === 'nova-overlay' && doc.version === 3) snapshot = doc;
  else {
    fail('只接受 nova-backup v1 或 nova-overlay v3');
    return;
  }
  if (!snapshot || !Array.isArray(snapshot.tasks) || !Array.isArray(snapshot.sessions) ||
      !Array.isArray(snapshot.replanHistory) || !snapshot.goal || typeof snapshot.goal !== 'object') {
    fail('快照缺少 tasks、sessions、replanHistory 或 goal');
    return;
  }
  let now = Date.now();
  if (args.now !== null) {
    now = Number(args.now);
    if (!Number.isSafeInteger(now) || now < 0) {
      fail('--now 必须是非负安全整数毫秒时间戳');
      return;
    }
  }
  const goalType = typeof snapshot.goal.type === 'string'
    ? snapshot.goal.type
    : (typeof snapshot.goal.goalType === 'string' ? snapshot.goal.goalType : '');
  const suggestions = M.calibrate({
    goalType,
    tasks: snapshot.tasks,
    sessions: snapshot.sessions,
    replanHistory: snapshot.replanHistory,
    consecutiveZeroDays: snapshot.consecutiveZeroDays,
    attrCounts: snapshot.attrCounts
  }, now);
  const output = {
    schema: 'nova-calibration-audit-v1',
    generatedAt: new Date(now).toISOString(),
    windowDays: 30,
    suggestionCount: suggestions.length,
    suggestions: suggestions.map(function (item) {
      return {
        id: item.id,
        type: item.type,
        title: item.title,
        detail: item.detail,
        action: item.action,
        evidence: {
          count: item.evidence.count,
          windowDays: item.evidence.windowDays,
          planVersionCount: item.evidence.planVersions.length,
          metric: item.metric
        },
        sampleNote: item.evidence.count >= 5 ? '样本较多，仍需持续观察' : '样本较少，仅供参考'
      };
    })
  };
  process.stdout.write(JSON.stringify(output, null, 2) + '\n');
}

try {
  main();
} catch (error) {
  fail(error && error.message ? error.message : String(error));
}
