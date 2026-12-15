import {addDays, clock, conflictGroups, dayDate, findSlot, timeConflict} from './engine.mjs?v=59070b1c0319';

// 一天的占用统计：只按工作时段计算负担，全天事件/晚间安排不该显示成「已占用 24 小时」。
export function dayLoad(eventsOnDay, prefs) {
  const groups = conflictGroups(eventsOnDay);
  // 第 45 轮 fuzz：prefs 可能经 API 直写为垃圾（'x'/42/540.5）——?? 只挡
  // null/undefined，垃圾值流进比较会把全部事件滤成 0 占用，而 timeAllocation
  // 同输入产出 NaN，同面板两套口径。非整数一律回退默认工作时段。
  const from = Number.isInteger(prefs?.workStart) ? prefs.workStart : 540;
  const to = Number.isInteger(prefs?.workEnd) ? prefs.workEnd : 1140;
  const ordered = eventsOnDay
    .filter(event => Number.isInteger(event.start) && Number.isInteger(event.end) &&
      event.end > from && event.start < to)
    .map(event => ({...event, start: Math.max(event.start, from), end: Math.min(event.end, to)}))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let occupied = 0;
  let coveredUntil = from;
  for (const event of ordered) {
    const start = Math.max(event.start, coveredUntil);
    if (event.end > start) occupied += event.end - start;
    coveredUntil = Math.max(coveredUntil, event.end);
  }
  let cursor = from;
  let largestGap = 0;
  let tightPairs = 0;
  for (const event of ordered) {
    if (event.start > cursor) largestGap = Math.max(largestGap, event.start - cursor);
    cursor = Math.max(cursor, event.end);
  }
  if (to > cursor) largestGap = Math.max(largestGap, to - cursor);
  for (let i = 1; i < ordered.length; i++) {
    const gap = ordered[i].start - ordered[i - 1].end;
    if (gap >= 0 && gap < (prefs?.breakGap ?? 0)) tightPairs++;
  }
  return {
    occupied,
    largestGap,
    tightPairs,
    groups,
    conflictCount: groups.filter(group => group.events.length > 1).length,
    // 第 45 轮 fuzz：prefs 可能经 API 直写为 null/缺预算——唯一没设防的取用点，
    // dayLoad(events, null) 直接崩。无预算 = 永不超额。
    overBudget: occupied > (prefs?.dailyBudget ?? Infinity)
  };
}

export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours && rest) return hours + ' 小时 ' + rest + ' 分';
  if (hours) return hours + ' 小时';
  return rest + ' 分钟';
}

// 建议里尽量用「今天/明天/12月5日（周六）」，而不是生硬的 ISO 日期。
export function friendlyDay(day, now) {
  if (day === now.day) return '今天';
  if (day === addDays(now.day, 1)) return '明天';
  if (day === addDays(now.day, 2)) return '后天';
  const date = dayDate(day);
  const weekday = '日一二三四五六'[date.getDay()];
  const year = date.getFullYear() === dayDate(now.day).getFullYear() ? '' : date.getFullYear() + '年';
  return year + (date.getMonth() + 1) + '月' + date.getDate() + '日（周' + weekday + '）';
}

// 第 38 轮 fuzz：列表可能混入空值（垃圾输入），isTodo 对 null 一律非待办——
// 所有调用点（buildFocus/buildAdvice/morningDigest）把空值当非待办跳过而不是崩掉。
const isTodo = item => item?.kind === 'todo';
const dueTime = deadline => deadline.minute ?? 1440;
const weekdayIndex = day => (dayDate(day).getDay() + 6) % 7;

// 「今天截止」的待办判定——单一事实来源（第 36 轮提取）：今日顺序（buildFocus 的
// urgency 依据）与晨间摘要（reminders.mjs 的 dueTodos 计数）共用同一谓词，口径
// 漂移在此处结构性不可能。未完成的 todo 且截止日恰为当天（含已过截止时刻的，
// 与「已经逾期」的过去口径互斥不重叠）。
export const todoDueToday = (todo, day) =>
  isTodo(todo) && !todo.completed && todo.deadline?.day === day;

