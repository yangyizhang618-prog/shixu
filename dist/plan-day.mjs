// 第 49 轮 · 周规划域纯决策：一键排日（planDay）与计划 vs 实际（planVsActual）。
// 无 DOM 无请求，全部可单测（tests/plan-day.test.mjs）。口径：
//   排期是建议不是指令——planDay 只产出方案（placed/skipped 如实分列），落盘由
//   调用方经确认门执行；不自动改期任何既有事件。
//   完成只有一个事实源：todo.completed + completedDay（勾选时记入），planVsActual
//   完全同源推导，零新存储。

const isTodo = task => task && task.kind === 'todo';
const minute = value => Number.isFinite(value) && value !== null ? value : null;

// 目标日的占用段（分钟区间）：只看同日非全天事件，与日历渲染同口径。
function dayBlocks(events, day) {
  return events
    .filter(event => event && event.day === day && event.start !== null && event.end !== null &&
      event.start !== undefined && event.end !== undefined)
    .map(event => [event.start, event.end])
    .sort((a, b) => a[0] - b[0]);
}

// 在 [from, workEnd] 与既有占用之间找第一个能放下 duration 的起点；endLimit
// （如当天截止分钟）会进一步收紧，找不到返回 null。
function firstGap(blocks, from, workEnd, duration, endLimit = null) {
  const ceiling = endLimit !== null ? Math.min(workEnd, endLimit) : workEnd;
  let cursor = from;
  for (const [start, end] of blocks) {
    if (start - cursor >= duration && cursor + duration <= ceiling) return cursor;
    cursor = Math.max(cursor, end);
  }
  return cursor + duration <= ceiling ? cursor : null;
}

// 一键排日：把未完成、无关联事件的待办按「截止近优先」逐条排入目标日工作时段。
// 避开既有安排、总占用（含既有）不超每日上限；当天截止带时刻的不排过截止分钟；
// 已过期截止不再当作排程上限（与 planTodo 的 overdue 口径同源）。放不下的如实
// 进 skipped 并点名理由——不笼统宣称「已排完」。
export function planDay({events, tasks}, day, {now, prefs}) {
  const workStart = prefs?.workStart ?? 9 * 60;
  const workEnd = prefs?.workEnd ?? 19 * 60;
  const dailyBudget = prefs?.dailyBudget ?? 8 * 60;
  const defaultDuration = prefs?.defaultDuration ?? 60;
  const linked = new Set((Array.isArray(events) ? events : []).map(event => event?.todoId).filter(Boolean));
  const backlog = (Array.isArray(tasks) ? tasks : [])
    .filter(task => isTodo(task) && !task.completed && !linked.has(task.id))
    .sort((a, b) => (a.deadline?.day ?? '9999').localeCompare(b.deadline?.day ?? '9999') ||
      (a.deadline?.minute ?? 1440) - (b.deadline?.minute ?? 1440) || (b.priority ?? 2) - (a.priority ?? 2));
  const blocks = dayBlocks(events, day);
  const occupied = blocks.reduce((sum, [start, end]) => sum + (end - start), 0);
  let budget = dailyBudget - occupied;
  // 目标日是今天时从当前时刻之后起排（不排过去）；未来日照常从工作时段开始。
  // 第 50 轮交叉验收发现 R49 缺口：下午一键排日曾排出上午的过去时刻。
  const from = day === now.day ? Math.max(workStart, now.minute) : workStart;
  const placed = [];
  const skipped = [];
  for (const todo of backlog) {
    if (budget <= 0) {
      skipped.push({todo, reason: '当天占用已达每日上限（' + Math.round(dailyBudget / 60) + ' 小时）。'});
      continue;
    }
    const raw = todo.duration;
    const duration = Number.isInteger(raw) && raw > 0 && raw <= 1440 ? raw : defaultDuration;
    if (duration > budget) {
      skipped.push({todo, reason: '当天剩余额度 ' + Math.round(budget / 60 * 10) / 10 + ' 小时，放不下 ' +
        duration + ' 分钟（预计 ' + Math.round(duration / 60 * 10) / 10 + ' 小时）。'});
      continue;
    }
    const due = todo.deadline;
    // 当天截止带时刻 → 不排过截止分钟；已过期截止（相对 now，与目标日无关，
    // 与 planTodo 的 overdue 口径同源）不再当作排程上限。
    const overdueDue = Boolean(due && (due.day < now.day ||
      (due.day === now.day && minute(due.minute) !== null && due.minute <= now.minute)));
    const endLimit = overdueDue ? null : due && due.day === day && minute(due.minute) !== null ? due.minute : null;
    const start = firstGap(blocks, from, workEnd, duration, endLimit);
    if (start === null) {
      skipped.push({todo, reason: endLimit !== null ?
        '截止 ' + Math.floor(endLimit / 60) + ':' + String(endLimit % 60).padStart(2, '0') + ' 之前放不下 ' + duration + ' 分钟。' :
        '当天工作时段已满，放不下 ' + duration + ' 分钟。'});
      continue;
    }
    const end = start + duration;
    blocks.push([start, end]);
    blocks.sort((a, b) => a[0] - b[0]);
    budget -= duration;
    placed.push({todo, day, start, end});
  }
  return {placed, skipped};
}

