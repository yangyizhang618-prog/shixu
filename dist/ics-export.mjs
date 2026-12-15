// 第 63 轮 · .ics 导出（迁移域收尾）：把日程导出为标准 iCalendar（RFC 5545），
// 给外部日历订阅/导入用。定位（与 transfer 严格分工，见 ③）：.ics = 单向导出
// 日程视图，不含待办/倒计时/偏好，不承诺读回；transfer 才是本产品全量双向迁移。
//
// 设计原则（「有把握才导、不确定的字段如实不硬造」）：
// - 系列实例：组内 index 连续、日期时段全部在节奏上、count 封顶 → 合并为一个
//   VEVENT + RRULE（FREQ=WEEKLY;INTERVAL;COUNT;BYDAY，与导入侧 ics-recurrence
//   parseRule 语义精确对称；步进用 engine.nextOccurrence 同源——不自己另算）。
//   任何偏离（改期/改时段/删过实例跳号/缺 firstDay 旧数据）→ 整个系列退化为
//   逐实例独立 VEVENT：不硬造 EXDATE/RECURRENCE-ID，宁失系列语义不造错数据
//   （删过实例的系列若硬导 RRULE 会让已删课在外部日历复活——完整性判定的理由）。
// - 时间全部浮动格式（无 TZID/无 Z）= 导入侧 fixedZone 语义（北京本地时间）。
// - DTSTAMP 省略（RFC SHOULD 级）：换导出确定性——同输入两次导出字节一致，
//   往返对账与文件快照友好；外部日历对无 DTSTAMP 普遍宽容。
// - 不映射字段如实不导（见文件尾「不可往返字段清单」）：.ics 没有等价语义，
//   硬造会污染外部日历。
// - 行折叠（>75 octets，UTF-8 字节，不劈多字节字符）与 TEXT 转义（\\ ; , 换行）
//   符合 RFC 5545 §3.1/§3.3.11。
// 第 67 轮 fuzz 修补（红绿见 ics-export.test.mjs 尾部两组）：
// - 时间形状门槛 exportableTime：半时段（start 定 end 空）/零长/负长/越界分钟
//   不再硬造 DTEND（此前 end 空会导出「同日 00:00:00」的错数据）——跳过并
//   计入 stats.skipped，与垃圾 title/day 同一诚实口径；
// - 组排序全序：同名同首日不同槽位的系列不再跟随输入插入序（稳定排序），
//   「与输入顺序无关」的字节确定性对全部输入成立。
// 纯函数模块（零 DOM 零 fetch）；步进/日期数学直接 import engine（同源优于复刻，
// engine 链浏览器端 app.mjs 本就全量加载，零增量成本）。
import {addDays, dayDate, nextOccurrence, validDay} from './engine.mjs?v=59070b1c0319';

const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];   // 产品 byDay 1-7（周一到周日）→ ICS

// RFC 5545 §3.3.11 TEXT 转义：反斜杠/分号/逗号前置反斜杠，换行变字面 \n。
export function escapeText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/;/g, '\\;')
    .replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

// RFC 5545 §3.1 行折叠：超过 75 octets 的行折为 CRLF + 单空格续行（续行首空格
// 占 1 字节，故续行限 74）。按 UTF-8 字节数（中文 3、emoji 4），code point 迭代
// 不在多字节字符中间折断。
export function foldLine(line) {
  const bytes = chunk => new TextEncoder().encode(chunk).length;
  if (bytes(line) <= 75) return line;
  const out = [];
  let current = '';
  for (const char of line) {
    if (bytes(current + char) > (out.length ? 74 : 75)) { out.push(current); current = char; }
    else current += char;
  }
  out.push(current);
  return out.join('\r\n ');
}

// 分钟 → HHMMSS（0-1439；1440「次日 0 点」由调用方换算，不在此处理）。
const clock = minute =>
  String(Math.floor(minute / 60)).padStart(2, '0') + String(minute % 60).padStart(2, '0') + '00';

const digits = day => day.replaceAll('-', '');

// 系列分组键：与 timetable.groupSeries 同口径（firstDay/count/interval/byDay/
// semesterStart/title + 槽位）——改期实例 slot 保留原时段、不破坏分组，偏离与否
// 交给下方完整性判定；同名同结构不同时段的两个系列分行（第 45 轮结论同源）。
const seriesKey = event => {
  const rule = event.recurrence;
  const slot = rule.slot;
  return [rule.firstDay, rule.count, rule.interval, (rule.byDay ?? []).join(','),
    rule.semesterStart ?? '', event.title,
    slot ? slot.start + '-' + slot.end : event.start + '-' + event.end].join('|');
};

