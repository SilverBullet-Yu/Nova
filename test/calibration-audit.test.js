'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.resolve(__dirname, '../scripts/calibration-audit.js');
const NOW = new Date(2026, 10, 30, 12, 0, 0).getTime();

function fixture() {
  return {
    format: 'nova-backup',
    version: 1,
    snapshot: {
      goal: { type: '考研' },
      tasks: [{ id: 't1', title: 'secret-title', plannedEst: 60 }],
      sessions: [1, 2, 3].map((day) => ({
        id: 'secret-session-' + day,
        taskId: 't1',
        planVersion: 'secret-plan-version',
        startAt: new Date(2026, 10, 30 - day, 9, 0, 0).getTime(),
        endAt: new Date(2026, 10, 30 - day, 10, 30, 0).getTime(),
        minutes: 90,
        completion: 100
      })),
      replanHistory: [],
      consecutiveZeroDays: 0,
      attrCounts: { '计划过载': 2, '私密类型': 9 }
    }
  };
}

function run(doc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-calibration-audit-'));
  const file = path.join(dir, 'backup.json');
  fs.writeFileSync(file, JSON.stringify(doc), 'utf8');
  try {
    return spawnSync(process.execPath, [SCRIPT, '--file', file, '--now', String(NOW)], {
      encoding: 'utf8',
      timeout: 10000
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('calibration audit：只输出聚合证据，不输出标题、会话 ID 或计划版本原值', () => {
  const result = run(fixture());
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.schema, 'nova-calibration-audit-v1');
  assert.equal(out.suggestionCount, 1);
  assert.equal(out.suggestions[0].type, 'estimate-high');
  assert.equal(out.suggestions[0].evidence.planVersionCount, 1);
  assert.deepEqual(out.suggestions[0].evidence.metric.attributionCounts, { '计划过载': 2 });
  assert.doesNotMatch(result.stdout, /secret-title|secret-session|secret-plan-version|私密类型/);
});

test('calibration audit：拒绝无效备份格式且非零退出', () => {
  const result = run({ format: 'other', version: 1 });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /只接受 nova-backup v1 或 nova-overlay v3/);
});

test('calibration audit：接受 nova-overlay v3，无建议时正常退出', () => {
  const doc = fixture().snapshot;
  const result = run(Object.assign({ format: 'nova-overlay', version: 3 }, doc, { sessions: [] }));
  assert.equal(result.status, 0, result.stderr);
  const out = JSON.parse(result.stdout);
  assert.equal(out.suggestionCount, 0);
  assert.deepEqual(out.suggestions, []);
});
