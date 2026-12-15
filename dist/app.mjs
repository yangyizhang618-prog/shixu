import {mountFlowWorkbench} from './flow-workbench.mjs?v=task-order-20261215';
import {todoFlowGroups, dependencyStatus, prerequisiteIds, removePrerequisite, validatePrerequisites} from './dependencies.mjs?v=c90e1707c94d';
import {setupDependencies} from './dependency-view.mjs?v=flow-no-heading-20261215';
import {remaining, renderCountdowns} from './countdown.mjs?v=cf2862a3efbc';
import {searchPlanner} from './search.mjs?v=c949398dff20';
import {compareDeadlines} from './unified.mjs?v=a52411bb5c5f';
import {addDays, buildPlans, clock, conflictGroups, dayDate, dragConflicts, expandRecurrence, isRecurringDraft, planDragMove, seriesInfo, timeConflict, groupDayEvents, ICS_RECURRENCE_DAYS, planIcsImport, prepareICS, minutes, overlap, suggest, toICS, validDay} from './engine.mjs?v=59070b1c0319';
import {defaultPrefs, normalizePrefs} from './prefs.mjs?v=762c54cef720';
import {buildAdvice, buildFocus, buildGoalProgress, dayLoad, examOutlook, formatDuration, pruneIgnoredAdvice, weekReview} from './insights.mjs?v=5550fc4d0f45';
import {parseAdjustment} from './adjust.mjs?v=1a3cdb56b1b5';
import {findFreeSlots, freeBlocks, parseAvailability, restSummary} from './availability.mjs?v=437ea3187e74';
import {extractScreenshotTasks, organizeText, resolveIntake, createIntakeQueue} from './screenshot.mjs?v=0b6ab677f128';
import {parseStoredPlanner, repairLegacyTasks, buildBackup, readBackupFile} from './storage-shapes.mjs?v=7bd29bbe9823';
import {bootIntegrity, describeBrowserStore, formatBackupSize, formatBackupWhen, growthTrend,
  historyRows, protectedNames, rollbackSummary, storageMeter, verifyRestored, visibleRows} from './backups.mjs?v=70d87cbc28c2';
import {planDay, planProgress, planVsActual} from './plan-day.mjs?v=cfc025f35f6e';
import {applyTransferImport, buildTransfer, planTransferImport, readTransfer} from './transfer.mjs?v=123b94b1d1b5';
import {parseAI, readDeadline} from './ai-import.mjs?v=d1433e6e1a39';
import {buildIcs} from './ics-export.mjs?v=5daf44abd65a';
import {SHORTCUT_HELP, globalKeyAction, pendingCardKey, composerSubmitKey} from './shortcuts.mjs?v=935692efd52f';
import {composeTitle, dueEventReminders, formatEventReminder, morningDigest, reminderKey, titleReminder} from './reminders.mjs?v=de37897c0dbc';
import {diffTimetable, looksLikeTimetable, parseTimetableFromWords, semesterAnchors, semesterForDay, seriesCells, timetableToDrafts, weekdayLabel} from './timetable.mjs?v=7378090084e4';
import {applyUsualSlot, usualSlot} from './usual-slot.mjs?v=fa1c81a39b18';
import {periodCompare, reviewShare, timeInsights} from './time-insights.mjs?v=b6abd3b6146b';
import {monthlyTrends, semesterTrend} from './long-range.mjs?v=5885514bf8da';

import {setupComposer, updateVerse} from './desk.mjs?v=0a4df2eb77a6';

const rememberInput = setupComposer();
const $ = id => document.getElementById(id);
const legacyKey = 'shixu.calendar.v1';
const key = 'shixu.calendar.v2';
const beijingDate = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'});
const beijingTime = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
// E2E 时间伪造（第 31 轮提醒验收）：设置 window.__fakeNow（含时区的 ISO 字符串）
// 后调用 window.__tickClock() 立即执行一次分钟检查；不设置时与真实时钟完全一致。
const nowInstant = () => window.__fakeNow ? new Date(window.__fakeNow) : new Date();
const today = () => beijingDate.format(nowInstant());
function currentTime() {
  const instant = nowInstant();
  return {day: beijingDate.format(instant), minute: minutes(beijingTime.format(instant))};
}
const dateFormats = new Map();
function pretty(day, style) {
  const key = JSON.stringify(style);
  if (!dateFormats.has(key)) dateFormats.set(key, new Intl.DateTimeFormat('zh-CN', style));
  return dateFormats.get(key).format(dayDate(day));
}
const weekdays = '一二三四五六日';
const priorityName = {1: '可延后', 2: '普通', 3: '高优先'};
const statusName = {keep: '保留时间', move: '建议改期', planned: '建议时间', review: '需调整'};
let countdowns = [];
let events = [];
let tasks = [];
let prefs = {...defaultPrefs};
let goalFilter = null;
let completedTodosOpen = false;
let suggestions = [];
let calendarDays = new Map();
let calendarGroups = new Map();
let excluded = new Set();
let activeDay = today();
let editing = null;
let editingTodo = null;
let recentTodoId = null;

// 提醒的当日记忆（本浏览器持久，不进 planner state——那是用户数据，会同步磁盘；
// 这是纯 UI 状态）。{day, keys[], digestShown}：keys 是当天已提醒事项的去重键
// （同一事项当日只提醒一次），digestShown 标记晨间摘要当天是否已出（第 35 轮，
// 取代第 31 轮的 hinted 轻提示标记——摘要同触发点、内容为其超集）。旧存储里的
// hinted 键读取时自然忽略。日切时整体重置。
const remindStoreKey = 'shixu.reminders.v1';
function freshRemindState(day) { return {day, keys: new Set(), digestShown: false}; }
function loadRemindState(day) {
  try {
    const stored = JSON.parse(localStorage.getItem(remindStoreKey) || 'null');
    if (stored && stored.day === day && Array.isArray(stored.keys))
      return {day, keys: new Set(stored.keys.filter(item => typeof item === 'string')),
        digestShown: Boolean(stored.digestShown)};
  } catch (e) { /* 副本垃圾按「无当日记忆」读，不阻塞提醒 */ }
  return freshRemindState(day);
}
let remindState = loadRemindState(today());
function saveRemindState() {
  try {
    localStorage.setItem(remindStoreKey, JSON.stringify(
      {day: remindState.day, keys: [...remindState.keys], digestShown: remindState.digestShown}));
  } catch (e) { /* 存不进就不跨会话去重，当次会话内照常去重 */ }
}

// 跨标签页对账（第 36 轮）：同源 localStorage 是并列标签页共享提醒记忆的唯一
// 通道，但 remindState 是模块级缓存——两个标签页各持一份内存副本时，先提醒的
// 标签页持久化去重键后，后检查的标签页内存里没有，会双响（晨间摘要同理重复
// 弹）。每次检查前把磁盘上的当日记忆合并进来：键取并集（别标签已提醒的不重
// 发、本会话已提醒的不丢失——保存失败等场景内存可能领先磁盘），digestShown
// 取或，日不匹配整体重置。同分钟齐发的极端竞态由系统通知 tag（当日去重键）
// 兜底合并，可见 toast 场景两标签同时可见本身罕见，不再加锁。
function syncRemindState(day) {
  const stored = loadRemindState(day);
  if (stored.day === remindState.day) {
    for (const key of stored.keys) remindState.keys.add(key);
    remindState.digestShown = remindState.digestShown || stored.digestShown;
  } else {
    remindState = stored;
  }
}

function showMessage(id, message) {
  $(id).textContent = message;
  $(id).hidden = !message;
  if (id === 'notice') {
    $('workspace-feedback').hidden = !message;
    $('intake-links').hidden = true;
    $('dependency-feedback').textContent = message;
    $('dependency-feedback').hidden = !message;
  }
}

function readPlanner() {
  // 空字符串与 null 一样视为「没有浏览器副本」，回退 v1 键或默认空数据。
  const raw = localStorage.getItem(key) || localStorage.getItem(legacyKey);
  return parseStoredPlanner(raw);
}

function loadPlanner(state) {
  // 第 61 轮：倒计时条目级内存清洗。磁盘/浏览器镜像里的垃圾条目（外部工具改坏）
  // 不进内存——renderCountdowns 虽已过滤渲染（第 60 轮），但保存把内存态原样
  // POST，会被服务端写门槛拒绝，形成「能开能看不能存」的死锁。清洗只动内存：
  // 磁盘字节原样保留，下次保存时旧文件整体进「修改前」档案，可从历史找回。
  countdowns = Array.isArray(state.countdowns)
    ? state.countdowns.filter(item => item !== null && typeof item === 'object' && !Array.isArray(item))
    : state.countdowns ?? [];
  prefs = normalizePrefs(state.prefs);
  events = state.events;
  tasks = repairLegacyTasks(state.tasks);
}

const undoStack = [];
const undoLimit = 20;
let diskVersion;
let recoveryVersion;
function disk(path, body) {
  const req = new XMLHttpRequest();
  req.open(body ? 'POST' : 'GET', '/api/' + path, false);
  if (body) req.setRequestHeader('Content-Type','application/json');
  // 同步 XHR 在连接被拒时 send() 直接抛英文 NetworkError，先拦下转成友好提示。
  try {
    req.send(body ? JSON.stringify(body) : null);
  } catch {
    throw Error('无法读写时序文件夹，请检查磁盘空间并重新启动时序。');
  }
  if (req.status === 409) {
    // 409 带错误体时如实透传服务端文案（备份删除保护、损坏备份拒绝）；
    // 版本冲突的 409 无错误体，维持既有人话。
    let detail = '';
    try { detail = JSON.parse(req.responseText).error || ''; } catch {}
    const error = Error(detail || '其他页面已更新数据，请核对后重试。');
    error.status = 409;
    throw error;
  }
  if (req.status !== 200) throw Error('无法读写时序文件夹，请检查磁盘空间并重新启动时序。');
  return JSON.parse(req.responseText);
}
function mirror(raw) {
  try { localStorage.setItem(key, raw); } catch { /* Disk is the primary store. */ }
}
function syncFromDisk({startup = false} = {}) {
  const remote = disk('planner');
  let version = remote.version;
  const externalChange = diskVersion !== undefined && diskVersion !== version;
  const clearedUndo = externalChange && undoStack.length > 0;
  if (remote.recoveryRequired || externalChange) {
    undoStack.length = 0;
    updateUndoButton();
  }
  // 第 47 轮 · 启动完整性自检：服务端 validate 只查 events/tasks；countdowns/prefs
  // 形状坏（外部工具改坏、「有版本无数据」的不一致形态）在此拦截——不静默用浏览器
  // 副本覆写磁盘，明示问题并把恢复路径摆到眼前（启动时自动展开备份面板）。文件
  // 损坏（服务端 recoveryRequired）同一处置；恢复版本号记入 recoveryVersion 供回滚对账。
  const integrity = bootIntegrity(remote);
  if (remote.recoveryRequired || !integrity.ok) {
    recoveryVersion = version;
    diskVersion = undefined;
    if (startup) {
      try { loadPlanner(readPlanner()); } catch { /* The history remains available. */ }
      $('backups').open = true;
    }
    const problem = remote.recoveryRequired ? '当前数据文件无法读取' : '存储完整性检查未通过：' + integrity.problems.join('；');
    $('disk-status').textContent = problem + '。请在「备份与恢复」中选择历史版本恢复（当前文件会先自动备份）。';
    return;
  }
  recoveryVersion = undefined;
  let local;
  if (startup || !remote.state) {
    try { local = readPlanner(); }
    catch (error) {
      if (!remote.state && error.name !== 'SecurityError') throw Error('浏览器副本无法读取，请在「备份与恢复」中选择历史版本。');
    }
  }
  const state = local && {events: local.events, tasks: local.tasks, countdowns:local.countdowns, prefs:local.prefs};
  let mirrorWarning = '';
  if (remote.state) {
    if (local?.raw && (state.events.length || state.tasks.length || state.countdowns?.length) &&
        JSON.stringify(state) !== JSON.stringify(remote.state)) {
      try { disk('archive', {version,state}); }
      catch { mirrorWarning = '已载入磁盘数据，旧浏览器副本暂未归档。'; }
    }
    const raw = JSON.stringify(remote.state);
    if (!mirrorWarning) mirror(raw);
    loadPlanner(remote.state);
  } else {
    if (local?.raw) version = disk('planner',{version,state}).version;
    loadPlanner(state ?? {events: [], tasks: []});
  }
  diskVersion = version;
  const status = version ? '已保存到时序文件夹 · 自动备份已启用' : '本机存储已就绪 · 首次保存后生成数据文件';
  $('disk-status').textContent = mirrorWarning || (clearedUndo ? '已同步其他页面的修改，此前的撤销记录已清除。' : status);
}
try { syncFromDisk({startup: true}); }
catch (error) {
  try { loadPlanner(readPlanner()); } catch {}
  $('disk-status').textContent = '文件存储未就绪：' + error.message;
}

function updateUndoButton() {
  $('undo').disabled = !undoStack.length;
}

function syncConflict(error) {
  if (error.status === 409) {
    try { syncFromDisk(); refresh(); } catch { return '无法读取最新版本，请刷新后重试。'; }
  }
  return error.message;
}

function savePlanner(nextEvents, nextTasks = tasks, nextCountdowns = countdowns, nextPrefs = prefs, {record = true, deferConflict = false} = {}) {
  try {
    if (diskVersion === undefined) throw Error(recoveryVersion !== undefined ? '请先从历史备份恢复当前文件。' : '文件存储尚未就绪，请重新启动时序并刷新。');
    const state = {events: nextEvents, tasks: nextTasks, countdowns:nextCountdowns, prefs:normalizePrefs(nextPrefs)};
    const raw = JSON.stringify(state);
    const previous = {events, tasks, countdowns, prefs};
    const lastVersion = diskVersion;
    diskVersion = disk('planner',{version:diskVersion,state}).version;
    if (record && diskVersion !== lastVersion) {
      undoStack.push(previous);
      if (undoStack.length > undoLimit) undoStack.shift();
    }
    mirror(raw);
    refreshBackupPanel();   // 面板开着时：档案集合有变才静默刷新（见备份浏览器段）
    $('disk-status').textContent = '已保存到时序文件夹 · 自动备份已启用';
    loadPlanner(state);
    updateUndoButton();
    return true;
  } catch (error) {
    showMessage('notice', '本次更改未保存。' + (deferConflict ? error.message : syncConflict(error)));
    return false;
  }
}

function undoLastChange() {
  if (!undoStack.length || diskVersion === undefined) return;
  const previous = undoStack.at(-1);
  if (!savePlanner(previous.events, previous.tasks, previous.countdowns, previous.prefs, {record: false})) return;
  undoStack.pop();
  updateUndoButton();
  refresh();
  showMessage('notice', '已撤销上一步操作。');
}

$('undo').addEventListener('click', undoLastChange);
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.shiftKey || event.altKey || document.querySelector('dialog[open]') ||
      !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z' || !undoStack.length) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable)) return;
  event.preventDefault();
  undoLastChange();
});

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function action(text, callback, label) {
  const button = node('button', 'text-button', text);
  button.type = 'button';
  if (label) button.setAttribute('aria-label', label);
  button.addEventListener('click', callback);
  return button;
}

function recordUnchanged(collection, original) {
  const current = collection.find(entry => entry.id === original.id);
  return current === original || Boolean(current && JSON.stringify(current) === JSON.stringify(original));
}

function eventTime(start, end) {
  if (start == null || end == null) return '时间待定';
  return start === 0 && end === 1440 ? '全天' : clock(start) + '–' + clock(end);
}

// 周视图格子很窄，用 6h45 这类短标签，完整说明放到 title 里。
function compactDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? (rest ? hours + 'h' + rest : hours + 'h') : rest + 'm';
}

function deadlineLabel(deadline) {
  // 外部改写或旧版迁移可能留下不合规的日期（如未补零的 2026-12-9），一条坏数据
  // 不能炸掉整个待办区渲染：提示修正，其余待办照常显示。
  if (!validDay(deadline.day)) return '截止日期无效，请编辑修正';
  const options = {month: 'long', day: 'numeric'};
  if (deadline.day.slice(0, 4) !== today().slice(0, 4)) options.year = 'numeric';
  return '截止 ' + pretty(deadline.day, options) + (deadline.minute == null ? '' : ' ' + clock(deadline.minute));
}

function refreshCalendarIndex() {
  calendarDays = new Map();
  calendarGroups = new Map();
  for (const event of events) {
    if (!calendarDays.has(event.day)) calendarDays.set(event.day, []);
    calendarDays.get(event.day).push(event);
  }
  let conflictCount = 0;
  for (const [day, eventsOnDay] of calendarDays) {
    // 全天事件单独成组显示，不参与具体时段的重叠判定，但仍照常占用工作时段。
    const groups = conflictGroups(eventsOnDay);
    for (const allDay of eventsOnDay.filter(event =>
      Number.isInteger(event.start) && Number.isInteger(event.end) && event.start === 0 && event.end === 1440)) {
      groups.push({start: 0, end: 1440, events: [allDay]});
    }
    groups.sort((a, b) => a.start - b.start || a.end - b.end);
    calendarGroups.set(day, groups);
    conflictCount += groups.filter(group => group.events.length > 1).length;
  }
  return conflictCount;
}

function calendarClashes(item) {
  return (calendarDays.get(item.day) ?? []).filter(event => event.id !== item.id &&
    timeConflict(event, item));
}

function assignmentNotes(notes) {
  const detail = node('details', 'assignment-notes');
  detail.append(node('summary', '', '查看内容与备注'), node('p', '', notes));
  return detail;
}

function agendaEntry(id, time) {
  const row = node('article', 'agenda-entry');
  row.id = id;
  row.tabIndex = -1;
  if (time) row.append(node('div', 'entry-time', time));
  const main = node('div', 'entry-main');
  const heading = node('div', 'entry-heading');
  const actions = node('div', 'entry-actions');
  main.append(heading);
  row.append(main);
  return {row, main, heading, actions};
}

function todoCheckbox(item) {
  const checkbox = node('input');
  checkbox.type = 'checkbox';
  checkbox.checked = Boolean(item.completed);
  checkbox.setAttribute('aria-label', (item.completed ? '恢复待办「' : '完成「') + item.title + '」');
  checkbox.addEventListener('change', () => saveTodoCompletion(item, checkbox.checked));
  return checkbox;
}

let noteSession;

function noteButton(item, collection) {
  return action(item.notes ? '编辑备注' : '加备注', () => {
    const record = (collection === 'events' ? events : tasks).find(entry => entry.id === item.id);
    const owner = tasks.find(entry => entry.id === record.todoId) ?? record;
    noteSession = {owner, collection: owner === record ? collection : 'tasks'};
    $('note-title').textContent = '备注 · ' + item.title;
    $('note-text').value = owner.notes ?? '';
    showMessage('note-error', '');
    $('note-dialog').showModal();
    $('note-text').focus();
  }, '编辑「' + item.title + '」的备注');
}

$('note-form').addEventListener('submit', event => {
  event.preventDefault();
  const {owner, collection} = noteSession;
  const current = (collection === 'tasks' ? tasks : events).find(entry => entry.id === owner.id);
  if (!current || current.notes !== owner.notes) {
    showMessage('note-error', '这项记录已变更，请关闭后重新打开。');
    return;
  }
  const notes = $('note-text').value.trim();
  const update = entry => entry === current || (isTodo(current) && entry.todoId === current.id)
    ? {...entry, notes} : entry;
  if (!savePlanner(events.map(update), tasks.map(update))) {
    showMessage('note-error', $('notice').textContent);
    return;
  }
  $('note-dialog').close();
  refresh();
});

function toggleCountdown(id) {
  const target = events.find(item => item.id === id);
  const updated = events.map(item => item.id === id ? {...item,countdown:!item.countdown} : item);
  if (savePlanner(updated)) {
    refresh();
    // 第 46 轮收口 R44 遗留：开关此前无任何 toast（轮中看到的通用文案是紧邻
    // 编辑保存的残留）——补开启/取消各一句，与「已完成」「已调整顺序」同通道。
    showMessage('notice', target?.countdown
      ? '已取消「' + target.title + '」的倒计时。'
      : '已开启「' + target.title + '」的倒计时。');
  }
}

function refreshCountdowns(now) {
  const linked = events.filter(item => item.countdown).map(item => ({
    id:item.id, title:item.title, day:item.day, minute:item.start, linked:true
  }));
  renderCountdowns([...countdowns, ...linked], now, item => {
    if (item.linked) return [action('查看日程', () => {
      activeDay = item.day;
      renderAgenda();
      focusRow($('event-' + item.id));
    }), action('取消倒计时', () => toggleCountdown(item.id))];
    return [action('编辑', () => editCountdown(item)), action('移除', () => {
      if (confirm('移除倒计时「' + item.title + '」？') &&
          savePlanner(events, tasks, countdowns.filter(entry => entry.id !== item.id))) refresh();
    })];
  });
}
let editingCountdown;
function editCountdown(item) {
  editingCountdown = item;
  const fields = $('count-form').elements;
  fields.title.value = item?.title ?? '';
  fields.day.value = item?.day ?? today();
  fields.time.value = item?.minute == null ? '' : clock(item.minute);
  fields.yearly.checked = Boolean(item?.yearly);
  $('count-heading').textContent = item ? '编辑倒计时' : '新建倒计时';
  showMessage('count-error','');
  $('count-dialog').showModal();
  fields.title.focus();
}
$('count-add').onclick = () => editCountdown(null);
$('count-form').onsubmit = event => {
  event.preventDefault();
  const fields = event.target.elements;
  const target = {id:editingCountdown?.id ?? crypto.randomUUID(),title:fields.title.value.trim(),
    day:fields.day.value,minute:fields.time.value ? minutes(fields.time.value) : null,
    yearly:Boolean(fields.yearly.checked)};
  // 每年重复的倒计时允许选过去的日期（如生日），展示时会滚到下一次。
  if (!target.title || !validDay(target.day) ||
      (!target.yearly && remaining(target.day,target.minute,currentTime()).past)) {
    showMessage('count-error','请填写名称，并选择今天或之后尚未过去的时间。');
    return;
  }
  if (editingCountdown && !recordUnchanged(countdowns, editingCountdown)) {
    showMessage('count-error','倒计时已更新，请重新打开。');
    return;
  }
  const updated = editingCountdown ? countdowns.map(entry => entry.id === editingCountdown.id ? target : entry) : [...countdowns,target];
  if (!savePlanner(events,tasks,updated)) { showMessage('count-error',$('notice').textContent); return; }
  $('count-dialog').close();
  refresh();
};

// 拖拽调期的进行中状态：非空 = 正在拖某条已确认日程（dragstart 置位、dragend 清空）。
let draggingEvent = null;
// 待办排期拖拽（第 49 轮）：非空 = 正在拖某条未排期待办。与日程拖拽互斥（同一
// 时刻只有一种 dragstart 来源）；与截图文件的拖入互不干扰（文件拖入不置位任何
// dragging 状态，周格子只对两者非空时 preventDefault）。
let draggingTodo = null;

// dragend 兜底清高亮：drop 之外的取消路径（按 Esc 取消拖拽、拖到无效区域）不经过
// 格子的 dragleave，统一在拖动结束时清一遍（高亮与落点提示 title 同进同退）。
function clearDropHighlights() {
  for (const cell of $('week').querySelectorAll('.day-drop-target')) {
    cell.classList.remove('day-drop-target');
    cell.removeAttribute('title');
  }
}

function renderAgendaEvent(event, showTime = true) {
  const todo = event.todoId && tasks.find(item => item.id === event.todoId);
  const {row, main, heading, actions} = agendaEntry('event-' + event.id, showTime ? eventTime(event.start, event.end) : '');
  // 拖拽调期：已确认日程可拖到周历另一天（鼠标/触控板；触摸屏不支持，用编辑对话框）。
  // 拖动状态走模块变量（DataTransfer 在部分浏览器的 dragover 里读不到自定义数据），
  // 与截图文件的拖入互不干扰：dragging 非空时周格子才响应，文件拖入时它恒为 null。
  row.draggable = true;
  row.addEventListener('dragstart', e => {
    draggingEvent = event.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', event.id);
    row.classList.add('entry-dragging');
  });
  row.addEventListener('dragend', () => {
    draggingEvent = null;
    row.classList.remove('entry-dragging');
    clearDropHighlights();
  });
  heading.append(node('strong', '', event.title));
  // 事件完成 = 待办完成（第 49 轮）：完成只有一个事实源（todo.completed +
  // completedDay，勾选当天记入），事件行是待办之外的另一个勾销入口，与待办区
  // 勾选完全同一条链路（saveTodoCompletion：toast/建议卡/撤销都一致）。
  if (todo) heading.prepend(todoCheckbox(todo));
  if (event.imported) main.append(node('span', 'entry-meta', '已导入日历'));
  const series = seriesInfo(event);
  if (series) main.append(node('span', 'entry-meta', series.aligned === false ?
    '已改期 · 原系列 ' + series.label : '重复 · ' + series.label + ' · 第 ' + series.index + '/' + series.of + ' 次'));
  if (todo?.completed) main.append(node('span', 'entry-meta', '待办已完成 · 历史时段'));
  if (!todo && event.deadline) main.append(node('p', 'entry-meta', deadlineLabel(event.deadline)));
  if (event.notes) main.append(assignmentNotes(event.notes));
  if (event.countdown || !remaining(event.day,event.start,currentTime()).past) {
    actions.append(action(event.countdown ? '取消倒计时' : '加倒计时', () => toggleCountdown(event.id)));
  }
  actions.append(noteButton(event, 'events'));
  if (!event.imported) actions.append(action('编辑', () => openEditor(event, true), '编辑日程「' + event.title + '」'));
  if (todo) actions.append(action('查看待办', () => focusRow(todoRow(todo.id)), '查看待办「' + todo.title + '」'));
  const seriesNote = seriesInfo(event);
  const remove = action(todo ? '取消时段' : '移除', () => {
    if (window.confirm(seriesNote ? '移除「' + event.title + '」这一次（重复安排 · ' + seriesNote.label + ' 第 ' +
      seriesNote.index + '/' + seriesNote.of + ' 次）？系列其余各次保留。' :
      '从工作台移除「' + event.title + '」的时段？') && savePlanner(events.filter(item => item.id !== event.id))) {
      refresh();
      showMessage('notice', todo ? '已取消时段，待办仍在清单中。' : '已移除日程。');
    }
  }, '移除「' + event.title + '」的时段');
  remove.classList.add('entry-remove');
  actions.append(remove);
  main.append(actions);
  return row;
}

