// 静态演示存储：部署为纯静态站点（无 server.py 后端）时，用浏览器本地存储
// 接管 /api/* 接口，让演示版可以正常读写；检测到本地后端时本模块完全沉默。
// 放在 index.html 的第一个 module 脚本位，先于 app.mjs 执行。
const API = '/api/';
const STORE_KEY = 'shixu.static.v1';
const MIRROR_KEY = 'shixu.calendar.v2';

const NativeXHR = globalThis.XMLHttpRequest;

// 仅用于版本握手的一致性比较，不要求加密强度。
export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  const one = h.toString(16).padStart(8, '0');
  return one + one;
}

const memoryFallback = {};
const storage = {
  getItem(name) {
    try { return localStorage.getItem(name); } catch { return memoryFallback[name] ?? null; }
  },
  setItem(name, value) {
    try { localStorage.setItem(name, value); } catch { memoryFallback[name] = value; }
  },
};

// 北京时间日期串，offset 为相对今天的整天偏移。
export function day(offset = 0) {
  return new Date(Date.now() + 8 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
}

// 演示样例：评委打开即是「有内容的工作台」，全部为虚构事项。
export function sampleState() {
  return {
    events: [
      { id: 'demo-ev-1', title: '高等数学', day: day(0), start: 480, end: 575, fixed: true, priority: 2, notes: '带习题册' },
      { id: 'demo-ev-2', title: '小组组会', day: day(0), start: 960, end: 1020, fixed: false, priority: 2, notes: '' },
      { id: 'demo-ev-3', title: '英语真题练习', day: day(1), start: 1140, end: 1260, fixed: false, priority: 1, notes: '' },
    ],
    tasks: [
      { id: 'demo-td-1', kind: 'todo', title: '交编程作业', deadline: { day: day(1), minute: 1320 }, priority: 2, completed: false, start: null, end: null, notes: '' },
      { id: 'demo-td-2', kind: 'todo', title: '归还图书馆图书', deadline: { day: day(3), minute: null }, priority: 3, completed: false, start: null, end: null, notes: '' },
      { id: 'demo-td-3', kind: 'todo', title: '每周跑步 3 公里', deadline: { day: day(-1), minute: null }, priority: 3, completed: true, start: null, end: null, notes: '' },
    ],
    countdowns: [
      { id: 'demo-cd-1', title: '期末考试开始', day: day(21), minute: 510 },
      { id: 'demo-cd-2', title: '寒假开始', day: day(45), minute: 480 },
    ],
    prefs: {
      workStart: 540, workEnd: 1140, defaultDuration: 60, dailyBudget: 480,
      breakGap: 15, focusStart: 540, focusEnd: 660, remindLead: 10,
      remindEnabled: true, notifyHidden: false,
    },
  };
}

function seedState() {
  // 本机浏览器若已有镜像副本（使用者自己打开演示），沿用副本而非样例，避免真实数据与样例互相覆盖。
  try {
    const raw = storage.getItem(MIRROR_KEY);
    if (raw) {
      const value = JSON.parse(raw);
      if (value && Array.isArray(value.events) && Array.isArray(value.tasks)) {
        return {
          events: value.events,
          tasks: value.tasks,
          countdowns: Array.isArray(value.countdowns) ? value.countdowns : [],
          prefs: value.prefs,
        };
      }
    }
  } catch { /* 镜像损坏则回落到样例 */ }
  return sampleState();
}

function readStore() {
  const raw = storage.getItem(STORE_KEY);
  if (raw) {
    try {
      const value = JSON.parse(raw);
      if (value && typeof value.version === 'string') return value;
    } catch { /* 损坏则重建 */ }
  }
  const state = seedState();
  const fresh = { state, version: hash(JSON.stringify(state)) };
  storage.setItem(STORE_KEY, JSON.stringify(fresh));
  return fresh;
}

function writeStore(store) {
  storage.setItem(STORE_KEY, JSON.stringify(store));
}

const json = (value, status = 200) => ({ status, text: JSON.stringify(value) });

// 与 server.py 的路由口径对齐；历史档案在演示模式下不提供（列表为空）。
export function handle(method, path, body) {
  const store = readStore();
  if (method === 'GET' && path === 'planner') return json({ version: store.version, state: store.state });
  if (method === 'GET' && path === 'history') return json([]);
  if (method === 'GET' && path === 'backup') return json({}, 404);
  if (method === 'POST' && path === 'planner') {
    if (!body || body.version !== store.version) return json({}, 409);
    const version = hash(JSON.stringify(body.state));
    writeStore({ state: body.state, version });
    return json({ version });
  }
  if (method === 'POST' && path === 'archive') return json({ version: store.version, name: 'demo' });
  return json({}, 404);
}

function probeServer() {
  try {
    const req = new NativeXHR();
    req.open('GET', API + 'planner', false);
    req.send(null);
    if (req.status === 200) {
      const value = JSON.parse(req.responseText);
      return Boolean(value && typeof value === 'object' && 'version' in value);
    }
  } catch { /* 无后端（静态托管、file:// 等） */ }
  return false;
}

class StaticXHR extends NativeXHR {
  #route = null;
  #status = 0;
  #text = '';
  open(method, url, async, ...rest) {
    if (typeof url === 'string' && url.startsWith(API)) {
      this.#route = { method, path: url.slice(API.length).split('?')[0] };
      return undefined;
    }
    return super.open(method, url, async, ...rest);
  }
  setRequestHeader(name, value) {
    if (this.#route) return undefined;
    return super.setRequestHeader(name, value);
  }
  send(body) {
    if (!this.#route) return super.send(body);
    let parsed = null;
    if (body) {
      try { parsed = JSON.parse(body); } catch { parsed = null; }
    }
    const result = handle(this.#route.method, this.#route.path, parsed);
    this.#status = result.status;
    this.#text = result.text;
    return undefined;
  }
  get status() { return this.#route ? this.#status : super.status; }
  get responseText() { return this.#route ? this.#text : super.responseText; }
}

if (!probeServer()) {
  readStore(); // 首次访问即落好种子数据
  globalThis.XMLHttpRequest = StaticXHR;
}