function priorityText(priority) {
  return priority === 3 ? '高优先' : priority === 1 ? '可延后' : '普通';
}

// 按截止紧迫度、优先级、目标标签和当天安排，给未完成待办一个可解释的今日顺序。
export function buildFocus({events, tasks}, now, prefs = null) {
  const linked = new Set();
  const scheduledToday = new Set();
  for (const event of events) {
    if (!event.todoId) continue;
    linked.add(event.todoId);
    if (event.day === now.day) scheduledToday.add(event.todoId);
  }
  const focus = [];
  for (const todo of tasks) {
    if (!isTodo(todo) || todo.completed) continue;
    const deadline = todo.deadline;
    let urgency = 0;
    let urgencyText = '没有截止日期';
    if (deadline) {
      if (deadline.day < now.day) {
        urgency = 110;
        urgencyText = '已经逾期';
      } else if (todoDueToday(todo, now.day)) {
        urgency = 90;
        urgencyText = dueTime(deadline) <= now.minute ? '今天已到截止时间' : '今天截止';
      } else if (deadline.day === addDays(now.day, 1)) {
        urgency = 65;
        urgencyText = '明天截止';
      } else if (deadline.day <= addDays(now.day, 3)) {
        urgency = 40;
        urgencyText = '三天内截止';
      } else {
        urgency = 15;
        urgencyText = '截止在 ' + deadline.day.slice(5).replace('-', ' 月') + ' 日';
      }
    }
    const score = urgency + (todo.priority ?? 2) * 15 + (todo.goal ? 6 : 0) + (scheduledToday.has(todo.id) ? 22 : 0);
    const reasons = [urgencyText, priorityText(todo.priority ?? 2)];
    if (todo.goal) reasons.push('目标「' + todo.goal + '」');
    if ((todo.priority ?? 2) === 3 && prefs?.focusStart < prefs?.focusEnd)
      reasons.push('适合专注时段 ' + clock(prefs.focusStart) + '–' + clock(prefs.focusEnd));
    if (scheduledToday.has(todo.id)) reasons.push('今天已有安排');
    focus.push({todoId: todo.id, title: todo.title, score, reason: reasons.join(' · '),
      planned: linked.has(todo.id), scheduledToday: scheduledToday.has(todo.id)});
  }
  return focus.sort((a, b) => b.score - a.score).slice(0, 3);
}

// 目标进度：按 goal 标签聚合待办完成情况、逾期、未安排与已排时长。
export function buildGoalProgress({events, tasks}, now) {
  const todoById = new Map(tasks.filter(isTodo).map(todo => [todo.id, todo]));
  const linked = new Set(events.map(event => event.todoId).filter(Boolean));
  const goals = new Map();
  const entryFor = name => {
    if (!goals.has(name)) goals.set(name, {goal: name, total: 0, done: 0, overdue: 0,
      unplanned: 0, scheduledMinutes: 0, nearestDeadline: null});
    return goals.get(name);
  };
  for (const todo of tasks) {
    if (!isTodo(todo) || !todo.goal) continue;
    const entry = entryFor(todo.goal);
    entry.total++;
    if (todo.completed) { entry.done++; continue; }
    const due = todo.deadline;
    if (due && (due.day < now.day || (due.day === now.day && due.minute !== null && due.minute < now.minute))) entry.overdue++;
    if (!linked.has(todo.id)) entry.unplanned++;
    const earlier = !entry.nearestDeadline || due && (due.day < entry.nearestDeadline.day ||
      (due.day === entry.nearestDeadline.day && (due.minute ?? 1440) < (entry.nearestDeadline.minute ?? 1440)));
    if (due && earlier) entry.nearestDeadline = due;
  }
  for (const event of events) {
    const goal = todoById.get(event.todoId)?.goal;
    if (goal && goals.has(goal)) goals.get(goal).scheduledMinutes += Math.max(0, event.end - event.start);
  }
  return [...goals.values()].map(entry => ({...entry,
    ratio: entry.total ? Math.round(entry.done / entry.total * 100) : 0
  })).sort((a, b) => b.overdue - a.overdue || a.goal.localeCompare(b.goal, 'zh-CN'));
}

