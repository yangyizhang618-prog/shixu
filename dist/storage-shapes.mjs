import {organizeText} from './screenshot.mjs?v=0b6ab677f128';
import {validDay} from './engine.mjs?v=59070b1c0319';

// 浏览器副本（localStorage）与磁盘数据的形状解析。
// v1 是纯数组（只有日程）；v2 是 {events, tasks, countdowns, prefs} 对象，旧版本可能缺
// countdowns/prefs 键。空字符串视为「没有数据」（外部清理或中断写入的产物），与 null 同样
// 回退默认；真正损坏的内容明确抛错，由调用方引导走「备份与恢复」。
// 元素级垃圾（null/数字/字符串/嵌套数组混进 events 或 tasks）按通道分三种口径：
// 浏览器副本（localStorage，可能被外部清理工具或手工改动）读取时剔除——好条目照常
// 加载，垃圾随下次保存自然清出；备份导入（readBackupFile）必须拒绝——恢复是整态
// 替换，放行会把坏数据写进磁盘；磁盘文件由服务端 validate 强校验——坏一条即标记
// 损坏，走历史版本恢复。副本通道没有恢复流程，所以选剔除而不是锁死。
const plainObjects = list =>
  list.filter(item => item !== null && typeof item === 'object' && !Array.isArray(item));

export function parseStoredPlanner(raw) {
  const value = JSON.parse(raw || '[]');
  if (Array.isArray(value)) return {raw, events: plainObjects(value), tasks: []};
  if (Array.isArray(value?.events) && Array.isArray(value.tasks))
    return {raw, events: plainObjects(value.events), tasks: value.tasks, countdowns: value.countdowns, prefs: value.prefs};
  throw new Error('Invalid saved planner');
}

// 旧结构修复：早期截图待办没有 kind 字段，补全为待办；更早的「日程草稿标题内嵌日期
// 范围」（如「2026-12-10 9:00-11:00 写周报」且 start 为 null）重新解析出时段，多段
// 标题拆成多条。其余情况原样保留，修复失败也保留原条目，绝不丢数据。
// 混入列表的垃圾条目由 plainObjects 剔除（模糊测试发现的行为收紧）。
export function repairLegacyTasks(tasks) {
  return plainObjects(tasks)
    .map(item => !item.kind && item.source === 'screenshot' && item.start === null && !item.todoId ?
      {...item, kind: 'todo', completed: false} : item)
    .flatMap(item => {
      if (item.kind !== 'schedule' || item.start != null || item.todoId || item.imported ||
          !validDay(item.day) || !/^\s*\d{4}\s*[-–—~～至到]/.test(item.title)) return [item];
      const repaired = organizeText(item.title, item.day);
      if (!repaired.length || repaired.some(part => part.kind !== 'schedule' || part.start == null)) return [item];
      return repaired.map((part, index) => ({...item, ...part, priority: item.priority ?? part.priority,
        fixed: item.fixed ?? part.fixed, id: index ? item.id + '-part-' + index : item.id}));
    });
}

// 完整备份：ICS 只含已确认日程，待办、待确认草稿、倒计时、偏好与调序偏好都会丢。
// 完整备份把整个工作台状态带出为单个 JSON 文件，换机或换浏览器时从文件恢复。
// 文件带格式标记（区别于 AI 整理结果的事项数组）；也接受「数据 / 当前数据.json」的裸
// 状态形状。恢复按旧备份兼容惯例补默认（countdowns 缺读 []、prefs 缺读 null），补齐
// countdowns 键后写入不会被服务端的降级守卫拦截。
export const BACKUP_FORMAT = '时序完整备份';

export function buildBackup(state, exportedAt) {
  return {format: BACKUP_FORMAT, version: 1, exportedAt,
    state: {events: state.events ?? [], tasks: state.tasks ?? [],
      countdowns: state.countdowns ?? [], prefs: state.prefs ?? null}};
}

export function readBackupFile(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw Error('备份文件不是有效的 JSON，请检查文件是否完整。'); }
  const state = value?.format === BACKUP_FORMAT ? value.state : value;
  if (Array.isArray(state))
    throw Error('这是事项列表（AI 整理结果），请改用「AI 整理结果」入口导入。');
  if (!Array.isArray(state?.events) || !Array.isArray(state?.tasks))
    throw Error('备份文件缺少日程或待办数据，无法恢复。');
  // 元素级垃圾（null/数字/字符串/嵌套数组混进 events 或 tasks）必须在这里拒绝：
  // 恢复是整态替换，放行会把坏数据写进磁盘，刷新后界面直接面对它。
  // 只查「每项必须是普通对象」这一层，字段内容仍按缺省读默认，兼容旧备份与手工整理。
  for (const [key, list] of [['events', state.events], ['tasks', state.tasks]]) {
    if (list.some(item => item === null || typeof item !== 'object' || Array.isArray(item)))
      throw Error('备份文件的' + (key === 'events' ? '日程' : '待办') + '列表里有损坏的条目（非对象），无法恢复。');
    // 服务端保存要求每条有字符串 title 与 id，这里放行会在点「恢复」时才以
    // 「数据读取或保存失败」告败——必须在读取时就给出能定位问题的拒绝。
    if (list.some(item => typeof item.title !== 'string' || typeof item.id !== 'string'))
      throw Error('备份文件的' + (key === 'events' ? '日程' : '待办') + '列表里有条目的标题或编号缺失或类型不对，无法恢复。');
  }
  if (state.countdowns !== undefined && state.countdowns !== null && !Array.isArray(state.countdowns))
    throw Error('备份文件的倒计时数据损坏，无法恢复。');
  // 第 60 轮 fuzz：条目级门槛与 transfer 读取层同源——放行垃圾倒计时条目会把
  // 英文 TypeError 带进导入预览与倒计时渲染（服务端 validate 不查条目）。
  if (Array.isArray(state.countdowns) &&
      state.countdowns.some(item => item === null || typeof item !== 'object' || Array.isArray(item)))
    throw Error('备份文件的倒计时列表里有损坏的条目（非对象），无法恢复。');
  if (state.prefs !== undefined && state.prefs !== null && (typeof state.prefs !== 'object' || Array.isArray(state.prefs)))
    throw Error('备份文件的偏好数据损坏，无法恢复。');
  return {events: state.events, tasks: state.tasks,
    countdowns: Array.isArray(state.countdowns) ? state.countdowns : [],
    prefs: state.prefs ?? null};
}