function movePlan(plans, from, to, focusId) {
  const ordered = [...plans];
  [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
  const ranks = new Map(ordered.flatMap((items, rank) => items.map(item => [item.id, rank])));
  const updated = events.map(event => ranks.has(event.id) ? {
    ...event, planPreference: {day: event.day, start: event.start, end: event.end, rank: ranks.get(event.id)}
  } : event);
  if (!savePlanner(updated)) return;
  refresh();
  showMessage('notice', '已调整顺序，主任务为「' + ordered[0].map(item => item.title).join('、') + '」。');
  $(focusId)?.focus({preventScroll: true});
}

// 已完成待办留下的关联日程只是历史记录：旧调序偏好不再占据主任务位（与一键消解一致）。
const isDoneLinked = event => Boolean(event.todoId && tasks.some(todo => todo.id === event.todoId && todo.completed));

function renderAgendaGroup(group) {
  if (group.events.length === 1) return renderAgendaEvent(group.events[0]);
  const time = eventTime(group.start, group.end);
  const card = node('section', 'plan-group');
  card.setAttribute('aria-label', time + ' 的主任务与候补');
  const heading = node('div', 'plan-heading');
  heading.append(node('strong', '', time), node('span', 'plan-count', group.events.length + ' 项重叠'));
  card.append(heading);

  const sharedTime = group.events.every(event => event.start === group.start && event.end === group.end);
  const pending = group.events.map(event => isDoneLinked(event) ? {...event, planPreference: null} : event);
  const plans = buildPlans({...group, events: pending});
  plans.forEach((items, index) => {
    const plan = node('div', 'plan-option');
    const label = index === 0 ? '主任务' : '候补 ' + index;
    const planHeading = node('strong', 'plan-label' + (index === 0 ? ' plan-primary' : ''), label);
    const entries = node('div', 'plan-events');
    entries.append(...items.map(item => renderAgendaEvent(item, !sharedTime)));
    const controls = node('div', 'plan-order-controls');
    for (const [step, caption] of [[-1, '上移'], [1, '下移']]) {
      const destination = index + step;
      if (destination < 0 || destination >= plans.length) continue;
      const id = items[0].id;
      const nextStep = destination === 0 || destination === plans.length - 1 ? -step : step;
      const button = action((step < 0 ? '↑ ' : '↓ ') + caption,
        () => movePlan(plans, index, destination, 'order-' + nextStep + '-' + id),
        caption + label + '「' + items.map(item => item.title).join('、') + '」');
      button.id = 'order-' + step + '-' + id;
      controls.append(button);
    }
    plan.append(planHeading, entries, controls);
    card.append(plan);
  });
  return card;
}

function renderAgenda() {
  const now = currentTime();
  const groups = calendarGroups.get(activeDay) ?? [];
  const weekStart = addDays(activeDay, -(dayDate(activeDay).getDay() + 6) % 7);
  $('month-label').textContent = pretty(activeDay, {year: 'numeric', month: 'long'});
  $('selected-label').textContent = pretty(activeDay, {month: 'long', day: 'numeric', weekday: 'long'});
  const days = Array.from({length: 7}, (_, index) => {
    const day = addDays(weekStart, index);
    const dayEvents = calendarDays.get(day) ?? [];
    const load = dayLoad(dayEvents, prefs);
    const hasConflict = calendarGroups.get(day)?.some(group => group.events.length > 1) ?? false;
    const button = node('button', 'day' + (day === activeDay ? ' active' : '') + (dayEvents.length ? ' busy' : ''));
    button.classList.toggle('day-conflict', hasConflict);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(day === activeDay));
    button.setAttribute('aria-label', day + (day === today() ? ' 今天' : '') + (hasConflict ? ' 有时间冲突' : '') +
      (load.overBudget ? ' 已超出每日负担上限' : ''));
    button.append(node('span', '', weekdays[index]), node('strong', '', dayDate(day).getDate()));
    if (dayEvents.length) {
      const loadTag = node('span', 'day-load' + (load.overBudget ? ' day-load-over' : ''), compactDuration(load.occupied));
      loadTag.title = '已占用 ' + formatDuration(load.occupied) + (load.overBudget ? ' · 超过每日上限' : '');
      button.append(loadTag);
    }
    button.addEventListener('click', () => {
      activeDay = day;
      renderAgenda();
      $('week').children[index].focus();
    });
    // 拖拽调期的落点：目标日高亮 + 落点提示（title 与 aria-label）；松开后按
    // planDragMove 决策落盘（独立移动 / 系列偏离 / 拖回原定日恢复），冲突给轻量
    // 预警不阻断——冲突组的渲染与调序机制照常工作，误拖可 Ctrl+Z 或编辑改回。
    button.addEventListener('dragover', e => {
      if (draggingEvent === null && draggingTodo === null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      button.classList.add('day-drop-target');
      button.title = draggingTodo !== null
        ? '松开把待办排入 ' + pretty(day, {month: 'long', day: 'numeric', weekday: 'long'}) +
          (day === activeDay ? '（当前查看日）' : '')
        : '松开移到 ' + pretty(day, {month: 'long', day: 'numeric', weekday: 'long'}) +
          (day === activeDay ? '（当前查看日）' : '');
    });
    button.addEventListener('dragleave', () => {
      button.classList.remove('day-drop-target');
      button.removeAttribute('title');
    });
    button.addEventListener('drop', e => {
      if (draggingEvent === null && draggingTodo === null) return;
      e.preventDefault();
      button.classList.remove('day-drop-target');
      button.removeAttribute('title');
      // 待办落点（第 49 轮）：只定目标日，时段走建议 + 编辑器确认门（克制：排期
      // 是建议不是指令），不直接落盘。
      if (draggingTodo !== null) {
        const todo = tasks.find(entry => entry.id === draggingTodo && isTodo(entry));
        draggingTodo = null;
        if (!todo || todo.completed || day < today()) return;   // 过去的格子不接（无意义排期）
        planTodo(todo, day);
        return;
      }
      const item = events.find(entry => entry.id === draggingEvent);
      draggingEvent = null;
      if (!item || item.day === day) return;
      const plan = planDragMove(item, day);
      const updated = events.map(entry => entry.id === item.id ? {...entry, ...plan} : entry);
      if (!savePlanner(updated)) return;
      activeDay = day;
      refresh();
      const clashes = dragConflicts(item, day, updated);
      showMessage('notice', '已把「' + item.title + '」' + (plan.effect === 'restore' ? '恢复到系列原定 ' :
        '移到 ') + pretty(day, {month: 'long', day: 'numeric', weekday: 'long'}) + '。' +
        (clashes.length ? '注意：与当天的「' + clashes.slice(0, 2).map(entry => entry.title).join('」「') +
          '」' + (clashes.length > 2 ? '等 ' + clashes.length + ' 项' : '') + '时段冲突，可继续操作或点编辑调整。' : ''));
      focusRow($('event-' + item.id));
    });
    return button;
  });
  $('week').replaceChildren(...days);
  const activeLoad = dayLoad(calendarDays.get(activeDay) ?? [], prefs);
  $('day-load').hidden = !activeLoad.occupied;
  $('day-load').classList.toggle('day-load-over', activeLoad.overBudget);
  if (activeLoad.occupied) {
    $('day-load').textContent = '已占用 ' + formatDuration(activeLoad.occupied) +
      ' · 最长连续空闲 ' + formatDuration(Math.max(activeLoad.largestGap, 0)) +
      (activeLoad.overBudget ? ' · 超过每日上限 ' + formatDuration(prefs.dailyBudget) : '');
  }
  const entries = groups.map(group => {
    const entry = renderAgendaGroup(group);
    entry.dataset.firstEvent = group.events[0].id;
    return entry;
  });
  $('events').replaceChildren(...(entries.length ? entries : [node('div', 'empty', '当天没有已确认的日程。')]));
  updateTimeMarker(now);
  $('export').disabled = events.every(event => event.imported);
}

function renderTodos(now) {
  const todos = tasks.filter(isTodo).sort(compareDeadlines);
  const progress = buildGoalProgress({events, tasks}, now);
  const goals = progress.map(item => item.goal);
  if (goalFilter && !goals.includes(goalFilter)) goalFilter = null;
  $('goal-options').replaceChildren(...goals.map(goal => new Option(goal, goal)));
  $('goal-filters').hidden = !goals.length;
  const byGoal = new Map(progress.map(item => [item.goal, item]));
  $('goal-filters').replaceChildren(...[null, ...goals].map(name => {
    const stat = byGoal.get(name);
    const label = stat ? name + ' · ' + stat.done + '/' + stat.total + (stat.overdue ? ' · 逾期 ' + stat.overdue : '') : '全部';
    const chip = node('button', 'goal-chip' + (goalFilter === name ? ' active' : ''), label);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(goalFilter === name));
    chip.addEventListener('click', () => {
      goalFilter = name;
      renderTodos(currentTime());
    });
    return chip;
  }));
  const shown = goalFilter ? byGoal.get(goalFilter) : null;
  $('goal-summary').hidden = !shown;
  if (shown) {
    const bar = node('span', 'goal-progress-bar');
    const fill = node('span', 'goal-progress-fill');
    fill.style.width = shown.ratio + '%';
    bar.append(fill);
    const summary = $('goal-summary');
    summary.replaceChildren(node('span', 'goal-summary-label', '目标「' + shown.goal + '」'), bar,
      node('span', '', '已完成 ' + shown.done + '/' + shown.total + '（' + shown.ratio + '%）'),
      ...(shown.overdue ? [node('span', 'due-late', '逾期 ' + shown.overdue)] : []),
      ...(shown.unplanned ? [node('span', '', '未安排 ' + shown.unplanned)] : []),
      ...(shown.scheduledMinutes ? [node('span', '', '已排 ' + formatDuration(shown.scheduledMinutes))] : []),
      ...(shown.nearestDeadline ? [node('span', '', '最近截止 ' + shown.nearestDeadline.day.slice(5).replace('-', ' 月 ') + ' 日')] : []));
  }
  const visible = goalFilter ? todos.filter(item => item.goal === goalFilter) : todos;
  const flows = todoFlowGroups(visible);
  const renderFlow = flow => {
    const container = node('div', flow.members.length > 1 ? 'todo-flow-group' : '');
    const byId = new Map(flow.members.map(t => [t.id, t]));
    const rendered = new Set();
    const stack = flow.roots.slice().reverse().map(item => ({item, parent:container}));
    while (stack.length) {
      const {item, parent} = stack.pop();
      if (rendered.has(item.id)) {
        const reference = action('↗ ' + item.title + '（共用前置任务）', () => focusRow(todoRow(item.id)));
        reference.classList.add('todo-flow-reference'); parent.append(reference); continue;
      }
      rendered.add(item.id);
      parent.append(renderTodo(item, now));
      const children = prerequisiteIds(item).map(id => byId.get(id)).filter(Boolean);
      if (children.length) {
        const branch = node('div', 'todo-flow-children');
        branch.append(node('p', 'todo-flow-label', '前置待办'));
        parent.append(branch);
        for (const child of children.slice().reverse()) stack.push({item:child, parent:branch});
      }
    }
    // Imported cyclic data may have no root reachable from the chosen root.
    for (const item of flow.members) if (!rendered.has(item.id)) container.append(renderTodo(item, now));
    return container;
  };
  const pending = flows.filter(flow => !flow.completed);
  const completed = flows.filter(flow => flow.completed);
  const groups = [];
  if (pending.length) {
    const section = node('section', 'todo-group');
    section.append(node('h4', 'todo-group-title', '未完成 · ' + visible.filter(t => !t.completed).length),
      ...pending.map(renderFlow));
    groups.push(section);
  }
  if (completed.length) {
    const section = node('details', 'todo-group completed-group');
    section.open = completedTodosOpen;
    section.addEventListener('toggle', () => { completedTodosOpen = section.open; });
    section.append(node('summary', 'todo-group-title', '已完成 · ' + completed.reduce((n, flow) => n + flow.members.length, 0)),
      ...completed.map(renderFlow));
    groups.push(section);
  }
  $('daily-todos').replaceChildren(...(groups.length ? groups :
    [node('div', 'empty', goalFilter ? '目标「' + goalFilter + '」下没有待办。' : '没有待办。')]));
}

function renderFocus(now) {
  const ignored = readIgnoredAdvice();
  const focus = buildFocus({events, tasks}, now, prefs)
    .filter(item => !ignored?.['focus-' + item.todoId]);
  $('focus-block').hidden = !focus.length;
  $('focus-list').replaceChildren(...focus.map((item, index) => {
    const card = node('article', 'focus-card');
    card.dataset.todoId = item.todoId;
    card.append(node('span', 'focus-rank', String(index + 1)), node('strong', '', item.title));
    card.append(node('span', 'focus-reason', item.reason));
    const actions = node('div', 'action-group');
    if (!item.planned) {
      const todo = tasks.find(entry => entry.id === item.todoId);
      if (todo) {
        const button = action('安排时间', () => planTodo(todo), '为「' + todo.title + '」安排时间');
        button.dataset.todoAction = 'true';
        actions.append(button);
      }
    }
    actions.append(action('查看', () => { $('advice-panel').open = false; focusRow(todoRow(item.todoId)); }, '查看待办「' + item.title + '」'));
    // 强制忽略：不按指纹判断是否仍适用——逾期/高优先这些条件不会自己消失，
    // 普通建议式忽略会因状态变化重新出现，这里改为手动恢复或待办删除才解除。
    actions.append(action('强制忽略', () => {
      const saved = readIgnoredAdvice();
      saved['focus-' + item.todoId] = 'force';
      localStorage.setItem(ignoredAdviceKey, JSON.stringify(saved));
      const x = scrollX, y = scrollY;
      renderAdvice(currentTime());
      window.scrollTo({left:x, top:y, behavior:'instant'});
    }, '强制忽略待办「' + item.title + '」'));
    card.append(actions);
    return card;
  }));
  return focus.length;
}

const ignoredAdviceKey = 'shixu.ignoredAdvice.v1';
function readIgnoredAdvice() {
  try {
    const saved = JSON.parse(localStorage.getItem(ignoredAdviceKey) || '{}');
    // 第 40 轮长会话审计：读取时裁掉过期条目（窗口外的日作用域键、已删待办的
    // todo 作用域键）——被忽略的建议记录从此有界，不随使用天数线性膨胀。
    // 只有真裁掉过才回写，避免每次渲染都碰 localStorage。
    const {keep, dropped} = pruneIgnoredAdvice(saved, today(), tasks.map(task => task.id));
    if (dropped) localStorage.setItem(ignoredAdviceKey, JSON.stringify(keep));
    return keep;
  } catch { return {}; }
}
function adviceFingerprint(item) {
  const todo = item.todoId ? tasks.find(task => task.id === item.todoId) : null;
  const related = item.day ? events.filter(event => event.day === item.day) : events.filter(event => event.todoId === item.todoId);
  return JSON.stringify([item, todo, related]);
}
function renderAdvice(now) {
  const focusCount = renderFocus(now);
  const allAdvice = buildAdvice({events, tasks}, now, prefs);
  const ignored = readIgnoredAdvice();
  const hidden = [];
  const advice = [];
  for (const item of allAdvice) {
    if (ignored?.[item.id] && ignored[item.id] === adviceFingerprint(item)) hidden.push(item);
    else advice.push(item);
  }
  // 今日先做的强制忽略也进「查看已忽略」，恢复入口与建议忽略一致。
  const ignoredFocus = Object.keys(ignored ?? {})
    .filter(id => id.startsWith('focus-'))
    .map(id => ({id, todo: tasks.find(task => task.id === id.slice(6))}))
    .filter(entry => entry.todo);
  $('advice-panel').hidden = !allAdvice.length && !focusCount && !ignoredFocus.length;
  $('advice-count').textContent = ' · ' + advice.length + ' 条建议';
  const ignoredPanel = $('ignored-advice');
  const ignoredList = $('ignored-list');
  ignoredList.replaceChildren();
  function updateIgnored() {
    ignoredPanel.hidden = !ignoredList.childElementCount;
    $('ignored-summary').textContent = '查看已忽略 · ' + ignoredList.childElementCount;
  }
  function restoreIgnored(id) {
    const saved = readIgnoredAdvice(); delete saved[id];
    localStorage.setItem(ignoredAdviceKey, JSON.stringify(saved));
    const x = scrollX, y = scrollY;
    renderAdvice(currentTime()); window.scrollTo({left:x, top:y, behavior:'instant'});
  }
  function ignoredCard(item) {
    const row = node('article', 'advice-card');
    row.append(node('p', '', item.text));
    row.append(action('恢复', () => restoreIgnored(item.id)));
    return row;
  }
  hidden.forEach(item => ignoredList.append(ignoredCard(item)));
  for (const entry of ignoredFocus) {
    const row = node('article', 'advice-card');
    row.append(node('p', '', '已强制忽略：' + entry.todo.title));
    row.append(action('恢复', () => restoreIgnored(entry.id), '恢复待办「' + entry.todo.title + '」'));
    ignoredList.append(row);
  }
  updateIgnored();
  // 先显示需要动手的事项（逾期、待安排），再是冲突/超载等信息型提醒；未来几天的折叠。
  const priority = item => {
    if (item.severity === 'high') return item.kind === 'day' ? 1 : 0;
    if (item.todoId && item.kind !== 'day') return 0.5;
    return item.severity === 'medium' ? 2 : 3;
  };
  const sorted = [...advice].sort((a, b) => priority(a) - priority(b) ||
    String(a.day ?? '').localeCompare(String(b.day ?? '')));
  const renderCard = item => {
    const card = node('article', 'advice-card advice-' + item.severity);
    if (item.todoId) card.dataset.todoId = item.todoId;
    card.append(node('p', '', item.text));
    const actions = node('div', 'action-group');
    const todo = item.todoId ? tasks.find(entry => entry.id === item.todoId) : null;
    if (todo) actions.append(action('查看待办', () => { $('advice-panel').open = false; focusRow(todoRow(todo.id)); }, '查看「' + todo.title + '」'));
    const viewDay = () => {
      $('advice-panel').open = false;
      activeDay = item.day;
      renderAgenda();
      $('selected-label').scrollIntoView({block: 'nearest'});
    };
    for (const proposed of item.actions ?? []) {
      if (proposed.key === 'plan' && todo) {
        const button = action(proposed.label, () => planTodo(todo), '为「' + todo.title + '」安排时间');
        button.dataset.todoAction = 'true';
        actions.append(button);
      } else if (proposed.key === 'postpone' && todo) {
        const button = action(proposed.label, () => postponeTodo(todo), '把「' + todo.title + '」顺延一天');
        button.dataset.todoAction = 'true';
        actions.append(button);
      } else if (proposed.key === 'view-day' && validDay(item.day)) {
        actions.append(action(proposed.label, viewDay, '查看这一天的日程'));
      } else if (proposed.key === 'resolve' && Array.isArray(item.solutions)) {
        actions.append(action(proposed.label, () => applyResolutions(item.solutions), '按建议改期以消解冲突'));
      }
    }
    if (!actions.childElementCount && validDay(item.day)) actions.append(action('查看日程', viewDay, '查看这一天的日程'));
    actions.append(action('忽略', () => {
      const saved = readIgnoredAdvice();
      saved[item.id] = adviceFingerprint(item);
      localStorage.setItem(ignoredAdviceKey, JSON.stringify(saved));
      const x = scrollX, y = scrollY;
      card.hidden = true;
      ignoredList.append(ignoredCard(item));
      updateIgnored();
      const remaining = $('advice-list').querySelectorAll('.advice-card:not([hidden])').length;
      $('advice-count').textContent = ' · ' + remaining + ' 条建议';
      window.scrollTo({left:x, top:y, behavior:'instant'});
    }, '忽略此建议'));
    card.append(actions);
    return card;
  };
  // 每类先取两条：十项逾期不能把今天的冲突和超载全挤进折叠里。
  const picked = [];
  const rest = [];
  const quota = {todo: 2, plan: 2, day: 2};
  for (const item of sorted) {
    const bucket = item.kind === 'day' ? 'day' : item.kind === 'plan' ? 'plan' : 'todo';
    if (picked.length < 6 && quota[bucket] > 0) {
      quota[bucket]--;
      picked.push(item);
    } else rest.push(item);
  }
  for (const item of rest.splice(0, Math.max(0, 6 - picked.length))) picked.push(item);
  const shown = picked.map(renderCard);
  if (rest.length) {
    const more = node('details', 'advice-more');
    const overdue = rest.filter(item => item.kind === 'todo').length;
    more.append(node('summary', '', '还有 ' + rest.length + ' 条提醒' +
      (overdue ? '（含 ' + overdue + ' 项逾期）' : '')));
    more.append(...rest.map(renderCard));
    shown.push(more);
  }
  $('advice-list').replaceChildren(...shown);
}