// 周回顾：一周的完成、占用、冲突与倒计时进展。全部从当前状态现算，不持久化任何统计。
// weekStart 必须是周一（与日历同一推算）；完成当天由勾选完成时记入 completedDay，
// 旧数据缺该键时仍计已完成，但不进按时率（分母只算有截止又有完成日期的）。
const dayNumber = day => {
  const date = dayDate(day);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
};

export function weekReview({events, tasks, countdowns}, weekStart, prefs, now) {
  const weekEnd = addDays(weekStart, 6);
  const days = [];
  let conflictGroupsTotal = 0;
  let conflictResolved = 0;
  let conflictOpen = 0;
  let eventCount = 0;
  // 偏好只在 day/start/end 都对得上时有效（与 buildPlans/一键消解同一口径）。
  const preferenceActive = event => {
    const preference = event.planPreference;
    return Boolean(preference && preference.day === event.day && preference.start === event.start &&
      preference.end === event.end && Number.isInteger(preference.rank));
  };
  for (let index = 0; index < 7; index++) {
    const day = addDays(weekStart, index);
    const onDay = events.filter(event => event.day === day);
    const load = dayLoad(onDay, prefs);
    eventCount += onDay.length;
    const groups = load.groups.filter(group => group.events.length > 1);
    conflictGroupsTotal += groups.length;
    for (const group of groups) {
      if (group.events.some(preferenceActive)) conflictResolved++;
      else conflictOpen++;
    }
    days.push({day, index, occupied: load.occupied, conflictCount: groups.length,
      eventCount: onDay.length, overBudget: load.overBudget});
  }
  const done = tasks.filter(task => task.kind === 'todo' && task.completed &&
    typeof task.completedDay === 'string' && task.completedDay >= weekStart && task.completedDay <= weekEnd);
  const withDeadline = done.filter(task => task.deadline && task.deadline.day);
  const onTime = withDeadline.filter(task => task.completedDay <= task.deadline.day);
  // 「已逾期」与待办清单同一口径（相对参考日）；「本周截止」是回顾语义：这周该做完还没做完的。
  const isOverdue = task => task.deadline.day < now.day ||
    (task.deadline.day === now.day && task.deadline.minute !== null && task.deadline.minute <= now.minute);
  const open = tasks.filter(task => task.kind === 'todo' && !task.completed && task.deadline && task.deadline.day <= weekEnd);
  const overdueOpen = open.filter(isOverdue);
  const dueInWeek = open.filter(task => !isOverdue(task));
  const marks = (countdowns ?? []).map(item => ({id: item.id, title: item.title,
    daysLeft: Math.max(0, Math.round(dayNumber(item.day) - dayNumber(now.day))), past: item.day < now.day}));
  const occupiedTotal = days.reduce((sum, entry) => sum + entry.occupied, 0);
  return {
    weekStart, weekEnd, days, occupiedTotal, eventCount,
    todos: {completed: done.length, withDeadline: withDeadline.length, onTime: onTime.length,
      overdueOpen: overdueOpen.length, dueInWeek: dueInWeek.length},
    conflicts: {groups: conflictGroupsTotal, resolved: conflictResolved, open: conflictOpen},
    countdowns: marks,
    empty: eventCount === 0 && done.length === 0 && open.length === 0
  };
}

