import {BACKUP_FORMAT, readBackupFile} from './storage-shapes.mjs?v=7bd29bbe9823';

// 第 56 轮 · 跨设备导入导出（R53 建议③契约轮，纯函数先行——本轮不接 UI 与端点）。
// 设计决策（为后续实现轮铺路，详见开发手册第 35 条）：
//   · 课表不设独立通道：课表系列是从 events 派生的视图（timetable.mjs 的
//     seriesCells/groupSeries 都以 events 为事实源），events 通道天然携带全部
//     课表实例，导出再导一份系列反而制造第二事实源；
//   · contentHash 是同步确定性哈希（FNV-1a 双种子，64 位信息量），目标是传输
//     损坏自检与往返恒等，不防恶意伪造；
//   · 哈希只覆盖 v1 认识的四通道（events/tasks/countdowns/prefs），额外键被
//     忽略也就不进哈希——将来加通道时升版本号，不破坏旧文件自检；
//   · 读取三通道：transfer（本格式，带哈希自检）/ backup（完整备份，委托
//     readBackupFile 同源校验）/ bare（裸 state：跨设备直接拷贝与历史档案形态，
//     无哈希可验，诚实提示）；有 format 键但不认识 → 明确拒绝，不猜；
//   · 冲突检测按通道内 id（events/tasks/countdowns 是三个独立列表，跨通道的
//     todoId 关联由数据本身携带，合并不做智能联动）；
//   · plan 与 apply 共用同一分类函数（预览即结果），duplicate 副本 id 确定性
//     生成（同输入同输出，无随机与计数器）。
const wire = JSON.stringify;

// 递归键排序的规范 JSON：同内容不同键序 → 同串（undefined 键丢弃、数组内
// undefined 与 NaN 规整为 null，与 JSON.stringify 语义一致）。
const canonicalJson = value => {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return wire(value);
  if (Array.isArray(value)) return '[' + value.map(item => item === undefined ? 'null' : canonicalJson(item)).join(',') + ']';
  return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined)
    .map(key => wire(key) + ':' + canonicalJson(value[key])).join(',') + '}';
};

const fnv1a = (text, seed) => {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

// 内容哈希：十六进制 16 位（双种子拼 64 位）。非加密哈希，防误不防恶。
export function contentHash(value) {
  const text = canonicalJson(value);
  return fnv1a(text, 0x811c9dc5) + fnv1a(text, 0x9747b28c);
}

// 规整态：列表按 id 稳定排序（无 id 按标题兜底），prefs 键排序，输出纯 JSON 值。
// 用于往返恒等比较——乱序同内容恒等，exportedAt 无关。
export function canonicalState(state) {
  const sortList = list => [...list].sort((a, b) => {
    const key = item => String(item?.id ?? item?.title ?? '');
    return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;
  });
  return JSON.parse(canonicalJson({
    events: sortList(state?.events ?? []),
    tasks: sortList(state?.tasks ?? []),
    countdowns: sortList(state?.countdowns ?? []),
    prefs: state?.prefs ?? null
  }));
}

export const TRANSFER_FORMAT = '时序跨设备导出';
export const TRANSFER_VERSION = 1;

// 导出：单文件 JSON。data 各通道缺省补齐（与 buildBackup 同惯例），contentHash
// 只对补齐后的四通道内容计算——不随 exportedAt 变，往返恒等可检验。
export function buildTransfer(state, exportedAt) {
  const data = {events: state?.events ?? [], tasks: state?.tasks ?? [],
    countdowns: state?.countdowns ?? [], prefs: state?.prefs ?? null};
  return {format: TRANSFER_FORMAT, version: TRANSFER_VERSION, exportedAt,
    contentHash: contentHash(data), data};
}

// 通道形状校验（transfer 的 data 与 bare 的顶层共用，消息前缀参数化）。
// 门槛与 readBackupFile 完全一致：events/tasks 必须是列表且每项是对象、有字符串
// title 与 id（服务端保存的硬要求，放行会在落盘时才告败）；countdowns/prefs
// 缺省宽容（旧档案形态），非 null 才查形状。返回补齐后的 state。
const KNOWN_CHANNELS = ['events', 'tasks', 'countdowns', 'prefs'];
function validateChannels(data, label) {
  if (!Array.isArray(data?.events) || !Array.isArray(data?.tasks))
    throw Error(label + '缺少日程或待办数据，无法导入。');
  for (const [key, list] of [['events', data.events], ['tasks', data.tasks]]) {
    if (list.some(item => item === null || typeof item !== 'object' || Array.isArray(item)))
      throw Error(label + '的' + (key === 'events' ? '日程' : '待办') + '列表里有损坏的条目（非对象），无法导入。');
    if (list.some(item => typeof item.title !== 'string' || typeof item.id !== 'string'))
      throw Error(label + '的' + (key === 'events' ? '日程' : '待办') + '列表里有条目的标题或编号缺失或类型不对，无法导入。');
  }
  if (data.countdowns !== undefined && data.countdowns !== null && !Array.isArray(data.countdowns))
    throw Error(label + '的倒计时数据损坏，无法导入。');
  // 第 60 轮 fuzz：服务端 validate 历来不查 countdowns 条目，垃圾条目（null/42）
  // 放行会流进 planTransferImport 的 item.id 取用直接 TypeError（英文）——与
  // events/tasks 同门槛（非对象即拒），读取时就给能定位问题的拒绝。
  if (Array.isArray(data.countdowns) &&
      data.countdowns.some(item => item === null || typeof item !== 'object' || Array.isArray(item)))
    throw Error(label + '的倒计时列表里有损坏的条目（非对象），无法导入。');
  if (data.prefs !== undefined && data.prefs !== null && (typeof data.prefs !== 'object' || Array.isArray(data.prefs)))
    throw Error(label + '的偏好数据损坏，无法导入。');
  return {events: data.events, tasks: data.tasks,
    countdowns: Array.isArray(data.countdowns) ? data.countdowns : [], prefs: data.prefs ?? null};
}

// 读取：三分支。transfer 带 format 标记与哈希自检；backup 委托恢复入口的同源
// 校验（零分叉）；bare（无 format 键）按裸 state 宽容读取并诚实提示无哈希。
export function readTransfer(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw Error('文件不是有效的 JSON，请检查文件是否完整。'); }
  if (Array.isArray(value)) throw Error('这是事项列表（AI 整理结果），请改用「AI 整理结果」入口导入。');
  if (value === null || typeof value !== 'object') throw Error('文件内容不是对象，无法识别。');
  if (value.format === BACKUP_FORMAT)
    return {state: readBackupFile(text), source: 'backup', warnings: []};
  if (value.format === TRANSFER_FORMAT) return readTransferFile(value);
  if (value.format !== undefined)
    throw Error('文件的格式标记（' + String(value.format) + '）不是本应用认识的格式，无法导入。');
  return {state: validateChannels(value, '文件'), source: 'bare',
    warnings: ['文件没有格式标记与内容哈希，无法自检传输完整性。']};
}

