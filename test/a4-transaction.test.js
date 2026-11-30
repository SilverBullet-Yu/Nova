'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const H = require('./helpers');

function boot(options) {
  const disk = options && options.disk ? options.disk : new Map();
  const ZX = options && options.localOverlayStore ? { localOverlayStore: options.localOverlayStore } : {};
  const localStorage = {
    getItem: key => disk.has(key) ? disk.get(key) : null,
    setItem: (key, value) => disk.set(key, String(value)),
    removeItem: key => disk.delete(key)
  };
  const sandbox = { window: { ZX, Rhythm: { seed: require('../shared/data/seed.js') }, localStorage }, localStorage, crypto: globalThis.crypto };
  H.installUtil(sandbox);
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/js/state.js'), 'utf8'), sandbox);
  return { ZX, disk, localStorage };
}

async function flushStore() {
  await new Promise((resolve) => setImmediate(resolve));
}

test('state.transact 保存失败时回滚内存与本次可安全回滚的存储', () => {
  const { ZX, disk, localStorage } = boot();
  const S = ZX.state;
  S.tasks[0].title = '基线';
  assert.equal(S.saveOverlay(), true);
  const before = disk.get('zx.overlay');
  const nativeSet = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('quota'); };
  assert.throws(() => S.transact(() => {
    S.tasks[0].title = '未保存修改';
    S.goal.name = '未保存目标';
  }), /本机保存失败/);
  localStorage.setItem = nativeSet;
  assert.equal(S.tasks[0].title, '基线');
  assert.equal(disk.get('zx.overlay'), before);
  assert.equal(S.overlaySaveFailed, true);
});

test('state.transact：IDB 已提交但 localStorage 镜像失败时回滚 IDB', async () => {
  const disk = new Map();
  const store = H.memoryOverlayStore();
  const { ZX, localStorage } = boot({ disk, localOverlayStore: store });
  const S = ZX.state;
  S.tasks[0].title = '基线';
  assert.equal(await S.saveOverlay(), true);
  const before = disk.get('zx.overlay');
  const nativeSet = localStorage.setItem;
  let failOnce = true;
  localStorage.setItem = (key, value) => {
    if (key === 'zx.overlay' && failOnce) {
      failOnce = false;
      throw new Error('synthetic quota');
    }
    return nativeSet(key, value);
  };
  await assert.rejects(() => S.transact(() => { S.tasks[0].title = '应回滚修改'; }), /保存失败/);
  assert.equal(disk.get('zx.overlay'), before);
  const record = await store.read();
  assert.equal(JSON.parse(record.overlay).tasks[0].title, '基线', '失败事务不得留在 IDB');

  const reloaded = boot({ disk, localOverlayStore: store }).ZX.state;
  await flushStore();
  assert.equal(reloaded.tasks[0].title, '基线', '刷新后不得复活被回滚的修改');
});

test('saveOverlay：首次 IDB 保存不得使 overlay revision 回退', async () => {
  const disk = new Map();
  const seeded = boot({ disk }).ZX.state;
  assert.equal(seeded.saveOverlay(), true);
  const raw = JSON.parse(disk.get('zx.overlay'));
  raw.revision = 10;
  disk.set('zx.overlay', JSON.stringify(raw));

  const store = H.memoryOverlayStore();
  const S = boot({ disk, localOverlayStore: store }).ZX.state;
  await flushStore();
  assert.equal(S.overlayRevision, 10);
  await S.transact(() => { S.tasks[0].title = 'revision 11'; });
  assert.equal(S.overlayRevision, 11);
  assert.equal(JSON.parse(disk.get('zx.overlay')).revision, 11);
});

test('state.transact 遇到外部写入时保留外部数据并回滚本页', () => {
  const { ZX, disk } = boot();
  const S = ZX.state;
  S.tasks[0].title = '本页基线';
  assert.equal(S.saveOverlay(), true);
  const external = JSON.parse(disk.get('zx.overlay'));
  external.tasks[0].title = '另一页写入';
  external.revision += 1;
  disk.set('zx.overlay', JSON.stringify(external));
  assert.throws(() => S.transact(() => { S.tasks[0].title = '本页未保存修改'; }), /保存失败/);
  assert.equal(S.tasks[0].title, '本页基线');
  assert.equal(JSON.parse(disk.get('zx.overlay')).tasks[0].title, '另一页写入');
});

test('state.transact 成功时持久化完整业务快照', () => {
  const { ZX, disk } = boot();
  const S = ZX.state;
  assert.equal(S.transact(() => { S.tasks[0].title = '事务提交'; }), undefined);
  assert.equal(JSON.parse(disk.get('zx.overlay')).tasks[0].title, '事务提交');
});