// 冲突消解：重叠组里保留最该保留的一项，其余按偏好找不冲突且有间隙的新位置。
// 返回可直接执行的改期方案；找不到位置时如实报告，不假装已经解决。
export function resolveConflict(events, day, prefs, now = null, tasks = null) {
  const onDay = events.filter(event => event.day === day && Number.isInteger(event.start) && Number.isInteger(event.end));
  const groups = conflictGroups(onDay).filter(group => group.events.length > 1);
  const doneLinked = event => Boolean(event.todoId && tasks?.some(todo => todo.id === event.todoId && todo.completed));
  // 已完成待办的关联日程是历史记录：视同时间固定——保留原位、不被自动挪走，
  // 也不再凭旧的调序偏好占据主任务位，空位让给真正还需要处理的事。
  const rank = event => (event.fixed || doneLinked(event) ? 100 : 0) + (event.priority ?? 2) * 10 +
    (event.imported ? 5 : 0) + (event.todoId && !doneLinked(event) ? 3 : 0);
  // 用户在「主任务与候补」里调过序时，该顺序优先于启发式权重：
  // 被手动设为主任务的时段不应被一键消解挪走。
  // 偏好只在 day/start/end 都对得上时有效（改期后自然失效，与 buildPlans 一致）；
  // 已完成事项的旧偏好一并失效。
  const planRank = event => {
    if (doneLinked(event)) return Infinity;
    const preference = event.planPreference;
    return preference && preference.day === event.day && preference.start === event.start &&
      preference.end === event.end && Number.isInteger(preference.rank) && preference.rank >= 0
      ? preference.rank : Infinity;
  };
  // 各组共用一份占用表：前一组改到的新位置对后一组可见，避免消解一处却制造另一处重叠。
  // 全天事件不在冲突组里，但仍作为占用约束，排期会自然避开它。
  const occupied = events.filter(event => !(Number.isInteger(event.start) && Number.isInteger(event.end) &&
    event.start === 0 && event.end === 1440));
  return groups.map((group, index) => {
    const ordered = [...group.events].sort((a, b) => planRank(a) - planRank(b) || rank(b) - rank(a) || a.start - b.start);
    const keeper = ordered[0];
    const keepReason = keeper.fixed ? '时间固定不可调整' : Number.isFinite(planRank(keeper)) ? '你调序设置的主任务' :
      doneLinked(keeper) ? '已完成事项的历史安排' : keeper.priority === 3 ? '优先级最高' : keeper.imported ? '来自已导入日历' : keeper.todoId ? '已关联待办' : '优先级较高';
    const keepers = [];
    const movers = [];
    const moves = [];
    const unresolved = [];
    for (const event of ordered) {
      // 第 38 轮 F2：unresolved 记录真实撞期方（keepers 里第一个与其重叠的），
      // 供建议卡点名「谁撞谁」——组内排最前者未必是撞期对象，不能拿 keepTitle 顶替。
      const clashWith = keepers.find(other => timeConflict(other, event));
      if (event.fixed || doneLinked(event) || !clashWith) {
        keepers.push(event);
        if (clashWith) unresolved.push({eventId: event.id, title: event.title,
          reason: doneLinked(event) ? '已完成事项的历史时段，请手动整理' : '固定日程重叠，请手动决定',
          clashTitle: clashWith.title});
      } else movers.push(event);
    }
    for (const event of movers) {
      const busy = occupied.filter(other => other !== event);
      const duration = event.end - event.start;
      const slot = findSlot({...event, duration}, busy, now, prefs);
      if (!slot) {
        unresolved.push({eventId: event.id, title: event.title, reason: '当天工作时段内没有留出间隙的空位'});
        continue;
      }
      const move = {eventId: event.id, title: event.title, day: slot.day,
        fromStart: event.start, fromEnd: event.end, start: slot.start, end: slot.end};
      moves.push(move);
      const placed = {...event, ...slot};
      // 共享表里用新位置替换原对象，后续组看到的是已消解后的最新占用。
      const at = occupied.indexOf(event);
      if (at >= 0) occupied.splice(at, 1, placed);
      else occupied.push(placed);
    }
    return {id: 'resolution-' + day + '-' + index, day, keepId: keeper.id, keepTitle: keeper.title,
      keepReason, moves, unresolved};
  });
}

