import {ICS_RECURRENCE_DAYS, icsOccurrenceOffset, parseIcsDate, recurrenceOffsets, supportsRecurrenceTime} from './ics-recurrence.mjs?v=a96050cf1f82';

export {ICS_RECURRENCE_DAYS};

export const clock = minutes => [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
export const minutes = value => value.split(':').reduce((h, m) => +h * 60 + +m);
export const dateKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
export const dayDate = day => new Date(day + 'T12:00:00');
export function addDays(day, amount) {
  const date = dayDate(day);
  date.setDate(date.getDate() + amount);
  return dateKey(date);
}
export function validDay(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && dateKey(dayDate(day)) === day;
}
export const overlap = (a, b) => a.day === b.day && a.start < b.end && b.start < a.end;
const numerals = '零一二三四五六七八九';
export function readNumber(value) {
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if (value === '两') return 2;
  if (!value.includes('十')) return numerals.indexOf(value);
  const [tens, ones] = value.split('十');
  return (tens ? numerals.indexOf(tens) : 1) * 10 + (ones ? numerals.indexOf(ones) : 0);
}
const digits = '[0-9零一二三四五六七八九十两]';
const timePattern = '(?:(凌晨|今早|明早|今晨|明晨|上午|早上|中午|下午|傍晚|今晚|明晚|晚上)\\s*)?(' + digits + '{1,3})\\s*(?:[:：]([0-9]{2})|(?:点|时)\\s*(?:(半)|(' + digits + '{1,3})分?)?)';
const timeRange = new RegExp(timePattern + '(?:\\s*(?:到|至|[-–—~～])\\s*' + timePattern + ')?');
function readTime(period, hour, minute, half, chineseMinute, allowMidnightEnd = false) {
  const h = readNumber(hour);
  const m = half ? 30 : Number(minute ?? (chineseMinute ? readNumber(chineseMinute) : 0));
  if (allowMidnightEnd && !period && h === 24 && m === 0) return 1440;
  // 口语里「三点」通常指下午；有明确时段词时以时段词为准。
  const pm = ['下午', '傍晚', '晚上', '今晚', '明晚'].includes(period) && h < 12 ||
    period === '中午' && h < 6 || !period && minute === undefined && !/^0\d/.test(hour) && h >= 1 && h <= 7;
  return h < 0 || h > 23 || m < 0 || m > 59 ? null : ((period === '凌晨' && h === 12 ? 0 : h) + (pm ? 12 : 0)) * 60 + m;
}
// 英文 am/pm 先转成 24 小时制，避免「2:00pm」读成凌晨、标题里残留「pm」。
export function normalizeAmPm(input) {
  return String(input).replace(/(?<![\d.])(1[0-2]|[1-9])(?:[:.]([0-5]\d))?\s*([ap])\s*\.?\s*m\s*\.?(?![a-z])/gi,
    (token, hour, minute, meridiem) => {
      let h = +hour % 12;
      if (meridiem.toLowerCase() === 'p') h += 12;
      return String(h).padStart(2, '0') + ':' + (minute ?? '00');
    });
}
// Expand compact clock notation before classifying a clause as a schedule or deadline.
export function normalizeCompactTimes(input) {
  // 聊天输入的高频同音错字先纠一轮：时段词写错会让整条解析偏掉（「下无5点」=下午5点）。
  // 只纠日期/钟点语境里的错字，「咱俩」这类用法不受影响。
  const typed = String(input).replace(/下[无牛]/g, '下午').replace(/俩(?=[点时半])/g, '两').replace(/俩个/g, '两个');
  return normalizeAmPm(typed).replace(/(?<![\da-zA-Z])([01]\d|2[0-3])([0-5]\d)(?![\da-zA-Z])/g,
    (token, hour, minute, index, text) => {
      const before = text.slice(0, index).trimEnd();
      const after = text.slice(index + token.length).trimStart();
      if (/^(?:年|元|块|字|页|人|个|件|米|号|室|万|[-/.]\d{1,2}(?!\d))/.test(after) ||
          /(?:预算|编号|房间|金额|订单|学号|价格|售价|工资|￥|¥)[:：]?$/.test(before)) return token;
      const timeContext = /(?:^|[，,；;。\n]|今天|明天|后天|周[一二三四五六日天]|上午|下午|晚上|截止|截至|时间|到|至|[-–—~～])$/.test(before)
        || /^(?:前|截止|到|至|[-–—~～]|开会|上课|集合|出发|开始|结束)/.test(after)
        || /\s$/.test(text.slice(0, index));
      return timeContext ? hour + ':' + minute : token;
    });
}
// 「7点晨跑」「5:30下班」这类没有时段词的说法，用事项里的晨晚线索纠正上午/下午。
const morningCue = /晨(?:跑|练|读|会|检|读)?|早[读会餐饭课自习操]|起床|早起/;
const eveningCue = /晚饭|晚餐|晚自习|晚点名|晚会|晚宴|开饭|夜[跑班宵宵]|宵夜|下班|收工/;
export function findTimeRange(text) {
  const normalized = normalizeCompactTimes(text);
  const match = normalized.match(timeRange);
  if (!match) return null;
  let start = readTime(...match.slice(1, 6));
  const hasEnd = match[7] !== undefined;
  const endPeriod = match[6] || (Number(match[7]) === 24 ? undefined : match[1]);
  let end = hasEnd ? readTime(endPeriod, ...match.slice(7, 11), true) : null;
  if (end === 0 && start > 0) end = 1440;
  // 两个钟点都没有时段词时，按晨晚语境把 4–8 点这一段挪到合理的半天。
  if (!match[1] && !match[6] && start !== null) {
    const cue = morningCue.test(text) ? 'am' : eveningCue.test(text) ? 'pm' : null;
    if (cue) {
      const shift = minute => {
        if (!Number.isInteger(minute) || minute === 1440) return minute;
        const base = minute >= 720 ? minute - 720 : minute;
        if (base < 240 || base >= 480) return minute;
        return cue === 'am' ? base : base + 720;
      };
      start = shift(start);
      if (end !== null) end = shift(end);
    }
  }
  return {start, end, hasEnd, index: match.index, length: match[0].length};
}

export function findTimeReference(text) {
  return findTimeRange(text)?.start ?? null;
}
const absoluteDay = /(?<!\d)(?<!\d:)(?:(\d{4})\s*[-/.年]\s*)?(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?:\s*[日号]|(?![\d:章节]))/;
// 「下周3」「礼拜4」这类数字星期与中文数词同规则；「每周3次」是频次不是星期，
// 用 (?<!每) 挡住；数字后跟量词（本周3个任务）也按无日期处理。
const relativeDay = /大后天|后天|明晚|明晨|明早|明天|今晚|今晨|今早|今天|月底|月末|下周末|这周末|本周末|周末|(?:(?:下|本|这)个?)?(?<!每)(?:周|星期|礼拜)[一二三四五六日天0-7](?![个件条次])|(?:(?:本|这)个?)(?:周|星期|礼拜)(?![一二三四五六日天末\d])|(?:本|这)月(?![\d日号初])|\btomorrow\b/i;
const englishDay = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/i;
const englishWeekday = /\b(?:(?:next|this|coming)\s+)?(?:monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)\b/i;
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const weekdayNames = {mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7};

// Use the same date grammar at clause boundaries and when resolving calendar days.
export const dateTokens = [absoluteDay, relativeDay, englishDay, englishWeekday].map(pattern => pattern.source).join('|');
const trailingDate = new RegExp('(?:' + dateTokens + ')\\s*$', 'i');

// Keep a start/end pair together while separating adjacent appointments.
export function splitAppointments(line) {
  // Mask dates without shifting offsets: the 一 in 周一三点 belongs to the date.
  const clocksOnly = line.replace(new RegExp(dateTokens, 'gi'), token => ' '.repeat(token.length));
  const matches = Array.from(clocksOnly.matchAll(new RegExp(timeRange.source, 'g')));
  const parts = [];
  let start = 0;
  for (let i = 1; i < matches.length; i++) {
    const previous = matches[i - 1];
    const between = line.slice(previous.index + previous[0].length, matches[i].index);
    const datePrefix = between.match(trailingDate);
    const title = datePrefix ? between.slice(0, datePrefix.index) : between;
    if (!/[\p{L}]/u.test(title)) continue;
    // 「牙医然后五点半接娃」：口语连词收尾说明后面还有一条，在连词处切开。
    const connective = /(?:然后|接着|随后|紧接着|而后)\s*$/.exec(between);
    // 「上午十点体检下午两点取报告」：第二个钟点自带时段词，也是新一条的开始。
    const periodLed = Boolean(matches[i][1]) && /[\p{L}]/u.test(title);
    // 「明天9点晨跑11点图书馆」：两个裸钟点中间夹着完整事名，也是无标点连报两条；
    // 「9点上课上到11点」这种以「到」收尾的引导不算，那还是同一个时段。
    const columnLed = (between.match(/\p{Script=Han}/gu) ?? []).length >= 2 && !/(?:到|至|[-–—~～])\s*$/.test(between);
    if (!connective && !periodLed && !datePrefix && !/\s$/.test(between) && !columnLed && matches[i][7] === undefined) continue;
    const boundary = matches[i].index - (connective ? connective[0].length : datePrefix?.[0].length ?? 0);
    parts.push(line.slice(start, boundary));
    start = boundary;
  }
  parts.push(line.slice(start));
  return parts;
}

// 「下周一到周三每天下午两点开会」：连续几天的同样安排按天展开成独立日程，而不是一条无限重复。
// 两端的日期写法可以不对称（「下周一到周三」的「周三」落在前面时按第一端的那周理解）。
const dayRangePattern = new RegExp('(' + dateTokens + ')\\s*(?:到|至|——|—|–|~|～)\\s*(' + dateTokens + ')', 'i');
const humanDay = iso => Number(iso.slice(5, 7)) + '月' + Number(iso.slice(8, 10)) + '日';
function expandDayRange(piece, base) {
  const match = piece.match(dayRangePattern);
  if (!match) return [piece];
  const [firstToken, secondToken] = match[0].split(/\s*(?:到|至|——|—|–|~|～)\s*/);
  const first = locateDay(firstToken, base);
  const second = locateDay(secondToken, base);
  if (!first?.day || !second?.day) return [piece];
  const last = second.day < first.day ? addDays(second.day, 7) : second.day;
  const gap = Math.round((dayDate(last) - dayDate(first.day)) / 86400000);
  if (gap < 1 || gap > 6) return [piece];
  const head = piece.slice(0, match.index);
  const tail = piece.slice(match.index + match[0].length).replace(/^\s*(?:每天|每晚)\s*/, '');
  // 展开后每一条都得有事项内容，纯日期范围（如「周一到周三」）保持原样。
  if (!/[\p{L}]/u.test(tail)) return [piece];
  return Array.from({length: gap + 1}, (_, index) =>
    (head + ' ' + humanDay(addDays(first.day, index)) + ' ' + tail).replace(/\s+/g, ' ').trim());
}

// 「by Friday」「due Monday」这类英文星期按中文「周五」同样的规则取未来最近的一天。
function englishWeekdayDay(text, base) {
  const word = text.toLowerCase().match(/(?:monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)/)[0];
  const target = weekdayNames[word.slice(0, 3)];
  const current = (dayDate(base).getDay() + 6) % 7 + 1;
  let delta = target - current;
  if (/\b(?:next|coming)\s/i.test(text)) delta = delta <= 0 ? delta + 7 : delta;
  else if (delta < 0) delta += 7;
  return addDays(base, delta);
}

// 「1月10日交终稿」在 12 月说出口指的是明年：没写年份的日期落在久远的过去时进位一年。
const rollFarPast = (iso, base) => {
  if (iso >= base) return iso;
  return iso < addDays(base, -45) ? Number(base.slice(0, 4)) + 1 + iso.slice(4) : iso;
};

export function locateDay(text, base) {
  const absolute = text.match(absoluteDay);
  const english = text.match(englishDay);
  const weekday = text.match(englishWeekday);
  const relative = text.match(relativeDay);
  const match = [absolute, english, weekday, relative].filter(Boolean).sort((a, b) => a.index - b.index)[0];
  if (!match) return null;
  if (match === relative) return {index: match.index, length: match[0].length, day: readDay(match[0], base)};
  if (match === weekday) return {index: match.index, length: match[0].length, day: englishWeekdayDay(match[0], base)};
  const [, year, month, day] = match === absolute ? match : [null, match[3], months.indexOf(match[1].slice(0, 3).toLowerCase()) + 1, match[2]];
  const iso = [year || base.slice(0, 4), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
  return {index: match.index, length: match[0].length, day: validDay(iso) ? (year ? iso : rollFarPast(iso, base)) : null};
}

export function readDay(value, base) {
  if (/^\d{4}/.test(value)) return validDay(value) ? value : null;
  if (/月底|月末/.test(value)) {
    const date = dayDate(base);
    return dateKey(new Date(date.getFullYear(), date.getMonth() + 1, 0, 12));
  }
  // 「本月内」这类周/月粒度的说法按该周期最后一天算。
  if (/^[本这]月$/.test(value)) {
    const date = dayDate(base);
    return dateKey(new Date(date.getFullYear(), date.getMonth() + 1, 0, 12));
  }
  if (value.includes('月')) {
    const numbers = value.match(/\d+/g);
    if (!numbers || numbers.length < 2) return null;
    const [month, day] = numbers;
    const candidate = base.slice(0, 4) + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0');
    return validDay(candidate) ? rollFarPast(candidate, base) : null;
  }
  if (['今天', '今早', '今晨', '今晚'].includes(value)) return base;
  if (['明天', '明早', '明晨', '明晚'].includes(value)) return addDays(base, 1);
  if (['后天', '大后天'].includes(value)) return addDays(base, value === '后天' ? 2 : 3);
  if (value === '每天') return base;
  if (/^tomorrow$/i.test(value)) return addDays(base, 1);
  if (/^[本这](?:个)?(?:周|星期|礼拜)$/.test(value)) {
    const current = (dayDate(base).getDay() + 6) % 7;
    return addDays(base, (6 - current + 7) % 7);
  }
  if (/周末/.test(value)) {
    const current = (dayDate(base).getDay() + 6) % 7;
    return addDays(base, value.startsWith('下') ? 12 - current : Math.max(0, 5 - current));
  }
  if (/^每月\d+/.test(value)) {
    const candidate = base.slice(0, 8) + String(value.match(/\d+/)[0]).padStart(2, '0');
    return validDay(candidate) ? candidate : null;
  }
  // 「下周3」「礼拜4」：数字星期换算成中文数词再取未来最近的一天。
  const last = value.at(-1);
  const weekdayChar = /\d/.test(last) ? (last === '0' ? '日' : '一二三四五六日'[+last - 1]) : last.replace('天', '日');
  const target = '一二三四五六日'.indexOf(weekdayChar);
  if (target < 0) return null;
  const current = (dayDate(base).getDay() + 6) % 7;
  let delta = target - current;
  if (value.startsWith('下') || (!/^[本这]/.test(value) && delta < 0)) delta += 7;
  return addDays(base, delta);
}const recurringPattern = /每个?工作日|每天|每月(?:\d{1,2}[日号]?|[一二三四五六七八九十两]+[日号])|(?:每个?)(?:周|星期)?[一二三四五六日天]|每隔?[0-9零一二三四五六七八九十两]+天/;
// 重复规则在确认时展开为独立日程；规则本身随草稿保存，不引入新的数据实体。
export function parseRecurrence(token, base) {
  if (/每天/.test(token)) return {label: '每天', freq: 'daily', firstDay: base};
  // 「每两天跑步一次」「每隔一天复查」：按天数间隔重复。
  const gap = token.match(/每隔?([0-9零一二三四五六七八九十两]+)天/);
  if (gap) {
    let step = readNumber(gap[1]);
    if (/^每隔/.test(token)) step += 1;
    return step >= 2 && step <= 30 ? {label: '每 ' + step + ' 天', freq: 'daily', interval: step, firstDay: base} : null;
  }
  if (/工作日/.test(token)) {
    const current = dayDate(base).getDay();
    for (let step = 1; step <= 7; step++) {
      const candidate = addDays(base, step);
      const weekday = dayDate(candidate).getDay();
      if (weekday >= 1 && weekday <= 5) {
        return {label: '每个工作日', freq: 'weekly', byDay: [1, 2, 3, 4, 5], firstDay: candidate};
      }
    }
    return null;
  }
  if (/每月/.test(token)) {
    const digit = token.match(/\d+/)?.[0];
    const chinese = token.match(/[零一二三四五六七八九十两]+/)?.[0];
    const dayNum = digit ? +digit : chinese ? readNumber(chinese) : 0;
    if (!dayNum || dayNum < 1 || dayNum > 31) return null;
    const date = dayDate(base);
    const candidate = dateKey(new Date(date.getFullYear(), date.getMonth(), Math.min(dayNum, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()), 12));
    return {label: '每月 ' + dayNum + ' 日', freq: 'monthly', byMonthDay: dayNum,
      firstDay: candidate < base ? dateKey(new Date(date.getFullYear(), date.getMonth() + 1, Math.min(dayNum, new Date(date.getFullYear(), date.getMonth() + 2, 0).getDate()), 12)) : candidate};
  }
  const weekday = '一二三四五六日'.indexOf(token.at(-1).replace('天', '日'));
  if (weekday < 0) return null;
  const target = weekday + 1;
  const current = (dayDate(base).getDay() + 6) % 7 + 1;
  const delta = (target - current + 7) % 7 || 7;
  return {label: '每周' + '一二三四五六日'[weekday], freq: 'weekly', byDay: target, firstDay: addDays(base, delta)};
}

// 第 63 轮起导出给 ics-export（系列对齐步进的唯一同源口径）。
export function nextOccurrence(rule, day) {
  if (rule.freq === 'daily') return addDays(day, rule.interval ?? 1);
  if (rule.freq === 'monthly') {
    const date = dayDate(day);
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const last = new Date(year, month + 1, 0).getDate();
    return dateKey(new Date(year, month, Math.min(rule.byMonthDay, last), 12));
  }
  // 单双周系列（课程表识别，第 33 轮）：weekly + interval 2 = 每两周同一天。
  // 既有每周规则从不设置 interval，走到这里保持原行为。
  if (rule.freq === 'weekly' && rule.interval > 1) return addDays(day, 7 * rule.interval);
  if (Array.isArray(rule.byDay)) {
    for (let step = 1; step <= 7; step++) {
      const candidate = addDays(day, step);
      const weekday = (dayDate(candidate).getDay() + 6) % 7 + 1;
      if (rule.byDay.includes(weekday)) return candidate;
    }
  }
  return addDays(day, 7);
}

export function isRecurringDraft(draft) {
  return Boolean(draft.recurrence && !draft.recurrence.index);
}

function occurrenceDays(draft, count = 8) {
  if (!isRecurringDraft(draft)) return [draft.day];
  const days = [];
  let day = draft.day;
  for (let index = 0; index < count; index++) {
    days.push(day);
    day = nextOccurrence(draft.recurrence, day);
  }
  return days;
}

// 已生成的单次安排可能因为改期而回到待确认，重新确认时仍保留这一条。
// 展开时在标记里记下系列时段（slot）：改期只动那一条实例，系列原时段仍可推算，
// 供「已改期」提示与「恢复系列时间」使用；旧数据没有该键时按无法判定处理。
export function expandRecurrence(draft, count = 8) {
  if (!isRecurringDraft(draft)) return [draft];
  return occurrenceDays(draft, count).map((day, index) => ({
    ...draft, id: index === 0 && draft.id ? draft.id : crypto.randomUUID(), day, recurring: false,
    recurrence: {...draft.recurrence, index: index + 1, of: count,
      ...(draft.start != null && draft.end != null ? {slot: {start: draft.start, end: draft.end}} : {})}
  }));
}

// 单次实例与系列的关系：从首日按规则步进推算这一次的原定日期，对照当前日期与系列时段
// 判断本次是否仍在节奏上（改期或只改时间都会偏离，改回后恢复）。
// 旧数据缺 firstDay（推不出原定日期）或 slot（对不出系列时段）时 aligned 为 null，
// 展示退回单纯的「重复 ·」标签，行为与历史版本一致。
export function seriesInfo(event) {
  const rule = event?.recurrence;
  if (!rule || !rule.index) return null;
  const info = {label: rule.label, index: rule.index, of: rule.of, aligned: null, expectedDay: null, slot: rule.slot ?? null};
  if (!rule.firstDay) return info;
  let day = rule.firstDay;
  for (let step = 1; step < rule.index; step++) day = nextOccurrence(rule, day);
  info.expectedDay = day;
  info.aligned = day === event.day;
  if (info.aligned && rule.slot && Number.isInteger(rule.slot.start) && Number.isInteger(rule.slot.end))
    info.aligned = rule.slot.start === event.start && rule.slot.end === event.end;
  return info;
}
const stripFiller = value => value
  .replace(/^[\s，,、：:－—-]*(?:然后|另外|还有|同时|以及|左右|大概|大约|差不多|约|前后|多|和|与|及)\s*/, '')
  .replace(/[\s，,、：:]*(?:和|与|及|以及|还有|然后|另外|同时)\s*$/, '')
  .replace(/(?:左右|大概|大约|差不多|约|前后)\s*$/, '');
// 「紧急：」「【重要】」这类标记只用于判断优先级，不该留在标题里；必须带分隔符，避免误伤「紧急会议」。
// 「很急！」「超急，」是口语高频写法：急前带程度副词也算紧迫度标记。「不急 有空的时候把书还了」
// 的缓急词在句首、后面没有标点，同样只贡献优先级；「不急着/不急的」这类延续用法有负向前瞻保护。
// 第 30 轮 fuzz 加固：①环境空白位容忍控制/格式字符（\u0007、\u001b、零宽空格这类
// OCR/粘贴噪音会让 $ 锚定失效，标记原样漏进标题）；②尾部标记前的逗号一并消费
// （调用方的边缘清理在本函数之前跑，只剥词会留悬摆逗号）；③「不/别」后的程度急词
// 走缓急口径（「不太急」「别太急」剥除并降优先级，不会误升，也不会剥成残句——
// 「不太急躁」「别急着」这类后接汉字的搭配不匹配）；重要系词的否定（「不重要」）
// 只影响优先级判定、不剥，避免把「这件事不重要」剥成「这件事」。
export const stripUrgency = value => value
  .replace(/^[\s\p{C}]*(?:[（(【\[]?[\s\p{C}]*(?:(?:很|十分|非常|特别|超级|超|太)?(?:重要|紧急|关键|急)|加急|特急|提醒|注意|待办|todo)[\s\p{C}]*(?:[）)】\]]+|[：:，,、!！])[\s\p{C}]*)+/iu, '')
  .replace(/^[\s\p{C}]*(?:[（(【\[]?[\s\p{C}]*(?:不急(?![着之的用])|不[太很]急(?!\p{L})|别[太很]?急(?!\p{L})|不着急|有空的时候|有空再说|慢慢来|不忙)[\s\p{C}]*[）)】\]]?[\s\p{C}]*[，,、:：!！]?[\s\p{C}]*)+/iu, '')
  .replace(/[\s\p{C}]*[，,、]?[（(【\[]?[\s\p{C}]*(?:不急|不着急|不著急|不[太很]急(?!\p{L})|别[太很]?急(?!\p{L})|慢慢来|有空的时候|有空再说|(?<![不别])(?:(?:很|十分|非常|特别|超级|超|太)急|急[\s\p{C}]*[!！]|重要|紧急|关键))[\s\p{C}]*[）)】\]]?[\s\p{C}]*[!！]?[\s\p{C}]*$/iu, '')
  // 剥掉标记后边缘可能只剩悬摆分隔符（「有空再说， ，事项」剥完留「， 事项」），一并
  // 清掉。冒号不在清理列：尾冒号是「考研：背单词」类前缀逻辑的结构标记，不是悬摆。
  .replace(/^[\s，,、－—-]+|[\s，,、－—-]+$/g, '')
  .trim();
export const capTitle = value => String(value ?? '').trim().slice(0, 160);
// 中文数词时长：一个半小时、两小时半、一小时二十分钟、1个半小时。
const durationAmount = '(?:\\d+(?:\\.\\d+)?|[零一二三四五六七八九十两]+)';
const durationPattern = new RegExp('(?:(' + durationAmount + ')\\s*个?\\s*(半)?\\s*(?:小时|钟头)' +
  '(?:\\s*(半)|\\s*(' + durationAmount + ')\\s*分钟)?|半个?(?:小时|钟头)|(' + durationAmount + ')\\s*分钟)');
// 「半小时后」「再过十分钟」「1小时20分钟以后」：相对当前的推迟量，只有拿到当前时刻时才可用。
const relativePattern = new RegExp('(?:^|(?<=[\\s，,、；;。]))(?:再过\\s*(?:' + durationPattern.source + ')|(?:' + durationPattern.source + ')\\s*(?:之?后|以后|过后))');
export function readDuration(text, fallback) {
  const match = text.match(durationPattern);
  if (!match) return fallback;
  const [, hours, halfBefore, halfAfter, minutesAfter, minutesOnly] = match;
  if (minutesOnly) return Math.round(readNumber(minutesOnly));
  if (!hours) return 30;
  return Math.round(readNumber(hours) * 60 + (halfBefore || halfAfter ? 30 : minutesAfter ? readNumber(minutesAfter) : 0));
}
// 把「两小时复习数学」「开一个半小时的会」里的时长取出来，标题只留事项本身。
export function extractDuration(text) {
  const raw = String(text ?? '');
  const match = raw.match(durationPattern);
  if (!match) return {title: raw, minutes: null};
  const minutes = readDuration(match[0], 0);
  // 时长后面紧跟的「的」一并去掉，「开一个半小时的会」才能拼回「开会」。
  let consumed = match[0];
  if (raw[match.index + consumed.length] === '的') consumed += '的';
  // 「花两小时」「用半小时」把花费的说法一并拿掉，标题才不会剩个孤零零的「花」。
  let head = raw.slice(0, match.index);
  const spend = head.match(/(?:花费|耗时)\s*$/);
  if (spend) head = head.slice(0, head.length - spend[0].length);
  else if (/^(?:花|用|需要|需|大约|大概|约)\s*$/.test(head)) head = '';
  const rest = (head + raw.slice(match.index + consumed.length))
    .replace(/\s+/g, ' ').replace(/^[,，、：:\s]+|[,，、：:\s]+$/g, '').trim();
  if (!rest || /^[的地得内前后以]/.test(rest)) return {title: raw, minutes: minutes || null};
  return {title: rest, minutes};
}
// 第 30 轮 fuzz：整片只剩缓急/紧迫标记的判定（parseTasks 分片贴回/丢弃与
// parseTodoInput 整行兜底共用）。stripUrgency 剥完为空覆盖绝大多数形态；
// 裸「加急/特急/急/提醒/注意/待办/todo」没有分隔符时标签形正则不认，单列兜住
// ——这类碎片不是事项，不能经标题兜底复活成幽灵日程。
export const markerOnlyPiece = piece => !stripUrgency(piece).trim() ||
  /^(?:加急|特急|急|提醒|注意|待办|todo)[\s\p{C}]*$/iu.test(piece);

export function parseTasks(input, referenceDay, inheritedDay = referenceDay, prefs = null, nowMinute = null) {
  const fallbackDuration = prefs?.defaultDuration ?? 60;
  let day = inheritedDay;
  const pieces = normalizeCompactTimes(input).split(/[\n；;。]+|[，,](?=\s*(?:然后|另外|还有|同时|今天|明天|后天|大后天|(?:下|本)?(?:周|星期|礼拜)[一二三四五六日天0-9]|上午|下午|晚上|\d{1,2}[:：点]))/).flatMap(splitAppointments).flatMap(piece => expandDayRange(piece, referenceDay)).map(piece => piece.trim()).filter(Boolean);
  // 分片后「只剩标记」的碎片贴回下一条（补个逗号——分片已经完成，这个逗号不会再被
  // 切开），标记与事项同片后就只折进优先级、不进标题。「有空再说，明天10点开会」此前
  // 就在这里拆出一条标题为「有空再说」的幽灵日程。
  for (let i = pieces.length - 2; i >= 0; i--) {
    if (!markerOnlyPiece(pieces[i])) continue;
    pieces[i + 1] = pieces[i] + '，' + pieces[i + 1];
    pieces.splice(i, 1);
  }
  return pieces.slice(0, 30).map(piece => {
    // 整条只剩标记（后面没有事项可贴）：不是事项，直接丢弃。
    if (markerOnlyPiece(piece)) return null;
    const recurring = piece.match(recurringPattern)?.[0] ?? null;
    const rule = recurring ? parseRecurrence(recurring, referenceDay) : null;
    const date = recurring
      ? (rule ? {index: piece.indexOf(recurring), length: recurring.length, day: rule.firstDay} : null)
      : locateDay(piece, referenceDay);
    const nextDay = date ? date.day : day;
    if (nextDay) day = nextDay;
    const rest = date ? piece.slice(0, date.index) + piece.slice(date.index + date.length)
      : recurring ? piece.replace(recurring, '') : piece;
    // 「今晚 8 点」的日期词同时承担时段信息，移除后要把时段补回去。
    const dayToken = date ? piece.slice(date.index, date.index + date.length) : '';
    const periodHint = {'今晚': '晚上', '明晚': '晚上', '今早': '上午', '明早': '上午',
      '今晨': '凌晨', '明晨': '凌晨'}[dayToken] ?? '';
    let body = periodHint && !/(?:凌晨|上午|早上|中午|下午|傍晚|晚上)/.test(rest)
      ? periodHint + ' ' + rest : rest;
    const time = findTimeRange(body);
    // 「半小时后开会」按当前时刻推算，不受继承日期影响；跨午夜时顺延到第二天。
    let relativeDay = null;
    let relativeStart = null;
    if (nowMinute !== null && !recurring && time?.start == null && !locateDay(piece, referenceDay)) {
      const relative = body.match(relativePattern);
      const amount = relative ? readDuration(relative[0], 0) : 0;
      if (amount > 0) {
        if (relative) body = body.replace(relative[0], ' ');
        const total = nowMinute + amount;
        const rounded = Math.round(total / 5) * 5;
        relativeDay = addDays(referenceDay, Math.floor(rounded / 1440));
        relativeStart = Math.min(1435, Math.max(5, rounded % 1440));
        day = relativeDay;
      }
    }
    const text = body;
    const start = time?.start ?? relativeStart;
    const explicitEnd = time?.end ?? null;
    const duration = readDuration(text.replace(timeRange, ''), fallbackDuration);
    const end = explicitEnd ?? (start === null ? null : start + duration);
    const fixed = /不可改|固定|不能改|不能推|准时|必须到/.test(piece);
    // 第 30 轮 fuzz：日程路径补齐程度急词与「关键」（与待办路径同口径），「不」后不误升。
    const high = fixed || /紧急|重要|必须|截止|客户|面试|考试|就医|复诊|交付|关键|(?<![不别])(?:很|十分|非常|特别|超级|超|太)急/.test(piece.replace(/不重要|不紧急/g, ''));
    const low = /可改|可挪|有空|不急|随时|不重要|不紧急|不[太很]急(?!\p{L})|别[太很]?急(?!\p{L})/u.test(piece);
    const priority = high ? 3 : low ? 1 : 2;
    // 第 30 轮 fuzz：stripFiller 包两层——标记剥掉后可能新暴露连接词（「加急，然后
    // 明天9点交材料」剥掉「加急，」后「然后」到了句首，只跑一层会滞留在标题里）。
    let title = capTitle(stripFiller(stripUrgency(stripFiller(text.replace(timeRange, '').replace(durationPattern, '')
      .replace(/^\s*再过/, '')
      // 「预约下周二的牙医」去掉日期后剩「预约的牙医」，把动词后面的「的」收掉。
      .replace(/^(预约|订|安排|取消|改签|退)的(?=\p{L})/u, '$1')
      .replace(/[（(][^）)]*(?:不可改|固定|可改|可挪|重要|紧急|不急)[^）)]*[）)]/g, '')
      // 「开会,重要且不可改」这类口语约束只用于判定优先级/固定，不应留在标题里。
      .replace(/[,，]\s*(?:重要且(?:不可改|固定)|重要|紧急|必须|不可改|固定|不急|可改|有空|随时)(?:且(?:不可改|固定|重要|紧急))?/g, '')
      .replace(/^[\s，,、：:－—-]+|[\s，,、：:－—-]+$/g, '')))));
    // 「晚上8点以后打电话」去掉钟点后剩下的「以后/之后」不是标题的一部分。
    if (time && start !== null) {
      title = title.replace(/^(?:以后|之后)\s*/, '').replace(/\s*(?:以后|之后|后)$/, '')
        // 「4点前取快递」的「前」也是截止语义，不该留在标题开头。
        .replace(/^(?:之前|以前|前(?![台门后往进来排面额提程景方世言夕]))\s*/, '');
    }
    // 「大后天晚上家庭聚会」：日期拿掉后残留的时段词不是事项名（「下午茶」这类词组除外）。
    if (date) title = capTitle(title.replace(/^(?:凌晨|上午|早上|中午|下午(?!茶)|傍晚|晚上)的?\s*/, ''));
    // 「考研：每天复习数学两小时」的「考研：」是分类前缀，挪到备注，标题只留事项。
    let notes = '';
    if (recurring || start !== null) {
      const colon = title.match(/^([\p{L}\d]{1,6})[：:]\s*(\S.*)$/u);
      if (colon) {
        title = colon[2];
        notes = colon[1];
      }
    }
    // 「每两天跑步一次」的「一次」是频率说法，不是事项名。
    if (recurring) title = title.replace(/(?<![第\d零一二三四五六七八九十])一[次回趟]$/, '').trim();
    const issue = Boolean(recurring && !rule) || !nextDay || (time && start === null) || (time?.hasEnd && explicitEnd === null) || (end !== null && (end > 1440 || end <= start)) || duration < 1 || duration > 1440;
    // 把失败原因说清楚，尤其是跨午夜这种「看起来没错」的写法。
    const crossMidnight = /明天|明早|明晨|明晚|次日|第二天|后天/.test(piece);
    let issueHint = '';
    if (issue) {
      if (recurring && !rule) issueHint = '重复规则无法识别，请手动核对日期。';
      else if (!nextDay) issueHint = '日期不存在（例如 2 月 30 日），请核对后重新录入。';
      else if (time && start === null) issueHint = '时间超出 0:00–24:00 或无法识别，请核对写法。';
      else if (crossMidnight) issueHint = '跨午夜的时段请分两天录入，例如 22:00–24:00 和 0:00–8:00。';
      else issueHint = '结束时间需晚于开始时间，且不超过 24:00。';
    }
    // 第 30 轮 fuzz：事项名剥空时（日期钟点占满或只剩标记）兜底原文会把紧迫词一起
    // 复活（「明天 0点，很急」标题带回「很急」）。兜底同样过剥除与边缘清理；剥完
    // 仍为空（整条只剩标记）才保留原文，别把事项悄悄丢掉。
    const fallbackTitle = capTitle(stripUrgency(piece)
      .replace(/^[\s，,、：:－—-]+|[\s，,、：:－—-]+$/g, '')) || capTitle(piece);
    return {
      id: crypto.randomUUID(), title: title || fallbackTitle, day, start: issue ? null : start, end: issue ? null : end,
      duration: start !== null && !issue ? end - start : Math.round(duration), fixed, priority, issue: Boolean(issue), issueHint,
      recurring: Boolean(recurring), recurrence: rule, notes,
      reason: rule ? '重复日程（' + rule.label + '），确认后生成未来 8 次安排' :
        recurring ? '重复规则无法识别，请手动核对日期' : fixed ? '时间明确标为不可调整' :
        high ? '原文含截止、重要或对外承诺等信号' : low ? '原文标明有空再做或可调整' : '按普通优先级处理'
    };
  }).filter(Boolean);
}
const comparePriority = (a, b) => Number(Boolean(b.fixed)) - Number(Boolean(a.fixed)) ||
  (b.priority ?? 2) - (a.priority ?? 2);