function adjustKey(value) {
  return String(value ?? '').toLowerCase().replace(/[\s「」『』“”"]/g, '');
}

function findAdjustTarget(title, completing) {
  const query = adjustKey(title);
  if (!query) return {error: '请写上要调整的事项名称。'};
  const candidates = [
    ...events.filter(item => !completing || item.todoId).map(item => ({item, collection: 'events'})),
    ...tasks.filter(isTodo).map(item => ({item, collection: 'tasks'}))
  ];
  const matches = candidates.filter(({item}) => {
    const key = adjustKey(item.title);
    return key && key.includes(query);
  });
  if (!matches.length) return {error: '没有找到名称包含「' + title + '」的日程或待办。'};
  const exact = matches.filter(({item}) => adjustKey(item.title) === query);
  let choices = exact.length ? exact : matches;
  if (completing) {
    const todoIds = new Set(choices.map(({item}) => item.todoId || item.id));
    choices = tasks.filter(item => isTodo(item) && todoIds.has(item.id)).map(item => ({item, collection: 'tasks'}));
  }
  const unfinished = choices.filter(({item}) => !item.completed);
  if (unfinished.length) choices = unfinished;
  if (!choices.length) return {error: '没有找到可完成的关联待办。'};
  return choices.length === 1 ? {target: choices[0]} : {choices};
}

let adjustmentChoice;
function chooseAdjustment(instruction, choices) {
  adjustmentChoice = {instruction, choices};
  $('adjust-request').textContent = $('adjust-input').value.trim();
  const placeholder = new Option('请选择一项（共 ' + choices.length + ' 项）', '');
  placeholder.disabled = true;
  const options = choices.map(({item, collection}, index) => {
    const label = collection === 'events'
      ? '日程 · ' + item.day + ' ' + eventTime(item.start, item.end)
      : (item.completed ? '已完成待办' : '待办') + ' · ' + (item.deadline ? deadlineLabel(item.deadline) : '无截止日期');
    return new Option([item.title, label, item.goal, item.notes?.slice(0, 24)].filter(Boolean).join(' · '), String(index));
  });
  $('adjust-choice').replaceChildren(placeholder, ...options);
  $('adjust-choice').value = '';
  $('adjust-dialog').showModal();
  $('adjust-choice').focus();
}
$('adjust-choice-form').addEventListener('submit', event => {
  event.preventDefault();
  if ($('adjust-choice').value === '') return;
  const {instruction, choices} = adjustmentChoice;
  const target = choices[Number($('adjust-choice').value)];
  $('adjust-dialog').close();
  if (!target || !recordUnchanged(target.collection === 'tasks' ? tasks : events, target.item)) {
    showAdjustError('这项记录已更新，请重新选择要调整的事项。');
    return;
  }
  applyToTarget(instruction, target);
});

function showAdjustError(message) {
  showMessage('adjust-status', message);
  $('adjust-input').focus();
}

function shiftDeadline(deadline, instruction) {
  let day = deadline.day;
  let minute = deadline.minute;
  if (instruction.deltaDays) day = addDays(day, instruction.deltaDays);
  if (instruction.deltaMinutes && minute !== null) {
    const total = minute + instruction.deltaMinutes;
    day = addDays(day, Math.floor(total / 1440));
    minute = ((total % 1440) + 1440) % 1440;
  }
  return {day, minute};
}

function applyAdjustment() {
  const raw = $('adjust-input').value.trim();
  const query = parseAvailability(raw, today(), prefs);
  if (query) {
    if (query.error) { showAdjustError(query.error); return; }
    const dayName = query.day === today() ? '今天' : query.day === addDays(today(), 1) ? '明天' : query.day;
    const windowLabel = clock(query.start) + '–' + clock(query.end);
    if (query.mode === 'rest') {
      const {total, longest, count} = restSummary(freeBlocks(events, query, currentTime()));
      let answer;
      if (!count) {
        answer = dayName + '（' + windowLabel + '）内没有未安排时间，可能已被日程占满。';
      } else if (count === 1) {
        answer = dayName + '（' + windowLabel + '）内的未安排时间共 ' + formatDuration(total) +
          '，连续一段 ' + clock(longest.start) + '–' + clock(longest.end) + '。';
      } else {
        answer = dayName + '（' + windowLabel + '）内的未安排时间共 ' + formatDuration(total) + '，' +
          '最长一段 ' + clock(longest.start) + '–' + clock(longest.end) + '（' + formatDuration(longest.end - longest.start) + '）。';
      }
      showMessage('adjust-status', answer);
      return;
    }
    const slots = findFreeSlots(events, query, currentTime());
    const answer = slots.length
      ? dayName + '可安排 ' + query.duration + ' 分钟的时段：' + slots.map(slot => slot.label).join('、') + '。已避开现有日程并留出休息间隙。'
      : dayName + '的工作时段内找不到连续 ' + query.duration + ' 分钟的空闲，可以缩短时长或换一天再问。';
    showMessage('adjust-status', answer);
    return;
  }
  const instruction = parseAdjustment(raw, today());
  if (!instruction) {
    showAdjustError('没读懂这句话。可以试试「把高数课推迟到明天15:00」「把会议延后1小时」或「完成阅读报告」。');
    return;
  }
  if (!instruction.title) {
    showAdjustError('请写上要调整的事项名称，例如「把高数课顺延一天」。');
    return;
  }
  const found = findAdjustTarget(instruction.title, instruction.type === 'done');
  if (found.error) {
    showAdjustError(found.error);
    return;
  }
  if (found.choices) {
    chooseAdjustment(instruction, found.choices);
    return;
  }
  applyToTarget(instruction, found.target);
}

function applyToTarget(instruction, {item, collection}) {
  if (instruction.type === 'done') {
    const todo = collection === 'tasks' ? item : tasks.find(entry => entry.id === item.todoId);
    if (!todo || !isTodo(todo)) {
      showAdjustError('「完成」只适用于待办或已关联待办的日程。');
      return;
    }
    if (todo.completed) {
      showAdjustError('「' + todo.title + '」已经是已完成状态。');
      return;
    }
    // 与勾选完成同一条完成口径（saveTodoCompletion）：完成当天记入 completedDay，
    // 周回顾按时率与计划对比不因动线不同而漏记（第 49 轮统一）。
    const completedTasks = tasks.map(entry => entry.id === todo.id
      ? {...entry, completed: true, completedDay: today()} : entry);
    if (!savePlanner(events, completedTasks)) return;
    $('adjust-input').value = '';
    refresh();
    showMessage('notice', completionNotice(todo, completedTasks));
    focusRow(todoRow(todo.id));
    return;
  }

  if (collection === 'events') {
    let day = instruction.day ?? item.day;
    let start = item.start;
    let end = item.end;
    if (instruction.deltaDays) day = addDays(day, instruction.deltaDays);
    if (instruction.start !== null) {
      start = instruction.start;
      end = instruction.explicitEnd ? instruction.end : start + (item.end - item.start);
    }
    if (instruction.deltaMinutes) {
      start += instruction.deltaMinutes;
      end += instruction.deltaMinutes;
    }
    if (!validDay(day) || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end || end > 1440) {
      showAdjustError('调整后的时间无效。请确认时段在同一天内，且没有越过午夜。');
      return;
    }
    if (day === item.day && start === item.start && end === item.end) {
      showAdjustError('这项日程已经是这个时间，没有需要保存的变化。');
      return;
    }
    const moved = {...item, day, start, end};
    const clashes = events.filter(other => other.id !== item.id &&
      timeConflict(other, moved));
    const nextEvents = clashes.length ? events.filter(other => other.id !== item.id) : events.map(other => other.id === item.id ? moved : other);
    const nextTasks = clashes.length ? [...tasks, asDraft(moved, '一句话调整后与已有安排重叠')] : tasks;
    if (!savePlanner(nextEvents, nextTasks)) return;
    activeDay = day;
    $('adjust-input').value = '';
    refresh();
    showMessage('notice', clashes.length ? '「' + item.title + '」的新时间有冲突，已移到待确认。' : '已把「' + item.title + '」调整到 ' + pretty(day, {month: 'long', day: 'numeric'}) + ' ' + eventTime(start, end) + '。');
    focusRow($((clashes.length ? 'draft-' : 'event-') + item.id));
    return;
  }

  const updated = {...item};
  if (instruction.day || instruction.start !== null) {
    updated.deadline = {
      day: instruction.day ?? item.deadline?.day ?? today(),
      minute: instruction.start ?? item.deadline?.minute ?? null
    };
  } else if (item.deadline) {
    if (instruction.deltaMinutes && item.deadline.minute == null) {
      showAdjustError('这项待办只设了截止日期。请指定时刻，例如「把' + item.title + '改到18:00」。');
      return;
    }
    updated.deadline = shiftDeadline(item.deadline, instruction);
  } else if (instruction.deltaDays) {
    updated.plannedDay = addDays(item.plannedDay ?? today(), instruction.deltaDays);
  } else {
    showAdjustError('这项待办没有截止时间。可以改成「把' + item.title + '改到明天18:00」。');
    return;
  }
  const nextTasks = tasks.map(entry => entry.id === item.id ? updated : entry.todoId === item.id ? {...entry, deadline: updated.deadline} : entry);
  const nextEvents = events.map(entry => entry.todoId === item.id ? {...entry, deadline: updated.deadline} : entry);
  if (!savePlanner(nextEvents, nextTasks)) return;
  $('adjust-input').value = '';
  refresh();
  showMessage('notice', '已调整待办「' + item.title + '」' + (updated.deadline ? '的截止时间。' : '的计划日期。'));
  focusRow(todoRow(item.id));
}

$('adjust-form').addEventListener('submit', event => {
  event.preventDefault();
  applyAdjustment();
});
$('adjust-input').addEventListener('input', () => showMessage('adjust-status', ''));

const prefsForm = $('prefs-form');
let openedPrefs;
$('prefs-open').addEventListener('click', () => {
  openedPrefs = JSON.stringify(prefs);
  const fields = prefsForm.elements;
  fields.workStart.value = clock(prefs.workStart);
  fields.workEnd.value = prefs.workEnd === 1440 ? '24:00' : clock(prefs.workEnd);
  fields.defaultDuration.value = prefs.defaultDuration;
  fields.dailyBudget.value = Math.round(prefs.dailyBudget / 60 * 10) / 10;
  fields.breakGap.value = prefs.breakGap;
  fields.focusStart.value = clock(prefs.focusStart);
  fields.focusEnd.value = prefs.focusEnd === 1440 ? '24:00' : clock(prefs.focusEnd);
  fields.remindLead.value = prefs.remindLead;
  fields.remindEnabled.checked = prefs.remindEnabled;
  fields.notifyHidden.checked = prefs.notifyHidden;
  showMessage('prefs-error', '');
  $('prefs-dialog').showModal();
  fields.workStart.focus();
});

prefsForm.addEventListener('submit', event => {
  event.preventDefault();
  if (JSON.stringify(prefs) !== openedPrefs) {
    showMessage('prefs-error', '偏好已在其他页面修改，请重新打开后核对。');
    return;
  }
  const fields = prefsForm.elements;
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const workStart = timePattern.test(fields.workStart.value) ? minutes(fields.workStart.value) : null;
  const endText = fields.workEnd.value.trim();
  const workEnd = timePattern.test(endText) ? minutes(endText) : endText === '24:00' ? 1440 : null;
  const duration = Number(fields.defaultDuration.value);
  const budgetHours = Number(fields.dailyBudget.value);
  const gap = Number(fields.breakGap.value);
  const focusStart = timePattern.test(fields.focusStart.value) ? minutes(fields.focusStart.value) : null;
  const focusEndText = fields.focusEnd.value.trim();
  const focusEnd = timePattern.test(focusEndText) ? minutes(focusEndText) : focusEndText === '24:00' ? 1440 : null;
  const nextPrefs = {workStart, workEnd, defaultDuration: duration,
    dailyBudget: Number.isFinite(budgetHours) ? Math.round(budgetHours * 60) : NaN, breakGap: gap, focusStart, focusEnd,
    remindLead: Number(fields.remindLead.value), remindEnabled: fields.remindEnabled.checked,
    notifyHidden: fields.notifyHidden.checked};
  // 逐个字段核对，指出具体是哪个输入框有问题，而不是甩一整段规则。
  const fieldErrors = [];
  if (workStart === null || workEnd === null || workStart >= workEnd) {
    fieldErrors.push('工作时段需用 HH:MM 且开始早于结束');
  } else if (focusStart === null || focusEnd === null || focusStart >= focusEnd) {
    fieldErrors.push('专注时段需用 HH:MM 且开始早于结束');
  } else if (focusStart < workStart || focusEnd > workEnd) {
    fieldErrors.push('专注时段需在工作时段（' + fields.workStart.value + '–' + endText + '）内');
  }
  if (!(duration >= 5 && duration <= 720)) fieldErrors.push('默认时长需为 5–720 分钟');
  if (!(budgetHours >= 0.5 && budgetHours <= 24)) fieldErrors.push('每日上限需为 0.5–24 小时');
  if (!(gap >= 0 && gap <= 120)) fieldErrors.push('间隙需为 0–120 分钟');
  if (!(Number(fields.remindLead.value) >= 1 && Number(fields.remindLead.value) <= 120))
    fieldErrors.push('提醒提前量需为 1–120 分钟');
  if (fieldErrors.length) {
    showMessage('prefs-error', '请核对：' + fieldErrors.join('；') + '。');
    return;
  }
  if (!savePlanner(events, tasks, countdowns, normalizePrefs(nextPrefs))) {
    showMessage('prefs-error', $('notice').textContent);
    return;
  }
  $('prefs-dialog').close();
  refresh();
  checkReminders(currentTime());  // 提前量调大可能让窗口内的日程立即获得提醒
  showMessage('notice', '已保存偏好设置，排程建议、负担与日程提醒将按新偏好计算。');
  // 系统通知权限只在用户显式勾选时请求（第 35 轮），不在开页时突袭弹权限框；
  // 已拒绝时浏览器设置里重新允许后可再勾选，偏好本身随备份保真。
  if (fields.notifyHidden.checked && typeof Notification === 'function') {
    if (Notification.permission === 'default') {
      Notification.requestPermission().then(status => {
        showMessage('notice', status === 'granted' ?
          '已开启系统通知：页面隐藏时改用系统通知提醒。' :
          '浏览器未授权系统通知，暂时保留标签页标题提醒；可稍后重新勾选再试。');
      });
    } else if (Notification.permission === 'denied') {
      showMessage('notice', '浏览器此前未授权系统通知，暂时保留标签页标题提醒；可在浏览器地址栏的权限设置中允许后重新勾选。');
    }
  } else if (fields.notifyHidden.checked) {
    showMessage('notice', '当前浏览器不支持系统通知，将保留标签页标题提醒。');
  }
});

function updateTimeMarker(now) {
  $('events').querySelector('.time-marker')?.remove();
  if (activeDay !== now.day) return;
  const done = new Set(tasks.filter(item => item.completed).map(item => item.id));
  let nearest = null;
  for (const group of calendarGroups.get(activeDay) ?? []) {
    for (const event of group.events) {
      if (event.end <= now.minute || done.has(event.todoId) || (event.start === 0 && event.end === 1440)) continue;
      if (!nearest || event.start < nearest.start) nearest = {group, start: event.start};
    }
  }
  if (!nearest) return;
  const entry = [...$('events').children].find(row => row.dataset.firstEvent === nearest.group.events[0].id);
  const label = entry?.querySelector('.plan-heading strong, .entry-time');
  label?.append(node('span', 'time-marker', nearest.start <= now.minute ? '进行中' : '下一项'));
}

let lastToday = today();
function syncClock() {
  const now = currentTime();
  if (lastToday !== now.day) {
    if (activeDay === lastToday) activeDay = now.day;
    lastToday = now.day;
    remindState = loadRemindState(now.day);  // 提醒当日记忆随日切重置
    refresh();
  } else { updateTimeMarker(now); refreshCountdowns(now); }
  checkReminders(now);
}
window.setInterval(syncClock, 60000);
// E2E 时间伪造入口（见 nowInstant 注释）：手动推进一次分钟检查。
window.__tickClock = () => syncClock();
// 回到前台立即检查（可见通道补上漏掉的提醒）；转后台的瞬间也查一次——隐藏态
// 不弹 toast，只把标题前缀刷新到位。后台期间 60 秒时钟照跑（浏览器对隐藏标签页
// 限流到分钟级，与本机制的粒度一致，不需要更快）。
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) syncClock();
  else checkReminders(currentTime());
});

function canConfirm(item) {
  return item.proposedStart !== null && item.conflicts.length === 0;
}

// 常用时段学习（第 34 轮）：无时间草稿的候补建议优先采用近 8 周同名/同前缀事项
// 的众数开始时刻（≥3 次、占比 ≥60%，纯决策在 usual-slot.mjs）。建议只改写候补
// （proposedStart），确认门与冲突门照常；通常时段被占用或会跨天时不采用——
// planned 项保留 findSlot 候补，requiresTime 的「时间待定」项保留自选链路，
// 建议不绕过任何确认环节。两类无时间草稿都覆盖：planned（有待补建议，改写之）
// 与自由文本解析出的 requiresTime 时间待定项（suggest 不给候补，证据足够时
// 直接补上建议并按「建议时间」卡展示——依然要用户勾选确认）。
function applyUsualSlots(drafts, day) {
  for (const item of drafts) {
    if (item.start !== null || item.issue) continue;
    if (item.status !== 'planned' && !(item.status === 'review' && item.requiresTime)) continue;
    const applied = applyUsualSlot(usualSlot(item.title, events, {today: day}), item, events);
    if (applied.applied) {
      item.proposedStart = applied.start;
      item.proposedEnd = applied.end;
      if (item.status === 'review') item.status = 'planned';
    }
  }
}

// 卡片展示用的证据信息（渲染时重算——纯函数无状态，草稿上不落任何新字段）。
// applied 由建议值反推：占用/跨天未采用时 proposedStart 为空或另选候补，不会
// 恰好等于通常时刻。
function usualForCard(item) {
  if (item.start !== null || item.issue) return null;
  if (item.status !== 'planned' && !(item.status === 'review' && item.requiresTime)) return null;
  const usual = usualSlot(item.title, events, {today: today()});
  if (!usual) return null;
  const applied = item.proposedStart === usual.start;
  return {start: usual.start, note: '常用时段：近 8 周 ' + usual.count + '/' + usual.total +
    ' 次在 ' + clock(usual.start) + ' 开始' + (applied ?
    '，已按此建议；要改时间直接编辑卡片。' : '；该时段已占用或会跨天，请另选时间。')};
}

function updateConfirmation() {
  const selectable = suggestions.filter(canConfirm);
  const checked = selectable.filter(item => !excluded.has(item.id)).length;
  $('confirm-bar').hidden = !selectable.length;
  $('confirm-count').textContent = '已选择 ' + checked + ' 项';
  $('confirm').disabled = checked === 0;
}

function renderSuggestions() {
  $('suggestions').replaceChildren(...(suggestions.length ? suggestions.map((item, index) => {
    const canForceImport = item.conflicts.length > 0 && validDay(item.day) &&
      Number.isInteger(item.start) && Number.isInteger(item.end) && item.start >= 0 && item.end <= 1440 && item.start < item.end;
    const card = node('article', 'card');
    card.id = 'draft-' + item.id;
    // roving tabindex：第一张卡可 Tab 进入，其余靠 ↑↓ 移动（移动时交换 tabindex）。
    card.tabIndex = index === 0 ? 0 : -1;
    const main = node('div', 'card-main');
    if (canConfirm(item)) {
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !excluded.has(item.id);
      checkbox.setAttribute('aria-label', '选择 ' + item.title);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) excluded.delete(item.id);
        else excluded.add(item.id);
        updateConfirmation();
      });
      main.append(checkbox);
    }
    const content = node('div', 'card-content');
    const title = node('div', 'card-heading');
    title.append(node('span', 'card-title', item.title), node('span', 'chip' + (item.priority === 3 ? ' chip-high' : ''), priorityName[item.priority]));
    if (item.fixed) title.append(node('span', 'chip', '时间固定'));
    if (item.recurrence) {
      const series = seriesInfo(item);
      title.append(node('span', 'chip chip-plan', series?.aligned === false ?
        '已改期 · 原系列 ' + item.recurrence.label : '重复 · ' + item.recurrence.label));
    }
    title.append(node('span', 'chip' + (item.status === 'review' ? ' chip-high' : ' chip-plan'), item.status === 'review' && canForceImport ? '有冲突' : statusName[item.status]));
    const usual = usualForCard(item);
    if (usual) title.append(node('span', 'chip chip-usual', '通常在 ' + clock(usual.start)));
    const titleRow = node('div', 'card-title-row');
    const actions = node('div', 'card-edit-actions');
    actions.append(noteButton(item, 'tasks'));
    actions.append(action('编辑', () => openEditor(item, false), '编辑安排「' + item.title + '」'));
    actions.append(action('移除', () => {
      if (savePlanner(events, tasks.filter(task => task.id !== item.id))) {
        excluded.delete(item.id);
        refresh();
        showMessage('notice', '已移除待确认安排「' + item.title + '」。');
        focusRow($('schedule-panel').hidden ? $('notice') : $('results-title'));
      }
    }, '移除待确认安排「' + item.title + '」'));
    titleRow.append(title, actions);
    content.append(titleRow);
    const day = pretty(item.day, {month: 'long', day: 'numeric', weekday: 'short'});
    const original = eventTime(item.start, item.end);
    const proposed = eventTime(item.proposedStart, item.proposedEnd);
    let timing = day + ' · ' + original;
    if (item.status === 'move') timing += '，建议改为 ' + proposed;
    if (item.status === 'planned') timing = day + ' · 建议 ' + proposed;
    content.append(node('p', '', timing));
    if (usual) content.append(node('p', 'usual-note', usual.note));
    if (item.deadline) content.append(node('p', 'deadline', deadlineLabel(item.deadline)));
    if (item.notes) content.append(assignmentNotes(item.notes));
    content.append(node('p', '', item.reason));
    if (isRecurringDraft(item)) content.append(node('p', 'recurrence-note', '确认后将生成未来 ' +
      (item.recurrence.count ?? 8) + ' 次安排（' + item.recurrence.label + '），每次可单独调整。'));
    if (item.conflicts.length) {
      const heading = item.status === 'move' ? '原时间与以下事项冲突' : '时间冲突';
      content.append(renderConflicts(item.conflicts, card.id, heading));
    }
    if (canForceImport) {
      const controls = node('div', 'force-import');
      const button = action('强制导入', () => confirmTasks([item], true), '按当前时间强制导入「' + item.title + '」');
      button.className = 'button secondary';
      controls.append(button, node('span', '', '保留当前时间'));
      if (item.status === 'move') {
        controls.append(action('按建议改期', () => adoptSuggestedTime(item), '为「' + item.title + '」按建议改期消解冲突'));
      }
      content.append(controls);
    } else if (item.status === 'review') {
      if (!item.issue && validDay(item.day) && item.start === null && !item.fixed && !item.requiresTime) {
        const controls = node('div', 'force-import');
        const button = action('强制导入', () => openEditor(item, false, card.id, {forceImport: true}), '选择时段并强制导入「' + item.title + '」');
        button.className = 'button secondary';
        controls.append(button, node('span', '', '选择时段后可保留冲突'));
        content.append(controls);
      }
      const message = item.issue ? (item.issueHint || '日期或时间需要核对。') : (item.fixed || item.requiresTime) && item.start === null ? '请填写日程的开始和结束时间。' :
        item.deadline ? '暂时找不到截止前的可用时段，请选择处理时间。' : '同一天的可排时段已不足，请调整时间或日期。';
      content.append(node('p', 'alert', message));
    }
    main.append(content);
    card.append(main);
    return card;
  }) : [node('div', 'empty', '上传截图、用规则分析或粘贴 AI 结果后，安排会出现在这里。')]));
  for (const item of tasks.filter(task => task.kind === 'pending-todo')) {
    const card = node('article', 'card');
    card.id = 'draft-' + item.id;
    card.tabIndex = 0;
    const content = node('div', 'card-content');
    const heading = node('div', 'card-heading');
    heading.append(node('span', 'card-title', item.title), node('span', 'chip chip-plan', '待确认待办'));
    content.append(heading);
    if (item.deadline) content.append(node('p', 'deadline', deadlineLabel(item.deadline)));
    if (item.notes) content.append(assignmentNotes(item.notes));
    const controls = node('div', 'card-edit-actions');
    controls.append(action('确认加入待办', () => {
      if (!savePlanner(events, tasks.map(task => task.id === item.id ? {...task, kind: 'todo'} : task))) return;
      refresh();
      showMessage('notice', '已确认待办「' + item.title + '」。');
      focusRow(todoRow(item.id));
    }, '确认加入待办「' + item.title + '」'));
    controls.append(action('编辑', () => openTodoEditor(item), '编辑待确认待办「' + item.title + '」'));
    controls.append(action('移除', () => {
      if (!savePlanner(events, tasks.filter(task => task.id !== item.id))) return;
      refresh();
      showMessage('notice', '已移除待确认待办「' + item.title + '」。');
    }, '移除待确认待办「' + item.title + '」'));
    content.append(controls);
    card.append(content);
    const empty = $('suggestions').querySelector('.empty');
    if (empty) empty.remove();
    $('suggestions').append(card);
  }
  updateConfirmation();
}

function renderConflicts(conflicts, returnFocusId, heading = '时间冲突') {
  const detail = node('div', 'conflict-detail');
  detail.append(node('p', '', heading));
  const list = node('ul');
  for (const conflict of conflicts) {
    const row = node('li');
    const saved = events.find(event => event.id === conflict.id);
    const label = saved ? (saved.imported ? '已导入' : '已确认') : '待确认';
    row.append(node('span', '', conflict.title + ' · ' + pretty(conflict.day, {month: 'numeric', day: 'numeric'}) + ' ' + eventTime(conflict.start, conflict.end) + ' · ' + label));
    if (saved?.imported) {
      row.append(action('查看占用', () => {
        activeDay = saved.day;
        renderAgenda();
        focusRow($('event-' + saved.id));
      }, '查看已导入的「' + conflict.title + '」'));
    } else {
      row.append(action('调整这项', () => {
        const other = saved ?? suggestions.find(task => task.id === conflict.id);
        if (other) openEditor(other, Boolean(saved), returnFocusId);
      }, '调整冲突事项「' + conflict.title + '」的时间'));
    }
    list.append(row);
  }
  detail.append(list);
  return detail;
}

function focusRow(element) {
  if (!element) return;
  if (location.hash === '#dependencies' && !element.closest('#dependency-page')) dependencyUI.close();
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
  element.focus({preventScroll: true});
  element.scrollIntoView({block: 'nearest'});
}

const isTodo = item => item.kind === 'todo';
const todoForm = $('todo-form');
const dependencyUI = setupDependencies({getTasks: () => tasks, edit: openTodoEditor,
  complete: saveTodoCompletion, undo: undoLastChange,
  move: (todo, position) => {
    flowWorkbench.move(todo.id,position);
  },
  selectNode:id=>flowWorkbench.focus(id),
  getDraftPositions:()=>flowWorkbench.getDraftPositions(),
  connect: (from,to) => flowWorkbench.relate(from,to,true),
  unlink: (from,to) => flowWorkbench.relate(from,to,false),
  resetLayout: ids => flowWorkbench.layout(ids)
});
const flowWorkbench = mountFlowWorkbench({getTasks:()=>tasks,getEvents:()=>events,
 save:(next,deleted)=>savePlanner(deleted?events.filter(e=>e.todoId!==deleted):events,next,countdowns,prefs,{deferConflict:true}),
 reload:()=>{syncFromDisk();},
 refresh,edit:openTodoEditor,plan:planTodo});
$('todo-flow-open').onclick=()=>dependencyUI.open();
function changeFlowLink(from,to,add) {
  if(!recordUnchanged(tasks,from)||!recordUnchanged(tasks,to)) {showMessage('notice','任务已更新，请重新连接。');refresh();return;}
  const ids=prerequisiteIds(to);
  if(add && ids.includes(from.id)){showMessage('notice','这条前置关系已存在。');return;}
  const nextIds=add?[...ids,from.id]:ids.filter(id=>id!==from.id);
  const error=add?validatePrerequisites(tasks,to.id,nextIds):'';
  if(error){showMessage('notice',error);return;}
  if(savePlanner(events,tasks.map(t=>t.id===to.id?{...t,prerequisiteIds:nextIds}:t))){
    refresh();showMessage('notice',(add?'已连接：':'已解除：')+from.title+' → '+to.title);
  }
}

function openTodoEditor(item = null) {
  editingTodo = item;
  const fields = todoForm.elements;
  $('todo-dialog-title').textContent = item ? '编辑待办' : '新建待办';
  fields.title.value = item?.title ?? '';
  fields.deadlineDay.value = item?.deadline?.day ?? '';
  fields.deadlineTime.value = item?.deadline?.minute == null ? '' : clock(item.deadline.minute);
  fields.priority.value = String(item?.priority ?? 2);
  fields.duration.value = item?.duration ?? '';
  fields.goal.value = item?.goal ?? '';
  fields.notes.value = item?.notes ?? '';
  dependencyUI.prepare(item);
  showMessage('todo-error', '');
  $('todo-dialog').showModal();
}

