// 第六周期 · 数据自护（第 47 轮）：备份历史浏览、回滚决策与启动完整性自检。
// 全部纯函数——无 DOM、无请求；网络与渲染在 app.mjs，这里只做可判定的决策。
//
// 背景：磁盘上已积累上百份历史备份，但用户「看不见也回不去」。本模块把三件事
// 变成可测试的纯逻辑，回应第五周期信任级缺陷的教训（用户不该看不见自己在删什么）：
//   ① 历史列表模型：parseBackupName 拆服务端档案文件名语法（时间戳-标签-摘要），
//      historyRows 合成行模型（新→旧排序；名字解析失败的行不隐藏，标签「未知」
//      排最后——宁可难看不可丢档；损坏档案如实标不可恢复）；
//   ② 回滚确认门：rollbackSummary 按 id 对账「将丢弃 / 将找回 / 有改动」；
//   ③ 回滚后校验：verifyRestored 比对目标态与磁盘现态——版本未再次前进才深比较
//      （期间其他页面的保存交给同步链路），比较用排序规整，条目顺序与 prefs 键序
//      不制造假警报；
//   ④ 启动完整性自检：bootIntegrity 补齐服务端 validate 不查的形状（countdowns
//      必须列表、prefs 必须对象或 null）与版本一致性——异常返回问题清单，由调用方
//      明示并引导走历史恢复；本模块绝不静默修数据。
// 版本降级口径：旧格式备份（v2a）缺 countdowns/prefs 键，一律视为空列表 / 无偏好，
// 与 storage-shapes 的读取惯例同源。

// 档案名语法：{YYYY-MM-DD_HH-MM-SS-微秒}-{标签}-{12位十六进制摘要}.json。
// 微秒段接受 3–6 位（服务端写 6 位；测试手写档案名允许更短）。.damaged 隔离文件
// 不在 *.json 档案列表里，正则自然不匹配。
const NAME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})-(\d{3,6})-(.+)-([0-9a-f]{12})\.json$/;

export function parseBackupName(name) {
  const match = NAME_PATTERN.exec(String(name ?? ''));
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 ||
      hour > 23 || minute > 59 || second > 59) return null;
  const when = new Date(year, month - 1, day, hour, minute, second);
  // Date 会滚动（2026-02-31 → 3 月 3 日）：滚动产物不算合法档案时间。
  if (when.getFullYear() !== year || when.getMonth() !== month - 1 || when.getDate() !== day) return null;
  return {when: when.getTime(), label: match[8], digest: match[9]};
}

// 服务端 /api/history 条目 → 行模型。条目形状：可读 {name,size,events,tasks,countdowns}，
// 损坏 {name,size,ok:false}。垃圾输入（非数组/缺字段）防御为空或默认，不崩。
export function historyRows(entries) {
  return (Array.isArray(entries) ? entries : []).map(entry => {
    const parsed = parseBackupName(entry?.name);
    const ok = entry?.ok !== false;
    return {
      name: entry?.name ?? '',
      ok,
      size: Number(entry?.size) || 0,
      when: parsed?.when ?? null,
      label: parsed?.label ?? '未知',
      digest: parsed?.digest ?? null,
      counts: ok ? {
        events: entry?.events ?? 0,
        tasks: entry?.tasks ?? 0,
        countdowns: entry?.countdowns ?? 0
      } : null
    };
  }).sort((a, b) => (b.when ?? -Infinity) - (a.when ?? -Infinity));
}

// 比较规整：条目按序列化文本排序后拼接（顺序不制造假警报）；prefs 排键后序列化。
const canonList = list => (Array.isArray(list) ? list : []).map(item => JSON.stringify(item)).sort().join('\n');
const canonPrefs = prefs => {
  if (prefs == null || typeof prefs !== 'object' || Array.isArray(prefs)) return JSON.stringify(prefs ?? null);
  return JSON.stringify(Object.fromEntries(Object.keys(prefs).sort().map(field => [field, prefs[field]])));
};
const sameState = (a, b) => canonList(a?.events) === canonList(b?.events) &&
  canonList(a?.tasks) === canonList(b?.tasks) &&
  canonList(a?.countdowns) === canonList(b?.countdowns) &&
  canonPrefs(a?.prefs) === canonPrefs(b?.prefs);