export function groupDayEvents(events) {
  const groups = [];
  for (const event of [...events].sort((a, b) => a.start - b.start || comparePriority(a, b))) {
    const group = groups.at(-1);
    if (!group || event.start >= group.end) {
      groups.push({start: event.start, end: event.end, events: [event]});
    } else {
      group.end = Math.max(group.end, event.end);
      group.events.push(event);
    }
  }
  return groups;
}

// 全天事件是粗粒度占位（如从 .ics 导入的「全天出差」），不参与具体时段的时间冲突判定；
// 它仍然照常计入工作时段占用与日程渲染。只在冲突相关路径使用此分组。
const isAllDay = event => Number.isInteger(event.start) && Number.isInteger(event.end) && event.start === 0 && event.end === 1440;

export function timeConflict(a, b) {
  return !isAllDay(a) && !isAllDay(b) && overlap(a, b);
}

// 日历拖拽调期（第 28 轮）：把已确认日程拖到另一天的决策与冲突预警。
// 独立日程 = 直接移动；系列日程沿用单次改期机制（拖离原定日 = 偏离，slot 保持，
// chip 显示「已改期 · 原系列」）；拖回原定日 = 取消偏离（日期与时段一并恢复系列
// 原定值，与编辑窗口的「恢复系列时间」等价——seriesInfo 的 aligned 同时看日期与
// 时段，只改日期不恢复时段仍算偏离）。
export function planDragMove(item, targetDay) {
  const info = seriesInfo(item);
  if (!info?.expectedDay) return {day: targetDay, effect: 'move'};
  if (targetDay === info.expectedDay) {
    const restored = {day: info.expectedDay, effect: 'restore'};
    if (info.slot && Number.isInteger(info.slot.start) && Number.isInteger(info.slot.end)) {
      restored.start = info.slot.start;
      restored.end = info.slot.end;
    }
    return restored;
  }
  return {day: targetDay, effect: 'deviate'};
}

