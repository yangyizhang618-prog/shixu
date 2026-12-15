import {clock, addDays} from './engine.mjs?v=59070b1c0319';
import {nextYearlyDay, remaining} from './countdown.mjs?v=cf2862a3efbc';
import {examOutlook, todoDueToday} from './insights.mjs?v=5550fc4d0f45';
import {planOpenOn} from './plan-day.mjs?v=cfc025f35f6e';
import {semesterForDay} from './timetable.mjs?v=7378090084e4';

// 日程提醒的纯决策层（第 31 轮）：开始前提醒窗口、当日去重键、标题通道选材、
// 倒计时到期轻提示与文案。app.mjs 只做接线（60 秒时钟、toast、标签页标题、prefs），
// 决策全部可单测（tests/reminders.test.mjs）。
// 第 35 轮新增：事项级提前量（eventLead，item > prefs）、晨间摘要（morningDigest，
// 口径与今日顺序/倒计时栏目同源）。

// 提前量上下限。prefs.mjs 的 normalizePrefs 按同一区间夹紧（测试里固化两者一致）。
export const REMINDER_MIN_LEAD = 1;
export const REMINDER_MAX_LEAD = 120;

// 当日去重键：同一事项同一天只提醒一次。事项改期到另一天按新的一天重新计。
export const reminderKey = event => event.id + '@' + event.day;

// 全天日程（0–1440）没有可感知的开始时刻，不参与开始前提醒。
const isAllDay = event => event.start === 0 && event.end === 1440;

// 绝对分钟：相对 now 所在日算偏移，跨午夜的窗口（次日 00:05 提前 10 分钟 =
// 今天 23:55 进窗口）自然成立。
const startMinute = (event, now) =>
  (Date.parse(event.day) - Date.parse(now.day)) / 86400000 * 1440 + event.start;

// 进入提醒窗口且尚未提醒的日程，按开始时间升序。窗口 [start-lead, start)：
// 提前量边界这一分钟就提醒（不迟到），开始后不再提醒（这是「开始前」提醒）。
// 提前量取事项级（第 35 轮：编辑器可为单个日程覆盖全局，eventLead）。
export function dueEventReminders(events, now, leadMinutes, reminded) {
  const seen = reminded instanceof Set ? reminded : new Set(reminded);
  const due = [];
  for (const event of events) {
    if (!event || event.start == null || isAllDay(event)) continue;
    const left = startMinute(event, now) - now.minute;
    // 第 38 轮 fuzz：垃圾日期算出 NaN，两个比较都为假会漏进窗口——不可解析的日期
    // 没有「今天到期」语义，直接跳过。
    if (!Number.isFinite(left) || left <= 0 || left > eventLead(event, leadMinutes)) continue;
    if (seen.has(reminderKey(event))) continue;
    due.push(event);
  }
  return due.sort((a, b) => startMinute(a, now) - startMinute(b, now));
}

// 事项级提醒提前量：优先于全局偏好（决策优先级 item > prefs）。旧数据/备份里的
// 越界值按全局同一区间夹紧，非整数（垃圾）视为未设置回退全局。
export function eventLead(event, prefsLead) {
  return Number.isInteger(event?.remindLead) ?
    Math.min(REMINDER_MAX_LEAD, Math.max(REMINDER_MIN_LEAD, event.remindLead)) : prefsLead;
}

// 标题通道素材：已提醒过、还没开始的日程里取最近的一个（后台标签页专用；
// 可见时 toast 已经覆盖，标题保持常规内容）。
export function titleReminder(events, now, reminded) {
  const seen = reminded instanceof Set ? reminded : new Set(reminded);
  let best = null, bestStart = Infinity;
  for (const event of events) {
    if (!event || event.start == null || isAllDay(event)) continue;
    if (!seen.has(reminderKey(event))) continue;
    const start = startMinute(event, now);
    if (start <= now.minute || start >= bestStart) continue;
    best = event;
    bestStart = start;
  }
  return best;
}

// 标题合成单一出口：提醒前缀（仅后台）+ 待确认计数后缀（第 29 轮既有通道），
// 两个通道不互相覆盖。
export function composeTitle(base, pendingCount, upcomingTitle) {
  let title = base;
  if (upcomingTitle) title = '⏰ 即将开始：' + upcomingTitle + ' · ' + title;
  if (pendingCount) title += ' · ' + pendingCount + ' 项待确认';
  return title;
}

// 当天到期的倒计时（开页轻提示）：独立倒计时与日程关联倒计时（event.countdown）
// 都算。只收「今天且时刻未过」的：时刻已过的进「已到期」栏目，不再提示；每年
// 重复的今天已过时刻经 nextYearlyDay 滚到下一年，自然不在其中（与栏目口径一致）。
// 关联倒计时若正处日程提醒窗口或已提醒过，让位给日程提醒，避免同一事项双响。
export function dueCountdownHints(countdowns, events, now, leadMinutes, reminded) {
  const seen = reminded instanceof Set ? reminded : new Set(reminded);
  const inWindow = new Set(dueEventReminders(events, now, leadMinutes, seen).map(event => event.id));
  const due = [];
  for (const target of countdowns) {
    if (!target || !target.day) continue;
    const shown = target.yearly ? nextYearlyDay(target.day, now, target.minute) : target.day;
    if (shown !== now.day) continue;
    if (target.minute != null && now.minute >= target.minute) continue;
    due.push(target);
  }
  for (const event of events) {
    if (!event || !event.countdown || event.start == null || isAllDay(event)) continue;
    if (event.day !== now.day || now.minute >= event.start) continue;
    if (inWindow.has(event.id) || seen.has(reminderKey(event))) continue;
    due.push({id: event.id, title: event.title, day: event.day, minute: event.start, linked: true});
  }
  return due;
}