function readTransferFile(value) {
  const warnings = [];
  if (!Number.isInteger(value.version) || value.version < 1)
    throw Error('文件的格式版本不合法（' + wire(value.version) + '），无法导入。');
  if (value.version > TRANSFER_VERSION)
    throw Error('文件由更新版本的应用导出（格式版本 ' + value.version + ' > 本应用支持的 '
      + TRANSFER_VERSION + '），请先升级应用再导入。');
  if (value.exportedAt === undefined) warnings.push('文件缺少导出时间字段（旧版产物），内容不受影响。');
  const data = value.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data))
    throw Error('文件缺少 data（数据载荷），无法导入。');
  const state = validateChannels(data, '文件');
  for (const key of Object.keys(data))
    if (!KNOWN_CHANNELS.includes(key)) warnings.push('文件包含本版本不认识的字段「' + key + '」，已忽略。');
  if (typeof value.contentHash !== 'string' || !value.contentHash)
    throw Error('文件缺少内容哈希，无法自检传输完整性。');
  const actual = contentHash({events: state.events, tasks: state.tasks,
    countdowns: state.countdowns, prefs: state.prefs});
  if (value.contentHash !== actual)
    throw Error('文件内容与哈希不符，可能传输损坏，请重新导出或重传。');
  return {state, source: 'transfer', warnings};
}

// ── 冲突策略与偏好差异 ──
// 预览（planTransferImport）与执行（applyTransferImport）共用这一份分类——
// 预览即结果，不存在第二套判断。
const deepEqualItems = (a, b) => canonicalJson(a) === canonicalJson(b);

const duplicateId = (id, taken) => {
  let candidate = id + '-imported', n = 2;
  while (taken.has(candidate)) candidate = id + '-imported-' + (n++);
  return candidate;
};

function classifyChannel(incomingList, currentList, channel) {
  const byId = new Map(currentList.map(item => [item.id, item]));
  const rows = [];
  for (const item of incomingList) {
    const existing = byId.get(item.id);
    if (!existing) { rows.push({kind: 'new', item, channel}); continue; }
    rows.push(deepEqualItems(existing, item)
      ? {kind: 'identical', item, current: existing, channel}
      : {kind: 'conflict', item, current: existing, channel});
  }
  return rows;
}

const prefsDiffOf = (incomingPrefs, currentPrefs) => {
  if (incomingPrefs == null || currentPrefs == null) return [];
  const fields = new Set([...Object.keys(incomingPrefs), ...Object.keys(currentPrefs)]);
  return [...fields].sort()
    .filter(field => !Object.is(incomingPrefs[field], currentPrefs[field]))
    .map(field => ({field, current: currentPrefs[field], incoming: incomingPrefs[field]}));
};