// 拖拽落点的冲突预警（轻量、不阻断）：目标天上与该日程时段重叠的其他已确认事件。
// 返回数组（空 = 无冲突），由 UI 层生成提示文案；冲突组的渲染与调序机制照常工作。
export function dragConflicts(item, targetDay, events) {
  const moved = {...item, day: targetDay};
  return events.filter(other => other.id !== item.id && timeConflict(moved, other));
}

export function conflictGroups(events) {
  return groupDayEvents(events.filter(event => !isAllDay(event)));
}

export function buildPlans(group) {
  const plans = [];
  for (const event of group.events) {
    const preference = event.planPreference;
    const rank = preference?.day === event.day && preference.start === event.start &&
      preference.end === event.end && Number.isInteger(preference.rank) && preference.rank >= 0
      ? preference.rank : Infinity;
    const available = plans.find(plan => plan.events.at(-1).end <= event.start);
    if (!available) {
      plans.push({events: [event], highestPriority: event, rank});
      continue;
    }
    available.events.push(event);
    available.rank = Math.min(available.rank, rank);
    if (comparePriority(event, available.highestPriority) < 0) available.highestPriority = event;
  }
  return plans.sort((a, b) => a.rank - b.rank || comparePriority(a.highestPriority, b.highestPriority)).map(plan => plan.events);
}