$('todo-add').addEventListener('click', () => openTodoEditor());
todoForm.addEventListener('submit', event => {
  event.preventDefault();
  const fields = todoForm.elements;
  const title = fields.title.value.trim();
  const deadline = readDeadline(fields.deadlineDay.value, fields.deadlineTime.value.trim());
  const durationInput = fields.duration.value === '' ? null : Number(fields.duration.value);
  if (!title || deadline === undefined) {
    showMessage('todo-error', '请填写事项名称。填写截止时间时也需要填写日期。');
    return;
  }
  if (durationInput !== null && !(durationInput >= 5 && durationInput <= 720)) {
    showMessage('todo-error', '预计耗时需为 5–720 分钟，留空则按默认时长安排。');
    return;
  }
  if (editingTodo && !recordUnchanged(tasks, editingTodo)) {
    showMessage('todo-error', '这项待办刚被更新，请关闭窗口后重新编辑。');
    return;
  }
  const item = {...editingTodo, id: editingTodo?.id ?? crypto.randomUUID(), kind: editingTodo?.kind === 'pending-todo' ? 'pending-todo' : 'todo', title,
    start: null, end: null, deadline, issue: false, priority: +fields.priority.value,
    duration: durationInput, goal: fields.goal.value.trim().slice(0, 60), notes: fields.notes.value.trim()};
  const newPrerequisites = dependencyUI.newTasks();
  const prerequisites = dependencyUI.selected();
  if (!editingTodo) item.flowIncluded=prerequisites.length>0;
  for (const child of newPrerequisites) child.flowIncluded=true;
  const dependencyError = validatePrerequisites([...tasks, ...newPrerequisites], item.id, prerequisites);
  if (dependencyError) { showMessage('todo-error', dependencyError); return; }
  if (prerequisites.length || editingTodo?.prerequisiteIds) item.prerequisiteIds = prerequisites;
  const updateLink = entry => entry.todoId === item.id ?
    {...entry, title: item.title, priority: item.priority, deadline: item.deadline, notes: item.notes} : entry;
  const next = [...(editingTodo ? tasks.map(task => task.id === item.id ? item : updateLink(task)) : [...tasks, item]), ...newPrerequisites];
  if (!savePlanner(events.map(updateLink), next)) {
    showMessage('todo-error', $('notice').textContent);
    return;
  }
  $('todo-dialog').close();
  refresh();
  if (!editingTodo && location.hash === '#dependencies') (dependencyUI.open(), requestAnimationFrame(()=>flowWorkbench.focus(item.id)));
  showMessage('notice', item.kind === 'pending-todo' ? '已保存修改，请确认待办「' + item.title + '」。' : '已保存待办「' + item.title + '」。');
  if (location.hash !== '#dependencies') focusRow(item.kind === 'pending-todo' ? $('draft-' + item.id) : todoRow(item.id));
});

function planTodo(todo, targetDay = null) {
  const now = currentTime();
  const duration = todo.duration || prefs.defaultDuration;
  const due = todo.deadline;
  // 已经过期的截止日不能再当作排程上限，否则今天一个空位都找不到。
  const overdue = Boolean(due && (due.day < now.day ||
    (due.day === now.day && due.minute !== null && due.minute <= now.minute)));
  const tomorrow = addDays(now.day, 1);
  // 拖拽动线（第 49 轮）传入周历落点日；按钮动线保持原推导——今天工作时段
  // 已过时顺延到明天。
  const day = targetDay ?? (now.minute + duration > prefs.workEnd ? tomorrow : now.day);
  const draft = {id: crypto.randomUUID(), kind: 'schedule', todoId: todo.id, title: todo.title, day,
    start: null, end: null, duration, priority: todo.priority, fixed: false,
    deadline: overdue ? null : due, originalDeadline: overdue ? due : null, notes: todo.notes};
  const proposed = suggest([...suggestions.filter(canConfirm), draft], events, now, prefs).find(item => item.id === draft.id);
  // 常用时段（第 34 轮）：这个待办的历史习惯优先于通用空位建议——编辑器预填
  // 通常开始时刻 + 待办时长，可见可改（与待确认卡同一纯决策，同一确认门）。
  const usualApplied = applyUsualSlot(usualSlot(draft.title, events, {today: now.day}), proposed, events);
  if (usualApplied.applied) {
    proposed.proposedStart = usualApplied.start;
    proposed.proposedEnd = usualApplied.end;
  }
  openEditor(proposed, false, null, {parentTodo: todo});
}

// ── 一键排日（第 49 轮）：批量把未排期待办排入当前查看日，先预览再落盘 ──
let planDayProposal = null;
$('todo-plan-day').onclick = () => {
  const now = currentTime();
  const day = activeDay;
  const proposal = planDay({events, tasks}, day, {now, prefs});
  planDayProposal = {day, ...proposal};
  const weekday = '日一二三四五六'[dayDate(day).getDay()];
  $('plan-day-summary').textContent = !proposal.placed.length && !proposal.skipped.length
    ? pretty(day, {month: 'long', day: 'numeric'}) + '（周' + weekday + '）：没有待排期的待办。'
    : pretty(day, {month: 'long', day: 'numeric'}) + '（周' + weekday + '）：可排入 ' +
      proposal.placed.length + ' 项' + (proposal.skipped.length ? '，放不下 ' + proposal.skipped.length + ' 项' : '') + '。';
  const list = $('plan-day-list');
  list.replaceChildren(...[
    ...proposal.placed.map(({todo, start, end}) => {
      const row = node('p', 'plan-day-row');
      row.append(node('span', '', eventTime(start, end)), node('strong', '', todo.title));
      return row;
    }),
    ...proposal.skipped.map(({todo, reason}) => {
      const row = node('p', 'plan-day-row plan-day-skipped');
      row.append(node('span', '', '×'), node('strong', '', todo.title),
        node('span', 'entry-meta', reason));
      return row;
    })
  ]);
  $('plan-day-form').querySelector('[type="submit"]').disabled = !proposal.placed.length;
  $('plan-day-dialog').showModal();
};
$('plan-day-form').addEventListener('submit', e => {
  e.preventDefault();
  if (!planDayProposal?.placed.length) return;
  const now = currentTime();
  // 事件形状与 planTodo 的待确认草稿同款（overdue 截止挪 originalDeadline），
  // 差别只在 start/end 是方案确定值——确认门在对话框，落盘即已确认。
  const next = planDayProposal.placed.map(({todo, day, start, end}) => {
    const overdue = Boolean(todo.deadline && (todo.deadline.day < now.day ||
      (todo.deadline.day === now.day && todo.deadline.minute !== null && todo.deadline.minute <= now.minute)));
    return {id: crypto.randomUUID(), kind: 'schedule', todoId: todo.id, title: todo.title,
      day, start, end, duration: end - start, priority: todo.priority ?? 2, fixed: false,
      deadline: overdue ? null : todo.deadline ?? null, originalDeadline: overdue ? todo.deadline : null,
      notes: todo.notes ?? null};
  });
  if (!savePlanner([...events, ...next])) return;
  const day = planDayProposal.day;
  const skipped = planDayProposal.skipped.length;
  planDayProposal = null;
  $('plan-day-dialog').close();
  refresh();
  showMessage('notice', '已把 ' + next.length + ' 项待办排入 ' +
    pretty(day, {month: 'long', day: 'numeric'}) + '，可撤销。' +
    (skipped ? '另有 ' + skipped + ' 项放不下，保留在待办清单。' : ''));
  focusRow($('event-' + next[0].id));
});
$('plan-day-cancel').onclick = () => { planDayProposal = null; $('plan-day-dialog').close(); };
$('plan-day-dialog').addEventListener('close', () => { planDayProposal = null; });

function applyResolutions(solutions) {
  const moves = solutions.flatMap(solution => solution.moves ?? []);
  if (!moves.length) return;
  const byId = new Map(moves.map(move => [move.eventId, move]));
  const nextEvents = events.map(event => {
    const move = byId.get(event.id);
    return move ? {...event, day: move.day, start: move.start, end: move.end} : event;
  });
  if (!savePlanner(nextEvents)) return;
  refresh();
  // 「处」按冲突组计数，与建议面板的「有 N 处时间冲突」口径一致；
  // 找不到空位的事项如实报告，不笼统宣称已全部消解。
  const resolvedGroups = solutions.filter(solution => solution.moves?.length).length;
  const unresolved = solutions.flatMap(solution => solution.unresolved ?? []);
  showMessage('notice', '已消解 ' + resolvedGroups + ' 处时间冲突，' +
    (unresolved.length ? '另有 ' + unresolved.length + ' 项未找到合适空位，需要手动处理。'
      : '相关日程已改到空位并留出休息间隙。'));
}

function postponeTodo(todo) {
  const now = currentTime();
  const overdue = Boolean(todo.deadline && todo.deadline.day < now.day);
  const deadline = todo.deadline ? shiftDeadline(todo.deadline, {deltaDays: 1}) :
    {day: addDays(todo.plannedDay ?? today(), 1), minute: null};
  // 逾期多日的事项再「加一天」依然逾期，直接从今天起改到明天。
  if (overdue) deadline.day = addDays(now.day, 1);
  if (!validDay(deadline.day)) {
    showMessage('notice', '无法顺延「' + todo.title + '」：请检查它的日期。');
    return;
  }
  const nextTasks = tasks.map(entry => entry.id === todo.id || entry.todoId === todo.id ? {...entry, deadline} : entry);
  const nextEvents = events.map(entry => entry.todoId === todo.id ? {...entry, deadline} : entry);
  if (!savePlanner(nextEvents, nextTasks)) return;
  refresh();
  showMessage('notice', '已把「' + todo.title + '」顺延到 ' +
    pretty(deadline.day, {month: 'long', day: 'numeric'}) +
    (overdue ? '（原截止日已过，已跳过逾期日期）' : '') + '。');
  focusRow(todoRow(todo.id));
}

// 第 55 轮 · 执行反馈闭环：完成「今日计划内」的待办时，notice 顺带今日计划进度
// （今日计划 N/M）。计划口径与 planVsActual 完全同源（当天有关联事件的待办）；
// 完成的是计划外待办（今天没有关联事件）就不硬凑进度——反馈只在有上下文时出现。
function completionNotice(todo, nextTasks) {
  const day = today();
  const linkedToday = events.some(event => event && event.day === day && event.todoId === todo.id);
  const progress = linkedToday ? planProgress({events, tasks: nextTasks}, day) : null;
  return '已完成「' + todo.title + '」。' +
    (progress ? '今日计划 ' + progress.done + '/' + progress.total + '。' : '');
}

function saveTodoCompletion(item, completed) {
  // Capture the viewport before the notice and other panels change their height.
  const scrollX = window.scrollX, scrollY = window.scrollY;
  const root = document.documentElement;
  const previousAnchor = root.style.overflowAnchor;
  root.style.overflowAnchor = 'none';
  // 完成当天用于周回顾的按时率：勾选时记入，取消完成时清掉，避免留下陈旧日期。
  const next = tasks.map(task => task.id === item.id
    ? (completed ? {...task, completed, completedDay: today()}
      : {...task, completed, completedDay: undefined})
    : task);
  if (!savePlanner(events, next)) {
    refresh();
  } else {
    showMessage('notice', completed ? completionNotice(item, next) : '已将「' + item.title + '」移回待办。');
    refresh({preserveAdvice: true});
    for (const card of $('advice-panel').querySelectorAll('[data-todo-id]')) {
      if (card.dataset.todoId !== item.id) continue;
      card.classList.toggle('advice-completed', completed);
      card.title = completed ? '此待办已完成' : '';
      card.querySelectorAll('[data-todo-action]').forEach(button => { button.disabled = completed; });
    }
  }
  // The item has moved to another group; focusing it would move the viewport too.
  window.scrollTo({left: scrollX, top: scrollY, behavior: 'instant'});
  requestAnimationFrame(() => { root.style.overflowAnchor = previousAnchor; });
}

function todoRow(id) {
  if (goalFilter && !$('todo-' + id) && tasks.some(item => isTodo(item) && item.id === id)) {
    goalFilter = null;
    renderTodos(currentTime());
  }
  return $('todo-' + id);
}

function renderTodo(item, now) {
  const scheduled = events.find(event => event.todoId === item.id);
  const draft = tasks.find(task => task.todoId === item.id);
  const due = item.deadline;
  const late = due && !item.completed && (due.day < now.day ||
    (due.day === now.day && due.minute != null && due.minute < now.minute));
  // 有计划日期（plannedDay）但还没排时段的待办，把日期亮出来，避免看起来「日期丢了」。
  const time = due ? deadlineLabel(due) + (late && validDay(due.day) ? ' · 已逾期' : '')
    : !item.completed && item.plannedDay ? '计划 ' + (validDay(item.plannedDay) ? pretty(item.plannedDay, {month: 'numeric', day: 'numeric'}) : '日期无效，请编辑修正')
    : '无截止日期';
  const {row, main, heading, actions} = agendaEntry('todo-' + item.id, time);
  row.classList.toggle('entry-done', Boolean(item.completed));
  // 待办排期动线（第 49 轮）：未完成且未排期的待办可拖到周历某天——落点只定
  // 目标日，时段仍走建议 + 确认门（planTodo → 编辑器），不直接落盘。已排期的
  // 待办不可拖（移动关联事件走事件行既有拖拽），完成态不可拖（无谓动线）。
  if (!item.completed && !scheduled && !draft) {
    row.draggable = true;
    row.addEventListener('dragstart', e => {
      draggingTodo = item.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.id);
      row.classList.add('entry-dragging');
    });
    row.addEventListener('dragend', () => {
      draggingTodo = null;
      row.classList.remove('entry-dragging');
      clearDropHighlights();
    });
  }
  heading.append(todoCheckbox(item), node('strong', '', item.title));
  if (item.priority === 3 && !item.completed) heading.append(node('span', 'chip chip-high', '高优先'));
  if (item.goal && !item.completed) heading.append(node('span', 'chip chip-goal', '目标 · ' + item.goal));
  if (item.issue) main.append(node('p', 'entry-meta due-late', '请核对截止时间'));
  if (item.notes) main.append(assignmentNotes(item.notes));
  const prerequisites = dependencyStatus(item, tasks);
  if (prerequisites.total) {
    main.append(node('p', 'entry-meta', '前置任务 ' + prerequisites.done + '/' + prerequisites.total + ' 已完成' +
      (prerequisites.missing ? ' · 有任务缺失，请编辑核对' : prerequisites.waiting ? ' · 等待前置' : ' · 已就绪')));
  }
  actions.append(action('前置任务', () => openTodoEditor(item), '设置「' + item.title + '」的前置任务'));
  if (prerequisites.total || tasks.some(t => prerequisiteIds(t).includes(item.id)))
    actions.append(action('查看流程', () => (dependencyUI.open(), requestAnimationFrame(()=>flowWorkbench.focus(item.id))), '查看「' + item.title + '」的任务流程'));
  actions.append(noteButton(item, 'tasks'));
  if (scheduled || draft) {
    const linked = scheduled ?? draft;
    actions.append(action((scheduled ? '已安排 ' : '待确认 ') +
      (validDay(linked.day) ? pretty(linked.day, {month:'numeric', day:'numeric'}) + ' ' + eventTime(linked.start, linked.end) : '关联日程日期无效'), () => {
      activeDay = linked.day;
      renderAgenda();
      focusRow($((scheduled ? 'event-' : 'draft-') + linked.id));
    }));
  } else if (!item.completed) {
    actions.append(action('安排时间', () => planTodo(item), '为「' + item.title + '」安排时间'));
  }
  actions.append(action('编辑', () => openTodoEditor(item), '编辑待办「' + item.title + '」'));
  const remove = action('移除', () => {
    const dependents = tasks.filter(t => prerequisiteIds(t).includes(item.id));
    const message = (scheduled || draft ? '移除待办「' + item.title + '」及关联时段？' : '移除待办「' + item.title + '」？') +
      (dependents.length ? '\n它也是 ' + dependents.length + ' 项任务的前置任务，移除会一并解除这些关系，可撤销。' : '');
    if (!window.confirm(message)) return;
    if (!savePlanner(events.filter(event => event.todoId !== item.id), removePrerequisite(tasks.filter(task => task.id !== item.id && task.todoId !== item.id), item.id))) return;
    refresh();
    showMessage('notice', '已移除待办「' + item.title + '」。');
    focusRow($('notice'));
  }, '移除待办「' + item.title + '」');
  remove.classList.add('entry-remove');
  actions.append(remove);
  main.append(actions);
  return row;
}

$('open-new-schedule').addEventListener('click', () => focusRow($('results-title')));
$('open-new-todo').addEventListener('click', () => focusRow($('draft-' + recentTodoId)));

// 周回顾：参考日永远是真实今天，与日历选中日解耦（切换日期不改变回顾周）；
// 周界推算与日历同式（周一开头）。只往前看历史周，未来周没有可回顾的完成数据。
let reviewWeekOffset = 0;
function renderWeekReview() {
  const now = currentTime();
  const thisWeekStart = addDays(now.day, -(dayDate(now.day).getDay() + 6) % 7);
  const weekStart = addDays(thisWeekStart, reviewWeekOffset * 7);
  const review = weekReview({events, tasks, countdowns}, weekStart, prefs, now);
  const label = (offset) => offset === 0 ? '（本周）' : offset === -1 ? '（上一周）' : '（往前第 ' + -offset + ' 周）';
  const sameMonth = review.weekStart.slice(0, 7) === review.weekEnd.slice(0, 7);
  const head = pretty(review.weekStart, {month: 'long', day: 'numeric'}) + '–' +
    (sameMonth ? review.weekEnd.slice(8) : pretty(review.weekEnd, {month: 'long', day: 'numeric'})) +
    (review.weekEnd.slice(0, 4) !== now.day.slice(0, 4) ? ' ' + review.weekEnd.slice(0, 4) + '年' : '') +
    label(reviewWeekOffset);
  $('review-title').textContent = head;
  $('review-prev').disabled = false;
  $('review-next').disabled = reviewWeekOffset >= 0;
  renderTimeInsights(weekStart);
  const body = $('review-body');
  body.textContent = '';
  if (review.empty) {
    body.append(node('p', '', '这一周还没有记录。'));
    return;
  }
  const todos = review.todos;
  body.append(node('p', '', todos.completed ?
    '本周完成待办 ' + todos.completed + ' 项' + (todos.withDeadline ?
      '，其中 ' + todos.withDeadline + ' 项有截止、按时 ' + todos.onTime + ' 项' :
      '（这些待办没有截止日期）') :
    '本周没有完成待办。'));
  if (todos.overdueOpen) body.append(node('p', '', '截止已过仍未完成 ' + todos.overdueOpen + ' 项。'));
  if (todos.dueInWeek) body.append(node('p', '', '本周内截止还未完成 ' + todos.dueInWeek + ' 项。'));
  // 计划 vs 实际（第 49 轮）：同源推导——计划 = 周内有关联事件的待办，实际 =
  // 完成态（completedDay 为勾选当天）。零计划如实「暂无对比」，不硬画。
  const plan = planVsActual({events, tasks}, weekStart, now);
  if (plan) {
    const bits = ['计划 ' + plan.planned + ' 项'];
    if (plan.doneOnPlan) bits.push('按计划完成 ' + plan.doneOnPlan);
    if (plan.doneLate) bits.push('晚于计划日完成 ' + plan.doneLate);
    if (plan.doneUnknown) bits.push('完成日未知 ' + plan.doneUnknown);
    if (plan.openCount) bits.push('计划未完成 ' + plan.openCount);
    if (plan.upcoming) bits.push('计划日未到 ' + plan.upcoming);
    if (plan.doneUnplanned) bits.push('计划外完成 ' + plan.doneUnplanned);
    body.append(node('p', '', '计划 vs 实际：' + bits.join(' · ') + '。'));
    for (const item of plan.lateItems)
      body.append(node('p', 'entry-meta', '「' + item.title + '」完成晚于计划日。'));
  } else {
    body.append(node('p', '', '计划 vs 实际：本周没有排期或完成的待办，暂无对比。'));
  };
  if (review.eventCount) {
    body.append(node('p', '', '日程占用 ' + formatDuration(review.occupiedTotal) + '：'));
    const list = node('ul', 'review-days');
    for (const entry of review.days) {
      const date = dayDate(entry.day);
      const row = node('li');
      row.append(node('span', '', pretty(entry.day, {month: 'numeric', day: 'numeric'}) + ' 周' + '日一二三四五六'[date.getDay()]));
      row.append(node('span', '', entry.eventCount ? entry.eventCount + ' 项 · ' + formatDuration(entry.occupied) +
        (entry.conflictCount ? ' · 冲突 ' + entry.conflictCount + ' 组' : '') : '无安排'));
      list.append(row);
    }
    body.append(list);
  }
  if (review.conflicts.groups) body.append(node('p', '', '时间冲突 ' + review.conflicts.groups + ' 组：已定主任务 ' +
    review.conflicts.resolved + '，待处理 ' + review.conflicts.open + '。'));
  for (const mark of review.countdowns) {
    if (mark.past) continue;
    body.append(node('p', '', mark.title + ' · 还剩 ' + mark.daysLeft + ' 天'));
  }
}
$('review-prev').onclick = () => { reviewWeekOffset--; renderWeekReview(); };
$('review-next').onclick = () => {
  if (reviewWeekOffset >= 0) return;
  reviewWeekOffset++;
  renderWeekReview();
};

