import test from 'node:test';
import assert from 'node:assert/strict';

function stubStorage() {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

function stubNative(status, text) {
  class FakeNative {
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader() {}
    send() { this.status = status; this.responseText = text; }
  }
  globalThis.XMLHttpRequest = FakeNative;
  return FakeNative;
}

function xhr(method, path, body) {
  const req = new globalThis.XMLHttpRequest();
  req.open(method, path, false);
  if (body) req.setRequestHeader('Content-Type', 'application/json');
  req.send(body ? JSON.stringify(body) : null);
  return req;
}

test('静态模式：无后端时接管 API 并落样例数据', async () => {
  stubStorage();
  const fake = stubNative(404, '');
  const mod = await import('../dist/static-store.mjs?case=static');
  assert.notEqual(globalThis.XMLHttpRequest, fake, '应安装静态存储包装器');

  const first = JSON.parse(xhr('GET', '/api/planner').responseText);
  assert.equal(xhr('GET', '/api/planner').status, 200);
  assert.equal(typeof first.version, 'string');
  assert.ok(first.state.events.length >= 3, '样例日程应已种子');
  assert.ok(first.state.tasks.some(item => item.kind === 'todo'));

  assert.equal(xhr('POST', '/api/planner', { version: 'wrong', state: first.state }).status, 409, '版本不符应冲突');

  const changed = structuredClone(first.state);
  changed.events.push({ id: 'test-ev', title: '测试', day: '2026-12-16', start: 600, end: 660, fixed: false, priority: 2, notes: '' });
  const saved = xhr('POST', '/api/planner', { version: first.version, state: changed });
  assert.equal(saved.status, 200);
  const second = JSON.parse(xhr('GET', '/api/planner').responseText);
  assert.equal(second.state.events.length, first.state.events.length + 1);
  assert.notEqual(second.version, first.version);

  assert.equal(xhr('GET', '/api/history').status, 200);
  assert.deepEqual(JSON.parse(xhr('GET', '/api/history').responseText), []);
  assert.equal(xhr('GET', '/api/backup?name=x').status, 404);
  assert.equal(xhr('POST', '/api/restore', { version: second.version, name: 'x' }).status, 404);
  assert.equal(typeof mod.hash('a'), 'string');
  assert.notEqual(mod.hash('a'), mod.hash('b'));
});

test('服务端模式：检测到后端时保持沉默', async () => {
  stubStorage();
  const fake = stubNative(200, JSON.stringify({ version: 'v1', state: null }));
  await import('../dist/static-store.mjs?case=server');
  assert.equal(globalThis.XMLHttpRequest, fake, '有后端时不应替换 XMLHttpRequest');
});
