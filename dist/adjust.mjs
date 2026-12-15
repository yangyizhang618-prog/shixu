// 一句话调整：把「把高数课推迟到明天15:00」这类自然语言解析成对现有事项的修改意图。
// 这里只做纯解析，是否找到目标、是否冲突、如何保存由界面层决定。

import {findTimeRange, locateDay, parseTasks, readNumber} from './engine.mjs?v=59070b1c0319';

const clean = value => String(value ?? '').trim()
  .replace(/^[「『“"]|[」』”"]$/g, '')
  .replace(/^(?:一下|这个|那个)\s*/, '')
  .replace(/\s*(?:这件事|这个事项|的安排)$/, '')
  .trim();

function readShift(text) {
  const match = text.match(/(推迟|延后|往后推|顺延|晚一点|提前|往前挪|早一点)\s*(半|\d+(?:\.\d+)?|[一二两三四五六七八九十]+)?\s*(?:个)?\s*(小时|钟头|分钟|天)/);
  if (!match) return null;
  const word = match[2] ?? '1';
  const amount = word === '半' ? 0.5 : readNumber(word);
  if (!(amount > 0)) return null;
  const sign = /提前|往前挪|早一点/.test(match[1]) ? -1 : 1;
  if (match[3] === '天') return Number.isInteger(amount) ? {deltaDays: sign * amount} : null;
  return {deltaMinutes: sign * Math.round(amount * (match[3] === '分钟' ? 1 : 60))};
}

export function parseAdjustment(input, base) {
  const raw = String(input ?? '').trim().replace(/[。！!]+$/, '');
  if (!raw) return null;

  let match = raw.match(/^(?:把|将|给)?\s*(?:完成|做完|搞定)\s*(.+)$/);
  if (match) return {type: 'done', title: clean(match[1])};
  match = raw.match(/^(?:把|将|给)?\s*(.+?)\s*(?:标记为|设为)\s*(?:完成|做完|搞定)$/);
  if (match) return {type: 'done', title: clean(match[1])};

  match = raw.match(/^(?:把|将|给)?\s*(.+?)\s*(?:改到|调到|挪到|移到|安排到|放到|推迟到|延到|顺延到|改期到)\s*(.+)$/);
  if (match) {
    const title = clean(match[1]);
    const rest = match[2].trim();
    const parsed = parseTasks(rest, base)[0];
    const date = locateDay(rest, base)?.day ?? null;
    if (!title || parsed?.issue || (!date && parsed?.start == null)) return null;
    return {
      type: 'move', title,
      day: date,
      start: parsed?.start ?? null,
      end: parsed?.end ?? null,
      explicitEnd: findTimeRange(rest)?.hasEnd ?? false,
      ...readShift(rest)
    };
  }

  match = raw.match(/^(?:把|将|给)?\s*(.+?)\s*(推迟|延后|往后推|顺延|提前|往前挪)\s*(.+)$/);
  if (match) {
    const title = clean(match[1]);
    const rest = match[2] + match[3];
    const shift = readShift(rest);
    if (!title || !shift) return null;
    return {type: 'move', title, day: null, start: null, end: null, explicitEnd: false, ...shift};
  }

  const shift = readShift(raw);
  if (shift) return {type: 'move', title: '', day: null, start: null, end: null, explicitEnd: false, ...shift};
  return null;
}