// 时间洞察（第 42 轮）：时间分配 / 忙碌度趋势 / 完成情况三组，周·月两档，放在
// 回顾区独立折叠面板（不挤占主界面）。纯只读——一切由 time-insights.mjs 纯函数
// 从 events/tasks 现算：占用与 dayLoad 同源、完成与 weekReview 同式、窗口跟随所
// 在回顾周并裁剪到今天；样本不足显示「数据不足」而不是硬画的 0 值图表。
let insightsMode = 'week';
function renderTimeInsights(weekStart) {
  const now = currentTime();
  const view = timeInsights({events, tasks},
    {weekStart, today: now.day, minute: now.minute, kind: insightsMode}, prefs);
  $('insights-week').setAttribute('aria-pressed', String(insightsMode === 'week'));
  $('insights-month').setAttribute('aria-pressed', String(insightsMode === 'month'));
  const body = $('insights-body');
  body.textContent = '';
  if (!view.window) {
    $('insights-range').textContent = '';
    body.append(node('p', 'insight-note', '这段时间还没有到来，没有可回顾的趋势。'));
    return;
  }
  const w = view.window;
  $('insights-range').textContent = pretty(w.start, {month: 'numeric', day: 'numeric'}) + '–' +
    pretty(w.end, {month: 'numeric', day: 'numeric'}) + (w.clipped ? '（到今天为止）' : '');
  // 第 55 轮 · 考试周模式（洞察侧）：临近考试 → 倒计时 + 当天冲突数 + 复习时间
  // 占比（reviewShare 与本窗分配同源；无考试不渲染这一段——克制，不添乱）。
  const exam = examOutlook(events, now.day);
  if (exam) {
    body.append(node('p', 'insight-title', '考试周'));
    const bits = ['「' + exam.title + '」' + pretty(exam.day, {month: 'numeric', day: 'numeric'}) +
      (exam.daysLeft ? '，还有 ' + exam.daysLeft + ' 天' : '，就是今天')];
    if (exam.conflicts) bits.push('当天有 ' + exam.conflicts + ' 处时间冲突（建议优先处理）');
    const share = reviewShare(events, w.start, w.end, prefs, view.allocation);
    bits.push(share ? '这段时间复习安排 ' + formatDuration(share.minutes) +
      '，占分配时间 ' + Math.round(share.share * 100) + '%' :
      '这段时间还没有标题含「复习/备考/考前」的安排');
    body.append(node('p', '', bits.join('。') + '。'));
  }
  if (view.insufficient === 'empty') {
    body.append(node('p', 'insight-note', '数据不足：这段时间还没有带时间的日程或待办，不画空图。'));
    return;
  }
  const bar = share => {
    const track = node('span', 'insight-bar');
    const fill = node('i');
    fill.style.width = (share > 0 ? Math.max(share * 100, 2) : 0) + '%';
    track.append(fill);
    return track;
  };
  const row = (name, share, text) => {
    const line = node('div', 'insight-row');
    line.append(node('span', 'insight-name', name));
    line.append(bar(share));
    line.append(node('span', 'insight-num', text));
    return line;
  };
  // ① 时间分配（类别口径 = 事项名归组：不新增字段、任何语义分类都得靠猜）
  body.append(node('p', 'insight-title', '时间分配（按事项名归组）'));
  const alloc = view.allocation;
  if (alloc.empty) {
    body.append(node('p', 'insight-note', '数据不足：这段时间没有带时段的日程。'));
  } else {
    const scale = Math.max(...alloc.groups.map(group => group.minutes), alloc.other?.minutes ?? 0);
    const chart = node('div', 'insight-alloc');
    for (const group of alloc.groups.concat(alloc.other ?? []))
      chart.append(row(group.title, group.minutes / scale,
        formatDuration(group.minutes) + ' · ' + Math.round(group.share * 100) + '%'));
    body.append(chart);
    const notes = [];
    if (alloc.overlapMinutes > 0)
      notes.push('重叠时段各项分别计入，去重后总时长 ' + formatDuration(alloc.totalMinutes - alloc.overlapMinutes));
    if (alloc.uncountedCount) notes.push(alloc.uncountedCount + ' 项无具体时刻未计入');
    if (alloc.outsideCount) notes.push(alloc.outsideCount + ' 项在工作时段外未计入');
    if (alloc.invalidCount) notes.push(alloc.invalidCount + ' 项时间异常未计入');
    if (notes.length) body.append(node('p', 'insight-note', notes.join('；') + '。'));
  }
  // ② 忙碌度趋势（与周回顾的逐日占用同口径）
  body.append(node('p', 'insight-title', '忙碌度趋势（每日事项数与工作时段占用）'));
  const trend = view.trend;
  if (trend.empty) {
    body.append(node('p', 'insight-note', '数据不足：这段时间没有日程。'));
  } else {
    const scale = Math.max(...trend.days.map(day => day.occupied), 1);
    const list = node('div', w.days > 7 ? 'insight-trend insight-days' : 'insight-trend');
    for (const day of trend.days)
      list.append(row(pretty(day.day, {month: 'numeric', day: 'numeric'}) + ' 周' + '日一二三四五六'[dayDate(day.day).getDay()],
        day.occupied / scale,
        day.eventCount ? day.eventCount + ' 项 · ' + formatDuration(day.occupied) : '无安排'));
    body.append(list);
    const busiest = [];
    if (trend.busiestByCount) busiest.push('事项最多 ' + pretty(trend.busiestByCount.day, {month: 'numeric', day: 'numeric'}) +
      '（' + trend.busiestByCount.count + ' 项）');
    if (trend.busiest) busiest.push('占用最久 ' + pretty(trend.busiest.day, {month: 'numeric', day: 'numeric'}) +
      '（' + formatDuration(trend.busiest.occupied) + '）');
    body.append(node('p', 'insight-note', '共 ' + trend.eventTotal + ' 项 · 占用 ' + formatDuration(trend.occupiedTotal) +
      '；' + busiest.join('，') + '。'));
  }
  // ③ 完成情况（口径与周回顾完全同式）
  body.append(node('p', 'insight-title', '完成情况（待办）'));
  const c = view.completion;
  if (c.empty) {
    body.append(node('p', 'insight-note', '数据不足：这段时间没有完成的待办，也没有到期未完成的待办。'));
  } else {
    body.append(node('p', '', c.completed ? '完成待办 ' + c.completed + ' 项。' : '这段时间没有完成待办。'));
    if (c.withDeadline)
      body.append(node('p', 'insight-note', c.onTimeRate === null ?
        '其中 ' + c.withDeadline + ' 项有截止、按时 ' + c.onTime + ' 项（样本太少，不报比率）。' :
        '其中 ' + c.withDeadline + ' 项有截止、按时 ' + c.onTime + ' 项（' + Math.round(c.onTimeRate * 100) + '%）。'));
    if (c.overdueOpen) body.append(node('p', 'insight-note', '截止已过仍未完成 ' + c.overdueOpen + ' 项。'));
    if (c.dueInWindow) body.append(node('p', 'insight-note', '窗口内到期还未完成 ' + c.dueInWindow + ' 项。'));
  }
  // ④ 同比环比（第 55 轮）：本期 vs 上期（周档 = 上一整周 / 月档 = 上一整月），
  // 占用与完成两列同源推导；上期整期无数据明示「暂不对比」——数据诚实口径的
  // 延续，不硬比 -100%。
  body.append(node('p', 'insight-title', '同比环比（本期 vs 上期）'));
  const compare = periodCompare({events, tasks},
    {weekStart, today: now.day, minute: now.minute, kind: insightsMode}, prefs);
  if (!compare) {
    body.append(node('p', 'insight-note', '本期窗口还没开始，暂不对比。'));
  } else if (compare.prevEmpty) {
    body.append(node('p', 'insight-note', '上期（' + pretty(compare.prevStart, {month: 'numeric', day: 'numeric'}) +
      '–' + pretty(compare.prevEnd, {month: 'numeric', day: 'numeric'}) + '）没有日程也没有完成记录，暂不对比。'));
  } else {
    const diff = (current, previous, format) => current === previous ? '，持平'
      : '，' + (current > previous ? '+' : '−') + format(Math.abs(current - previous)) +
        (previous ? '（' + (current > previous ? '+' : '−') +
          Math.round(Math.abs(current - previous) / previous * 100) + '%）' : '');
    body.append(node('p', '', '占用：本期 ' + formatDuration(compare.current.occupied) + '，上期 ' +
      formatDuration(compare.previous.occupied) +
      diff(compare.current.occupied, compare.previous.occupied, formatDuration) +
      '；完成待办：本期 ' + compare.current.completed + ' 项，上期 ' + compare.previous.completed + ' 项' +
      diff(compare.current.completed, compare.previous.completed, value => value + ' 件') + '。'));
  }
  renderLongRange();
}
// ⑤ 长程趋势（第 64 轮）：月粒度回看 + 学期周聚合，默认折叠（#long-range）。
// 纯只读现算，与周/月档零新口径——占用 trendSeries / 完成 todoCompletion /
// 学期锚点 timetable（semesterTrend）；空窗月与样本不足如实呈现，不硬画。
function renderLongRange() {
  const now = currentTime();
  const body = $('long-range-body');
  body.textContent = '';
  const bar = share => {
    const track = node('span', 'insight-bar');
    const fill = node('i');
    fill.style.width = (share > 0 ? Math.max(share * 100, 2) : 0) + '%';
    track.append(fill);
    return track;
  };
  const row = (name, share, text) => {
    const line = node('div', 'insight-row');
    line.append(node('span', 'insight-name', name));
    line.append(bar(share));
    line.append(node('span', 'insight-num', text));
    return line;
  };
  const view = monthlyTrends({events, tasks}, {today: now.day, minute: now.minute, months: 12, prefs});
  if (!view) { body.append(node('p', 'insight-note', '还没有可回看的月份。')); return; }
  body.append(node('p', 'insight-title', '月度回看（近 12 个月，只到今天）'));
  const monthScale = Math.max(...view.months.map(entry => entry.occupied), 1);
  const list = node('div', 'insight-trend');
  for (const entry of view.months) {
    const bits = entry.empty ? '无记录' : [
      entry.occupied ? '占用 ' + formatDuration(entry.occupied) : '无时段占用',
      entry.completed ? '完成 ' + entry.completed + ' 件' : null,
      entry.dueCount ? '到期清空 ' + entry.cleared + '/' + entry.dueCount +
        (entry.clearedRate === null ? '（样本不足，不报率）' : '（' + Math.round(entry.clearedRate * 100) + '%）') : null,
      entry.clipped ? '（到今天为止）' : null
    ].filter(Boolean).join(' · ');
    list.append(row(entry.month, entry.occupied / monthScale, bits));
  }
  body.append(list);
  // 学期段：有课表学期锚点才渲染（无锚点不硬造——克制）。
  const semesters = semesterTrend({events, tasks}, {today: now.day, minute: now.minute, prefs});
  if (semesters)
    for (const semester of semesters.anchors) {
      body.append(node('p', 'insight-title', '学期 · 第 1 周起于 ' +
        pretty(semester.anchor, {month: 'numeric', day: 'numeric'}) + '（共 ' + semester.totalWeeks + ' 周' +
        (semester.currentWeek ? '，现在第 ' + semester.currentWeek + ' 周' : '，已过去') + '）'));
      if (!semester.weeks.length) continue;
      const weekScale = Math.max(...semester.weeks.map(week => week.occupied), 1);
      const weekList = node('div', 'insight-trend');
      for (const week of semester.weeks)
        weekList.append(row('第 ' + week.week + ' 周', week.occupied / weekScale,
          week.empty ? '无记录' : [
            week.occupied ? formatDuration(week.occupied) : '无时段占用',
            week.completed ? '完成 ' + week.completed + ' 件' : null,
            week.clipped ? '（到今天为止）' : null
          ].filter(Boolean).join(' · ')));
      body.append(weekList);
    }
}
$('insights-week').onclick = () => { if (insightsMode === 'week') return; insightsMode = 'week'; renderWeekReview(); };
$('insights-month').onclick = () => { if (insightsMode === 'month') return; insightsMode = 'month'; renderWeekReview(); };

function refresh({preserveAdvice = false} = {}) {
  const now = currentTime();
  suggestions = suggest(tasks.filter(item => !isTodo(item) && item.kind !== 'pending-todo'), events, now, prefs);
  applyUsualSlots(suggestions, now.day);
  refreshCalendarIndex();
  $('today-label').textContent = pretty(today(), {year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'});
  // 学期周导航（第 41 轮）：今天落在已建课表的学期内 → 标题旁显示「第 N 周 /
  // 共 M 周」；学期之外（假期/旧数据无锚点）诚实留空，不猜锚点。
  const semester = semesterForDay(events, now.day);
  const weekChip = $('semester-week');
  weekChip.textContent = semester ? '第 ' + semester.week + ' 周 / 共 ' + semester.total + ' 周' : '';
  weekChip.hidden = !semester;
  // 第 55 轮 · 考试周模式（课表侧）：14 天内有考试 → 周次 chip 旁考试倒计时 chip
  //（examOutlook 与晨间摘要/洞察/建议同源；无考试隐藏——只呈现不添乱）。
  const exam = examOutlook(events, now.day);
  const examChip = $('exam-chip');
  examChip.textContent = exam ? (exam.daysLeft
    ? '距「' + exam.title + '」还有 ' + exam.daysLeft + ' 天' : '「' + exam.title + '」就是今天') : '';
  examChip.hidden = !exam;
  refreshCountdowns(now);
  updateVerse(today(), events, tasks);
  $('example').hidden = Boolean(events.length || tasks.length);
  $('schedule-panel').hidden = !suggestions.length && !tasks.some(item => item.kind === 'pending-todo');
  renderSuggestions();
  updatePendingReminder();
  renderAgenda();
  renderTodos(now);
  dependencyUI.refresh();
  if (!preserveAdvice) renderAdvice(now);
  if ($('search-dialog').open) renderSearch();
  renderWeekReview();
  refreshPrompt();
}

// 待确认区有未处理卡时，录入 notice 只闪一次，之后没有常驻提醒容易被忘掉。
// 页面标题计数（后台标签页可见）+ 待确认标题角标做不打扰的常驻提示：清空即消失，
// 不与 notice 抢位置，也不往 aria-live 里灌噪音（卡片本身可访问）。
const titleBase = document.title;
// 标题合成单一出口（第 31 轮）：提醒前缀（仅后台标签页——可见时 toast 已覆盖）
// + 待确认计数后缀（第 29 轮既有通道），两个通道不互相覆盖。
function renderTitle(now) {
  // 系统通知接管隐藏态提醒时不再写标题前缀（第 35 轮：Notification 替代纯 title
// 前缀）；未开启/未授权/构造失败（notifyBroken）都回退标题通道。
  const upcoming = document.hidden && prefs.remindEnabled && !systemNotifyReady() ?
    titleReminder(events, now, remindState.keys) : null;
  document.title = composeTitle(titleBase, suggestions.length + tasks.filter(item => item.kind === 'pending-todo').length, upcoming && upcoming.title);
}
function updatePendingReminder() {
  renderTitle(currentTime());
  const pending = suggestions.length + tasks.filter(item => item.kind === 'pending-todo').length;
  const badge = $('pending-count');
  badge.textContent = pending ? String(pending) : '';
  badge.hidden = !pending;
  // 第 29 轮无障碍抽查：角标本身 aria-hidden（裸数字对屏幕阅读器无意义），标题通道
  // 又不播报变更——把计数写进 h2 的可访问名，焦点/导航读到标题时计数随行。
  $('results-title').setAttribute('aria-label',
    pending ? '待确认事项 · 共 ' + pending + ' 项' : '待确认事项');
}

// 轻提示（第 31 轮日程提醒）：不抢焦点（无 autofocus）、不打断输入，10 秒自动
// 消退，也可手动关闭；「关闭后当日不再弹」由当日去重保证。容器 #toast-stack 的
// role=status 是唯一的 polite 播报通道，不往 aria-live 里重复灌。
const TOAST_AUTODISMISS = 10000;
function showToast(text) {
  const toast = node('div', 'toast');
  toast.append(node('span', 'toast-text', text));
  const close = node('button', 'toast-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', '关闭提醒');
  toast.append(close);
  const gone = () => { clearTimeout(timer); toast.remove(); };
  const timer = setTimeout(gone, TOAST_AUTODISMISS);
  close.addEventListener('click', gone);
  $('toast-stack').append(toast);
}

// 系统通知（第 35 轮）：页面隐藏时的提醒通道升级。权限只在用户显式勾选偏好里的
// 开关时才请求（不在打开页面时突袭弹权限框）；拒绝或构造失败回退标题前缀，偏好
// 保留——用户可随时重新勾选再试（浏览器记住拒绝后 requestPermission 立即返回
// denied，不会反复骚扰）。tag 用当日去重键，同一事项当天不重复弹系统通知。
let notifyBroken = false;
function systemNotifyReady() {
  return !notifyBroken && prefs.notifyHidden && typeof Notification === 'function' &&
    Notification.permission === 'granted';
}
function fireSystemReminders(firing, now) {
  if (!systemNotifyReady()) return;
  for (const event of firing) {
    try {
      new Notification('时序 · 日程提醒', {body: formatEventReminder(event, now), tag: reminderKey(event)});
    } catch (e) { notifyBroken = true; return; }  // 个别移动浏览器不允许构造：本次会话回退标题
  }
}

// 分钟级提醒检查（挂在既有 60 秒时钟上，不另起定时器）：
// - 日程开始前 [start-lead, start) 窗口（提前量 item 级 > 全局）：页面可见走 toast，
//   后台标签页优先系统通知（未开启/失败回退标题前缀）；
// - 晨间摘要（第 35 轮）：每天首次可见时一瞥——今日安排数与最早一项时刻、当天
//   到期倒计时（复用 dueCountdownHints，含让位逻辑）、今日截止待办数，口径与
//   栏目同源。它取代第 31 轮的开页倒计时轻提示（同触发点、内容为其超集——
//   单一 polite 通道，不叠加两条 toast）；digestShown 无条件置位，三项全空的
//   日子保持安静且不再回溯；
// - 不打扰：同一事项当日只提醒一次（remindState.keys），toast 不抢焦点不进对话框；
//   去重记忆跨标签页共享——每次检查先与磁盘对账（syncRemindState），并列标签页
//   不双响。
function checkReminders(now) {
  syncRemindState(now.day);
  if (prefs.remindEnabled) {
    const firing = dueEventReminders(events, now, prefs.remindLead, remindState.keys);
    if (firing.length) {
      for (const event of firing) remindState.keys.add(reminderKey(event));
      saveRemindState();
      if (!document.hidden) for (const event of firing) showToast(formatEventReminder(event, now));
      else fireSystemReminders(firing, now);
    }
    if (!document.hidden && !remindState.digestShown) {
      remindState.digestShown = true;
      saveRemindState();
      const digest = morningDigest({events, tasks, countdowns}, now, prefs, remindState.keys);
      if (digest) showToast(digest.text);
    }
  }
  renderTitle(now);
}

// 待确认区键盘操作：↑↓ 在卡间移动焦点（roving tabindex，循环）、Home/End 跳首末、
// Enter/空格 勾选当前卡、X/退格/删除 移除当前卡——与鼠标路径完全等效。有冲突的卡
// 没有勾选框，Enter 转而聚焦「按建议改期」按钮：冲突须先消解的既有约束不被键盘
// 绕过。焦点在卡内按钮上时按键交给浏览器默认行为（空格在按钮上就是点击按钮）。
$('suggestions').addEventListener('keydown', event => {
  const card = event.target;
  if (!(card instanceof HTMLElement) || !card.matches('.card') || event.defaultPrevented) return;
  const act = pendingCardKey(event);
  if (!act) return;
  const cards = [...$('suggestions').children];
  const index = cards.indexOf(card);
  if (act === 'toggle') {
    const checkbox = card.querySelector('input[type="checkbox"]');
    if (checkbox) {
      event.preventDefault();
      checkbox.click();
    } else {
      const adopt = [...card.querySelectorAll('button')].find(button => button.textContent === '按建议改期');
      if (adopt) {
        event.preventDefault();
        adopt.focus();
      }
    }
    return;
  }
  event.preventDefault();
  if (act === 'remove') {
    const remove = [...card.querySelectorAll('button')].find(button => button.textContent === '移除');
    remove?.click();
    return;
  }
  const target = act === 'first' ? 0 : act === 'last' ? cards.length - 1 :
    act === 'prev' ? (index - 1 + cards.length) % cards.length : (index + 1) % cards.length;
  const next = cards[target];
  if (next) {
    card.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  }
});

function resultRow(items) {  if (items.some(isTodo) && items.some(item => !isTodo(item))) return $('notice');
  const target = items.find(item => suggestions.find(draft => draft.id === item.id)?.conflicts.length) ?? items[0];
  return target && $('draft-' + target.id);
}

// 第 45 轮风暴：addTasks 会按草稿指纹去重（同指纹不翻倍），调用方自己的状态
// 文案必须报「实际入库数」而不是「识别数」——否则勾 2 条调整会被告知「新增 0
// 项草稿」而待确认区多出 2 张卡，三个数字互不相等。这里把最近一次导入的
// {fresh, skipped} 挂在模块级，调用方在 addTasks 成功返回后立即读取。
let lastImport = {fresh: 0, skipped: 0};

function addTasks(next, method, {clearInput = true} = {}) {
  // 与待确认区完全相同的草稿（如同一批 AI 结果重复粘贴、输入框重复提交）不翻倍：
  // 跳过并如实提示；名称相同但时间或截止不同的仍是独立事项。
  const draftKey = item => JSON.stringify([isTodo(item) ? 'todo' : 'schedule', item.title,
    item.day ?? null, item.start, item.end, item.deadline?.day ?? null, item.deadline?.minute ?? null,
    item.priority, isTodo(item) ? (item.duration ?? null) : null]);
  const known = new Set(tasks.filter(item => !item.completed).map(item => draftKey(item.kind === 'pending-todo' ? {...item, kind: 'todo'} : item)));
  const fresh = [];
  let skipped = 0;
  for (const item of next) {
    const key = draftKey(item);
    if (known.has(key)) { skipped++; continue; }
    known.add(key);
    fresh.push(item);
  }
  lastImport = {fresh: fresh.length, skipped};
  if (!fresh.length) {
    showMessage('notice', '导入的 ' + skipped + ' 项与待确认区已有的安排完全相同，已跳过，不会重复添加。');
    focusRow(resultRow(next));
    return true;
  }
  if (!savePlanner(events, [...tasks, ...fresh.map(item => isTodo(item) ? {...item, kind: 'pending-todo',flowIncluded:false} : item)])) return false;
  const schedules = fresh.filter(item => !isTodo(item));
  const count = fresh.length - schedules.length;
  activeDay = schedules[0]?.day ?? activeDay;
  if (clearInput) {
    $('task-input').value = '';
    rememberInput();
    $('composer').open = false;
  }
  recentTodoId = fresh.find(isTodo)?.id ?? null;
  refresh();
  const parts = [];
  if (schedules.length) parts.push(schedules.length + ' 项待确认日程');
  if (count) parts.push(count + ' 项待确认待办');
  // 本批日程全部有时间冲突时，确认条不会出现——这时说「请核对后确认」会让人找不到入口，
  // 直接引导到冲突处理路径。
  const scheduleIds = new Set(schedules.map(item => item.id));
  const batchInReview = suggestions.filter(item => scheduleIds.has(item.id));
  const allClashed = schedules.length > 0 && batchInReview.length === schedules.length &&
    batchInReview.every(item => item.conflicts?.length);
  showMessage('notice', method + '新增 ' + parts.join('、') + '，' +
    (allClashed ? '新时间都有冲突，请按建议改期、编辑调整或强制导入。' : '请核对后确认。') +
    (skipped ? '另有 ' + skipped + ' 项与待确认区重复，已跳过。' : ''));
  $('intake-links').hidden = !schedules.length || !count;
  focusRow(resultRow(fresh));
  return true;
}

function adoptSuggestedTime(item) {
  const slot = {day: item.day, start: item.proposedStart, end: item.proposedEnd};
  const nextTasks = tasks.map(task => task.id === item.id ? {...task, ...slot} : task);
  if (!savePlanner(events, nextTasks)) return;
  refresh();
  const updated = suggestions.find(task => task.id === item.id);
  showMessage('notice', canConfirm(updated) ? '已按建议改期，可以确认这项安排。' : '已按建议改期，这项安排仍有冲突。');
  focusRow($('draft-' + item.id));
}

$('example').addEventListener('click', () => {
  $('task-input').value = '明天下午2点到3点上高数课\n英语阅读报告，周五晚上11点前交';
  rememberInput();
  refreshPrompt();
  $('task-input').focus();
});

$('analyze').addEventListener('click', () => {
  const parsed = organizeText($('task-input').value, today(), prefs, currentTime().minute);
  if (!parsed.length) {
    showMessage('notice', '请先输入日程或待办。');
    $('task-input').focus();
    return;
  }
  addTasks(parsed, '已整理，');
});

// F1（第 37 轮剧本审计）：录入框内 Enter 直接整理，不必 Tab 到按钮；Shift+Enter
// 换行、输入法组词与修饰键组合不劫持。键位决策在 shortcuts.mjs（契约测试锁定），
// 这里只接线：提交就是点「整理事项」，与鼠标路径同一份逻辑。
$('task-input').addEventListener('keydown', event => {
  if (composerSubmitKey(event) !== 'submit') return;
  event.preventDefault();
  $('analyze').click();
});

const screenshotInput = $('screenshot-input');
let recognizingScreenshot = false;
// 连续录入排队：一张在识别时又贴/拖了下一张（或一次拖入多张），先排队不丢弃，
// 识别完成后按录入顺序自动继续，每张都走完 OCR→整理→待确认 再处理下一张。
const intakeQueue = createIntakeQueue();

async function importScreenshot(file, {autoOrganize = false} = {}) {
  if (!file) return;
  if (recognizingScreenshot) {
    intakeQueue.add({file, autoOrganize});
    showMessage('screenshot-status', '上一张还在识别，新截图已排队（后面共 ' + intakeQueue.size + ' 张）。');
    return;
  }
  $('composer').open = true;
  const state = $('screenshot-status');
  const original = $('screenshot-original');
  state.classList.remove('screenshot-error');
  recognizingScreenshot = true;
  $('screenshot-upload').disabled = true;
  showMessage('screenshot-status', '正在准备截图识别…');
  try {
    // 体积上限检查放在 try 里：超标早退也要走 finally 出队，一次拖入多张时
    // 第一张超标不该让后面的图卡在队列里没人处理。
    if (file.size > 16 * 1024 * 1024) {
      state.classList.add('screenshot-error');
      showMessage('screenshot-status', '请选择小于 16 MB 的截图。');
      return;
    }
    const {recognizeScreenshotDetailed} = await import('./ocr-image.mjs?v=4f6d7be70b46');
    const raw = await recognizeScreenshotDetailed(file, progress => {
      showMessage('screenshot-status', '正在识别截图 · ' + Math.round(progress * 100) + '%');
    });
    if (!raw.text) {
      showMessage('screenshot-status', '没有读到文字。请上传带有清晰文字的截图。');
      return;
    }
    $('screenshot-text').value = raw.text;
    original.hidden = false;
    original.open = true;
    refreshPrompt();
    // 课程表形态（第 33 轮）：文本预检命中且词级网格重建成功 → 专用预览（确认
    // 学期第 1 周后按周次生成系列安排）。重建失败回落普通整理，聊天/作业截图
    // 的既有路径分毫不动。已有一张课表在预览时，这张走普通整理（一次核对一张）。
    if (looksLikeTimetable(raw.text)) {
      const parsed = parseTimetableFromWords(raw.words);
      if (parsed) {
        if ($('timetable-dialog').open) {
          showMessage('screenshot-status', '已有一张课程表待核对，这张按普通截图整理（课表建议一次一张）。');
          organizeScreenshotText(true);
        } else {
          openTimetableDialog(parsed);
          showMessage('screenshot-status', '识别出课程表，请核对学期起点后生成每周安排。');
        }
        return;
      }
    }
    if (autoOrganize) {
      // 粘贴/拖拽是「手不离键盘」的连续录入场景：识别完直接整理进待确认区，
      // 用户可立刻录下一张；核对在待确认卡片上进行（可编辑、可移除）。
      organizeScreenshotText(true);
    } else {
      showMessage('screenshot-status', '截图文字已识别，请核对原文，再使用外部 AI 或本地规则整理。');
    }
  } catch (error) {
    state.classList.add('screenshot-error');
    const message = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : '截图识别失败，请重试或换一张更清晰的截图。';
    showMessage('screenshot-status', message);
  } finally {
    recognizingScreenshot = false;
    $('screenshot-upload').disabled = false;
    const queued = intakeQueue.next();
    if (queued) void importScreenshot(queued.file, {autoOrganize: queued.autoOrganize});
  }
}

// 截图原文 → 本地规则整理 → 待确认区。文件选择器路径（点「用本地规则整理截图」）
// 与粘贴/拖拽的自动整理共用这一个函数，不另起炉灶；continueHint 为真时提示
// 「可继续录下一张」（连续录入场景），否则提示「请核对结果」（手动核对场景）。
function organizeScreenshotText(continueHint = false) {
  const {day, minute} = currentTime();
  const value = $('screenshot-text').value;
  // 作业表格和学习平台列表（标题表头、单独的提交状态行）走表格配对解析；
  // 其余自由文字和「记一件事」一样用语义解析，避免整行日程被拆散。
  const tableForm = /作业名称|任务名称|assignment name|task name/i.test(value) ||
    /^[ \t]*(?:状态[ \t]*[:：][ \t]*)?(?:未提交|已提交|待提交|已完成|已批改|进行中|not submitted|submitted|pending|in progress)[ \t]*$/im.test(value);
  const detected = tableForm
    ? extractScreenshotTasks(value, day, minute).map(item => ({
      ...item, kind: item.deadline || item.start === null ? 'todo' : 'schedule'
    }))
    : organizeText(value, day, null, minute);
  if (!detected.length) {
    showMessage('screenshot-status', '未识别出事项，请修改原文或使用外部 AI 整理。');
    return false;
  }
  if (addTasks(detected, '截图识别后', {clearInput: false})) {
    $('screenshot-text').value = '';
    $('screenshot-original').hidden = true;
    refreshPrompt();
    showMessage('screenshot-status', '已用本地规则整理 ' + lastImport.fresh + ' 项' +
      (continueHint ? '，可继续粘贴或拖入下一张截图。' : '，请核对结果。'));
    return true;
  }
  showMessage('screenshot-status', '保存事项失败，请重试。');
  return false;
}

$('screenshot-text').addEventListener('input', refreshPrompt);
$('screenshot-local').addEventListener('click', () => organizeScreenshotText());

// 课程表识别预览（第 33 轮）：网格重建结果 → 确认学期第 1 周周一 → 生成每周系列
// 草稿进待确认区（人工核对的主战场——卡片可编辑/移除/勾选，冲突门禁照常工作）。
// 低置信与未能识别的格子在对话框里点名提示；「改用普通截图整理」保留回退路径。
let timetablePending = null;
let timetableDiff = null;   // 差异态：{anchor, diff}——第二次 submit 才真正改动
function openTimetableDialog(parsed) {
  timetablePending = parsed;
  timetableDiff = null;
  const form = $('timetable-form');
  // 默认学期起点：已有课表锚点（最近一次识别的学期）优先——第二张同学期课表
  // 是调课场景，预填既有锚点让对比口径开箱即对；首张课表默认本周周一（用户
  // 可改；非周一日期由纯函数向前归整）。
  const anchors = semesterAnchors(events);
  form.elements.semesterStart.value = anchors.at(-1) ??
    addDays(today(), -((dayDate(today()).getDay() + 6) % 7));
  form.elements.semesterStart.disabled = false;
  $('timetable-apply').textContent = '生成待确认安排';
  $('timetable-diff').hidden = true;
  $('timetable-diff').replaceChildren();
  const flagged = parsed.cells.filter(cell => cell.issue);
  $('timetable-summary').textContent = '识别出 ' + parsed.columns.length + ' 天 · ' + parsed.rows +
    ' 个时段 · ' + parsed.cells.length + ' 门课程' +
    (flagged.length || parsed.issues.length ? '，其中 ' + (flagged.length + parsed.issues.length) + ' 处需要核对（见下方）。' : '。') +
    (anchors.length ? ' 检测到已建课表（学期起点 ' + anchors.at(-1) + '）：确认后将与现有系列逐项对比差异。' : '');
  const notes = [
    ...parsed.issues.map(item => '星期' + weekdayLabel(item.weekday) + ' ' + clock(item.start) + '：' + item.note),
    ...flagged.map(cell => '星期' + weekdayLabel(cell.weekday) + ' ' + cell.title + '：' + cell.issue)];
  const box = $('timetable-issues');
  box.hidden = !notes.length;
  box.replaceChildren(...notes.map(text => node('p', 'alert', text)));
  showMessage('timetable-error', '');
  $('timetable-dialog').showModal();
}

// 差异清单行文案：课次的可读描述（星期 + 时段 + 周次范围）。
function cellDescription(cell) {
  const weeks = cell.weeks ? '第 ' + cell.weeks.from + (cell.weeks.to > cell.weeks.from ? '-' + cell.weeks.to : '') +
    ' 周' + (cell.weeks.parity === 'odd' ? ' · 单周' : cell.weeks.parity === 'even' ? ' · 双周' : '') : '';
  return '星期' + weekdayLabel(cell.weekday) + ' ' + clock(cell.start) + '–' + clock(cell.end) +
    (weeks ? '（' + weeks + '）' : '');
}

// 同学期第二张课表 → 结构化差异清单（第 41 轮调课对比）。勾选粒度是**行**：
// 每行独立勾选（默认全选），只应用勾中的课次；「无法对应」行（识别把握不足）
// 无勾选框——保持原样，绝不猜。
function renderTimetableDiff(diff, anchor) {
  timetableDiff = {anchor, diff};
  const box = $('timetable-diff');
  const rows = [];
  const row = (kind, index, text, {checked = true, checkbox = true} = {}) => {
    const line = node('label', 'diff-row ' + kind);
    if (checkbox) {
      const input = node('input');
      input.type = 'checkbox';
      input.checked = checked;
      input.dataset.kind = kind;
      input.dataset.index = String(index);
      line.append(input);
    }
    line.append(node('span', '', text));
    rows.push(line);
  };
  diff.added.forEach((cell, index) =>
    row('add', index, '新增：「' + cell.title + '」' + cellDescription(cell) + '——生成每周系列草稿'));
  diff.removed.forEach((item, index) =>
    row('remove', index, '取消：「' + item.title + '」' + cellDescription(item) + '（' + item.ids.length + ' 次课次全部移除）'));
  diff.changed.forEach((item, index) =>
    row('change', index, '调整：「' + item.to.title + '」' + cellDescription(item.from) + ' → ' + cellDescription(item.to)));
  diff.unmatched.forEach(cell =>
    row('unmatched', -1, '无法对应：「' + cell.title + '」' + cellDescription(cell) +
      '——' + cell.note + '，保持原样请人工核对', {checkbox: false}));
  box.replaceChildren(...rows);
  box.hidden = !rows.length;
  // 对比口径锁定：学期起点改了就是另一场对比，重开对话框再来。
  $('timetable-form').elements.semesterStart.disabled = true;
  $('timetable-apply').textContent = '应用调课（勾选项）';
  $('timetable-summary').textContent = '与现有课表对比：新增 ' + diff.added.length + ' / 取消 ' + diff.removed.length +
    ' / 调整 ' + diff.changed.length + ' / 无法对应 ' + diff.unmatched.length + ' / 不变 ' + diff.unchanged + '。' +
    '请逐项核对勾选后应用：新增与调整生成草稿进待确认区，取消直接移除对应系列。';
  showMessage('timetable-error', '');
}

// 应用勾选的差异。取消/调整的旧系列在这里移除——用户刚在清单里逐项勾选确认，
// 这就是确认动作本身；新增/调整的新时段走待确认区的既有确认门。
function applyTimetableDiff() {
  // 第 45 轮风暴：只勾「取消」行时 toAdd 为空、addTasks 不会跑——若不重置，
  // 反馈文案会读到上一次导入的 fresh（风暴实测报「新增 2 项草稿」而实际入库 0）。
  // addTasks 一旦执行会立即覆写为本次真实数字。
  lastImport = {fresh: 0, skipped: 0};
  const {anchor, diff} = timetableDiff;
  const picked = {add: new Set(), remove: new Set(), change: new Set()};
  for (const input of $('timetable-diff').querySelectorAll('input[type=checkbox]:checked'))
    picked[input.dataset.kind]?.add(Number(input.dataset.index));
  if (!picked.add.size && !picked.remove.size && !picked.change.size) {
    showMessage('timetable-error', '请至少勾选一项要应用的差异，或改用普通截图整理。');
    return;
  }
  const toAdd = [];
  const toRemoveIds = new Set();
  // 注意：Set.prototype.add 只取第一个参数——`add(...ids)` 会静默丢掉其余 id
  // （每系列只删第一个实例的幽灵 bug，第 41 轮实测抓出），逐个 add。
  const collectIds = ids => { for (const id of ids) toRemoveIds.add(id); };
  for (const index of picked.add) toAdd.push(diff.added[index]);
  for (const index of picked.remove) collectIds(diff.removed[index].ids);
  for (const index of picked.change) {
    collectIds(diff.changed[index].from.ids);
    toAdd.push(diff.changed[index].to);
  }
  if (!toRemoveIds.size && !toAdd.length) {
    showMessage('timetable-error', '所选差异没有可应用的改动。');
    return;
  }
  if (toRemoveIds.size) {
    if (!savePlanner(events.filter(event => !toRemoveIds.has(event.id)))) {
      showMessage('timetable-error', $('notice').textContent || '保存失败，请重试。');
      return;
    }
  }
  if (toAdd.length) {
    const {drafts, issues} = timetableToDrafts(toAdd, {semesterStart: anchor});
    if (!drafts.length) {
      showMessage('timetable-error', issues[0] || '未能从调课差异生成安排，请改用普通截图整理。');
      return;
    }
    if (!addTasks(drafts, '调课对比')) {
      showMessage('timetable-error', $('notice').textContent || '保存失败，请重试。');
      return;
    }
  }
  const unmatchedNote = diff.unmatched.length ? '另有 ' + diff.unmatched.length + ' 项无法对应，保持原样，请人工核对。' : '';
  timetablePending = null;
  timetableDiff = null;
  $('timetable-dialog').close();
  // 第 45 轮风暴：新增草稿数报实际入库数（含调整行产出的草稿、扣除与待确认区
  // 重复被跳过的）——旧的 picked.add.size 只数新增行，勾「调整 2」会说「新增 0
  // 项草稿」而待确认区多出 2 张卡。跳过数由 addTasks 的提示如实说明。
  showMessage('screenshot-status', '调课已应用：新增 ' + lastImport.fresh + ' 项草稿（请在待确认区核对）/ 取消 ' +
    picked.remove.size + ' 系列 / 调整 ' + picked.change.size + ' 系列。' + unmatchedNote);
}

$('timetable-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!timetablePending) return;
  // 差异态：第二次 submit = 应用勾选的调课（第一次只生成清单，未动任何数据）。
  if (timetableDiff) { applyTimetableDiff(); return; }
  const start = $('timetable-form').elements.semesterStart.value;
  if (!validDay(start)) {
    showMessage('timetable-error', '请填写有效的学期起点日期。');
    return;
  }
  const weekday = (dayDate(start).getDay() + 6) % 7;
  const week1Monday = weekday ? addDays(start, -weekday) : start;
  // 学期起点命中既有锚点 = 同学期第二张课表 → 调课差异模式（用户确认后才落盘，
  // 绝不静默改动既有系列）；未命中 = 新学期，走既有全量草稿路径。
  if (semesterAnchors(events).includes(week1Monday)) {
    const diff = diffTimetable(seriesCells(events, week1Monday), timetablePending.cells);
    if (!diff.added.length && !diff.removed.length && !diff.changed.length && !diff.unmatched.length) {
      showMessage('timetable-error', '新课表与现有系列完全一致，无需改动。');
      return;
    }
    renderTimetableDiff(diff, week1Monday);
    return;
  }
  const {drafts, issues} = timetableToDrafts(timetablePending.cells, {semesterStart: start});
  if (!drafts.length) {
    showMessage('timetable-error', issues[0] || '未能从课表生成安排，请改用普通截图整理。');
    return;
  }
  if (!addTasks(drafts, '课程表识别')) {
    showMessage('timetable-error', $('notice').textContent || '保存失败，请重试。');
    return;
  }
  timetablePending = null;
  $('timetable-dialog').close();
  showMessage('screenshot-status', '已生成 ' + lastImport.fresh + ' 项每周系列安排，请在待确认区核对后确认。' +
    (issues.length ? '另有 ' + issues.length + ' 项未能生成：' + issues.join('；') + '。' : ''));
});

$('timetable-fallback').addEventListener('click', () => {
  timetablePending = null;
  timetableDiff = null;
  $('timetable-dialog').close();
  organizeScreenshotText(false);
});
$('timetable-dialog').addEventListener('close', () => { timetablePending = null; timetableDiff = null; });

$('screenshot-upload').addEventListener('click', () => screenshotInput.click());
screenshotInput.addEventListener('change', () => {
  const file = screenshotInput.files[0];
  screenshotInput.value = '';
  void importScreenshot(file);
});
// 多图入口统一启动器：全部先入队再启动队头——无论队头是被 16MB 上限拒掉还是
// 正常识别完，finally 里的出队逻辑都能按序处理余下的图，不丢图也不漏处理。
function intakeImages(images) {
  if (!images.length) return;
  for (const file of images) intakeQueue.add({file, autoOrganize: true});
  if (!recognizingScreenshot) {
    const entry = intakeQueue.next();
    if (entry) void importScreenshot(entry.file, {autoOrganize: entry.autoOrganize});
  }
}

document.addEventListener('paste', event => {
  if (document.querySelector('dialog[open]')) return;
  const clipboard = event.clipboardData;
  let images = [];
  const resolved = resolveIntake(clipboard?.files ?? []);
  if (resolved.kind === 'image') images = [resolved.file, ...resolved.more];
  else {
    const item = Array.from(clipboard?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'));
    const file = item?.getAsFile();
    if (file) images = [file];
  }
  // 无图粘贴静默忽略（不 preventDefault），焦点在文本框时纯文本粘贴行为原样保留。
  if (!images.length) return;
  event.preventDefault();
  intakeImages(images);
});

// 拖拽图片录入：dragover 必须 preventDefault 浏览器才允许 drop，也顺手阻止拖文件
// 导致的页面导航。落区提示用 enter/leave 计数器（子元素进出成对抵消），离开窗口或
// 松手时归零。文本/链接拖拽不含 Files，交给浏览器默认行为（文字仍可拖进输入框）。
let dragDepth = 0;
const dropHint = on => document.body.classList.toggle('intake-drag', on);
document.addEventListener('dragenter', event => {
  if (!event.dataTransfer?.types?.includes('Files')) return;
  event.preventDefault();
  if (document.querySelector('dialog[open]')) return;
  dragDepth++;
  dropHint(true);
});
document.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types?.includes('Files')) return;
  event.preventDefault();
});
document.addEventListener('dragleave', () => {
  if (dragDepth && !--dragDepth) dropHint(false);
});
document.addEventListener('dragend', () => { dragDepth = 0; dropHint(false); });
document.addEventListener('drop', event => {
  if (!event.dataTransfer?.types?.includes('Files')) return;
  event.preventDefault();
  dragDepth = 0;
  dropHint(false);
  if (document.querySelector('dialog[open]')) return;   // 与粘贴同口径：编辑对话框里不打扰
  const resolved = resolveIntake(event.dataTransfer.files);
  if (resolved.kind === 'ignore') return;
  if (resolved.kind === 'reject') {
    $('composer').open = true;
    $('screenshot-status').classList.add('screenshot-error');
    showMessage('screenshot-status', '只能拖入图片文件（PNG、JPG 等截图），其他文件请用对应入口。');
    return;
  }
  intakeImages([resolved.file, ...resolved.more]);
});