// 回滚确认门数据：将丢弃 = 当前有而目标没有（按 id）；将找回 = 目标有而当前没有；
// 有改动 = 同 id 不同内容（回滚后以所选版本为准）。prefsChanged 单列，避免把
// 偏好差异混进条目计数。
export function rollbackSummary(current, target) {
  const tally = (before, after) => {
    const beforeList = Array.isArray(before) ? before : [];
    const afterList = Array.isArray(after) ? after : [];
    const afterById = new Map(afterList.map(entry => [entry?.id, entry]));
    const beforeIds = new Set(beforeList.map(entry => entry?.id));
    const result = {discard: 0, recover: 0, changed: 0};
    for (const entry of beforeList) {
      const match = afterById.get(entry?.id);
      if (match === undefined) result.discard++;
      else if (JSON.stringify(entry) !== JSON.stringify(match)) result.changed++;
    }
    for (const entry of afterList) if (!beforeIds.has(entry?.id)) result.recover++;
    return result;
  };
  return {
    identical: sameState(current, target),
    discard: {
      events: tally(current?.events, target?.events).discard,
      tasks: tally(current?.tasks, target?.tasks).discard,
      countdowns: tally(current?.countdowns, target?.countdowns).discard
    },
    recover: {
      events: tally(current?.events, target?.events).recover,
      tasks: tally(current?.tasks, target?.tasks).recover,
      countdowns: tally(current?.countdowns, target?.countdowns).recover
    },
    changed: {
      events: tally(current?.events, target?.events).changed,
      tasks: tally(current?.tasks, target?.tasks).changed,
      countdowns: tally(current?.countdowns, target?.countdowns).changed
    },
    prefsChanged: canonPrefs(current?.prefs) !== canonPrefs(target?.prefs)
  };
}

// 回滚后校验：目标态（所选备份）vs 磁盘现态。restored/current 是回滚接口返回的
// 版本号与随后读取到的版本号——不一致说明其他页面又保存过，不按回滚口径比较。
export function verifyRestored(target, actual, {restored, current} = {}) {
  if (restored !== undefined && current !== undefined && restored !== current)
    return {ok: true, skipped: true, problems: []};
  const problems = [];
  if (canonList(target?.events) !== canonList(actual?.events)) problems.push('日程');
  if (canonList(target?.tasks) !== canonList(actual?.tasks)) problems.push('待办');
  if (canonList(target?.countdowns) !== canonList(actual?.countdowns)) problems.push('倒计时');
  if (canonPrefs(target?.prefs) !== canonPrefs(actual?.prefs)) problems.push('偏好设置');
  return {ok: !problems.length, skipped: false, problems};
}

// 启动完整性自检。服务端 validate 只查 events/tasks 两键；这里补齐 countdowns/prefs
// 形状与「有版本无数据」的一致性。返回 {ok, problems}：ok=false 时由调用方走恢复
// 引导（阻塞写入、明示问题），绝不静默用浏览器副本覆写磁盘。
export function bootIntegrity(remote) {
  if (remote?.recoveryRequired)
    return {ok: false, problems: ['当前数据文件无法读取']};
  if (remote?.version && !remote?.state)
    return {ok: false, problems: ['存储有版本号但没有数据（版本与内容不一致）']};
  if (!remote?.version) return {ok: true, problems: []};   // 空存储：首次保存后生成
  const state = remote.state;
  const problems = [];
  if (!Array.isArray(state?.events)) problems.push('日程数据不是列表');
  if (!Array.isArray(state?.tasks)) problems.push('待办数据不是列表');
  if (state?.countdowns != null && !Array.isArray(state.countdowns)) problems.push('倒计时数据不是列表');
  if (state?.prefs != null && (typeof state.prefs !== 'object' || Array.isArray(state.prefs)))
    problems.push('偏好设置不是对象');
  return {ok: !problems.length, problems};
}