// 未来负载预测：未安排但即将截止的待办按截止日计入当天，提前暴露超载风险。
export function forecastLoad({events, tasks}, now, prefs, horizon = 7) {
  const linked = new Set(events.map(event => event.todoId).filter(Boolean));
  const pending = tasks.filter(todo => isTodo(todo) && !todo.completed && !linked.has(todo.id) && todo.deadline);
  return Array.from({length: horizon}, (_, offset) => {
    const day = addDays(now.day, offset);
    const scheduled = dayLoad(events.filter(event => event.day === day), prefs).occupied;
    const due = pending.filter(todo => todo.deadline.day === day)
      .sort((a, b) => (b.priority ?? 2) - (a.priority ?? 2) || (a.deadline.minute ?? 1440) - (b.deadline.minute ?? 1440));
    const expected = due.reduce((sum, todo) => sum + (todo.duration || prefs.defaultDuration), 0);
    const projected = scheduled + expected;
    return {day, offset, scheduled, expected, projected, todos: due, count: due.length,
      newlyOverBudget: Boolean(due.length) && scheduled <= prefs.dailyBudget && projected > prefs.dailyBudget};
  });
}

// 忽略记录的有界化（第 40 轮长会话审计）：建议 id 分两个作用域——日作用域
// （resolution-/tight-/conflict-/overload-/forecast- 嵌日期，建议窗口只向前看
// 7 天）与待办作用域（overdue-/unplanned- 嵌 todo id；focus- 是「今日先做」的
// 强制忽略，同按待办存续裁剪）。被「忽略」的记录写进
// localStorage 后此前从不过期：日期滑出窗口、待办被删除，条目就永远占着位置
// （fingerprint 还含当日全部事件的序列化，单条可达数 KB）——按天用是线性膨胀。
// 读取时裁剪：日作用域只保留窗口加缓冲（8 天）内仍可能复匹配的，待办作用域只
// 保留仍存在的待办；未知 id 形态保守保留。映射大小由此有界于
// 「活跃窗口 × 每日建议数 + 现存待办」。
export function pruneIgnoredAdvice(saved, todayDay, liveTodoIds) {
  const live = new Set(liveTodoIds ?? []);
  const floor = addDays(todayDay, -8);
  const keep = {};
  let dropped = 0;
  for (const [id, fingerprint] of Object.entries(saved ?? {})) {
    const day = typeof id === 'string' &&
      id.match(/^(?:resolution|tight|conflict|overload|forecast)-(\d{4}-\d{2}-\d{2})/);
    if (day) {
      if (day[1] >= floor) keep[id] = fingerprint;
      else dropped++;
      continue;
    }
    // 今日先做的「强制忽略」按待办存续裁剪：待办还在就保持忽略（不因逾期等
    // 条件持续而复现），待办删除后随记录一起清掉。
    const focus = typeof id === 'string' && id.match(/^focus-(.+)$/);
    if (focus) {
      if (live.has(focus[1])) keep[id] = fingerprint;
      else dropped++;
      continue;
    }
    const todo = typeof id === 'string' && id.match(/^(?:overdue|unplanned)-(.+)$/);
    if (todo) {
      if (live.has(todo[1])) keep[id] = fingerprint;
      else dropped++;
      continue;
    }
    keep[id] = fingerprint;             // 未知形态保守保留
  }
  return {keep, dropped};
}