// 轻提示文案，剩余时间措辞与倒计时栏目同口径（remaining）。「就是今天」与前缀
// 重复，不再追加。多项用「；」分隔。
export function formatCountdownHint(due, now) {
  const parts = due.map(target => {
    const shown = target.yearly ? nextYearlyDay(target.day, now, target.minute) : target.day;
    const label = remaining(shown, target.minute, now).label;
    return target.title + (label === '就是今天' ? '' : ' · ' + label);
  });
  return '⏳ 今天：' + parts.join('；');
}

// 日程开始前提醒的 toast 文案。
export function formatEventReminder(event, now) {
  const left = startMinute(event, now) - now.minute;
  return '⏰ 即将开始：' + event.title + ' · ' + clock(event.start) + ' 开始，还有 ' + left + ' 分钟';
}

// 晨间摘要（第 35 轮）：每天首次打开页面的一瞥。口径与栏目同源，不另算一套——
// 今日安排取日程表面板同口径（day === now.day，按开始升序；全天的「00:00」不是
// 可感知的开始时刻，「最早一项」只取有时刻的安排）；当天到期倒计时复用
// dueCountdownHints（今天且时刻未过、关联倒计时让位日程提醒，与栏目一致）；
// 今日截止待办与今日顺序（buildFocus）共用 todoDueToday 谓词（第 36 轮提取，
// 单一事实来源）。三项全空返回 null——今天没什么值得说的就不打扰。
export function morningDigest({events, tasks, countdowns}, now, prefs = null, reminded = []) {
  const todays = (Array.isArray(events) ? events : [])
    .filter(event => event && event.day === now.day)
    .sort((a, b) => (a.start ?? 1441) - (b.start ?? 1441));
  const firstTimed = todays.find(event => event.start != null && !isAllDay(event)) ?? null;
  const due = dueCountdownHints(countdowns, events, now, prefs?.remindLead ?? 10, reminded);
  const dueTodos = (Array.isArray(tasks) ? tasks : []).filter(task => todoDueToday(task, now.day)).length;
  // 第 55 轮 · 考试周模式：14 天内有考试才有考试倒计时（examOutlook 同源）。
  const exam = examOutlook(events, now.day);
  // 考试当天若关联倒计时的 ⏳ 轻提示已在摘要里（同一事项），📐 让位不双响——
  // 剩余时间措辞（还有 8 小时 30 分）比「就是今天」更具体。
  const examCoveredByHint = exam && due.some(hint =>
    hint.linked && hint.day === exam.day && hint.title === exam.title);
  // 第 55 轮 · 执行反馈闭环：昨日计划的未完成项温和提醒（planOpenOn 与
  // planVsActual 计划口径同源；补完的不翻旧账）。
  const yesterdayOpen = planOpenOn({events, tasks}, addDays(now.day, -1));
  if (!todays.length && !due.length && !dueTodos && !exam && !yesterdayOpen) return null;
  const parts = [];
  // 学期周次（第 41 轮）：今天在已建课表学期内 → 摘要开头带「第 N 周 / 共 M 周」；
  // 学期之外不加（周次本身不构成打扰的理由，null 条件不变）。
  const semester = semesterForDay(events, now.day);
  if (semester) parts.push('📖 第 ' + semester.week + ' 周 / 共 ' + semester.total + ' 周');
  if (todays.length) parts.push('☀️ 今日 ' + todays.length + ' 项安排' +
    (firstTimed ? '，最早 ' + clock(firstTimed.start) + ' ' + firstTimed.title : ''));
  if (due.length) parts.push(formatCountdownHint(due, now));
  if (dueTodos) parts.push('📌 ' + dueTodos + ' 项待办今天截止');
  // 考试倒计时放截止提醒之后（同为前瞻）；当天冲突数一并带出（克制：只计数）。
  if (exam && !examCoveredByHint) parts.push('📐 「' + exam.title + '」' +
    (exam.daysLeft ? '还有 ' + exam.daysLeft + ' 天' : '就是今天') +
    (exam.conflicts ? '，当天有 ' + exam.conflicts + ' 处时间冲突' : ''));
  // 昨日未完成放最后（温和收尾，不 leading with guilt）。
  if (yesterdayOpen) parts.push('⏮ 昨日计划 ' + yesterdayOpen.count + ' 项未完成');
  return {eventCount: todays.length,
    first: firstTimed ? {title: firstTimed.title, start: firstTimed.start} : null,
    countdowns: due, dueTodos, exam, yesterdayOpen, text: parts.join('；')};
}
