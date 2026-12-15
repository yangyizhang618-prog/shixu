// 外部 AI 结果的接收端。与 app.mjs 的 buildPrompt（生成端）保持字段、格式与边界对称：
// 调整任何一端时同步核对另一端，并补 tests/ai-contract.test.mjs / tests/ai-realworld.test.mjs 的用例。
// 纯函数，不碰 DOM 与存储。
import {minutes, validDay} from './engine.mjs?v=59070b1c0319';

// deadline 的 time 允许 24:00（当天最后一刻）；非法输入返回 undefined，由调用方决定报错。
export function readDeadline(day, time) {
  if (!day && !time) return null;
  if (!validDay(day) || (time && !/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/.test(time))) return undefined;
  return {day, minute: time ? minutes(time) : null};
}

// 真实 AI 常把数字与布尔写成字符串（"2"、"90"、"true"）或把 null 写成 "null"：
// 语义无歧义时容忍并转换，转不出来或越界仍按非法拒绝。
const loose = value => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null') return null;
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : value;
};

// deadline 的空壳形态（null、""、"null"、字段全空的对象）语义上都是「没有截止」，视为无截止而非报错；
// 纯日期字符串（AI 把整个对象简化写成 "2026-12-25"）提取为仅日期截止；其余乱串仍拒绝。
function readDeadlineInput(value) {
  if (value == null) return null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text || text === 'null') return null;
    return validDay(text) ? {day: text, minute: null} : undefined;
  }
  if (typeof value !== 'object' || Array.isArray(value)) return undefined;
  return readDeadline(loose(value.date), loose(value.time));
}

export function parseAI(raw) {
  const fenced = raw.match(/```(?:json)?\s*(\[[\s\S]*?\])\s*```/i);
  let list;
  try { list = JSON.parse(fenced ? fenced[1] : raw.trim()); }
  catch (error) {
    const at = /position (\d+)/.exec(error.message);
    throw Error('请粘贴完整的 JSON 数组，检查括号、引号和逗号。' +
      (at ? '出错位置在 JSON 内容的第 ' + (Number(at[1]) + 1) + ' 个字符附近。' : ''));
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > 30) throw Error('每批需要 1 至 30 项，请用方括号包住整批事项。');
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const items = list.map((item, index) => {
    // 标题压成单行：AI 输出里的换行与回车不应把事项名劈成多行。
    const title = typeof item?.title === 'string' ? item.title.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    const fail = message => { throw Error('第 ' + (index + 1) + ' 项' + (title ? '「' + title + '」' : '') + '：' + message); };
    if (!title) fail('请填写 title（事项名称）。');
    if (item.kind != null && !['todo', 'schedule'].includes(item.kind)) fail('kind 请填 todo（待办）或 schedule（日程）。');
    const priority = loose(item.priority);
    const fixed = loose(item.fixed);
    const deadlineInput = readDeadlineInput(item.deadline);
    // 无 kind 时按内容推断：有 start，或带 date 且没有截止，都按日程处理，避免把日期静默丢掉。
    const kind = item.kind ?? (item.start != null || (item.date != null && deadlineInput == null) ? 'schedule' : 'todo');
    // priority 与 fixed 缺省时有明确默认（2 / false）；给了但非法则拒绝，待办与日程口径一致。
    if (priority != null && ![1, 2, 3].includes(priority)) fail('priority 需要填写数字 1、2 或 3。');
    if (fixed != null && typeof fixed !== 'boolean') fail('fixed 需要填写 true 或 false。');
    if (kind === 'todo') {
      if (deadlineInput === undefined) fail('请核对 deadline 的日期和时间，如 2026-12-25 和 18:00。无截止要求时填 null。');
      const estimated = loose(item.estimated) ?? null;
      if (estimated !== null && (!Number.isInteger(estimated) || estimated < 5 || estimated > 720)) {
        fail('estimated（预计耗时）需要留空或填 5–720 的整数分钟数。');
      }
      return {id: crypto.randomUUID(), kind: 'todo', title, start: null, end: null, deadline: deadlineInput, duration: estimated,
        priority: priority ?? 2,
        notes: typeof item.notes === 'string' ? item.notes.trim().slice(0, 2400) : ''};
    }
    if (!validDay(item.date)) fail('date 需要有效日期，格式为 YYYY-MM-DD。');
    if (item.start !== null && !time.test(item.start)) fail('start 需要填写 HH:MM 或 null。');
    if (item.end !== null && !time.test(item.end) && item.end !== '24:00') fail('end 需要填写 HH:MM、24:00 或 null。');
    if (item.start === null && item.end !== null) fail('开始时间待定时，start 和 end 都填 null。');
    // duration 在 end 为 null 时必填（用于推算结束）；start 与 end 齐全时可省略，以起止为准。
    const duration = loose(item.duration);
    if (duration != null && (!Number.isInteger(duration) || duration < 1 || duration > 1440)) {
      fail('duration 需要 1 至 1440 之间的整数分钟数。');
    }
    if (item.end === null && duration == null) fail('end 为 null 时需要填写 duration（1 至 1440 的整数分钟数）。');
    const start = item.start === null ? null : minutes(item.start);
    const end = start === null ? null : item.end === null ? start + duration : minutes(item.end);
    if (end !== null && (end <= start || end > 1440)) fail('结束时间需要晚于开始时间。跨午夜的时段请按两个日期拆开填写。');
    return {id: crypto.randomUUID(), kind: 'schedule', requiresTime: true, title, day: item.date, start, end,
      duration: start === null ? duration : end - start, priority: priority ?? 2, fixed: fixed ?? false, issue: false,
      reason: typeof item.reason === 'string' && item.reason.trim() ? item.reason.trim().slice(0, 280) : '采用 AI 建议的优先级'};
  });
  // AI 重复输出完全相同的项时只保留一条（无信息损失）；名称相同但时间或截止不同的仍是独立事项。
  const seen = new Set();
  return items.filter(item => {
    const key = JSON.stringify([item.kind, item.title, item.day ?? null, item.start, item.end,
      item.deadline?.day ?? null, item.deadline?.minute ?? null, item.priority, item.duration ?? null]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
