// 时间洞察纯函数层（第 42 轮）：周/月两档的时间分配、忙碌度趋势、完成情况。
//
// 口径铁约（数据诚实）：
// - 占用时长与 dayLoad 同源——工作时段裁剪 + 区间去重，周回顾/日程栏目怎么用，
//   洞察就怎么算，不另立统计口径；
// - 待办完成与 weekReview 同源——completedDay 落窗、逾期相对参考日（含分钟）；
// - 窗口诚实：只统计到今天（回顾中的本周/本月被裁剪并标注 clipped），未来整窗
//   直接拒绝（null）而不是画半空图表；
// - 样本不足必须显式：占比只在有带时段事件时给出；按时完成率要求有截止样本
//   ≥ RATE_MIN_SAMPLE，否则 null——UI 拿 null/empty 旗标显示「数据不足」。
// 类别口径：不新增持久化字段，任何「学科/生活」语义分类都得靠猜；这里按事项名
// （去空白归一）聚合时长——完全由用户已有数据推导，同名归组（系列实例与单次
// 同权合并），top 之外并入「其他」。重叠时段在各事项分别计入并如实报出
// overlapMinutes（与去重占用差），不摊派不猜。
import {addDays} from './engine.mjs?v=59070b1c0319';
import {dayLoad} from './insights.mjs?v=5550fc4d0f45';

export const RATE_MIN_SAMPLE = 3;

const pad = value => String(value).padStart(2, '0');
// ISO 日 → 天数序号（UTC 毫秒/86400000，只用于差值，不受时区/夏令时影响）。
const dayIndex = day => Math.round(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86400000);

// 回顾窗：week = 回顾周裁剪到今天；month = 回顾周「周四所在月」的整月裁剪到今天
// （ISO 周口径：跨月周归属周四那个月；本周的周四还没到时退今天所在月，两者同月）。
export function insightWindow(weekStart, today, kind) {
  if (typeof weekStart !== 'string' || typeof today !== 'string' || weekStart > today) return null;
  if (kind === 'week') {
    const weekEnd = addDays(weekStart, 6);
    const end = weekEnd < today ? weekEnd : today;
    return {kind, start: weekStart, end, days: dayIndex(end) - dayIndex(weekStart) + 1,
      clipped: end < weekEnd};
  }
  const thursday = addDays(weekStart, 3);
  const anchor = thursday < today ? thursday : today;
  const year = +anchor.slice(0, 4);
  const month = +anchor.slice(5, 7);
  const start = year + '-' + pad(month) + '-01';
  const last = year + '-' + pad(month) + '-' + pad(new Date(year, month, 0).getDate());   // 本地构造取月长，只用数字
  const end = last < today ? last : today;
  return {kind: 'month', start, end, days: dayIndex(end) - dayIndex(start) + 1, clipped: end < last};
}

// 忙碌度趋势：逐日 {事件数, 工作时段占用}。busyest 并列取更早一天；空窗 empty=true、
// busiest=null（UI 据此显示「数据不足」而不是全 0 柱状图）。
export function trendSeries(events, prefs, start, end) {
  const list = Array.isArray(events) ? events : [];
  const safePrefs = prefs ?? {};
  const days = [];
  let eventTotal = 0;
  let occupiedTotal = 0;
  let daysWithData = 0;
  let busiest = null;
  let busiestByCount = null;
  for (let index = 0; index <= dayIndex(end) - dayIndex(start); index++) {
    const day = addDays(start, index);
    const onDay = list.filter(item => item && item.day === day);
    const occupied = onDay.length ? dayLoad(onDay, safePrefs).occupied : 0;
    days.push({day, eventCount: onDay.length, occupied});
    eventTotal += onDay.length;
    occupiedTotal += occupied;
    if (onDay.length) daysWithData++;
    if (occupied > 0 && (!busiest || occupied > busiest.occupied)) busiest = {day, occupied};
    if (onDay.length > 0 && (!busiestByCount || onDay.length > busiestByCount.count))
      busiestByCount = {day, count: onDay.length};
  }
  return {days, eventTotal, occupiedTotal, daysWithData, busiest, busiestByCount, empty: eventTotal === 0};
}