// 单事件排序全序键（第 67 轮 fuzz）：day → start → end → title → notes → id。
// 此前缺 end/notes——同 day/start/title 而 end/notes 不同的两事件靠稳定排序
// 跟随输入序，「与输入顺序无关」不成立；退化系列的逐实例同样按此键排序。
const eventOrder = (a, b) => a.day.localeCompare(b.day) ||
  (a.start ?? 1441) - (b.start ?? 1441) || (a.end ?? 1442) - (b.end ?? 1442) ||
  a.title.localeCompare(b.title) || (a.notes ?? '').localeCompare(b.notes ?? '') ||
  (a.id ?? '').localeCompare(b.id ?? '');

// 可导出的时间形状（第 67 轮 fuzz）：全天（无时刻 / 0–1440）或合法定时——
// 分钟为整数、0 ≤ start、start < end ≤ 1440。半时段（start 定 end 空）、零长/
// 负长、越界分钟都不是任何产品流程的落盘形态；此前 end 为空会硬造出
// 「DTEND 同日 00:00:00」（早于 DTSTART 的错数据进外部日历）——宁跳过并
// 计数（stats.skipped），与垃圾 title/day 同一诚实口径。
const exportableTime = event => {
  const {start, end} = event ?? {};
  if (start == null || (start === 0 && end === 1440)) return true;
  return Number.isInteger(start) && Number.isInteger(end) &&
    start >= 0 && end > start && end <= 1440;
};

// 系列完整性：能否整体导为 RRULE。四个条件——
// ① index 连续（1..k 无跳号）：删过实例会跳号，硬导 RRULE 会让已删课复活；
// ② 日期在节奏上（firstDay 起按 nextOccurrence 步进逐一命中）：改期即断；
// ③ 时段一致（slot 或组内首个实例的 start/end）：只改时间也算断；
// ④ 参考时段形状合法（全天，或整数且 0 ≤ start < end ≤ 1440）：形状不合法
//    的组不完整（退化），实例再经 exportableTime 逐条过滤。
// k == rule.count 是完美系列；k < count 是滚动展开前缀（产品每周生成 8 次，
// of=8 是批次大小、count 是系列总数），RRULE COUNT=count 恰好表达系列总量，
// 与产品「周导航逐步展开」语义一致，不算复活。
function seriesIntact(group) {
  const rule = group[0].recurrence;
  if (!validDay(rule.firstDay) || !Number.isInteger(rule.count) || rule.count < 1 ||
    !Number.isInteger(rule.interval) || rule.interval < 1 || !(rule.byDay ?? []).length) return false;
  // ⓪ 首日周几 ∈ byDay（parseRule 的对称要求，第 67 轮 fuzz）：导入侧对
  // DTSTART 周几不在 BYDAY 的规则直接拒绝；外部日历从 DTSTART 所在周展开
  // BYDAY——实例日与源不一致。宁可退化逐实例，不导出不对称的 RRULE。
  const firstWeekday = (dayDate(rule.firstDay).getDay() + 6) % 7 + 1;
  if (!(rule.byDay ?? []).includes(firstWeekday)) return false;
  const sorted = [...group].sort((a, b) => (a.recurrence.index ?? 0) - (b.recurrence.index ?? 0));
  if (sorted.length > rule.count) return false;
  const slot = rule.slot;
  const refStart = slot ? slot.start : sorted[0].start;
  const refEnd = slot ? slot.end : sorted[0].end;
  if (!exportableTime({start: refStart, end: refEnd})) return false;   // ④ 形状
  let expected = rule.firstDay;
  for (let index = 0; index < sorted.length; index++) {
    const event = sorted[index];
    if ((event.recurrence.index ?? 0) !== index + 1) return false;   // ① 连续
    if (!validDay(event.day) || event.day !== expected) return false; // ② 节奏
    if (event.start !== refStart || event.end !== refEnd) return false; // ③ 时段
    expected = nextOccurrence(rule, expected);
  }
  return true;
}

// 单事件 → VEVENT 行组。rrule 非空时为系列合并变体：DTSTART 锚在系列首日，
// 实例日由 RRULE 展开（COUNT 含首日，BYDAY 含首日周几——parseRule 的要求）。
function veventLines({id, title, notes, day, start, end}, rrule = null, seriesStart = null) {
  const lines = ['BEGIN:VEVENT',
    'UID:' + (id ?? '时序-' + day + '-' + escapeText(title).slice(0, 40)),
    'SUMMARY:' + escapeText(title)];
  if (notes) lines.push('DESCRIPTION:' + escapeText(notes));
  const allDay = start == null || (start === 0 && end === 1440);
  if (allDay) {                                     // 无时间日程/全天：VALUE=DATE，DTEND=次日（RFC 全天区间语义）
    lines.push('DTSTART;VALUE=DATE:' + digits(day), 'DTEND;VALUE=DATE:' + digits(addDays(day, 1)));
  } else {
    // end=1440 = 次日 0 点（跨天边界唯一形态——产品禁止跨午夜，24:00 收尾合法）。
    const endDate = end >= 1440 ? addDays(day, 1) : day;
    const endMinute = end >= 1440 ? 0 : end;
    const anchor = seriesStart ?? day;
    lines.push('DTSTART:' + digits(anchor) + 'T' + clock(start));
    lines.push('DTEND:' + digits(endDate) + 'T' + clock(endMinute));
  }
  if (rrule) lines.push('RRULE:' + rrule);
  lines.push('END:VEVENT');
  return lines;
}