export function findSlot(task, occupied, now, prefs) {
  const duration = task.duration;
  let earliest = prefs?.workStart ?? 9 * 60;
  let latest = prefs?.workEnd ?? 19 * 60;
  if (now) {
    if (task.day < now.day) return null;
    if (task.day === now.day) earliest = Math.max(earliest, Math.ceil(now.minute / 15) * 15);
  }
  if (task.deadline) {
    if (task.day > task.deadline.day) return null;
    if (task.day === task.deadline.day && task.deadline.minute !== null) latest = Math.min(latest, task.deadline.minute);
  }
  const preferred = Math.min(latest, Math.max(earliest, Math.ceil((task.start ?? earliest) / 15) * 15));
  const gap = Math.max(0, prefs?.breakGap ?? 0);
  const days = new Set(occurrenceDays(task));
  const usable = occupied.filter(event => days.has(event.day) && !isAllDay(event));
  const hasBreathingRoom = slot => usable.every(event => {
    if (!Number.isInteger(event.start) || !Number.isInteger(event.end)) return true;
    return event.end + gap <= slot.start || slot.end + gap <= event.start;
  });
  const pick = (from, to) => {
    const slots = [];
    for (let start = Math.max(earliest, from); start + duration <= Math.min(latest, to); start += 15) slots.push(start);
    slots.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred) || b - a);
    return slots.map(start => ({day: task.day, start, end: start + duration}))
      .find(hasBreathingRoom);
  };
  // 高优先事项先试专注时段；放不下时仍回退到整个工作时段，不因此排不上。
  const focusFrom = Math.max(earliest, prefs?.focusStart ?? 0);
  const focusTo = Math.min(latest, prefs?.focusEnd ?? 0);
  if ((task.priority ?? 2) === 3 && focusFrom < focusTo) {
    const focused = pick(focusFrom, focusTo);
    if (focused) return focused;
  }
  return pick(earliest, latest);
}