// 时间分配：同名归组、工作时段裁剪；重叠分别计入 + overlapMinutes 如实报出。
// 不计入的三本账分开：无时刻（uncounted）/ 工作时段外（outside）/ 非法区间（invalid）。
export function timeAllocation(events, start, end, prefs, top = 6) {
  const list = Array.isArray(events) ? events : [];
  // 第 45 轮 fuzz：prefs 可能经 API 直写为垃圾（'x'/42/540.5）——?? 只挡
  // null/undefined，垃圾值流进 Math.max/min 产出 NaN（dayLoad 同输入则全滤
  // 成 0，两套口径分叉）。非整数一律回退默认工作时段，与 dayLoad 同口径。
  const from = Number.isInteger(prefs?.workStart) ? prefs.workStart : 540;
  const to = Number.isInteger(prefs?.workEnd) ? prefs.workEnd : 1140;
  const groups = new Map();
  const intervalsByDay = new Map();
  let uncounted = 0;
  let outside = 0;
  let invalid = 0;
  for (const item of list) {
    if (!item || typeof item.day !== 'string' || item.day < start || item.day > end) continue;
    if (item.start == null && item.end == null) { uncounted++; continue; }
    if (!Number.isInteger(item.start) || !Number.isInteger(item.end) || item.end <= item.start) { invalid++; continue; }
    const from2 = Math.max(item.start, from);
    const to2 = Math.min(item.end, to);
    if (to2 <= from2) { outside++; continue; }
    const title = String(item.title ?? '').replace(/\s+/g, '') || '未命名';
    const group = groups.get(title) ?? {title, minutes: 0, count: 0};
    group.minutes += to2 - from2;
    group.count += 1;
    groups.set(title, group);
    if (!intervalsByDay.has(item.day)) intervalsByDay.set(item.day, []);
    intervalsByDay.get(item.day).push([from2, to2]);
  }
  // 重叠如实报出：分配口径各计各的，与去重占用（dayLoad 同源）的差 = 重叠分钟。
  let allocated = 0;
  let unioned = 0;
  for (const intervals of intervalsByDay.values()) {
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let coveredUntil = -1;
    for (const [s, e] of intervals) {
      allocated += e - s;
      if (e > coveredUntil) unioned += e - Math.max(s, coveredUntil);
      coveredUntil = Math.max(coveredUntil, e);
    }
  }
  const totalMinutes = allocated;
  const ordered = [...groups.values()].sort((a, b) =>
    b.minutes - a.minutes || b.count - a.count || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  const share = minutes => (totalMinutes ? minutes / totalMinutes : 0);
  const head = ordered.slice(0, top).map(group => ({...group, share: share(group.minutes)}));
  const tail = ordered.slice(top);
  const other = tail.length
    ? {title: '其他', minutes: tail.reduce((sum, group) => sum + group.minutes, 0),
      count: tail.reduce((sum, group) => sum + group.count, 0),
      share: share(tail.reduce((sum, group) => sum + group.minutes, 0)), titles: tail.length}
    : null;
  return {groups: head, other, totalMinutes, overlapMinutes: allocated - unioned,
    uncountedCount: uncounted, outsideCount: outside, invalidCount: invalid, empty: totalMinutes === 0};
}

// 完成情况：完成/逾期/按时口径与 weekReview 同一套表达式（相对参考日含分钟）。
// 按时完成率只在有截止样本 ≥ RATE_MIN_SAMPLE 时给出——样本 2 报 50% 是统计伪装。
export function todoCompletion(tasks, start, end, ref) {
  const list = Array.isArray(tasks) ? tasks : [];
  const todos = list.filter(item => item && item.kind === 'todo');
  const done = todos.filter(item => item.completed && typeof item.completedDay === 'string' &&
    item.completedDay >= start && item.completedDay <= end);
  const withDeadline = done.filter(item => item.deadline && item.deadline.day);
  const onTime = withDeadline.filter(item => item.completedDay <= item.deadline.day);
  const isOverdue = item => item.deadline.day < ref.day ||
    (item.deadline.day === ref.day && item.deadline.minute != null && item.deadline.minute <= ref.minute);
  const open = todos.filter(item => !item.completed && item.deadline && item.deadline.day &&
    item.deadline.day <= end);
  const overdueOpen = open.filter(isOverdue);
  const dueInWindow = open.filter(item => !isOverdue(item));
  return {
    completed: done.length,
    withDeadline: withDeadline.length,
    onTime: onTime.length,
    onTimeRate: withDeadline.length >= RATE_MIN_SAMPLE ? onTime.length / withDeadline.length : null,
    overdueOpen: overdueOpen.length,
    dueInWindow: dueInWindow.length,
    empty: done.length === 0 && open.length === 0
  };
}

// UI 入口：一个函数装配三组洞察 + 诚实旗标（insufficient: 'future' 整窗拒绝 /
// 'empty' 三组全空 / null 有内容可画）。
export function timeInsights({events, tasks}, {weekStart, today, minute = 0, kind}, prefs) {
  const window = insightWindow(weekStart, today, kind === 'month' ? 'month' : 'week');
  if (!window) return {kind, window: null, trend: null, allocation: null, completion: null, insufficient: 'future'};
  const trend = trendSeries(events, prefs, window.start, window.end);
  const allocation = timeAllocation(events, window.start, window.end, prefs);
  const completion = todoCompletion(tasks, window.start, window.end, {day: today, minute});
  const insufficient = trend.empty && allocation.empty && completion.empty ? 'empty' : null;
  return {kind: window.kind, window, trend, allocation, completion, insufficient};
}

// ── 第 55 轮 · 同比环比与复习占比（考试周模式配套） ──

// 复习时间占比：分子 = 窗口内标题含 复习/备考/考前 的事件分钟（用户自己命名的
// 复习安排），与 timeAllocation 同式裁剪（工作时段、区间合法）；分母 = 本期
// 分配总分钟（传入 allocation.totalMinutes，不另算一套）。无复习安排返回 null
// ——不硬报 0%。
export function reviewShare(events, start, end, prefs, allocation) {
  if (!allocation || allocation.empty) return null;
  const from = Number.isInteger(prefs?.workStart) ? prefs.workStart : 540;
  const to = Number.isInteger(prefs?.workEnd) ? prefs.workEnd : 1140;
  let minutes = 0;
  for (const item of Array.isArray(events) ? events : []) {
    if (!item || typeof item.day !== 'string' || item.day < start || item.day > end) continue;
    if (!Number.isInteger(item.start) || !Number.isInteger(item.end) || item.end <= item.start) continue;
    const clippedStart = Math.max(item.start, from);
    const clippedEnd = Math.min(item.end, to);
    if (clippedEnd <= clippedStart) continue;
    if (/复习|备考|考前/.test(String(item.title ?? ''))) minutes += clippedEnd - clippedStart;
  }
  return minutes ? {minutes, share: minutes / allocation.totalMinutes} : null;
}

// 同比环比：本期 vs 上期（周档 = 上一整周；月档 = 上一整月），占用与完成两列。
// 全部同源复用——窗口用 insightWindow，占用用 trendSeries.occupiedTotal，完成用
// todoCompletion.completed；上期窗口必然全在过去（不裁剪，整期口径）。上期整期
// 无日程也无完成 → prevEmpty 诚实旗标（UI 显示「上期无数据，暂不对比」，不硬
// 比 -100%）。本期是未来整窗 → null（拒绝画半空对比）。
export function periodCompare({events, tasks}, {weekStart, today, minute = 0, kind}, prefs) {
  const window = insightWindow(weekStart, today, kind === 'month' ? 'month' : 'week');
  if (!window) return null;
  let prevStart, prevEnd;
  if (window.kind === 'week') {
    prevStart = addDays(window.start, -7);
    prevEnd = addDays(prevStart, 6);
  } else {
    const prevAnchor = addDays(window.start, -1);              // 上期月末 → 其所在月
    const year = +prevAnchor.slice(0, 4);
    const month = +prevAnchor.slice(5, 7);
    prevStart = year + '-' + pad(month) + '-01';
    prevEnd = year + '-' + pad(month) + '-' + pad(new Date(year, month, 0).getDate());
  }
  const summarize = (start, end) => ({
    occupied: trendSeries(events, prefs, start, end).occupiedTotal,
    completed: todoCompletion(tasks, start, end, {day: today, minute}).completed});
  const current = summarize(window.start, window.end);
  const previous = summarize(prevStart, prevEnd);
  return {kind: window.kind, current, previous, prevStart, prevEnd,
    prevEmpty: previous.occupied === 0 && previous.completed === 0};
}
