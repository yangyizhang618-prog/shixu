// 第 64 轮 · 长程洞察（月/学期趋势）——第八周期方向②，契约先行。
// 口径铁约（延续 time-insights 第 42 轮 / R55 纪律，零新口径）：
// - 占用 = trendSeries.occupiedTotal（dayLoad 同源：工作时段裁剪 + 区间去重）；
// - 完成 = todoCompletion.completed（completedDay 落窗，逾期相对参考日）；
// - 月窗 = 整月裁剪到今天（insightWindow 的「只统计到今天」纪律），未来月不枚举；
// - 学期锚点 = semesterAnchors/semesterTotalWeeks/semesterForDay（timetable 同源，
//   第 41 轮起的落盘锚点——无锚点如实 null，不硬造学期）；
// - 样本不足必须显式：清空率分母 < RATE_MIN_SAMPLE → null（UI 显示「样本不足」，
//   样本 2 报 50% 是统计伪装）；空窗月 empty 旗标（「无记录」而非全 0 柱）。
// 「清空率」口径注记（与「完成数」并存、互不冒充）：完成数按 completedDay 落月
// （做完的那天在几月就算几月——todoCompletion 口径）；清空率按 deadline 落月
// （本月到期的待办里完成了多少——完成日不限窗，晚完成也算清掉）。两个指标
// 各自回答不同问题，UI 文案分别注明。
import {addDays, validDay} from './engine.mjs?v=59070b1c0319';
import {RATE_MIN_SAMPLE, todoCompletion, trendSeries} from './time-insights.mjs?v=b6abd3b6146b';
import {semesterAnchors, semesterForDay, semesterTotalWeeks} from './timetable.mjs?v=7378090084e4';

const pad = value => String(value).padStart(2, '0');
const monthOf = day => day.slice(0, 7);                                  // '2026-12'
const monthLabel = month => +month.slice(5, 7) + ' 月';
const monthDays = (year, month) => new Date(year, month, 0).getDate();   // 本地构造只用数字

// 月窗：整月，end 裁剪到 today（未来不统计）。today 在月后（回顾过去月）→ 整月。
function monthWindow(month, today) {
  const year = +month.slice(0, 4);
  const index = +month.slice(5, 7);
  const start = month + '-01';
  const last = month + '-' + pad(monthDays(year, index));
  const end = last < today ? last : today;
  return {start, end, clipped: end < last};
}

// 月度趋势：today 所在月往回 months 个月（含当月），每月一档。months 夹到 [1, 36]
// （防御：垃圾值回退 12——不拿用户输入的 NaN 造窗口）。
export function monthlyTrends({events, tasks}, {today, minute = 0, months = 12, prefs} = {}) {
  if (!validDay(today)) return null;   // 日期形状+真实存在（engine.validDay 同源，第 67 轮补——比 R60 ③ 的 Date.parse 更严一格：Date.parse('2026-02-30') 会回滚成 3 月 2 日，正则兜不住日溢出）
  const count = Number.isInteger(months) ? Math.min(36, Math.max(1, months)) : 12;
  const out = [];
  for (let back = count - 1; back >= 0; back--) {
    let year = +today.slice(0, 4);
    let month = +today.slice(5, 7) - back;
    while (month <= 0) { year -= 1; month += 12; }                      // 跨年回退
    const key = year + '-' + pad(month);
    const window = monthWindow(key, today);
    const trend = trendSeries(events, prefs, window.start, window.end);
    const completion = todoCompletion(tasks, window.start, window.end, {day: today, minute});
    // 清空率：deadline 落月视角（完成日不限窗——本月到期的清掉了就算）。
    const todos = (Array.isArray(tasks) ? tasks : [])
      .filter(item => item && item.kind === 'todo' && item.deadline &&
        typeof item.deadline.day === 'string' &&
        item.deadline.day >= window.start && item.deadline.day <= window.end);
    const cleared = todos.filter(item => item.completed).length;
    const dueCount = todos.length;
    out.push({
      month: key, label: monthLabel(key), ...window,
      occupied: trend.occupiedTotal, eventCount: trend.eventTotal, daysWithData: trend.daysWithData,
      completed: completion.completed, onTimeRate: completion.onTimeRate,
      dueCount, cleared,
      clearedRate: dueCount >= RATE_MIN_SAMPLE ? cleared / dueCount : null,   // 样本不足 → null
      empty: trend.eventTotal === 0 && completion.completed === 0 && dueCount === 0
    });
  }
  return {months: out, first: out[0].month, last: out[out.length - 1].month, count};
}

// 学期视角：按落盘锚点聚合周档（周占用/完成，与月档同源函数）。无锚点 → null。
// 未来周不列（只到今天所在周）；当周裁剪到 today；学期中途启用 → 前几周 empty
// 如实呈现（不补 0 不跳过）。
export function semesterTrend({events, tasks}, {today, minute = 0, prefs} = {}) {
  if (!validDay(today)) return null;   // 日期形状+真实存在（engine.validDay 同源，第 67 轮补——比 R60 ③ 的 Date.parse 更严一格：Date.parse('2026-02-30') 会回滚成 3 月 2 日，正则兜不住日溢出）
  const anchors = semesterAnchors(events);
  if (!anchors.length) return null;
  const current = semesterForDay(events, today);
  return {
    anchors: anchors.map(anchor => {
      const totalWeeks = semesterTotalWeeks(events, anchor);
      const weeks = [];
      for (let week = 1; week <= totalWeeks; week++) {
        const start = addDays(anchor, (week - 1) * 7);
        if (start > today) break;                                       // 未来周不列
        const weekEnd = addDays(start, 6);
        const end = weekEnd < today ? weekEnd : today;                  // 当周裁剪到今天
        const trend = trendSeries(events, prefs, start, end);
        const completion = todoCompletion(tasks, start, end, {day: today, minute});
        weeks.push({week, start, end, clipped: end < weekEnd,
          occupied: trend.occupiedTotal, completed: completion.completed,
          empty: trend.eventTotal === 0 && completion.completed === 0});
      }
      return {anchor, totalWeeks, weeks,
        currentWeek: current && current.anchor === anchor ? current.week : null};
    }),
    // 口径注记（与 periodCompare 周档一致性声明）：同为 trendSeries.occupiedTotal，
    // 但 periodCompare 的周窗锚在回顾周（weekStart），这里锚在学期周（anchor + 7n）
    // ——两者在「同一自然周」上数字一致（同函数同窗），窗口划分起点不同。
    sourceNote: 'occupied=trendSeries.occupiedTotal; completed=todoCompletion.completed'
  };
}