export function suggest(tasks, events, now, prefs = null) {
  const occupied = events.filter(event => !isAllDay(event));
  const ranked = [...tasks].sort((a, b) => comparePriority(a, b) ||
    Number(b.start !== null) - Number(a.start !== null) || a.day.localeCompare(b.day) || (a.start ?? 1440) - (b.start ?? 1440));
  const readyToPlan = [];
  const alternatives = [];
  const results = ranked.map(task => {
    const duration = task.start === null ? task.duration : task.end - task.start;
    const item = {...task, duration, conflicts: [], status: 'review', proposedStart: null, proposedEnd: null};
    if (task.issue || !Number.isInteger(duration) || duration <= 0 || duration > 1440) return item;
    if (task.start === null) {
      if (!task.fixed && !task.requiresTime) readyToPlan.push(item);
      return item;
    }
    const slots = occurrenceDays(task).map(day => ({...task, day}));
    item.conflicts = slots.flatMap(slot => occupied.filter(event => timeConflict(slot, event)));
    if (!item.conflicts.length) {
      occupied.push(...slots);
      item.status = 'keep';
      item.proposedStart = task.start;
      item.proposedEnd = task.end;
    } else if (!task.fixed) alternatives.push(item);
    return item;
  });
  for (const item of [...readyToPlan, ...alternatives]) {
    const proposal = findSlot(item, occupied, now, prefs);
    if (!proposal) continue;
    item.proposedStart = proposal.start;
    item.proposedEnd = proposal.end;
    item.status = item.start === null ? 'planned' : 'move';
    // 候选时段（planned 的安排与 move 的改期）都要累积为占用：同批后处理的草稿
    // 必须避让先处理者的建议，否则两张冲突草稿的候补可以互相重叠——用户全按
    // 建议改期后 confirmTasks 的冲突门仍拦截（第 26 轮 E2E 交叉实弹发现）。
    // move 对重复草稿的建议是整系列挪时段（adoptSuggestedTime 改首日后
    // expandRecurrence 按新时段展开），占用同样铺满每个发生日。
    if (item.status === 'planned' || item.status === 'move') {
      for (const day of occurrenceDays(item)) occupied.push({...item, ...proposal, day});
    }
  }
  return results;
}
function renderCalendarTime(day, minute) {
  if (minute === 1440) return renderCalendarTime(addDays(day, 1), 0);
  return new Date(day + 'T' + clock(minute) + ':00+08:00').toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z');
}
const clean = value => String(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[,;]/g, '\\$&');
function fold(line) {
  let result = '';
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (size + bytes > 75) { result += '\r\n '; bytes = 1; }
    result += character;
    bytes += size;
  }
  return result;
}
const localUidSuffix = '@shixu.local';