// dry-run 预览四路分列：将导入 / 将跳过 / 冲突 / 偏好差异（R47 对账风格）。
//   · skipped 有两种理由：identical（内容相同无需导入）与 conflict-skip（同 id
//     内容不同、skip 策略下保留当前）；
//   · conflicts 每行带 resolvedAs（策略的映射）与 duplicate 策略下的副本 id
//     （与 apply 同算法同起算集合，预览即结果）；
//   · summary.willImport 含按策略落为导入的冲突项（replace 覆盖、duplicate 副本）；
//   · prefsDiff 按字段并集逐行列出（current/incoming 各自的原值，单侧缺失为
//     undefined）；incoming 没有偏好时差异为空、prefsWillApply 恒 false——
//     「导入文件没有偏好」不等于「要清空偏好」。
export function planTransferImport(incoming, current, options = {}) {
  const strategy = options.strategy ?? 'skip';
  const applyPrefs = options.applyPrefs ?? true;
  const channels = [['events', incoming?.events ?? [], current?.events ?? []],
    ['tasks', incoming?.tasks ?? [], current?.tasks ?? []],
    ['countdowns', incoming?.countdowns ?? [], current?.countdowns ?? []]];
  const imported = [], skipped = [], conflicts = [];
  for (const [channel, incomingList, currentList] of channels) {
    // 第 60 轮 fuzz：本机侧 countdowns 可携带垃圾条目（服务端 validate 不查条目，
    // 手改磁盘可达）——匹配只对对象条目进行，垃圾条目不参与分类（读取层已对
    // 导入侧拒绝；此处是本机侧的防御）。
    const safeIncoming = incomingList.filter(item => item && typeof item === 'object');
    const safeCurrent = currentList.filter(item => item && typeof item === 'object');
    const taken = new Set([...safeCurrent.map(item => item.id), ...safeIncoming.map(item => item.id)]);
    for (const row of classifyChannel(safeIncoming, safeCurrent, channel)) {
      if (row.kind === 'new') imported.push({item: row.item, channel});
      else if (row.kind === 'identical') skipped.push({item: row.item, reason: 'identical', channel});
      else {
        const resolved = {incoming: row.item, current: row.current, resolvedAs: strategy, channel};
        if (strategy === 'duplicate') resolved.duplicateId = duplicateId(row.item.id, taken);
        conflicts.push(resolved);
        if (strategy === 'skip') skipped.push({item: row.item, reason: 'conflict-skip', channel});
        else taken.add(resolved.duplicateId);
      }
    }
  }
  const prefsDiff = prefsDiffOf(incoming?.prefs ?? null, current?.prefs ?? null);
  return {summary: {willImport: imported.length + (strategy === 'skip' ? 0 : conflicts.length),
      identicalSkipped: skipped.filter(row => row.reason === 'identical').length,
      conflicts: conflicts.length, conflictResolution: strategy, prefsChanges: prefsDiff.length},
    imported, skipped, conflicts, prefsDiff,
    prefsWillApply: applyPrefs && (incoming?.prefs ?? null) != null};
}

// 执行合并：纯函数不改入参。结果保持 current 原序（冲突原位替换或保留），
// 新项与 duplicate 副本追加在通道尾部，与现有保存纪律一致（不重排用户数据）。
export function applyTransferImport(incoming, current, options = {}) {
  const strategy = options.strategy ?? 'skip';
  const applyPrefs = options.applyPrefs ?? true;
  const merged = {};
  for (const [key, incomingList = [], currentList = []] of
      [['events', incoming?.events, current?.events], ['tasks', incoming?.tasks, current?.tasks],
       ['countdowns', incoming?.countdowns, current?.countdowns]]) {
    // 与 planTransferImport 同款防御：垃圾条目不参与 id 匹配，但本机侧的原始
    // 列表（含垃圾）原样保留在产物里——不静默丢数据，磁盘上是什么就留着什么。
    const safeIncoming = incomingList.filter(item => item && typeof item === 'object');
    const safeCurrent = currentList.filter(item => item && typeof item === 'object');
    const byId = new Map(safeCurrent.map(item => [item.id, item]));
    const taken = new Set([...byId.keys(), ...safeIncoming.map(item => item.id)]);
    const out = [...currentList], duplicates = [];
    for (const item of safeIncoming) {
      const existing = byId.get(item.id);
      if (!existing) { out.push(item); continue; }
      if (deepEqualItems(existing, item)) continue;
      if (strategy === 'replace') out[out.indexOf(existing)] = item;
      else if (strategy === 'duplicate') {
        const id = duplicateId(item.id, taken);
        taken.add(id);
        duplicates.push({...item, id});
      }
    }
    merged[key] = out.concat(duplicates);
  }
  merged.prefs = applyPrefs && (incoming?.prefs ?? null) != null ? incoming.prefs : (current?.prefs ?? null);
  return merged;
}