function confirmTasks(chosen, keepOriginal = false) {
  if (!chosen.length) return;
  const next = [...events];
  let added = 0;
  let repeated = 0;
  for (const item of chosen) {
    const start = keepOriginal ? item.start : item.proposedStart;
    const end = keepOriginal ? item.end : item.proposedEnd;
    const event = {id: item.id, title: item.title, day: item.day, start, end, fixed: item.fixed, priority: item.priority,
      countdown: item.countdown, imported: item.imported, source: item.source, deadline: item.deadline, notes: item.notes,
      todoId: item.todoId, recurrence: item.recurrence, icsSource: item.icsSource, remindLead: item.remindLead};
    const instances = expandRecurrence(event, event.recurrence?.count ?? 8);
    for (const instance of instances) {
      if (!keepOriginal && next.some(existing => timeConflict(existing, instance))) {
        showMessage('notice', '「' + item.title + '」的安排有时间冲突，请调整后再确认。');
        return;
      }
      next.push(instance);
    }
    added += instances.length;
    if (isRecurringDraft(item)) repeated += instances.length;
  }
  const booked = new Set(chosen.map(item => item.id));
  if (!savePlanner(next, tasks.filter(item => !booked.has(item.id)))) return false;
  chosen.forEach(item => excluded.delete(item.id));
  activeDay = chosen[0].day;
  refresh();
  if (keepOriginal) {
    showMessage('notice', '已强制导入 ' + added + ' 项日程' + (repeated ? '（含 ' + repeated + ' 次重复安排）' : '') + '，重叠时段将同时保留。');
    focusRow($('event-' + chosen[0].id));
  } else {
    showMessage('notice', '已加入 ' + added + ' 项日程' + (repeated ? '（含 ' + repeated + ' 次重复安排）' : '') + '。可点击「导出新安排」生成日历文件。');
    // 第 29 轮剧本审计：普通确认分支此前不归还焦点，确认条随待确认区清空而隐藏后
    // 焦点丢到 body——键盘用户每批确认后都要从头 Tab。activeDay 已切到 chosen[0]
    // 所在日，行就在渲染里，与强制导入分支同样把焦点交还给第一条落位日程。
    focusRow($('event-' + chosen[0].id));
  }
  return true;
}

$('confirm').addEventListener('click', () => {
  const chosen = suggestions.filter(item => canConfirm(item) && !excluded.has(item.id));
  confirmTasks(chosen);
});

$('today').addEventListener('click', () => { activeDay = today(); renderAgenda(); });
$('previous').addEventListener('click', () => { activeDay = addDays(activeDay, -7); renderAgenda(); });
$('next').addEventListener('click', () => { activeDay = addDays(activeDay, 7); renderAgenda(); });

$('jump-open').addEventListener('click', () => {
  $('jump-date').value = activeDay;
  $('jump-dialog').showModal();
  $('jump-date').focus();
});
$('jump-form').addEventListener('submit', event => {
  event.preventDefault();
  const day = $('jump-date').value;
  if (!validDay(day)) return;
  $('jump-dialog').close();
  activeDay = day;
  renderAgenda();
  focusRow($('week').querySelector('[aria-pressed="true"]'));
});

let searchLimit = 30;
function openSearch() {
  if ($('search-dialog').open) return;
  $('search-input').value = '';
  searchLimit = 30;
  $('search-dialog').showModal();
  renderSearch();
  $('search-input').focus();
}

function renderSearch() {
  const query = $('search-input').value.trim();
  const matches = searchPlanner({events, tasks, countdowns}, query, currentTime());
  const buttons = matches.slice(0, searchLimit).map(({item, kind, day}) => {
    let type = '日程';
    let detail = day || '';
    if (kind === 'todo') {
      type = item.completed ? '已完成待办' : '待办';
      detail = item.deadline ? deadlineLabel(item.deadline) : day ? '计划于 ' + day : '无截止日期';
    } else if (kind === 'countdown') {
      type = item.yearly ? '倒计时 · 每年' : '倒计时';
      if (item.minute != null) detail += ' ' + clock(item.minute);
    } else {
      if (kind === 'draft') type = '待确认日程';
      detail += ' ' + eventTime(item.start, item.end);
    }
    const button = node('button', 'search-result');
    button.type = 'button';
    button.append(node('strong', '', item.title), node('small', '', type + ' · ' + detail));
    button.addEventListener('click', () => {
      $('search-dialog').close();
      if (kind === 'todo') return focusRow(todoRow(item.id));
      if (kind === 'countdown') return focusRow($('countdown-' + item.id));
      if (kind === 'draft') return focusRow($('draft-' + item.id));
      activeDay = item.day;
      renderAgenda();
      focusRow($('event-' + item.id));
    });
    return button;
  });
  $('search-results').replaceChildren(...buttons);
  $('search-status').textContent = !query ? '输入关键词查找日程、待办与倒计时。' : matches.length
    ? '找到 ' + matches.length + ' 项' + (matches.length > buttons.length ? '，已显示 ' + buttons.length + ' 项' : '')
    : '没有找到匹配的事项。可以试试更短的关键词。';
  $('search-more').hidden = matches.length <= buttons.length;
}
$('search-open').addEventListener('click', openSearch);
$('search-input').addEventListener('input', () => { searchLimit = 30; renderSearch(); });
$('search-input').addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    $('search-dialog').close();
  }
  if (event.key === 'Enter') $('search-results').firstElementChild?.click();
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    $('search-results').firstElementChild?.focus();
  }
});
$('search-more').addEventListener('click', () => {
  const previous = searchLimit;
  searchLimit += 30;
  renderSearch();
  $('search-results').children[previous]?.focus();
});
document.addEventListener('keydown', event => {
  if (event.isComposing || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  openSearch();
});

// 快捷键帮助浮层：内容从 SHORTCUT_HELP 渲染（单一数据源，与使用手册同口径），
// 首次打开后复用；Esc 与右上角 × 走 dialog 原生/统一关闭链路。
function openHelpDialog() {
  const body = $('help-body');
  if (!body.childElementCount) {
    for (const {group, items} of SHORTCUT_HELP) {
      const section = node('section', 'help-group');
      section.append(node('h3', '', group));
      const list = node('dl', 'help-list');
      for (const {keys, label} of items) {
        list.append(node('dt', 'help-keys', keys), node('dd', '', label));
      }
      section.append(list);
      body.append(section);
    }
  }
  $('help-dialog').showModal();
}

// 全局快捷键：/ 聚焦录入框、? 打开帮助。键位分流在 shortcuts.mjs（可契约测试），
// 这里只提供环境：焦点在输入元素时 ? 就是问号字符（不劫持正常输入）、
// 对话框打开时让位（Esc 由 dialog 原生 cancel 处理）。
document.addEventListener('keydown', event => {
  if (event.defaultPrevented) return;
  const target = event.target;
  const editingText = target instanceof HTMLElement &&
    (target.matches('input, textarea, select') || target.isContentEditable);
  const act = globalKeyAction(event, {dialogOpen: Boolean(document.querySelector('dialog[open]')), editingText});
  if (!act) return;
  event.preventDefault();
  if (act === 'focus-input') {
    // 录入区（details#composer）默认收起，元素不可见时 focus() 静默失败——
    // 先展开再聚焦，这才是「一键进入录入」的完整语义。
    $('composer').open = true;
    const input = $('task-input');
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  } else {
    openHelpDialog();
  }
});

const editForm = $('edit-form');
$('schedule-add').addEventListener('click', () => {
  const now = currentTime();
  const earliest = activeDay === now.day ? Math.max(prefs.workStart, Math.min(1439, Math.ceil(now.minute / 15) * 15)) : prefs.workStart;
  let start = earliest;
  for (const group of calendarGroups.get(activeDay) ?? []) {
    if (group.start >= start + prefs.defaultDuration) break;
    start = Math.max(start, group.end);
  }
  if (start >= 1440) start = earliest;
  const item = {id: crypto.randomUUID(), kind: 'schedule', title: '', day: activeDay,
    start, end: Math.min(start + prefs.defaultDuration, 1440), priority: 2, fixed: false};
  openEditor(item, false, null, {creating: true});
  editForm.elements.title.focus();
});

// 新建日程默认落在日历选中日，切过日后容易在错日期建项：创建模式明示目标日期，
// 所选日不是今天时给「改为今天」一键切回；手动改日期字段时提示同步刷新。
function updateCreateHint() {
  if (!editing?.creating) return;
  const context = $('edit-context');
  const day = editForm.elements.day.value;
  context.replaceChildren();
  if (!validDay(day)) return;
  context.append(node('span', '', '将创建在 ' + pretty(day, {month: 'long', day: 'numeric', weekday: 'short'}) + '。'));
  if (day !== today()) {
    context.append(action('改为今天', () => {
      editForm.elements.day.value = today();
      showMessage('edit-error', '');
      updateCreateHint();
      updateEditWarning();
    }, '把新建日程的日期改为今天'));
  }
  context.hidden = false;
}

function openEditor(item, confirmed, returnFocusId, {parentTodo = null, creating = false, forceImport = false} = {}) {
  const before = parentTodo || creating ? item : (confirmed ? events : tasks).find(entry => entry.id === item.id);
  editing = {item, before, confirmed, returnFocusId, parentTodo, creating, forceImport};
  const fields = editForm.elements;
  $('edit-title').textContent = forceImport ? '选择强制导入时间' : creating ? '新建日程' : parentTodo ? '为待办安排时间' : confirmed ? '调整已确认日程' : '调整待确认安排';
  editForm.querySelector('[type="submit"]').textContent = forceImport ? '强制导入' : creating ? '添加日程' : '保存修改';
  const original = eventTime(item.start, item.end);
  const series = seriesInfo(item);
  $('edit-restore').hidden = !(series && series.aligned === false && series.expectedDay && series.slot);
  showMessage('edit-context', creating ? '' : parentTodo ?
    (item.deadline ? deadlineLabel(item.deadline) :
      item.originalDeadline ? deadlineLabel(item.originalDeadline) + '（已逾期，已按最近可安排时段建议）' : '') :
    '原安排 · ' + pretty(item.day, {month: 'long', day: 'numeric'}) + ' · ' + original +
    (series ? ' · 重复安排（' + series.label + '）第 ' + series.index + '/' + series.of +
      ' 次，保存只调整这一次' + (series.aligned === false ? '；本次已改期' : '') : ''));
  fields.title.value = item.title;
  fields.day.value = item.day;
  // 目标日期填充后再出提示：hint 读的是 day 字段的当前值。
  if (creating) updateCreateHint();
  fields.priority.value = String(item.priority);
  fields.fixed.checked = item.fixed;
  const screenshot = item.source === 'screenshot';
  $('edit-deadline').hidden = !screenshot;
  // 提醒提前量只对日程有意义（待办编辑的是截止时间，没有开始前提醒）。
  $('edit-remind-lead').hidden = Boolean(parentTodo);
  fields.remindLead.value = item.remindLead != null ? String(item.remindLead) : '';
  fields.deadlineDay.value = item.deadline?.day ?? '';
  fields.deadlineTime.value = item.deadline?.minute == null ? '' : clock(item.deadline.minute);
  fields.start.required = fields.end.required = forceImport || confirmed || !screenshot;
  const start = item.start ?? (screenshot ? null : item.proposedStart);
  const end = item.end ?? (screenshot ? null : item.proposedEnd);
  fields.start.value = start === null ? '' : clock(start);
  fields.end.value = end === null ? '' : clock(end);
  showMessage('edit-error', '');
  updateEditWarning();
  $('edit-dialog').showModal();
}

function readEditSlot() {
  const fields = editForm.elements;
  const day = fields.day.value;
  const startText = fields.start.value;
  const endText = fields.end.value.trim().replace(/^(\d{2})(\d{2})$/, '$1:$2');
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!validDay(day) || !timePattern.test(startText) || (!timePattern.test(endText) && endText !== '24:00')) return null;
  const start = minutes(startText);
  const end = minutes(endText);
  return start < end ? {day, start, end} : null;
}

