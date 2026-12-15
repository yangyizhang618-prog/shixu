// 自然语言空闲查询：把「明天下午有空吗」「后天能安排两小时吗」转换成可选时段。
// 「明天有几小时休息」「明天休息多久」这类问总量而不是找位置的句子走 rest 模式，
// 由 freeBlocks/restSummary 回答总空档与最长连续空档，避免硬套一个默认时长。
// 纯函数，不改数据；结果由界面展示，用户仍可自行确认是否采用。

import {clock, findTimeRange, locateDay, normalizeCompactTimes, readDuration} from './engine.mjs?v=59070b1c0319';

const queryPattern = /(?:有空|空档|空闲|什么时候方便|什么时候能安排|什么时候有空|几点有空|能安排|排得下)/;
const restPattern = /(?:休息|空闲|空档)/;
// 问数量/总时长；「能休息两小时吗」不是问总量，而是找一段两小时的空档，仍走 slots 模式。
const amountPattern = /(?:几|多少|多久|多长时间|多长)/;
// 以「把/将/完成/标记」开头的是改写指令，不能因为提到「休息」就被查询抢先吞掉。
const instructionPattern = /^(?:把|将|完成|标记)|(?:^|[，,。；;])\s*(?:完成|标记)/;
const periodPattern = /(今晚|明晚|今早|明早|晚上|下午|上午|中午)/;

export function parseAvailability(input, base, prefs) {
  const text = normalizeCompactTimes(String(input ?? '').normalize('NFKC').trim());
  const explicitDuration = readDuration(text, null);
  const asksRest = restPattern.test(text) && !instructionPattern.test(text) &&
    (amountPattern.test(text) || explicitDuration === null);
  // 「能休息两小时吗」是找一段空档：带明确时长，但同样以「休息」表达诉求。
  const asksSlotRest = restPattern.test(text) && !instructionPattern.test(text) && explicitDuration !== null;
  if (!queryPattern.test(text) && !asksRest && !asksSlotRest) return null;
  const date = locateDay(text, base);
  if (date && !date.day) return {error: '请核对查询日期。'};
  const day = date?.day ?? base;
  const period = text.match(periodPattern)?.[1] ?? null;
  let start = prefs.workStart;
  let end = prefs.workEnd;
  if (period === '上午') end = Math.min(end, 12 * 60);
  if (period === '今早' || period === '明早') end = Math.min(end, 12 * 60);
  if (period === '下午') { start = Math.max(start, 12 * 60); end = Math.min(end, 18 * 60); }
  if (['晚上', '今晚', '明晚'].includes(period)) {
    start = Math.max(start, 18 * 60);
    // 若用户工作时段默认到 19:00，询问「晚上有空吗」至少保留到 22:00 的晚间窗口，避免因 18:00–19:00 仅 1 小时而直接无解。
    end = Math.max(end, 22 * 60);
  }
  if (period === '中午') { start = Math.max(start, 11 * 60); end = Math.min(end, 14 * 60); }
  const dateToken = date ? text.slice(date.index, date.index + date.length) : '';
  const clockText = date && !/^(?:今|明)(?:早|晚|晨)$/.test(dateToken)
    ? text.slice(0, date.index) + ' ' + text.slice(date.index + date.length) : text;
  const time = findTimeRange(clockText);
  if (time) {
    if (time.start === null || (time.hasEnd && (time.end === null || time.end <= time.start))) {
      return {error: '请核对查询时段，结束时间须晚于开始时间。'};
    }
    if (time.hasEnd) {
      start = time.start;
      end = time.end;
    } else if (/^(?:之前|以前|前)/.test(clockText.slice(time.index + time.length).trimStart())) {
      end = Math.min(end, time.start);
    } else {
      start = Math.max(start, time.start);
    }
  }
  const duration = explicitDuration ?? prefs.defaultDuration;
  if (duration < 1 || duration > 1440) return {error: '请用 1 至 1440 分钟内的时长查询。'};
  return {day, start, end, duration, gap: prefs.breakGap, period, mode: asksRest ? 'rest' : 'slots'};
}

// 工作时段内未被日程占用的连续空档。与 findFreeSlots 不同：这里回答「有多少时间可休息」，
// 因此不预留 breakGap，也不套固定时长；今天同样从当前分钟之后开始算。
export function freeBlocks(events, query, now) {
  if (query.error || query.day < now.day) return [];
  const busy = events
    .filter(event => event.day === query.day &&
      Number.isInteger(event.start) && Number.isInteger(event.end) &&
      !(event.start === 0 && event.end === 1440))
    .map(event => ({start: Math.max(event.start, query.start), end: Math.min(event.end, query.end)}))
    .filter(event => event.end > event.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const earliest = query.day === now.day
    ? Math.max(query.start, Math.ceil(now.minute / 15) * 15)
    : query.start;
  const blocks = [];
  let cursor = earliest;
  for (const event of busy) {
    if (event.start > cursor) blocks.push({day: query.day, start: cursor, end: event.start});
    cursor = Math.max(cursor, event.end);
    if (cursor >= query.end) break;
  }
  if (cursor < query.end) blocks.push({day: query.day, start: cursor, end: query.end});
  return blocks.filter(block => block.end > block.start);
}

// 总空档与最长连续空档，供「明天有几小时休息」这类问句直接作答。
export function restSummary(blocks) {
  let total = 0;
  let longest = null;
  for (const block of blocks) {
    const span = block.end - block.start;
    total += span;
    if (!longest || span > longest.end - longest.start) longest = block;
  }
  return {total, longest, count: blocks.length};
}

// 按现有日程与最小间隙挑最早的几个连续空档；今天不返回已经过去的时段，且忽略全天占位事件。
export function findFreeSlots(events, query, now, limit = 3) {
  if (query.error || query.day < now.day) return [];
  const busy = events.filter(event => event.day === query.day &&
    Number.isInteger(event.start) && Number.isInteger(event.end) &&
    !(event.start === 0 && event.end === 1440));
  const earliest = query.day === now.day
    ? Math.max(query.start, Math.ceil(now.minute / 15) * 15)
    : query.start;
  const slots = [];
  for (let start = earliest; start + query.duration <= query.end; start += 15) {
    const candidate = {day: query.day, start, end: start + query.duration};
    if (busy.some(event => event.end + query.gap > start && candidate.end + query.gap > event.start)) continue;
    slots.push({...candidate, label: clock(start) + '–' + clock(candidate.end)});
    if (slots.length >= limit) break;
  }
  return slots.slice(0, limit);
}