// 档案时间展示：同年省年份（「12月8日 14:05」），跨年带年份；时间未知如实说。
export function formatBackupWhen(when, now = new Date()) {
  if (when == null) return '时间未知';
  const date = new Date(when);
  const options = date.getFullYear() === now.getFullYear()
    ? {month: 'long', day: 'numeric'}
    : {year: 'numeric', month: 'long', day: 'numeric'};
  const pad = value => String(value).padStart(2, '0');
  return date.toLocaleDateString('zh-CN', options) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

export function formatBackupSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// ── 第 48 轮 · 数据自护②：存储容量仪表与备份管理 ──

// 备份目录总量：份数 / 总字节 / 最老最新时间。未知时间的档案行（坏名字）如实
// 计入份数与字节（它确实占着目录），但不进时间跨度——时间不可知，不硬画。
export function storageMeter(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const times = list.map(row => row?.when).filter(when => when != null);
  return {
    count: list.length,
    totalBytes: list.reduce((sum, row) => sum + (Number(row?.size) || 0), 0),
    oldest: times.length ? Math.min(...times) : null,
    newest: times.length ? Math.max(...times) : null
  };
}

// 备份增长走势：按日分桶（份数/字节/累计字节），升序。不同日期数不足 minDays
// 返回 null——与时间洞察「样本不足不给比率」同一诚实口径，绝不硬画。
// 末桶累计字节与 storageMeter.totalBytes 同源（未知时间的行除外：字节在目录
// 总量里，但时间不可知不进走势）。
export function growthTrend(rows, {minDays = 3} = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(row => row?.when != null);
  const buckets = new Map();
  for (const row of list) {
    const date = new Date(row.when);
    const dayKey = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') +
      '-' + String(date.getDate()).padStart(2, '0');
    const bucket = buckets.get(dayKey) ?? {day: dayKey, when: row.when, count: 0, bytes: 0};
    bucket.count++;
    bucket.bytes += Number(row.size) || 0;
    bucket.when = Math.min(bucket.when, row.when);
    buckets.set(dayKey, bucket);
  }
  if (buckets.size < minDays) return null;
  const trend = [...buckets.values()].sort((a, b) => a.when - b.when);
  let cumulative = 0;
  for (const bucket of trend) {
    cumulative += bucket.bytes;
    bucket.cumulativeBytes = cumulative;
  }
  return trend;
}

// 防呆约束：最新 keep 份不可删。输入按时间排序与否都安全（内部重排）；
// 0 份 → 空集；恰好 keep 份 → 全保护（无可删项）。
export function protectedNames(rows, {keep = 3} = {}) {
  const list = (Array.isArray(rows) ? rows : [])
    .slice()
    .sort((a, b) => (b.when ?? -Infinity) - (a.when ?? -Infinity));
  const take = Number.isInteger(keep) && keep > 0 ? keep : 0;
  return new Set(list.slice(0, take).map(row => row?.name));
}

// 超大档案列表裁剪：输入须为 historyRows 输出（新→旧序，由其排序保证），
// 只显示最近 limit 份，其余折叠在「显示全部」后。limit 非法时不裁剪——宁全不漏。
export function visibleRows(rows, {limit = 50} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const cap = Number.isInteger(limit) && limit > 0 ? limit : list.length;
  return {rows: list.slice(0, cap), hidden: Math.max(0, list.length - cap), total: list.length};
}

// 浏览器占用一行汇总：[{label, bytes}] → 「日程镜像 7 KB · 提醒状态 180 B」。
// 缺失键 0 字节如实显示；坏值防御为 0。
export function describeBrowserStore(entries) {
  return (Array.isArray(entries) ? entries : [])
    .map(entry => (entry?.label ?? '未知') + ' ' + formatBackupSize(Number(entry?.bytes) || 0))
    .join(' · ');
}