function formatClashes(clashes) {
  return clashes.map(event => '「' + event.title + '」（' + eventTime(event.start, event.end) + '）').join('、');
}

function newCalendarClashes(before, after) {
  if (before.day === after.day && before.start === after.start && before.end === after.end) return [];
  const prior = new Set(calendarClashes(before).map(event => event.id));
  return calendarClashes(after).filter(event => !prior.has(event.id));
}

function asDraft(event, reason) {
  return {...event, duration: event.end - event.start, reason, issue: false};
}

function updateEditWarning() {
  const slot = readEditSlot();
  const clashes = slot ? calendarClashes({...slot, id: editing.item.id}) : [];
  let warning = '';
  if (editing.confirmed && slot && editing.before) {
    const newClashes = newCalendarClashes(editing.before, {...slot, id: editing.item.id});
    if (newClashes.length) warning = '新时间与' + formatClashes(newClashes) + '冲突。保存后将移到待确认。';
  } else if (clashes.length) {
    warning = '与' + formatClashes(clashes) + (editing.forceImport ? '冲突，强制导入后将保留重叠时段。' : '冲突。保存后加入待确认。');
  }
  const deadline = editing.item.todoId ? editing.item.deadline : null;
  if (slot && deadline && (slot.day > deadline.day || (slot.day === deadline.day && slot.end > (deadline.minute ?? 1440)))) {
    warning += (warning ? ' ' : '') + '所选时段结束时已过截止时间。';
  }
  showMessage('edit-warning', warning);
}

editForm.elements.end.addEventListener('blur', () => {
  const value = editForm.elements.end.value.trim();
  if (/^(?:[01]\d|2[0-3])[0-5]\d$|^2400$/.test(value)) {
    editForm.elements.end.value = value.slice(0, 2) + ':' + value.slice(2);
  }
});

$('edit-restore').onclick = () => {
  const info = seriesInfo(editing?.item);
  if (!info?.expectedDay || !info.slot) return;
  editForm.elements.day.value = info.expectedDay;
  editForm.elements.start.value = clock(info.slot.start);
  editForm.elements.end.value = clock(info.slot.end);
  updateEditWarning();
};
editForm.addEventListener('input', () => {
  showMessage('edit-error', '');
  updateCreateHint();
  updateEditWarning();
});
editForm.addEventListener('submit', event => {
  event.preventDefault();
  const fields = editForm.elements;
  const title = fields.title.value.trim();
  const allowNoTime = !editing.forceImport && !editing.confirmed && editing.item.source === 'screenshot';
  const blankTime = !fields.start.value && !fields.end.value.trim();
  const slot = readEditSlot() ?? (allowNoTime && blankTime && validDay(fields.day.value) ?
    {day: fields.day.value, start: null, end: null} : null);
  if (!title || !slot) {
    showMessage('edit-error', allowNoTime ? '请填写事项名称和日期。填写了开始时间时，结束时间须晚于开始时间。' :
      '请填写事项名称、日期和有效时段。结束时间需晚于开始时间。');
    return;
  }
  const {before, confirmed, returnFocusId, parentTodo, creating} = editing;
  if (!creating && (!before || !recordUnchanged(confirmed ? events : tasks, parentTodo ?? before))) {
    showMessage('edit-error', '这项安排刚被更新，请关闭窗口后重新编辑。');
    return;
  }
  const item = {...before, ...slot, title, priority: +fields.priority.value, fixed: fields.fixed.checked};
  // 事项级提醒提前量（第 35 轮）：留空跟全局（不落字段，旧数据形状不变），
  // 填了须是 1–120 的整数（与全局同一区间，决策层 eventLead 还会夹紧兜底）。
  const leadText = fields.remindLead.value.trim();
  const lead = leadText === '' ? null : /^\d+$/.test(leadText) ? Number(leadText) : NaN;
  if (lead !== null && !(lead >= 1 && lead <= 120)) {
    showMessage('edit-error', '提醒提前量需为 1–120 分钟，或留空跟随全局设置。');
    return;
  }
  if (lead === null) delete item.remindLead;
  else item.remindLead = lead;
  if (item.source === 'screenshot') {
    const deadline = readDeadline(fields.deadlineDay.value, fields.deadlineTime.value.trim());
    if (deadline === undefined) {
      showMessage('edit-error', '请核对截止日期和时间。填写截止时间时也需要填写日期。');
      return;
    }
    item.deadline = deadline;
  }
  if (editing.forceImport) {
    if (confirmTasks([item], true)) $('edit-dialog').close();
    return;
  }
  const moveToDraft = creating ? calendarClashes(item).length > 0 : confirmed && newCalendarClashes(before, item).length > 0;
  let nextEvents = events;
  let nextTasks = tasks;
  if (moveToDraft) {
    if (confirmed) nextEvents = events.filter(existing => existing.id !== item.id);
    nextTasks = [...tasks, asDraft(item, creating ? '新建日程与已有安排重叠' : '已入日程的事项改时间后产生新冲突')];
  } else if (creating) {
    nextEvents = [...events, item];
  } else if (confirmed) {
    nextEvents = events.map(existing => existing.id === item.id ? item : existing);
  } else {
    const updated = item.start === null ?
      {...item, issue: false, reason: '已按你的修改保存'} : asDraft(item, '采用你手动设置的时间和优先级');
    nextTasks = parentTodo ? [...tasks, updated] : tasks.map(existing => existing.id === item.id ? updated : existing);
  }
  if (item.todoId) {
    nextTasks = nextTasks.map(task => task.id === item.todoId ? {...task, title: item.title, priority: item.priority} : task);
  }
  if (!savePlanner(nextEvents, nextTasks)) {
    showMessage('edit-error', $('notice').textContent);
    return;
  }
  activeDay = item.day;
  $('edit-dialog').close();
  refresh();
  if (creating && !moveToDraft) {
    showMessage('notice', '已添加日程「' + item.title + '」。');
    focusRow($('event-' + item.id));
  } else if (moveToDraft) {
    showMessage('notice', '「' + item.title + '」的新时间有冲突，已移到待确认。');
    focusRow($('draft-' + item.id));
  } else {
    const target = (confirmed ? 'event-' : 'draft-') + item.id;
    const message = parentTodo ? '已为「' + item.title + '」添加待确认日程。' : '已保存「' + item.title + '」的调整。';
    showMessage('notice', message +
      (!confirmed && suggestions.find(task => task.id === item.id)?.conflicts.length ? '这项仍有冲突，留在待确认。' : ''));
    focusRow($(returnFocusId) ?? $(target));
  }
});

const icsDialog = $('ics-dialog');
const icsForm = $('ics-form');
const icsPageSize = 10;
let icsPreview = null;

function updateIcsSeriesSummary() {
  $('ics-series-summary').textContent = '选择日程系列 · 已选 ' + icsPreview.seriesIds.size + ' / ' + icsPreview.calendar.series.length;
}

function renderIcsSeries() {
  const query = $('ics-series-search').value.trim().toLowerCase();
  const matches = icsPreview.calendar.series.filter(series => series.title.toLowerCase().includes(query));
  const pageSize = 20;
  const start = icsPreview.seriesPage * pageSize;
  $('ics-series-list').replaceChildren(...(matches.length ? matches.slice(start, start + pageSize).map(({uid, title, start}) => {
    const label = node('label', 'checkbox-label');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.dataset.series = uid;
    checkbox.checked = icsPreview.seriesIds.has(uid);
    const text = node('span', '', title);
    text.append(node('small', '', start.day + ' · ' + clock(start.minute) + ' 起'));
    label.append(checkbox, text);
    return label;
  }) : [node('p', '', '没有匹配的日程系列。')]));
  $('ics-series-list').scrollTop = 0;
  $('ics-series-navigation').hidden = matches.length <= pageSize;
  $('ics-series-prev').disabled = start === 0;
  $('ics-series-next').disabled = start + pageSize >= matches.length;
  $('ics-series-page').textContent = (start + 1) + '–' + Math.min(start + pageSize, matches.length) + ' / ' + matches.length;
  updateIcsSeriesSummary();
}

function revisionDetails(entry) {
  const describe = slots => {
    const start = slots[0], end = slots.at(-1);
    return slots.length === 1 ? start.day + ' · ' + eventTime(start.start, start.end) :
      start.day + ' ' + clock(start.start) + ' 至 ' + end.day + ' ' + clock(end.end);
  };
  const {previous, updated, action, status} = entry;
  const title = previous[0].title + (updated.length && updated[0].title !== previous[0].title ? ' → ' + updated[0].title : '');
  const timing = describe(previous) + (updated.length ? ' → ' + describe(updated) : '');
  const explanation = {
    range: '跨出所选日期范围', protected: '已有本地调整或版本差异，保留原安排',
    blocked: '新时间撞上已有日程，保留原安排', duplicate: '该场次已更新',
    review: '等待勾选应用', apply: '将在确认后应用',
    inform: updated.length ? '按改课后的时段预览' : '原场次未在清单中'
  }[action];
  return {title, timing, explanation, label: status === 'move' ? '改课' : '停课'};
}

function icsRange() {
  const {firstDay, lastDay} = icsForm.elements;
  if (firstDay.validity.badInput || lastDay.validity.badInput) throw new Error('请填写完整的日期。');
  return {firstDay: firstDay.value, lastDay: lastDay.value};
}

function renderIcsPreviewPage() {
  const rows = icsPreview.sortedRows;
  const start = icsPreview.page * icsPageSize;
  const shown = rows.slice(start, start + icsPageSize);
  const list = $('ics-preview-list');
  list.replaceChildren(...shown.map(entry => {
    const {item, status, calendarClash, fileClash} = entry;
    const row = node('li', 'ics-preview-item');
    const text = node('div');
    if (entry.previous) {
      const {title, timing, explanation, label} = revisionDetails(entry);
      text.append(node('strong', '', title), node('small', '', timing), node('small', '', explanation));
      row.append(text, node('span', 'chip', label));
      return row;
    }
    text.append(node('strong', '', item.title), node('small', '', item.day + ' · ' + eventTime(item.start, item.end)));
    if (calendarClash) text.append(node('small', '', '撞上已有日程「' + calendarClash.title + '」'));
    if (fileClash) text.append(node('small', '', '撞上本次文件内「' + fileClash.title + '」'));
    const label = {added: '新增占用', pending: '撞期', duplicate: '重复'}[status];
    const style = {added: ' chip-plan', pending: ' chip-high', duplicate: ''}[status];
    row.append(text, node('span', 'chip' + style, label));
    return row;
  }));
  list.hidden = rows.length === 0;
  list.scrollTop = 0;
  $('ics-preview-navigation').hidden = rows.length <= icsPageSize;
  $('ics-preview-prev').disabled = start === 0;
  $('ics-preview-next').disabled = start + shown.length >= rows.length;
  $('ics-preview-page').textContent = rows.length ? (start + 1) + '–' + (start + shown.length) + ' / ' + rows.length : '';
}

function updateIcsPreview() {
  if (!icsPreview) return;
  const {calendar} = icsPreview;
  icsPreview.plan = null;
  icsPreview.sortedRows = [];
  icsPreview.page = 0;
  $('ics-apply').disabled = true;
  $('ics-apply').textContent = '确认导入';
  $('ics-apply-changes').hidden = true;
  showMessage('ics-error', '');
  showMessage('ics-preview-summary', '');
  try {
    const range = icsRange();
    const {events: segments, skipped, changes} = calendar.expand({...range, seriesIds: icsPreview.seriesIds});
    const plan = planIcsImport(segments, events, tasks, {changes, applyChanges: icsForm.elements.applyChanges.checked});
    const {added, pending, duplicate} = plan.counts;
    icsPreview.range = range;
    icsPreview.plan = plan;
    icsPreview.version = diskVersion;
    icsPreview.sortedRows = [...plan.revisions,
      ...[...plan.rows].sort((a, b) => a.item.day.localeCompare(b.item.day) || a.item.start - b.item.start)];
    $('ics-apply-changes').hidden = !plan.revisions.some(row => ['review', 'apply'].includes(row.action));
    const counts = '新增占用 ' + added + (icsForm.elements.skipConflicts.checked ? ' · 撞期待跳过 ' : ' · 撞期待确认 ') + pending + ' · 重复时段 ' + duplicate + ' · 全文件跳过 ' + skipped + ' 条';
    showMessage('ics-preview-summary', (plan.rows.length || plan.revisions.length ? '' : '当前筛选范围内没有时段。') + counts +
      (plan.revisions.length ? ' · 改课或停课 ' + plan.revisions.length + ' 项' : ''));
    const total = added + (icsForm.elements.skipConflicts.checked ? 0 : pending);
    const revisions = plan.revisions.filter(row => row.action === 'apply').length;
    $('ics-apply').disabled = total === 0 && revisions === 0;
    if (total) $('ics-apply').textContent = '确认导入 ' + total + ' 个时段';
    else if (revisions) $('ics-apply').textContent = '确认应用 ' + revisions + ' 项变更';
  } catch (error) {
    showMessage('ics-error', error.message);
  }
  renderIcsPreviewPage();
}

$('ics-series-search').addEventListener('input', () => {
  icsPreview.seriesPage = 0;
  renderIcsSeries();
});
for (const [id, step] of [['ics-series-prev', -1], ['ics-series-next', 1]]) {
  $(id).addEventListener('click', () => {
    icsPreview.seriesPage += step;
    renderIcsSeries();
  });
}
for (const [id, all] of [['ics-series-all', true], ['ics-series-none', false]]) {
  $(id).addEventListener('click', () => {
    icsPreview.seriesIds = new Set(all ? icsPreview.calendar.series.map(series => series.uid) : []);
    renderIcsSeries();
    updateIcsPreview();
  });
}

for (const [id, step] of [['ics-preview-prev', -1], ['ics-preview-next', 1]]) {
  $(id).addEventListener('click', () => {
    icsPreview.page += step;
    renderIcsPreviewPage();
    if ($(id).disabled) $('ics-preview-page').focus({preventScroll: true});
  });
}

$('import').addEventListener('click', () => $('ics-input').click());
$('ics-input').addEventListener('change', async event => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = '';
  if (!file || $('import').disabled || icsDialog.open) return;
  if (file.size > 4 * 1024 * 1024) {
    showMessage('notice', '请选择不超过 4 MB 的日历文件。');
    focusRow($('notice'));
    return;
  }
  $('import').disabled = true;
  try {
    const referenceDay = today();
    const calendar = prepareICS(await file.text(), {referenceDay});
    icsPreview = {calendar, seriesIds: new Set(calendar.series.map(series => series.uid)), seriesPage: 0};
    icsForm.reset();
    $('ics-series').open = false;
    $('ics-series').hidden = !calendar.series.length;
    $('ics-series-search').value = '';
    renderIcsSeries();
    $('ics-file-name').textContent = file.name;
    const finalDay = addDays(referenceDay, ICS_RECURRENCE_DAYS - 1);
    showMessage('ics-recurrence-hint', calendar.recurringSeries ?
      '重复日程展开 ' + referenceDay + ' 至 ' + finalDay + ' 开始的场次。' : '');
    updateIcsPreview();
    icsDialog.showModal();
  } catch (error) {
    showMessage('notice', error instanceof Error ? error.message : '读取日历文件失败。');
    focusRow($('notice'));
  } finally {
    $('import').disabled = false;
  }
});

icsForm.addEventListener('input', event => {
  if (event.target === $('ics-series-search')) return;
  const series = event.target.dataset.series;
  if (series !== undefined) {
    if (event.target.checked) icsPreview.seriesIds.add(series);
    else icsPreview.seriesIds.delete(series);
    updateIcsSeriesSummary();
  }
  updateIcsPreview();
});
icsDialog.addEventListener('close', () => { if (!icsDialog.open) icsPreview = null; });
icsForm.addEventListener('submit', event => {
  event.preventDefault();
  if (!icsPreview?.plan) return;
  const {range, plan, version} = icsPreview;
  if (range.firstDay !== icsForm.elements.firstDay.value || range.lastDay !== icsForm.elements.lastDay.value ||
      icsForm.elements.firstDay.validity.badInput || icsForm.elements.lastDay.validity.badInput) {
    updateIcsPreview();
    return;
  }
  if (version !== diskVersion) {
    updateIcsPreview();
    showMessage('ics-error', '日程已在其他页面更新。请核对新的预览后再确认。');
    return;
  }
  const {added, pending} = plan.counts;
  const skipConflicts = icsForm.elements.skipConflicts.checked;
  const revisions = plan.revisions.filter(row => row.action === 'apply');
  if (!added && (!pending || skipConflicts) && !revisions.length) return;
  const removed = new Set(revisions.flatMap(row => row.remove));
  const nextEvents = events.filter(item => !removed.has(item.id));
  const nextTasks = tasks.filter(item => !removed.has(item.id));
  for (const row of revisions) {
    if (row.collection === 'events') nextEvents.push(...row.updated);
    else nextTasks.push(...row.updated.map(item => asDraft(item, '已按日历文件更新，待核对。')));
  }
  let firstAdded;
  for (const {item, status} of plan.rows) {
    if (status === 'duplicate' || (status === 'pending' && skipConflicts)) continue;
    firstAdded ??= item;
    if (status === 'added') nextEvents.push(item);
    else nextTasks.push(asDraft(item, '导入的日程与已占用时段重叠'));
  }
  if (!savePlanner(nextEvents, nextTasks)) {
    const reason = $('notice').textContent;
    try { syncFromDisk(); } catch { /* Keep the preview available when the server is offline. */ }
    if (diskVersion !== version) {
      refresh();
      updateIcsPreview();
      showMessage('ics-error', '日程已在其他页面更新。请核对新的预览后再确认。');
    } else {
      showMessage('ics-error', reason || '本次导入未保存，请重试。');
    }
    return;
  }
  icsDialog.close();
  activeDay = firstAdded?.day ?? revisions[0].updated[0]?.day ?? revisions[0].item.day;
  refresh();
  showMessage('notice', (added ? '已导入 ' + added + ' 个占用时段。' : '') +
    (pending ? (skipConflicts ? '已跳过 ' + pending + ' 项撞期时段。' : '有 ' + pending + ' 项撞期，已放入待确认。') : '') +
    (revisions.length ? '已应用 ' + revisions.length + ' 项改课或停课。' : ''));
  focusRow($('notice'));
});

$('export').addEventListener('click', () => {
  const confirmed = events.filter(item => !item.imported);
  if (!confirmed.length) return;
  const url = URL.createObjectURL(new Blob([toICS(confirmed)], {type: 'text/calendar;charset=utf-8'}));
  const link = node('a');
  link.href = url;
  link.download = '时序日程-' + today() + '.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function buildPrompt(input) {
  const referenceDay = today();
  const dates = new Set(organizeText(input, referenceDay, prefs).flatMap(item =>
    isTodo(item) ? [item.plannedDay, item.deadline?.day] : [item.day]));
  const pending = suggestions.filter(canConfirm).map(item => ({...item, start: item.proposedStart, end: item.proposedEnd}));
  const busy = [...events, ...pending].filter(item => dates.has(item.day)).slice(0, 250)
    .map(item => ({date: item.day, start: clock(item.start), end: clock(item.end)}));
  return [
    '你是个人日程规划助手。现在是 ' + referenceDay + '，时区 Asia/Shanghai。将用户输入拆成独立事项，并根据硬性截止、对外承诺、影响和可改期程度判断优先级。',
    '按时间约束分类：明确要在某个时段做的事归为 schedule，只要求在截止前完成或没有时段的任务归为 todo。保留同一份作业的要求在 notes 中。仅输出 JSON 数组。',
    '日程格式为 {"kind":"schedule","title":"会议","date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","duration":60,"fixed":false,"priority":2,"reason":"优先级依据"}。待办格式为 {"kind":"todo","title":"作业名称","deadline":{"date":"YYYY-MM-DD","time":"HH:MM"},"priority":2,"estimated":60,"notes":"要求"}。待办无截止日期时 deadline 填 null，有日期无具体时间时 time 填 null；estimated 为预计耗时（分钟，5–720，可选）。',
    'priority 取 3（高）、2（普通）、1（可延后）。fixed 仅在时间明确不可调整时为 true。保留用户给的原始时间以便应用检测冲突；无明确开始时间时 start 和 end 均填 null。duration 为整数分钟。同一次输入中的今天、明天、后天和星期一律按上述北京时间的日期计算。连续日程中只有省略日期的事项才沿用前文日期，首项省略时用今天。信息不足时在 reason 中注明假设。不要跳过有冲突的事项，不要捏造截止时间。每项限同一自然日。',
    '已确认或暂排的时段（仅含工作台识别出的相关日期）', JSON.stringify(busy),
    '一条事项对应一个对象，每批 1 至 30 项。时间统一转为 24 小时制，例如下午三点、下午3点、1500 都是 15:00。一个时段的起止时间必须来自同一项。若只给开始时间，end 填 null，duration 填原文时长或默认 ' + prefs.defaultDuration + ' 分钟，并在 reason 注明估计；start 与 end 齐全时 duration 可省略（以起止时间为准）。跨午夜的明确时段按自然日拆分，当天结束可用 24:00。',
    '待办不占日程：只有明确截止要求才填写 deadline；“想明天做”和“明天截止”含义不同，期望处理日期可写入 notes。不要给待办自动安排开始和结束时间，也不要替用户选主任务或候补。重叠时照录全部原时段，由网站提示冲突，用户决定如何处理。',
    '用户输入', input ? JSON.stringify(input) : '请根据我接下来附上的事项文字或截图整理；若尚未提供事项，请先向我索取。'
  ].join('\n');
}

function refreshPrompt() {
  const text = $('task-input').value.trim();
  const screenshot = $('screenshot-text').value.trim();
  const input = [text && '补充事项：\n' + text, screenshot && '截图识别原文（可能有识别错误，请结合原图核对）：\n' + screenshot].filter(Boolean).join('\n\n');
  const next = buildPrompt(input);
  $('prompt-panel').hidden = false;
  if ($('prompt-text').value !== next) {
    $('prompt-text').value = next;
    showMessage('copy-status', '');
  }
}

$('task-input').addEventListener('input', refreshPrompt);
$('ai-open').addEventListener('click', () => {
  showMessage('ai-error', '');
  $('ai-dialog').showModal();
  $('ai-response').focus();
});

$('copy-ai').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('prompt-text').value);
    showMessage('copy-status', '已复制提示词。');
  } catch {
    $('prompt-text').focus();
    $('prompt-text').select();
    showMessage('copy-status', '提示词已选中，可以手动复制。');
  }
});

$('apply-ai').addEventListener('click', () => {
  try {
    const next = parseAI($('ai-response').value);
    if (!addTasks(next, '载入 AI 结果后')) {
      showMessage('ai-error', '事项未保存，请重试。');
      return;
    }
    $('ai-dialog').close();
    $('ai-response').value = '';
    $('screenshot-text').value = '';
    $('screenshot-original').hidden = true;
    showMessage('screenshot-status', '');
    refreshPrompt();
    focusRow(resultRow(next));
  } catch (error) {
    showMessage('ai-error', error.message);
  }
});

document.querySelectorAll('dialog .close').forEach(button => {
  button.addEventListener('click', () => button.closest('dialog').close());
});
// ── 备份历史浏览器（第 47 轮）：列表 + 单份概要 + 两步确认回滚 ──
// 列表来自 /api/history（时间/规模/计数/可读性，服务端带缓存）；点开一行经
// /api/backup 只读取内容，rollbackSummary 按 id 对账出「将丢弃/将找回/有改动」，
// 确认门两步式（回滚到此版本 → 确认回滚），回滚后 verifyRestored 校验磁盘现态。
// 第 48 轮追加：容量仪表（storageMeter/growthTrend/浏览器占用）、超大列表裁剪
// （visibleRows，「显示全部」折叠）、备份管理（最新 3 份受保护、两步删除门、
// 删除只动档案绝不碰主数据）。
let backupRows = [];
let backupTarget = null;    // {name, state}——当前选中且已读出内容的备份
let backupSelected = null;  // 当前选中的行（损坏行也可选中——删除清理仍可用）
let backupProtected = new Set();
let backupShowAll = false;

function loadBackupHistory() {
  backupRows = historyRows(disk('history'));
  backupProtected = protectedNames(backupRows);
  backupShowAll = false;
  renderBackupHistory();
  renderStorageMeter();
}

