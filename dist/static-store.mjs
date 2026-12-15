// 静态演示存储：部署为纯静态站点（无 server.py 后端）时，用浏览器本地存储
// 接管 /api/* 接口，让演示版可以正常读写；检测到本地后端时本模块完全沉默。
// 放在 index.html 的第一个 module 脚本位，先于 app.mjs 执行。
const API = '/api/';
// 键名带版本：样例数据充实后升版，旧演示存储自动作废重种子。
const STORE_KEY = 'shixu.static.v2';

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

// 演示样例：评委打开即是「有内容的一周」——含冲突候补、相接时段、考试周、
// 复习占用、逾期/今天/无截止/已完成待办与多个倒计时，全部为虚构事项。
export function sampleState() {
  return {
    events: [
      { id: 'demo2-ev-01', title: '高等数学', day: day(-1), start: 480, end: 575, fixed: true, priority: 2, notes: '' },
      { id: 'demo2-ev-02', title: '高等数学', day: day(0), start: 480, end: 575, fixed: true, priority: 2, notes: '带习题册' },
      { id: 'demo2-ev-03', title: '大学英语', day: day(0), start: 600, end: 695, fixed: true, priority: 2, notes: '' },
      { id: 'demo2-ev-04', title: '小组组会', day: day(0), start: 960, end: 1020, fixed: false, priority: 2, notes: '同步本周进度' },
      { id: 'demo2-ev-05', title: '夜跑 5 公里', day: day(0), start: 1290, end: 1320, fixed: false, priority: 3, notes: '' },
      // 重叠一对：演示冲突检测与候补分组调序
      { id: 'demo2-ev-06', title: '导师面谈', day: day(1), start: 840, end: 900, fixed: false, priority: 1, notes: '带开题草稿' },
      { id: 'demo2-ev-07', title: '社团例会', day: day(1), start: 870, end: 930, fixed: false, priority: 3, notes: '与导师面谈重叠，可候补' },
      { id: 'demo2-ev-08', title: '复习高等数学', day: day(1), start: 1140, end: 1260, fixed: false, priority: 2, notes: '错题二刷' },
      // 相接一对：演示「刚好接上」不算冲突
      { id: 'demo2-ev-09', title: '线性代数', day: day(2), start: 480, end: 575, fixed: true, priority: 2, notes: '' },
      { id: 'demo2-ev-10', title: '物理实验课', day: day(2), start: 575, end: 695, fixed: true, priority: 2, notes: '接续上一节' },
      { id: 'demo2-ev-11', title: '备考英语写作', day: day(2), start: 1200, end: 1320, fixed: false, priority: 1, notes: '' },
      { id: 'demo2-ev-12', title: '大学英语', day: day(3), start: 600, end: 695, fixed: true, priority: 2, notes: '' },
      { id: 'demo2-ev-13', title: '志愿者值班', day: day(3), start: 840, end: 1020, fixed: false, priority: 3, notes: '图书馆东门' },
      // 14 天内的考试：演示考试周 chip 与洞察「考试周」段
      { id: 'demo2-ev-14', title: '英语期末考试', day: day(5), start: 540, end: 660, fixed: true, priority: 1, notes: '带学生证' },
      { id: 'demo2-ev-15', title: '复习线性代数', day: day(6), start: 600, end: 720, fixed: false, priority: 2, notes: '' },
    ],
    tasks: [
      { id: 'demo2-td-1', kind: 'todo', title: '补交物理实验报告', deadline: { day: day(-1), minute: 1320 }, priority: 1, completed: false, start: null, end: null, notes: '已向助教说明' },
      { id: 'demo2-td-2', kind: 'todo', title: '提交编程作业', deadline: { day: day(0), minute: 1320 }, priority: 1, completed: false, start: null, end: null, notes: '' },
      { id: 'demo2-td-3', kind: 'todo', title: '给导师发开题草稿', deadline: { day: day(0), minute: null }, priority: 2, completed: false, start: null, end: null, notes: '面谈前发出' },
      { id: 'demo2-td-4', kind: 'todo', title: '准备组会周报', deadline: { day: day(1), minute: 720 }, priority: 2, completed: false, start: null, end: null, notes: '' },
      { id: 'demo2-td-5', kind: 'todo', title: '归还图书馆图书', deadline: { day: day(3), minute: null }, priority: 3, completed: false, start: null, end: null, notes: '《数值分析》' },
      { id: 'demo2-td-6', kind: 'todo', title: '整理本学期错题本', deadline: null, priority: 3, completed: false, start: null, end: null, notes: '' },
      { id: 'demo2-td-7', kind: 'todo', title: '每周跑步打卡', deadline: { day: day(-2), minute: null }, priority: 3, completed: true, start: null, end: null, notes: '' },
      { id: 'demo2-td-8', kind: 'todo', title: '提交选课意向表', deadline: { day: day(-3), minute: null }, priority: 2, completed: true, start: null, end: null, notes: '' },
    ],
    countdowns: [
      { id: 'demo2-cd-1', title: '期末考试开始', day: day(5), minute: 540 },
      { id: 'demo2-cd-2', title: '寒假开始', day: day(45), minute: 480 },
      { id: 'demo2-cd-3', title: '元旦', day: String(Number(day(0).slice(0, 4)) + 1) + '-01-01', minute: 0 },
    ],
    prefs: {
      workStart: 540, workEnd: 1140, defaultDuration: 60, dailyBudget: 480,
      breakGap: 15, focusStart: 540, focusEnd: 660, remindLead: 10,
      remindEnabled: true, notifyHidden: false,
    },
  };
}

function readStore() {
  const raw = storage.getItem(STORE_KEY);
  if (raw) {
    try {
      const value = JSON.parse(raw);
      if (value && typeof value.version === 'string') return value;
    } catch { /* 损坏则重建 */ }
  }
  const state = sampleState();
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