// 计划 vs 实际（周回顾对比段）：计划 = 周内（weekStart..weekStart+6）有关联事件
// 的待办；实际 = 完成态（completedDay 为勾选当天）。四路分列：按计划日完成 /
// 晚于计划日完成 / 计划未完成（计划日已过）/ 计划日未到（upcoming，不预判）；
// 计划外完成单列（无关联事件但周内完成）。同一待办多段时段只计一次，计划日取
// 最早一段。零计划返回 null——样本不足不硬画。
export function planVsActual({events, tasks}, weekStart, now) {
  // 第 60 轮 fuzz：垃圾 weekStart / now.day（空串、非日期串）会让字典序窗口比较
  // 全部放行、weekEnd 算成 NaN-NaN-NaN，输出无意义的计划数——与 planProgress
  // 的 typeof 守卫同族补齐：无效输入按「零计划零完成 → null」处理，不硬画。
  if (typeof weekStart !== 'string' || !Number.isFinite(Date.parse(weekStart)) ||
    typeof now?.day !== 'string' || !Number.isFinite(Date.parse(now.day))) return null;
  const addDays = (day, offset) => {
    const date = new Date(day + 'T00:00:00');
    date.setDate(date.getDate() + offset);
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' +
      String(date.getDate()).padStart(2, '0');
  };
  const weekEnd = addDays(weekStart, 6);
  const planDayFor = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    if (!event?.todoId || event.day < weekStart || event.day > weekEnd) continue;
    const current = planDayFor.get(event.todoId);
    if (current === undefined || event.day < current) planDayFor.set(event.todoId, event.day);
  }
  const completedInWeek = (Array.isArray(tasks) ? tasks : [])
    .filter(task => isTodo(task) && task.completed && typeof task.completedDay === 'string' &&
      task.completedDay >= weekStart && task.completedDay <= weekEnd);
  // 第 58 轮：孤儿关联（导入等绕过编辑路径的入口可携带）与 planProgress 同
  // 口径丢弃——待办不在场的引用不是任何视图的计划；丢弃后零计划零完成 →
  // null（不硬画），四方一致在任意输入下成立。
  const plannedTodos = [];
  for (const [id, day] of planDayFor) {
    const todo = (Array.isArray(tasks) ? tasks : []).find(task => task?.id === id);
    if (todo) plannedTodos.push([todo, day]);
  }
  if (!plannedTodos.length && !completedInWeek.length) return null;
  let doneOnPlan = 0, doneLate = 0, openCount = 0, upcoming = 0, doneUnknown = 0;
  const lateItems = [];
  for (const [todo, day] of plannedTodos) {
    if (!todo.completed) {
      if (day > now.day) upcoming++;
      else openCount++;
      continue;
    }
    const done = todo.completedDay;
    if (typeof done !== 'string') { doneUnknown++; continue; }
    if (done <= day) doneOnPlan++;
    else { doneLate++; lateItems.push(todo); }
  }
  const plannedIds = new Set(planDayFor.keys());
  const doneUnplanned = completedInWeek.filter(task => !plannedIds.has(task.id)).length;
  return {planned: plannedTodos.length, doneOnPlan, doneLate, lateItems, openCount, upcoming, doneUnknown, doneUnplanned};
}

// 第 55 轮 · 执行反馈闭环：今日计划进度（planProgress）与计划日未完成（planOpenOn）。
// 口径完全同源 planVsActual——「某日的计划」= 当天有关联事件（todoId）的待办，
// 完成态只有一个事实源（todo.completed）。零计划返回 null：不硬凑「0/0」，
// 不打扰。完成即时反馈（今日计划 N/M）与次晨摘要温和提醒（昨日未完成）都从
// 这里推导，零新存储。
export function planProgress({events, tasks}, day) {
  // 第 60 轮 fuzz：与 planVsActual 同款输入守卫——不可解析的 day（空串/非日期串）
  // 不算任何计划，避免「垃圾日匹配垃圾日事件」算出无意义进度。
  if (typeof day !== 'string' || !Number.isFinite(Date.parse(day))) return null;
  const linked = new Set((Array.isArray(events) ? events : [])
    .filter(event => event && event.day === day && event.todoId)
    .map(event => event.todoId));
  if (!linked.size) return null;
  const items = [...linked]
    .map(id => (Array.isArray(tasks) ? tasks : []).find(task => task?.id === id))
    .filter(Boolean);
  if (!items.length) return null;
  const openTitles = items.filter(task => !task.completed).map(task => task.title);
  return {total: items.length, done: items.length - openTitles.length, open: openTitles.length, openTitles};
}

// 计划日未完成（次晨摘要温和提醒用）：只数至今仍未完成的——计划日之后补完的
// 算完成（planVsActual 归 doneLate），不翻旧账。全部完成或无计划返回 null。
export function planOpenOn({events, tasks}, day) {
  const progress = planProgress({events, tasks}, day);
  if (!progress || !progress.open) return null;
  return {count: progress.open, total: progress.total, titles: progress.openTitles};
}