function renderBackupHistory() {
  const list = $('backup-history');
  $('backup-preview').hidden = true;
  backupTarget = null;
  backupSelected = null;
  $('backup-delete').hidden = true;
  $('backup-delete-zone').hidden = true;
  $('backup-protected-note').hidden = true;
  if (!backupRows.length) {
    list.replaceChildren(node('p', '', '暂无备份。首次保存后会自动生成。'));
    return;
  }
  const view = visibleRows(backupRows);
  const rendered = (backupShowAll ? backupRows : view.rows).map(row => {
    const button = node('button', 'backup-row' + (row.ok ? '' : ' damaged'));
    button.type = 'button';
    button.dataset.name = row.name;
    button.setAttribute('aria-pressed', 'false');
    button.append(node('span', 'backup-when', formatBackupWhen(row.when)));
    button.append(node('span', 'backup-label', row.label));
    button.append(node('span', 'backup-counts', row.ok
      ? row.counts.events + ' 日程 · ' + row.counts.tasks + ' 待办 · ' + row.counts.countdowns + ' 倒计时'
      : '无法读取'));
    button.append(node('span', 'backup-size', formatBackupSize(row.size)));
    button.addEventListener('click', () => {
      try { selectBackup(row, button); } catch (e) { $('disk-status').textContent = e.message; }
    });
    return button;
  });
  if (backupRows.length > 50) {                        // 超大档案列表：默认最近 50 份
    const more = node('button', 'backup-more');
    more.type = 'button';
    more.id = 'backup-more';
    more.textContent = backupShowAll
      ? '收起，只显示最近 50 份'
      : '显示全部 ' + backupRows.length + ' 份（还有 ' + (backupRows.length - 50) + ' 份更早）';
    more.addEventListener('click', () => {
      backupShowAll = !backupShowAll;
      renderBackupHistory();
    });
    rendered.push(more);
  }
  list.replaceChildren(...rendered);
}

// 容量仪表：目录总量 / 按日增长走势（样本不足不硬画）/ 本浏览器占用。
// localStorage 三键 + desk.mjs 的会话级录入草稿；全为打开面板那一刻的只读快照。
function renderStorageMeter() {
  const meter = storageMeter(backupRows);
  $('storage-summary').textContent = meter.count
    ? '备份目录：' + meter.count + ' 份 · ' + formatBackupSize(meter.totalBytes) +
      ' · 最早 ' + formatBackupWhen(meter.oldest) + ' · 最新 ' + formatBackupWhen(meter.newest)
    : '备份目录：暂无备份。';
  const trend = growthTrend(backupRows);
  const trendBox = $('storage-trend');
  trendBox.replaceChildren();
  if (!trend) {
    trendBox.append(node('p', '', '备份走势：样本不足（不同日期少于 3 天），不硬画。'));
  } else {
    for (const bucket of trend.slice(-7)) {            // 只展示最近 7 天，更早折叠为一句
      const label = Number(bucket.day.slice(5, 7)) + '月' + Number(bucket.day.slice(8)) + '日';
      trendBox.append(node('p', '', label + ' · ' + bucket.count + ' 份 · ' +
        formatBackupSize(bucket.bytes) + ' · 累计 ' + formatBackupSize(bucket.cumulativeBytes)));
    }
    if (trend.length > 7)
      trendBox.append(node('p', 'backup-snapshot', '更早 ' + (trend.length - 7) + ' 天未列出。'));
  }
  $('storage-browser').textContent = '本浏览器：' + describeBrowserStore([
    {label: '日程镜像', bytes: storeBytes(localStorage, key)},
    {label: '提醒状态', bytes: storeBytes(localStorage, remindStoreKey)},
    {label: '建议忽略', bytes: storeBytes(localStorage, ignoredAdviceKey)},
    {label: '录入草稿（本次会话）', bytes: storeBytes(sessionStorage, 'shixu.intake.draft')}  // desk.mjs 的键
  ]) + '。';
}
const storeBytes = (storage, storageKey) => {
  try {
    const value = storage.getItem(storageKey);
    return value == null ? 0 : new Blob([value]).size;
  } catch { return 0; }
};

// 保存成功（本页 savePlanner 或他页 storage 事件）后，若备份面板正展开：档案
// 集合有变化才静默刷新列表与保护集——面板开着时第 4 份档案落盘，旧保护集会把
// 实际已可删的最老档案误标「最新 3 份」（E2E ③ 挖出）。选中行与「显示全部」
// 状态保留（行仍在列表则重选并重读概要）；集合未变（保存走内容去重复用既有
// 档案）不重渲染，开着面板连续编辑不闪。
// 拉最新档案集合，有变才重渲染（含保护集与容量仪表）。toggle 打开与静默刷新
// 共用：集合没变时迟到的事件什么都不动——重渲染本身会制造竞态窗口（见下）。
function reloadBackupHistory() {
  const rows = historyRows(disk('history'));
  if (rows.length === backupRows.length &&
      rows.every((row, index) => row.name === backupRows[index].name)) return false;
  backupRows = rows;
  backupProtected = protectedNames(backupRows);
  renderBackupHistory();
  renderStorageMeter();
  return true;
}
// 两步门现场快照（重渲染前取）：回滚门属于已读出内容的选中档案，删除门属于
// 选中行（损坏行也可删）。重渲染会无条件收起两扇门（selectBackup 的复位段），
// 但用户正在走的确认流程不该被迟到的刷新打断——第 53 轮剧本挖出：键盘用户
// 亮出「确认回滚」后，Chrome 渲染帧才派发的迟到 toggle 把门无声关掉、还顺带
// 夺走焦点（1/4 复现）。快照在重渲染前取，放回在恢复选中之后。
function gateSnapshot() {
  const name = backupSelected?.name;
  const active = document.activeElement;            // 焦点本就在门内按钮上：重渲染会把它
  const focusId = active && ['restore-confirm', 'restore-cancel',   // 夺到 body——快照记下，
    'backup-delete-confirm', 'backup-delete-cancel'].includes(active.id)   // 之后原位接回，
    ? active.id : null;                             // 不替用户改主意（停在取消就回取消）
  return {selectedName: name, focusId,
    restoreOpen: !$('backup-confirm-zone').hidden && backupTarget?.name === name,
    deleteOpen: !$('backup-delete-zone').hidden};
}
function panelRefreshFinish(gate) {
  restoreBackupSelection(gate.selectedName);
  if (gate.restoreOpen && backupTarget?.name === gate.selectedName) {
    $('backup-confirm-zone').hidden = false;
    $('restore-backup').hidden = true;
  }
  // 删除门放回前再核保护集：别处新增档案只可能让行「老化出」保护期，但别处
  // 删档案可能让它新晋受保护——新晋受保护的行不能再给删除入口。
  if (gate.deleteOpen && backupSelected?.name === gate.selectedName &&
      !backupProtected.has(gate.selectedName)) {
    $('backup-delete-zone').hidden = false;
    $('backup-delete').hidden = true;
  }
  // 焦点原位接回：快照时焦点在某扇门的按钮上、重渲染把它夺走了——回到原按钮；
  // 焦点本在别处（含 body）就不动，刷新不抢焦点。
  if (gate.focusId) {
    const button = $(gate.focusId);
    if (button && !button.closest('[hidden]')) button.focus();
  }
}
async function refreshBackupPanel() {
  if (!$('backups').open) return;
  try {
    const gate = gateSnapshot();
    if (reloadBackupHistory()) panelRefreshFinish(gate);
  } catch { /* 面板刷新失败不阻塞保存主链路。 */ }
}

function selectBackup(row, button) {
  document.querySelectorAll('#backup-history .backup-row').forEach(entry => {
    entry.classList.toggle('selected', entry === button);
    entry.setAttribute('aria-pressed', entry === button ? 'true' : 'false');
  });
  $('backup-confirm-zone').hidden = true;
  $('backup-delete-zone').hidden = true;
  $('restore-backup').hidden = true;
  $('backup-preview').hidden = false;
  backupTarget = null;
  backupSelected = row;
  // 防呆：最新 3 份受保护不可删（服务端还有第二道防线）；损坏的旧档案可删（清理）。
  const canDelete = !backupProtected.has(row.name);
  $('backup-delete').hidden = !canDelete;
  $('backup-protected-note').hidden = canDelete;
  if (!row.ok) {
    $('backup-preview-title').textContent = row.label + ' · 无法读取';
    $('backup-preview-meta').textContent = '这份备份文件已损坏，不能用于恢复。';
    $('backup-preview-diff').replaceChildren();
    return;
  }
  const detail = disk('backup?name=' + encodeURIComponent(row.name));
  if (detail.ok === false || !detail.state) {    // 列表可读但读取瞬间损坏：如实降级
    $('backup-preview-title').textContent = row.label + ' · 无法读取';
    $('backup-preview-meta').textContent = '这份备份文件已损坏，不能用于恢复。';
    $('backup-preview-diff').replaceChildren();
    return;
  }
  backupTarget = {name: row.name, state: detail.state};
  const summary = rollbackSummary({events, tasks, countdowns, prefs}, detail.state);
  $('backup-preview-title').textContent = row.label + ' · ' + formatBackupWhen(row.when);
  $('backup-preview-meta').textContent = detail.state.events.length + ' 项日程 · ' +
    detail.state.tasks.length + ' 项待办与草稿 · ' + (detail.state.countdowns?.length ?? 0) +
    ' 个倒计时 · ' + formatBackupSize(row.size);
  const diff = $('backup-preview-diff');
  diff.replaceChildren();
  // 正常模式下与当前一致 = 无事可做；恢复模式（磁盘损坏/形状未过自检，diskVersion
  // 未定义）下「一致」只说明显示的副本与备份相同——磁盘仍需这份备份修复，回滚
  // 按钮必须在场。
  if (summary.identical && diskVersion !== undefined) {
    diff.append(node('p', '', '与当前数据完全一致，无需回滚。'));
    return;
  }
  if (summary.identical) {
    diff.append(node('p', '', '与当前显示的内容一致——回滚将用这份备份修复磁盘存储。'));
  } else {
    const parts = counts => ['日程', '待办', '倒计时']
      .map((unit, index) => counts[index] ? counts[index] + ' 项' + unit : '')
      .filter(Boolean).join('、') || '无';
    diff.append(node('p', 'backup-discard', '将丢弃：' +
      parts([summary.discard.events, summary.discard.tasks, summary.discard.countdowns]) + '。'));
    diff.append(node('p', 'backup-recover', '将找回：' +
      parts([summary.recover.events, summary.recover.tasks, summary.recover.countdowns]) + '。'));
    const changed = summary.changed.events + summary.changed.tasks + summary.changed.countdowns;
    if (changed) diff.append(node('p', '', '另有 ' + changed + ' 项内容与所选版本不同，回滚后以所选版本为准。'));
    diff.append(node('p', '', summary.prefsChanged ? '偏好设置将回到所选版本。' : '偏好设置保持不变。'));
  }
  diff.append(node('p', 'backup-snapshot', '回滚前，当前版本会先存入历史备份——随时可以再回滚回来。'));
  $('restore-backup').hidden = false;
}

// 面板开关都走这里；打开即刷新列表。toggle 事件在 Chrome 里是渲染帧派发——
// 键盘动线下可能迟到于「立即备份」的 click（第 51 轮剧本挖出：备份完刚选中的
// 行被迟到的重渲染清掉、预览消失）。打开时保留既有选中（与 refreshBackupPanel
// 同款恢复逻辑），迟到的 toggle 不再吃掉用户刚看到的选中与预览。
function restoreBackupSelection(name) {
  if (!name) return;
  const fresh = document.querySelector('#backup-history .backup-row[data-name="' + CSS.escape(name) + '"]');
  const row = backupRows.find(entry => entry.name === name);
  if (fresh && row) selectBackup(row, fresh);
}
$('backups').addEventListener('toggle', () => {
  if (!$('backups').open) return;
  // 打开即刷新，但与静默刷新同一纪律：集合有变才重渲染（旧实现无条件
  // loadBackupHistory——迟到 toggle 会重置「显示全部」展开态并制造两步门
  // 竞态窗口），重渲染后恢复选中并把仍有效的两步门放回（见 gateSnapshot）。
  const gate = gateSnapshot();
  let changed = false;
  try { changed = reloadBackupHistory(); } catch (e) { $('disk-status').textContent = e.message; }
  if (changed) panelRefreshFinish(gate);
});
$('backup-now').onclick = () => {
  try {
    if (diskVersion === undefined) throw Error('请先恢复文件存储，再备份当前版本。');
    const {name} = disk('archive',{version:diskVersion, state:{events,tasks,countdowns,prefs}, manual:true});
    loadBackupHistory();
    const fresh = document.querySelector('#backup-history .backup-row[data-name="' + CSS.escape(name) + '"]');
    if (fresh) selectBackup(backupRows.find(row => row.name === name), fresh);   // 备份完直接展示
    $('disk-status').textContent = '当前版本已备份到「数据 / 历史备份」。';
  } catch (e) { $('disk-status').textContent = syncConflict(e); }
};
$('restore-backup').onclick = () => {                 // 第一步：亮出确认门
  if (!backupTarget) return;
  $('backup-confirm-zone').hidden = false;
  $('restore-backup').hidden = true;
};
$('restore-cancel').onclick = () => {
  $('backup-confirm-zone').hidden = true;
  $('restore-backup').hidden = false;
};
$('restore-confirm').onclick = () => {                // 第二步：执行回滚并校验
  if (!backupTarget) return;
  try {
    const {version: restoredVersion} = disk('restore', {version: recoveryVersion ?? diskVersion, name: backupTarget.name});
    const remote = disk('planner');
    const check = verifyRestored(backupTarget.state, remote.state, {restored: restoredVersion, current: remote.version});
    syncFromDisk();
    refresh();
    loadBackupHistory();
    $('backup-confirm-zone').hidden = true;
    $('disk-status').textContent = check.skipped
      ? '已回滚到所选版本（此后其他页面又有新修改，已按最新数据同步）。'
      : check.ok ? '已回滚到所选版本，完整性校验通过。'
        : '已回滚，但校验发现与所选版本不一致：' + check.problems.join('、') + '。可再选其他版本。';
  } catch (e) {
    $('backup-confirm-zone').hidden = true;
    $('disk-status').textContent = syncConflict(e);
  }
};
document.querySelectorAll('input[name="transfer-strategy"]').forEach(radio =>
  radio.addEventListener('change', () => { if (transferIncoming) renderTransferPlan(); }));
$('transfer-prefs').addEventListener('change', () => { if (transferIncoming) renderTransferPlan(); });
$('transfer-cancel').onclick = () => $('transfer-dialog').close();
$('transfer-dialog').addEventListener('close', () => { transferIncoming = null; });
$('transfer-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!transferIncoming) return;
  const options = transferOptions();
  const plan = renderTransferPlan();            // 以对话框当前呈现为准（预览即结果）
  const applied = applyTransferImport(transferIncoming.state, {events, tasks, countdowns, prefs}, options);
  const integrity = bootIntegrity({version: 'transfer-import', state: applied});
  if (!integrity.ok) {
    $('disk-status').textContent = '导入结果未通过完整性校验（' + integrity.problems.join('；') + '），已取消写入。';
    return;                                     // 对话框保持打开：可换策略或取消
  }
  try {
    disk('planner', {version: recoveryVersion ?? diskVersion, state: {
      events: applied.events, tasks: applied.tasks, countdowns: applied.countdowns,
      prefs: normalizePrefs(applied.prefs)}});
  } catch (e) { $('disk-status').textContent = syncConflict(e); return; }
  syncFromDisk();
  refresh();
  loadBackupHistory();                          // 导入前版本已自动归档，历史列表即时可见
  $('transfer-dialog').close();
  transferIncoming = null;
  $('disk-status').textContent = '已导入 ' + plan.summary.willImport + ' 项（冲突 ' + plan.summary.conflicts +
    ' 项按「' + transferStrategyName[options.strategy] + '」处理' +
    (plan.prefsWillApply && plan.prefsDiff.length ? '，偏好 ' + plan.prefsDiff.length + ' 处已应用' : '') +
    '）。导入前版本已自动备份，可从历史列表回滚。';
});
// ── 备份删除（第 48 轮）：两步门，明示档案名与时间；只动档案，绝不碰主数据 ──
$('backup-delete').onclick = () => {                   // 第一步：亮出删除确认门
  if (!backupSelected || backupProtected.has(backupSelected.name)) return;
  $('backup-delete-note').textContent = '将删除 ' + backupSelected.label + ' · ' +
    formatBackupWhen(backupSelected.when) + '（' + backupSelected.name +
    '）。只删这份备份，日程与待办不受影响；删除后不可恢复。';
  $('backup-delete-zone').hidden = false;
  $('backup-delete').hidden = true;
  $('backup-protected-note').hidden = true;
};
$('backup-delete-cancel').onclick = () => {
  $('backup-delete-zone').hidden = true;
  $('backup-delete').hidden = !backupSelected || backupProtected.has(backupSelected.name);
};
$('backup-delete-confirm').onclick = () => {           // 第二步：执行删除并即时刷新
  if (!backupSelected) return;
  const target = backupSelected;
  try {
    disk('backup-delete', {name: target.name});
    loadBackupHistory();                               // 列表 + 概要 + 仪表即时刷新
    $('disk-status').textContent = '已删除备份 ' + target.label + ' · ' + formatBackupWhen(target.when) + '。';
  } catch (e) {
    $('backup-delete-zone').hidden = true;
    $('disk-status').textContent = e.message;          // 服务端防线文案（如「最新 3 份备份不可删除。」）
  }
};
// 完整备份：导出整个工作台状态（含待办、待确认草稿、倒计时、偏好与调序偏好）；
// 从文件恢复与「恢复所选版本」同一条链路（写入前服务端自动备份当前版本，409 自愈共用）。
$('backup-export').onclick = () => {
  try {
    const payload = buildBackup({events, tasks, countdowns, prefs}, today());
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json;charset=utf-8'}));
    const link = node('a');
    link.href = url;
    link.download = '时序完整备份-' + today() + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('disk-status').textContent = '完整备份已导出：' + events.length + ' 项日程、' + tasks.length +
      ' 项待办与草稿、' + countdowns.length + ' 个倒计时。';
  } catch (e) { $('disk-status').textContent = e.message; }
};
let backupFileState = null;
$('backup-pick').onclick = () => $('backup-file').click();
$('backup-file').addEventListener('change', async () => {
  backupFileState = null;
  $('backup-apply').disabled = true;
  const file = $('backup-file').files[0];
  if (!file) { $('disk-status').textContent = ''; return; }
  try {
    backupFileState = readBackupFile(await file.text());
    $('disk-status').textContent = '已读取备份文件：' + backupFileState.events.length + ' 项日程、' +
      backupFileState.tasks.length + ' 项待办与草稿、' + backupFileState.countdowns.length +
      ' 个倒计时。点「从该文件恢复」将替换当前数据（当前版本会先自动备份）。';
    $('backup-apply').disabled = false;
  } catch (e) { $('disk-status').textContent = e.message; }
});
$('backup-apply').onclick = () => {
  if (!backupFileState) return;
  if (diskVersion === undefined && recoveryVersion === undefined) {
    $('disk-status').textContent = '请先从历史版本恢复当前文件，再从备份文件恢复。';
    return;
  }
  if (!confirm('用备份文件恢复日程、待办、倒计时和偏好设置？当前文件会先备份。')) return;
  try {
    disk('planner', {version: recoveryVersion ?? diskVersion,
      state: {events: backupFileState.events, tasks: backupFileState.tasks,
        countdowns: backupFileState.countdowns, prefs: normalizePrefs(backupFileState.prefs)}});
    syncFromDisk();
    refresh();
    loadBackupHistory();
    backupFileState = null;
    $('backup-apply').disabled = true;
    $('backup-file').value = '';
    $('disk-status').textContent = '已从备份文件恢复。';
  } catch (e) { $('disk-status').textContent = syncConflict(e); }
};
// 第 57 轮 · 跨设备迁移（第 56 轮契约轮的实现轮）。导出 = buildTransfer 单文件
// （内容哈希自检传输完整性）；导入 = readTransfer 三通道解析（格式不认识/版本更
// 高/内容损坏在此明示）→ dry-run 预览对话框（planTransferImport 四路分列，预览
// 即结果）→ 策略选择 → applyTransferImport 落盘。写链路与「从该文件恢复」同款
// （disk('planner') 写入前服务端自动备份当前版本——导入天然可从历史列表回滚），
// 多标签经既有 storage 链路感知。写盘前再过一次 bootIntegrity：readTransfer 校验
// 的是文件形状，这里防合并环节自身的形状缺陷——双保险，失败不写盘。
$('transfer-export').onclick = () => {
  try {
    const payload = buildTransfer({events, tasks, countdowns, prefs}, new Date().toISOString());
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type: 'application/json;charset=utf-8'}));
    const link = node('a');
    link.href = url;
    link.download = '时序跨设备-' + today() + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('disk-status').textContent = '跨设备文件已导出：' + events.length + ' 项日程、' + tasks.length +
      ' 项待办与草稿、' + countdowns.length + ' 个倒计时（含内容哈希，导入时可自检完整性）。';
  } catch (e) { $('disk-status').textContent = e.message; }
};
// 第 63 轮 · .ics 导出（迁移域收尾）：单向给外部日历，与 transfer 分工——见
// 迁移段说明文案。stats 是诚实边界的用户可见汇报（系列合并/退化/跳过）。
$('ics-export').onclick = () => {
  try {
    const {ics, stats} = buildIcs(events);
    const url = URL.createObjectURL(new Blob([ics], {type: 'text/calendar;charset=utf-8'}));
    const link = node('a');
    link.href = url;
    link.download = '时序日程-' + today() + '.ics';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('disk-status').textContent = '日历文件已导出：' + stats.vevents + ' 条日程' +
      (stats.series ? '（' + stats.seriesExported + ' 个周重复系列' +
        (stats.seriesDegraded ? '、' + stats.seriesDegraded + ' 个因改期或删除按单次导出' : '') + '）' : '') +
      (stats.skipped ? '，跳过 ' + stats.skipped + ' 条无法识别的条目' : '') + '。';
  } catch (e) { $('disk-status').textContent = e.message; }
};
let transferIncoming = null;
const transferChannelName = {events: '日程', tasks: '待办', countdowns: '倒计时'};
const transferStrategyName = {skip: '保留本机', replace: '以导入为准', duplicate: '双方保留'};
const transferOptions = () => ({strategy: document.querySelector('input[name="transfer-strategy"]:checked').value,
  applyPrefs: $('transfer-prefs').checked});
const transferPlan = () => planTransferImport(transferIncoming.state,
  {events, tasks, countdowns, prefs}, transferOptions());
const renderTransferPlan = () => {
  const plan = transferPlan();
  const sourceNote = {transfer: '跨设备文件（哈希已校验）', backup: '完整备份文件',
    bare: '裸数据文件（无格式标记，未做哈希自检）'}[transferIncoming.source];
  $('transfer-summary').textContent = '来源：' + sourceNote + '。将导入 ' + plan.summary.willImport +
    ' 项，跳过 ' + plan.summary.identicalSkipped + ' 项相同内容，冲突 ' + plan.summary.conflicts +
    ' 项，偏好差异 ' + plan.summary.prefsChanges + ' 处。';
  $('transfer-warnings').replaceChildren(
    ...transferIncoming.warnings.map(text => node('p', 'transfer-warn', text)));
  const list = (title, rows) => {
    const section = node('section', 'transfer-section');
    section.append(node('h4', '', title));
    const ul = node('ul');
    for (const row of rows) ul.append(node('li', '', row));
    section.append(ul);
    return section;
  };
  const name = row => '[' + (transferChannelName[row.channel] ?? '') + '] ' +
    (row.item?.title ?? row.title ?? row.incoming?.title ?? '');
  const body = [];
  if (plan.imported.length)
    body.push(list('将导入 ' + plan.imported.length + ' 项', plan.imported.map(name)));
  if (plan.skipped.length)
    body.push(list('将跳过 ' + plan.skipped.length + ' 项',
      plan.skipped.map(row => name(row) + (row.reason === 'identical' ? '（内容相同）' : '（冲突，保留本机）'))));
  if (plan.conflicts.length)
    body.push(list('冲突 ' + plan.conflicts.length + ' 项',
      plan.conflicts.map(row => name(row) + ' ↔ 本机「' + (row.current.title ?? '') + '」（' +
        transferStrategyName[row.resolvedAs] + (row.duplicateId ? '，另存为 ' + row.duplicateId : '') + '）')));
  if (plan.prefsDiff.length)
    body.push(list('偏好差异 ' + plan.prefsDiff.length + ' 处',
      plan.prefsDiff.map(row => row.field + '：' + JSON.stringify(row.current) + ' → ' + JSON.stringify(row.incoming))));
  $('transfer-body').replaceChildren(...body);
  $('transfer-confirm').disabled = plan.summary.willImport === 0 && !(plan.prefsWillApply && plan.prefsDiff.length);
  return plan;
};
$('transfer-import').onclick = () => $('transfer-file').click();
$('transfer-file').addEventListener('change', async () => {
  const file = $('transfer-file').files[0];
  $('transfer-file').value = '';                 // 复位以允许重选同一文件
  if (!file) return;
  try {
    transferIncoming = readTransfer(await file.text());
    renderTransferPlan();
    $('transfer-dialog').showModal();
  } catch (e) {
    transferIncoming = null;
    $('disk-status').textContent = e.message;   // 格式不认识 / 版本更高 / 内容损坏，明示可定位
  }
});

window.addEventListener('storage', event => {
  if (event.key !== key && event.key !== legacyKey && event.key !== null) return;
  try { syncFromDisk(); refresh(); checkReminders(currentTime()); refreshBackupPanel(); } catch (e) { $('disk-status').textContent = e.message; }
});
refresh();
// 开页检查：当天到期的倒计时轻提示一次 + 已在提醒窗口内的日程（例如刷新前刚进
// 窗口）立即提醒。后台打开的标签页不弹 toast，只走标题通道。
checkReminders(currentTime());