export function toICS(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shixu//Calendar Planner//ZH', 'CALSCALE:GREGORIAN'];
  for (const event of events) {
    const allDay = event.start === 0 && event.end === 1440;
    const start = allDay ? 'DTSTART;VALUE=DATE:' + event.day.replaceAll('-', '') :
      'DTSTART:' + renderCalendarTime(event.day, event.start);
    const end = allDay ? 'DTEND;VALUE=DATE:' + addDays(event.day, 1).replaceAll('-', '') :
      'DTEND:' + renderCalendarTime(event.day, event.end);
    lines.push('BEGIN:VEVENT', 'UID:' + clean(event.id) + localUidSuffix, 'DTSTAMP:' + stamp,
      start, end, 'SUMMARY:' + clean(event.title), 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
function beijingTime(time) {
  if (!time || !validDay(time.day)) return null;
  const {day, minute, second, zone} = time;
  if (!zone || zone === 'Asia/Shanghai') return {day, minute};
  let instant = Date.parse(day + 'T' + clock(minute) + ':' + String(second).padStart(2, '0') + 'Z');
  try {
    if (zone !== 'UTC') {
      const sourceFormat = new Intl.DateTimeFormat('en-GB', {timeZone: zone, timeZoneName: 'longOffset'});
      const wallTime = instant;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const offset = sourceFormat.formatToParts(instant).find(part => part.type === 'timeZoneName').value.match(/GMT([+-])(\d{2}):(\d{2})/);
        instant = offset ? wallTime - (offset[1] === '+' ? 1 : -1) * (+offset[2] * 60 + +offset[3]) * 60000 : wallTime;
      }
    }
    const shanghai = new Date(instant + 8 * 3600000).toISOString();
    return {day: shanghai.slice(0, 10), minute: minutes(shanghai.slice(11, 16))};
  } catch { return null; }
}

function eventProperties(block) {
  const properties = new Map();
  let depth = 0;
  for (const line of block.split(/\r?\n/)) {
    const match = line.match(/^((?:[^":]|"[^"]*")+):(.*)$/);
    if (!match) continue;
    const [, head, value] = match;
    const name = head.split(';', 1)[0].toUpperCase();
    if (name === 'BEGIN') depth++;
    if (name === 'END') depth--;
    if (depth || name === 'END') continue;
    if (!properties.has(name)) properties.set(name, []);
    properties.get(name).push({head, value});
  }
  return properties;
}

const maxImportSegments = 5000;

function appendIcsSegments(events, start, finish, title, uid, firstDay, lastDay, original = start, sequence = 0) {
  const first = firstDay > start.day ? firstDay : start.day;
  const last = lastDay && lastDay < finish.day ? lastDay : finish.day;
  for (let day = first; day <= last; day = addDays(day, 1)) {
    const from = day === start.day ? start.minute : 0;
    const to = day === finish.day ? finish.minute : 1440;
    if (to <= from) continue;
    if (events.length >= maxImportSegments) throw new Error('所选范围超过 5000 个时段，请缩小日期范围或拆分文件后重试。');
    const occurrence = 'ics-' + uid + '-' + original.day + '-' + original.minute;
    const originalDay = original === start ? day : addDays(original.day, daysBetween(day, start.day));
    events.push({id: occurrence + '-' + originalDay, title, day, start: from, end: to, imported: true, fixed: true, priority: 3,
      icsSource: {uid, occurrence, title, day, start: from, end: to, sequence}});
  }
}

const daysBetween = (a, b) => (Date.parse(a) - Date.parse(b)) / 86400000;
const icsProperty = (entry, name) => entry.get(name)?.[0];
const icsValue = (entry, name) => icsProperty(entry, name)?.value;
const icsSequence = entry => Math.max(0, Number.parseInt(icsValue(entry, 'SEQUENCE'), 10) || 0);
const icsTitle = (entry, fallback = '已有日程') => icsValue(entry, 'SUMMARY')
  ?.replace(/\\([nN,;\\])/g, (_, character) => /[nN]/.test(character) ? ' ' : character) || fallback;

// Nominal days stay on the source calendar across daylight-saving changes.
function durationEnd(sourceStart, value) {
  const match = /^\+?P(?:(\d+)W|(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?)$/i.exec(value);
  if (!match || /[PT]$/i.test(value) || (sourceStart.allDay && /T/i.test(value))) return null;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map(part => Number(part ?? 0));
  const nominalDays = weeks * 7 + days;
  const elapsedSeconds = (hours * 60 + minutes) * 60 + seconds;
  if (nominalDays + elapsedSeconds / 86400 > 366 || (!nominalDays && !elapsedSeconds)) return null;
  const shifted = beijingTime({...sourceStart, day: addDays(sourceStart.day, nominalDays)});
  if (!shifted) return null;
  const endMinute = shifted.minute + Math.floor((sourceStart.second + elapsedSeconds) / 60);
  return {day: addDays(shifted.day, Math.floor(endMinute / 1440)), minute: endMinute % 1440};
}

function icsTiming(entry, duration) {
  const sourceStart = parseIcsDate(icsProperty(entry, 'DTSTART'));
  const sourceEnd = parseIcsDate(icsProperty(entry, 'DTEND'));
  const start = beijingTime(sourceStart);
  if (!start || (entry.has('DURATION') && entry.has('DTEND')) ||
      (sourceEnd && sourceEnd.allDay !== sourceStart.allDay)) return null;
  const end = entry.has('DURATION') ? durationEnd(sourceStart, icsValue(entry, 'DURATION')) : beijingTime(sourceEnd);
  if ((entry.has('DTEND') || entry.has('DURATION')) && !end) return null;
  const length = duration ?? (sourceStart.allDay ? 1440 : 60);
  const endMinute = start.minute + length;
  const finish = end ?? {day: addDays(start.day, Math.floor(endMinute / 1440)), minute: endMinute % 1440};
  if (finish.day < start.day || (finish.day === start.day && finish.minute <= start.minute) || finish.day > addDays(start.day, 366)) return null;
  return {sourceStart, sourceEnd, start, finish};
}

function icsExceptions(entries, timing, title, rule, sequence) {
  const exceptions = new Map(rule.excludedOffsets.map(offset => [offset, {sequence}]));
  const explicit = new Set();
  for (const entry of entries) {
    const ref = icsProperty(entry, 'RECURRENCE-ID');
    const offset = icsOccurrenceOffset(timing.sourceStart, parseIcsDate(ref));
    if (offset === null || explicit.has(offset) || /;RANGE=/i.test(ref.head) ||
        ['RRULE', 'RDATE', 'EXDATE', 'EXRULE'].some(name => entry.has(name))) return null;
    explicit.add(offset);
    const revision = {sequence: Math.max(sequence, icsSequence(entry))};
    if (icsValue(entry, 'STATUS')?.toUpperCase() !== 'CANCELLED' &&
        icsValue(entry, 'TRANSP')?.toUpperCase() !== 'TRANSPARENT') {
      const duration = daysBetween(timing.finish.day, timing.start.day) * 1440 + timing.finish.minute - timing.start.minute;
      const changed = icsTiming(entry, duration);
      if (!changed || !supportsRecurrenceTime(changed.sourceStart, changed.sourceEnd) ||
          changed.sourceStart.allDay !== timing.sourceStart.allDay) return null;
      Object.assign(revision, {start: changed.start, finish: changed.finish, title: icsTitle(entry, title)});
    }
    exceptions.set(offset, revision);
  }
  return exceptions;
}

export function prepareICS(ics, {referenceDay = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)} = {}) {
  const calendar = [];
  let skipped = 0;
  let recurringSeries = 0;
  if (!/^BEGIN:VCALENDAR[ \t]*\r?$/im.test(ics)) throw new Error('请选择有效的 .ics 日历文件。');
  if (!validDay(referenceDay)) throw new Error('请选择有效的重复日程参考日期。');
  const blocks = ics.replace(/\r?\n[ \t]/g, '').matchAll(/^BEGIN:VEVENT[ \t]*\r?\n([\s\S]*?)^END:VEVENT[ \t]*\r?$/gim);
  const entries = Array.from(blocks, match => eventProperties(match[1]));
  const detached = new Map();
  const masters = new Map();
  for (const entry of entries) {
    const uid = icsValue(entry, 'UID');
    if (!entry.has('RECURRENCE-ID')) {
      if (uid) {
        const status = masters.get(uid) ?? {count: 0, recurring: false};
        status.count++;
        status.recurring ||= entry.has('RRULE');
        masters.set(uid, status);
      }
      continue;
    }
    if (!detached.has(uid)) detached.set(uid, []);
    detached.get(uid).push(entry);
    skipped++;
  }
  for (const entry of entries) {
    if (entry.has('RECURRENCE-ID')) continue;
    const sourceUid = icsValue(entry, 'UID');
    const master = masters.get(sourceUid);
    const related = detached.get(sourceUid) ?? [];
    const hasRule = entry.has('RRULE');
    if (icsValue(entry, 'STATUS')?.toUpperCase() === 'CANCELLED' ||
        entry.has('RDATE') || entry.has('EXRULE') || (master?.recurring && master.count > 1) ||
        (!hasRule && (entry.has('EXDATE') || related.length))) { skipped++; continue; }
    const timing = icsTiming(entry);
    if (!timing) { skipped++; continue; }
    const {sourceStart, sourceEnd, start, finish} = timing;
    // Apple/Google 导出全天事件时 TRANSP 默认 TRANSPARENT（未标记忙碌），照常导入；
    // 只跳过「透明」的带时段事件（明确声明不占用时间的提醒类）。
    if (icsValue(entry, 'TRANSP')?.toUpperCase() === 'TRANSPARENT' && !sourceStart.allDay) { skipped++; continue; }
    const title = icsTitle(entry);
    const uid = sourceUid || title;
    const sequence = icsSequence(entry);
    if (!hasRule) {
      calendar.push({start, finish, title, uid, sequence});
      continue;
    }
    if (!sourceUid || entry.get('RRULE').length !== 1 ||
        !supportsRecurrenceTime(sourceStart, sourceEnd)) { skipped++; continue; }
    const rule = recurrenceOffsets(icsValue(entry, 'RRULE'), entry.get('EXDATE') ?? [], sourceStart, start.day, referenceDay);
    const exceptions = rule && icsExceptions(related, timing, title, rule, sequence);
    if (!exceptions) { skipped++; continue; }
    if (related.length) {
      skipped -= related.length;
      detached.delete(sourceUid);
    }
    recurringSeries++;
    calendar.push({start, finish, title, uid, sequence, offsets: rule.offsetsInRange, exceptions});
  }
  const series = Array.from(new Map(calendar.map(({uid, title, start}) => [uid, {uid, title, start}])).values());
  function expand({firstDay = '', lastDay = '', seriesIds} = {}) {
    if ((firstDay && !validDay(firstDay)) || (lastDay && !validDay(lastDay)) ||
        (firstDay && lastDay && firstDay > lastDay)) throw new Error('请填写有效的日期范围，开始日期须早于或等于结束日期。');
    const firstStamp = firstDay ? Date.parse(firstDay) : -Infinity;
    const lastStamp = lastDay ? Date.parse(lastDay) : Infinity;
    const events = [];
    const changes = [];
    let recurring = 0;
    const selectedDay = item => (!firstDay || item.day >= firstDay) && (!lastDay || item.day <= lastDay);
    let changeSegments = 0;
    for (const {start, finish, title, uid, sequence, offsets, exceptions} of calendar) {
      if (seriesIds && !seriesIds.has(uid)) continue;
      if (!offsets) {
        appendIcsSegments(events, start, finish, title, uid, firstDay, lastDay, start, sequence);
        continue;
      }
      const firstOffset = (firstStamp - Date.parse(finish.day)) / 86400000;
      const lastOffset = (lastStamp - Date.parse(start.day)) / 86400000;
      const before = events.length;
      for (const offset of offsets({firstOffset, lastOffset})) {
        if (exceptions.has(offset)) continue;
        const original = {...start, day: addDays(start.day, offset)};
        appendIcsSegments(events, original, {...finish, day: addDays(finish.day, offset)}, title, uid, firstDay, lastDay, original, sequence);
      }
      recurring += events.length - before;
      for (const [offset, revision] of exceptions) {
        const oldEnd = {...finish, day: addDays(finish.day, offset)};
        if ((offset < firstOffset || offset > lastOffset) &&
            (!revision.start || (firstDay && revision.finish.day < firstDay) || (lastDay && revision.start.day > lastDay))) continue;
        if (offsets({firstOffset: offset, lastOffset: offset, includeExcluded: true}).next().done) continue;
        const original = {...start, day: addDays(start.day, offset)};
        const previous = [], updated = [];
        appendIcsSegments(previous, original, oldEnd, title, uid, '', '', original, sequence);
        if (revision.start) appendIcsSegments(updated, revision.start, revision.finish, revision.title, uid, '', '', original, revision.sequence);
        const touchesRange = [...previous, ...updated].some(selectedDay);
        if (!touchesRange) continue;
        changeSegments += Math.max(previous.length, updated.length);
        if (events.length + changeSegments > maxImportSegments) throw new Error('所选范围超过 5000 个时段，请缩小日期范围或拆分文件后重试。');
        changes.push({previous, updated, sequence: revision.sequence, firstDay, lastDay,
          complete: [...previous, ...updated].every(selectedDay)});
      }
      if (events.length + changeSegments > maxImportSegments) throw new Error('所选范围超过 5000 个时段，请缩小日期范围或拆分文件后重试。');
    }
    if (events.length + changeSegments > maxImportSegments) throw new Error('所选范围超过 5000 个时段，请缩小日期范围或拆分文件后重试。');
    return {events, skipped, recurring, recurringSeries, changes};
  }
  return {expand, recurringSeries, series};
}

export function fromICS(ics, options) {
  const {events, changes, ...result} = prepareICS(ics, options).expand(options);
  const replacements = changes.filter(change => change.complete).flatMap(change => change.updated);
  return {...result, recurring: result.recurring + replacements.length,
    events: [...events, ...replacements].map(({icsSource, ...item}) => item)};
}

const sameIcsSlot = (a, b) => b && a.day === b.day && a.start === b.start && a.end === b.end && a.title === b.title;

export function planIcsImport(segments, events, tasks, {changes = [], applyChanges = false} = {}) {
  const existing = new Map();
  const occupied = new Map();
  const occurrences = new Map();
  const busyOn = day => {
    if (!occupied.has(day)) occupied.set(day, []);
    return occupied.get(day);
  };
  for (const [collection, records] of [['events', events], ['tasks', tasks]]) {
    for (const item of records) {
      const saved = {item, collection, source: 'calendar'};
      existing.set(item.id, saved);
      if (collection === 'events') busyOn(item.day).push(saved);
      const occurrence = item.icsSource?.occurrence;
      if (!occurrence) continue;
      if (!occurrences.has(occurrence)) occurrences.set(occurrence, []);
      occurrences.get(occurrence).push(saved);
    }
  }
  const replacements = [];
  const revisions = [];
  for (const change of changes) {
    const {previous, updated, complete, sequence, firstDay, lastDay} = change;
    const legacy = new Map(previous.map(item => [item.id, item]));
    const occurrence = previous[0].icsSource.occurrence;
    const known = new Map((occurrences.get(occurrence) ?? []).map(record => [record.item.id, record]));
    for (const item of previous) {
      if (existing.has(item.id)) known.set(item.id, existing.get(item.id));
    }
    const current = [...known.values()];
    const currentSlots = current.map(record => record.item)
      .sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start);
    const row = {item: currentSlots[0] ?? previous[0], previous: currentSlots.length ? currentSlots : previous,
      updated, status: updated.length ? 'move' : 'cancel', action: 'inform'};
    revisions.push(row);
    if (!complete || currentSlots.some(item => (firstDay && item.day < firstDay) || (lastDay && item.day > lastDay))) {
      row.action = 'range';
      continue;
    }
    if (!current.length) {
      replacements.push(...updated);
      continue;
    }
    if (current.length === updated.length && updated.every(item => sameIcsSlot(item, known.get(item.id)?.item))) {
      row.action = 'duplicate';
      continue;
    }
    const collection = current[0].collection;
    if (current.length !== previous.length || current.some(({item, collection: location}) =>
      location !== collection || !item.imported || item.notes || item.countdown || item.todoId || item.planPreference ||
      !item.fixed || item.priority !== 3 || item.completed || (item.icsSource?.sequence ?? 0) > sequence ||
      !sameIcsSlot(item, item.icsSource ?? legacy.get(item.id))) ||
      updated.some(item => existing.has(item.id) && !known.has(item.id))) {
      row.action = 'protected';
      continue;
    }
    const clashes = collection === 'events' && updated.some(item => busyOn(item.day)
      .some(record => !known.has(record.item.id) && timeConflict(record.item, item)));
    if (clashes) {
      row.action = 'blocked';
      continue;
    }
    if (!applyChanges) {
      row.action = 'review';
      continue;
    }
    row.action = 'apply';
    row.collection = collection;
    row.remove = [...known.keys()];
    for (const {item} of current) {
      existing.delete(item.id);
      occupied.set(item.day, busyOn(item.day).filter(record => record.item.id !== item.id));
    }
    for (const item of updated) {
      const saved = {item, collection, source: 'calendar'};
      existing.set(item.id, saved);
      if (collection === 'events') busyOn(item.day).push(saved);
    }
  }
  const counts = {added: 0, pending: 0, duplicate: 0};
  const rows = [...segments, ...replacements].map(item => {
    const uid = item.icsSource?.uid;
    const ownId = uid?.endsWith(localUidSuffix) ? uid.slice(0, -localUidSuffix.length) : null;
    if (existing.has(item.id) || (ownId && existing.has(ownId))) {
      counts.duplicate++;
      return {item, status: 'duplicate'};
    }
    existing.set(item.id, {item});
    const busy = busyOn(item.day);
    const calendarClash = busy.find(record => record.source === 'calendar' && timeConflict(record.item, item));
    const fileClash = busy.find(record => record.source === 'file' && timeConflict(record.item, item));
    const status = calendarClash || fileClash ? 'pending' : 'added';
    if (status === 'added') busy.push({item, source: 'file'});
    counts[status]++;
    return {item, status, calendarClash: calendarClash?.item, fileClash: fileClash?.item};
  });
  return {rows, counts, revisions};
}