// 主入口：events → {ics, stats}。输出按 (day, start, end, title, notes, id) 排序
// ——导出确定性（与输入顺序无关；系列组按 firstDay+title+seriesKey 全序），
// 往返对账与文件快照友好。stats 是诚实边界的量化留档。
export function buildIcs(events, {prodId = '-//时序//时序 v2//CN'} = {}) {
  const list = Array.isArray(events) ? events : [];
  const singles = [];                               // 普通单次事件
  const groups = new Map();                         // 系列键 → 实例组
  const stats = {vevents: 0, series: 0, seriesExported: 0, seriesDegraded: 0, allDay: 0, skipped: 0};

  for (const event of list) {
    if (!event || typeof event.title !== 'string' || !event.title.trim() || !validDay(event.day)) {
      stats.skipped++;                              // 垃圾形状如实计数跳过，不硬造日期
      continue;
    }
    const rule = event.recurrence;
    if (rule && rule.index) {                       // 系列落盘实例（index ≥ 1）
      const key = seriesKey(event);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    } else singles.push(event);
  }

  const body = [];
  // 组排序全序键（第 67 轮 fuzz）：firstDay + title 之后以 seriesKey 决胜——
  // 同名同首日不同槽位的两个系列（同名课程的两个班）此前靠稳定排序跟随
  // 输入插入序，「与输入顺序无关」的字节确定性承诺不成立；seriesKey 含
  // 槽位/步进/count，同键即同组（Map 已合并），故此键为全序。
  const groupOrder = group => (group[0].recurrence.firstDay ?? '') + '\u0000' + group[0].title +
    '\u0000' + seriesKey(group[0]);
  for (const group of [...groups.values()].sort((a, b) => groupOrder(a).localeCompare(groupOrder(b)))) {
    stats.series++;
    const rule = group[0].recurrence;
    const anchor = [...group].sort((a, b) => a.recurrence.index - b.recurrence.index)[0];
    if (seriesIntact(group)) {
      const byDayIcs = rule.byDay.map(n => WEEKDAYS[n - 1]).filter(Boolean);
      const rrule = 'FREQ=WEEKLY;INTERVAL=' + rule.interval + ';COUNT=' + rule.count +
        ';BYDAY=' + byDayIcs.join(',');
      body.push(...veventLines(
        {id: '时序-系列-' + rule.firstDay + '-' + rule.byDay.join('-') + '-' +
          rule.interval + 'x' + rule.count + '-' + anchor.start,
          title: anchor.title, notes: anchor.notes, day: rule.firstDay,
          start: anchor.start, end: anchor.end},
        rrule, rule.firstDay));
      stats.seriesExported++;
      stats.vevents++;
    } else {                                        // 改期/跳号/旧数据：诚实退化为逐实例
      stats.seriesDegraded++;
      for (const event of [...group].sort(eventOrder)) {
        if (!exportableTime(event)) { stats.skipped++; continue; }  // 半时段/越界：不硬造 DTEND
        body.push(...veventLines(event));
        stats.vevents++;
      }
    }
  }

  for (const event of singles.sort(eventOrder)) {
    if (!exportableTime(event)) { stats.skipped++; continue; }      // 半时段/越界：不硬造 DTEND
    body.push(...veventLines(event));
    stats.vevents++;
    if (event.start == null || (event.start === 0 && event.end === 1440)) stats.allDay++;
  }

  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:' + prodId, 'CALSCALE:GREGORIAN',
    ...body, 'END:VCALENDAR'];
  return {ics: lines.map(foldLine).join('\r\n') + '\r\n', stats};
}

// 不可往返字段清单（诚实边界，测试逐项锁定）：fixed（外部日历无「不可调整」语义）、
// priority（ICS PRIORITY 是 0-9 会议优先级，与本产品 1-3 语义不同，不硬映射）、
// completed / remindLead / reason / recurring / slot / index / of / label /
// icsSource（导入来源元信息不回写）、semesterStart / semesterWeeks（学期导航
// 概念，.ics 无对应）。系列退化时 RRULE 语义本身丢失（实例数据完整保留）。
// 不可往返映射（形状归一，非字段丢失）：无时刻（start=null）≡ 全天（0–1440）
// → VALUE=DATE 读回 0/1440；标题/备注里的孤立 \r 与 \r\n → RFC TEXT 转义只有
// 字面 \n 一种换行形态，读回一律 \n（格式本身无法区分，第 67 轮 fuzz 注记）。