// 上下文决策建议：逾期、临近截止未安排、冲突、超负载和连轴转。
// 每条建议带可执行动作，由界面层负责跳转或发起操作。
export function buildAdvice({events, tasks}, now, prefs) {
  const advice = [];
  // 第 55 轮 · 考试周模式：冲突预警优先级提升——最近一场临近考试（14 天内，
  // examOutlook 同源）的当天冲突一律 high 并点名「考试当天」，其余日子口径不变。
  const exam = examOutlook(events, now.day);
  const linkedIds = new Set();
  const linkedEvent = new Map();
  for (const entry of [...tasks, ...events]) {
    if (entry.todoId) linkedIds.add(entry.todoId);
  }
  for (const event of events) {
    if (event.todoId && !linkedEvent.has(event.todoId)) linkedEvent.set(event.todoId, event);
  }
  for (const todo of tasks) {
    if (!isTodo(todo) || todo.completed || !todo.deadline) continue;
    const due = todo.deadline;
    const overdue = due.day < now.day || (due.day === now.day && due.minute !== null && due.minute <= now.minute);
    if (overdue) {
      const scheduled = linkedEvent.get(todo.id);
      advice.push({
        id: 'overdue-' + todo.id, severity: 'high', kind: 'todo', todoId: todo.id,
        ...(scheduled ? {day: scheduled.day} : {}),
        text: '「' + todo.title + '」已过截止时间仍未完成' +
          (scheduled ? '，日程里已有安排，请先处理或改期。' : '。'),
        actions: scheduled
          ? [{key: 'view-day', label: '查看安排'}, {key: 'postpone', label: '顺延一天'}]
          : [{key: 'plan', label: '安排时间'}, {key: 'postpone', label: '顺延一天'}]
      });
    } else if ([now.day, addDays(now.day, 1)].includes(due.day) && !linkedIds.has(todo.id)) {
      advice.push({
        id: 'unplanned-' + todo.id, severity: 'medium', kind: 'plan', todoId: todo.id,
        text: '「' + todo.title + '」' + (due.day === now.day ? '今天' : '明天') + '截止，还没有安排处理时间。' +
          ((todo.priority ?? 2) === 3 && Number.isInteger(prefs.focusStart) && prefs.focusStart < prefs.focusEnd
            ? '高优先事项建议放在专注时段 ' + clock(prefs.focusStart) + '–' + clock(prefs.focusEnd) + '。' : ''),
        actions: [{key: 'plan', label: '安排时间'}, {key: 'postpone', label: '顺延一天'}]
      });
    }
  }

  const today = dayLoad(events.filter(event => event.day === now.day), prefs);
  if (today.tightPairs >= 2) {
    advice.push({
      id: 'tight-' + now.day, severity: 'low', kind: 'day', day: now.day,
      text: '今天有 ' + today.tightPairs + ' 处相邻日程的间隙不足 ' + prefs.breakGap + ' 分钟，注意留出喘息时间。',
      actions: [{key: 'view-day', label: '查看今天'}]
    });
  }

  for (let offset = 0; offset < 7; offset++) {
    const day = addDays(now.day, offset);
    const load = dayLoad(events.filter(event => event.day === day), prefs);
    const dayName = friendlyDay(day, now);
    if (load.conflictCount) {
      const examDay = Boolean(exam && exam.day === day);
      const solutions = resolveConflict(events, day, prefs, now, tasks);
      const first = solutions.find(solution => solution.moves.length);
      const summary = first ? '建议保留「' + first.keepTitle + '」（' + first.keepReason + '），把「' +
        first.moves[0].title + '」改到 ' + clock(first.moves[0].start) + '–' + clock(first.moves[0].end) + '。' : '';
      // 第 38 轮 F2：无解冲突（固定课相撞 / 满天无空位）也点名谁撞谁与原因，
      // 不必点「查看冲突」才知道——与有解摘要同一句话风格，仍只取第一组保持有界。
      const stuck = solutions.flatMap(solution => solution.unresolved)[0];
      const stuckSummary = stuck ? '「' + (stuck.clashTitle ? stuck.clashTitle + '」与「' : '') +
        stuck.title + '」' + stuck.reason + '。' : '';
      advice.push({
        id: 'conflict-' + day, severity: examDay || offset <= 1 ? 'high' : 'medium', kind: 'day', day,
        ...(solutions.length ? {solutions} : {}),
        text: dayName + '有 ' + load.conflictCount + ' 处时间冲突' +
          (examDay ? '（考试当天，优先处理）。' : '，需要决定主任务或改期。') + summary + stuckSummary,
        actions: first ? [{key: 'resolve', label: '一键消解'}, {key: 'view-day', label: '查看冲突'}]
          : [{key: 'view-day', label: '查看冲突'}]
      });
    }
    if (load.overBudget) {
      advice.push({
        id: 'overload-' + day, severity: offset <= 1 ? 'high' : 'medium', kind: 'day', day,
        text: dayName + '已占用 ' + formatDuration(load.occupied) +
          '，超过每日上限 ' + formatDuration(prefs.dailyBudget) + '。',
        actions: [{key: 'view-day', label: '查看当天'}]
      });
    }
  }

  for (const forecast of forecastLoad({events, tasks}, now, prefs)) {
    if (!forecast.newlyOverBudget || forecast.offset > 2) continue;
    const dayName = friendlyDay(forecast.day, now);
    const todo = forecast.todos[0];
    advice.push({
      id: 'forecast-' + forecast.day, severity: forecast.offset === 0 ? 'high' : 'medium',
      kind: 'plan', todoId: todo.id, day: forecast.day,
      text: dayName + '已有安排 ' + formatDuration(forecast.scheduled) + '，另有 ' + forecast.count +
        ' 项当天截止的待办共 ' + formatDuration(forecast.expected) + ' 尚未排期，预计占用 ' +
        formatDuration(forecast.projected) + '，超过上限 ' + formatDuration(prefs.dailyBudget) +
        '。建议提前处理「' + todo.title + '」。',
      actions: [{key: 'plan', label: '提前安排'}]
    });
  }

  // 不在生成层硬截断：十项逾期会把冲突/超载挤掉，界面按类别限流并折叠剩余部分。
  const rank = {high: 0, medium: 1, low: 2};
  return advice.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

// 第 55 轮 · 考试周模式（纯决策）：examOutlook。
// 「考试」= 标题含「考试」的事件——课表考试标记与手动录入是同一条路径（都落成
// 普通事件），不新增持久化字段。临近 = EXAM_LEAD_DAYS 天内（含今天）；多场取
// 最近（同日取开始早的）；过期与超窗一律忽略。当天冲突数与 dayLoad.conflictCount
// 完全同源（周回顾/建议面板同口径）。无考试或不在窗口内返回 null——只呈现，
// 不添乱。
export const EXAM_LEAD_DAYS = 14;
export function examOutlook(events, today) {
  // 第 60 轮 fuzz：窗口过滤是字典序比较，'2026-12-1x' 这类「序数在窗内但日期
  // 不可解析」的 day 会被选中，daysLeft 算出 NaN——NaN 为 falsy，下游渲染成
  // 「就是今天」是错误信息。不可解析的 day / today 与过期超窗同口径：忽略。
  if (typeof today !== 'string' || !Number.isFinite(Date.parse(today))) return null;
  const list = (Array.isArray(events) ? events : [])
    .filter(event => event && typeof event.day === 'string' && event.day >= today &&
      event.day <= addDays(today, EXAM_LEAD_DAYS) && Number.isFinite(Date.parse(event.day)) &&
      /考试/.test(String(event.title ?? '')))
    .sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : (a.start ?? 1441) - (b.start ?? 1441));
  if (!list.length) return null;
  const exam = list[0];
  const onDay = (Array.isArray(events) ? events : []).filter(event => event && event.day === exam.day);
  const daysLeft = Math.round((dayDate(exam.day) - dayDate(today)) / 86400000);
  return {title: String(exam.title ?? ''), day: exam.day, daysLeft,
    conflicts: dayLoad(onDay, {}).conflictCount};
}
