// 常用时段学习（第 34 轮 · 录入智能二期）：从现有日程现算「这件事通常在几点」，
// 给未写时间的录入一个个性化建议。无新存储、无新字段——证据就是已确认的日程
// 本身（含系列日程的每个实例），备份恢复后天然继续工作（数据驱动）。
//
// 触发口径（先定后写，故意保守）：
// - 只对「录入文字未给时间」的草稿生效（start === null 的 planned 项）；给了
//   时间的照旧走既有解析，绝不触发；
// - 证据 = 近 8 周（含今天）同名或同前缀事项的时段分布：总出现 ≥3 次，且众数
//   开始时刻占比 ≥60%，才给建议——低于阈值的历史不足以代表习惯，不给建议比
//   给错建议安全；
// - 建议永远「可见可改」：以「通常在 HH:MM」chip + 证据说明出现在待确认卡片上，
//   采用也只是改写候补建议（proposedStart），确认门、冲突门、候补链路照常；
//   通常时段被占用或会跨天时不采用，保留 findSlot 的候补并在 chip 上注明。
//
// 时段口径：按**开始时刻**归桶求众数（「通常在几点」），桶内最常出现的结束时刻
// 作为说明性信息返回。不按（开始,结束）精确对归桶——同一习惯的时长天然抖动
// （晨跑有时 40 分钟有时一小时），精确对会把习惯拆进多个桶自我稀释；采纳建议
// 落成的新日程（通常开始 + 本次时长）也只会加固开始时刻的桶。全天事件与无效
// 形状不构成时段证据。
import {addDays, timeConflict, validDay} from './engine.mjs?v=59070b1c0319';

export const USUAL_SLOT_WINDOW_WEEKS = 8;
export const USUAL_SLOT_MIN_OCCURRENCES = 3;
export const USUAL_SLOT_MIN_SHARE = 0.6;

const normalizeTitle = value => String(value ?? '').replace(/\s+/g, '');

// 同名/同前缀归并：去空白后相等，或一方是另一方的前缀（较短一方 ≥2 字）。
// 「晨跑」匹配「晨跑」「晨跑拉伸」；单字前缀（「会」→「会议」）太宽，不匹配。
export function titleMatches(draftTitle, eventTitle) {
  const a = normalizeTitle(draftTitle);
  const b = normalizeTitle(eventTitle);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 2 || b.length < 2) return false;
  return b.startsWith(a) || a.startsWith(b);
}

const timedSlot = event => Number.isInteger(event?.start) && Number.isInteger(event?.end) &&
  event.start < event.end && !(event.start === 0 && event.end === 1440);

// 近 8 周（含今天）窗口内同名/同前缀事项的众数开始时刻。
// 证据不足返回 null；足够时返回 {start, end, count, share, total}（end 为该开始
// 时刻下最常出现的结束，仅作说明；应用时用草稿自身时长）。
export function usualSlot(title, events, {today, weeks = USUAL_SLOT_WINDOW_WEEKS} = {}) {
  if (!normalizeTitle(title) || !Array.isArray(events) || !validDay(today)) return null;
  const from = addDays(today, -7 * weeks);
  const starts = new Map();
  let total = 0;
  for (const event of events) {
    if (!event || !titleMatches(title, event.title)) continue;
    if (!validDay(event.day) || event.day < from || event.day > today) continue;
    if (!timedSlot(event)) continue;
    const bucket = starts.get(event.start) ?? {count: 0, ends: new Map()};
    bucket.count++;
    bucket.ends.set(event.end, (bucket.ends.get(event.end) ?? 0) + 1);
    starts.set(event.start, bucket);
    total++;
  }
  if (total < USUAL_SLOT_MIN_OCCURRENCES) return null;
  let bestStart = null;
  let bestCount = 0;
  for (const [start, bucket] of starts) {
    if (bucket.count > bestCount) { bestCount = bucket.count; bestStart = start; }
  }
  if (bestCount / total < USUAL_SLOT_MIN_SHARE) return null;
  let bestEnd = null;
  let bestEndCount = -1;
  for (const [end, count] of starts.get(bestStart).ends) {
    if (count > bestEndCount) { bestEndCount = count; bestEnd = end; }
  }
  return {start: bestStart, end: bestEnd, count: bestCount, share: bestCount / total, total};
}

// 应用决策：证据命中后，把候补建议改写为「通常开始时刻 + 草稿时长」。
// 返回 {applied, start, end}：通常时段与既有日程冲突、或会跨天（end > 1440）时
// applied 为 false 且不改写（保留 findSlot 候补，走既有冲突/候补链路）。
export function applyUsualSlot(usual, draft, events) {
  if (!usual || !draft || draft.start !== null || !validDay(draft.day)) return {applied: false, start: null, end: null};
  const duration = draft.duration ?? (draft.proposedEnd !== null && draft.proposedStart !== null ?
    draft.proposedEnd - draft.proposedStart : null);
  if (!Number.isInteger(duration) || duration <= 0) return {applied: false, start: null, end: null};
  const end = usual.start + duration;
  if (end > 1440) return {applied: false, start: null, end: null};
  const slot = {day: draft.day, start: usual.start, end};
  // 第 38 轮 fuzz：证据列表可能混入空值（usualSlot 自身有 !event 守卫，这里对齐——
  // null 事件不构成占用，而不是让 timeConflict 读空崩掉）。
  const busy = Array.isArray(events) && events.some(event => event && timeConflict(slot, event));
  if (busy) return {applied: false, start: null, end: null};
  return {applied: true, start: usual.start, end};
}
