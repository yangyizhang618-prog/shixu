// 课程表整页识别的纯决策层（第 33 轮 · 第四周期录入智能二期）。
// 输入是 OCR 的词级结果（文字 + 置信度 + 包围盒），输出是结构化的周课程与
// 每周系列草稿——所有几何与语义决策都在这里，app.mjs 只做接线：
//   截图 → recognizeScreenshotDetailed（词级 OCR）→ looksLikeTimetable（文本快速
//   预检）→ parseTimetableFromWords（网格重建）→ timetableToDrafts（系列草稿）
//   → 待确认区（人工核对）→ 确认（expandRecurrence 按周次范围展开）。
//
// 为什么需要词级坐标：课表是网格，OCR 会把同一表格行的多列课程并成一行文本
// （「高等数学 … 大学英语 … 数据结构」），没有 x 坐标就无法分列。这里用
// 「表头星期标记定列 → 节次/时段行定行 → 列内词按行段聚格」三步重建网格，
// 合并格（一门课跨多个节次行）按内容纵向连贯性判定。
//
// 周次语义（先定后写）：
// - 「1-16周」→ 第 1 到 16 周；「单周」= 第 1/3/5… 周；「双周」= 第 2/4/6… 周；
// - 「2-16周 双周」→ 范围与奇偶叠加（首个可用周 = 范围内第一个双周）；
// - 未标注周次 → 默认整学期（1 到 DEFAULT_SEMESTER_WEEKS），卡片注明请核对；
// - 周次换算日期：学期第 1 周的周一（semesterStart，调用方提供/对话框确认）。
import {addDays, dayDate, validDay} from './engine.mjs?v=59070b1c0319';

export const DEFAULT_SEMESTER_WEEKS = 16;

// 无显式时段时的节次时刻表（每节 45 分钟，典型高校口径；课表自带
// 08:00-09:40 这类时段时优先用课表的）。
export const DEFAULT_PERIOD_TIMES = [
  {start: 8 * 60, end: 8 * 60 + 45},          // 第 1 节
  {start: 8 * 60 + 50, end: 9 * 60 + 35},     // 第 2 节
  {start: 10 * 60, end: 10 * 60 + 45},        // 第 3 节
  {start: 10 * 60 + 50, end: 11 * 60 + 35},   // 第 4 节
  {start: 12 * 60, end: 12 * 60 + 45},        // 第 5 节
  {start: 12 * 60 + 50, end: 13 * 60 + 35},   // 第 6 节
  {start: 14 * 60, end: 14 * 60 + 45},        // 第 7 节
  {start: 14 * 60 + 50, end: 15 * 60 + 35},   // 第 8 节
  {start: 16 * 60, end: 16 * 60 + 45},        // 第 9 节
  {start: 16 * 60 + 50, end: 17 * 60 + 35},   // 第 10 节
  {start: 18 * 60 + 30, end: 19 * 60 + 15},   // 第 11 节
  {start: 19 * 60 + 20, end: 20 * 60 + 5}     // 第 12 节
];

const WEEKDAY_CHARS = '一二三四五六日天';
const weekdayNumber = char => { const index = WEEKDAY_CHARS.indexOf(char); return index === 6 ? 7 : index + 1; };
const WEEKDAY_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
export const weekdayLabel = weekday => WEEKDAY_LABELS[weekday - 1] ?? '?';
const TIME_RANGE = /(\d{1,2})[:：](\d{2})\s*[-–—_~至]\s*(\d{1,2})[:：](\d{2})/;
const PERIOD_LABEL = /第\s*([0-9０-９]+|[一二三四五六七八九十]+)\s*(?:[-–—_~至]\s*([0-9０-９]+|[一二三四五六七八九十]+)\s*)?节/;
const toInt = value => {
  if (/[0-9０-９]/.test(value[0])) return parseInt(value.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)), 10);
  const digits = {一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10};
  if (value === '十') return 10;
  if (value.startsWith('十')) return 10 + (digits[value[1]] ?? 0);
  if (value.includes('十')) return (digits[value[0]] ?? 1) * 10 + (digits[value.at(-1)] ?? 0);
  return digits[value] ?? 0;
};
const median = values => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

// 文本级快速预检（便宜，先于网格重建跑）：必须同时满足——
// ① 某一行出现 ≥2 个不同的星期标记（表头行形态）；
// ② 全文有节次标记（第X-Y节）或周次范围（1-16周）。
// 聊天截图「周三交作业周四开会」有 ② 无 ①……不，它有两个星期标记但既无节次也无
// 周次范围，被 ② 拦下；「每周三例会」单标记被 ① 拦下。
export function looksLikeTimetable(text) {
  const lines = String(text).split(/\r\n?|\n/);
  let headerLike = false;
  for (const line of lines) {
    const found = [...line.matchAll(/(?:星期|周|礼拜)([一二三四五六日天])/g)].map(match => match[1]);
    if (new Set(found).size >= 2) { headerLike = true; break; }
  }
  if (!headerLike) return false;
  return PERIOD_LABEL.test(text) || /\d\s*[-–—_~至]\s*\d+\s*周/.test(text);
}

// 周次标记解析：文本片段 → {from, to, parity: 'all'|'odd'|'even'} 或 null。
// 「第」前缀、OCR 把连字符读成下划线都接受；范围超出学期按学期周数夹紧。
export function parseWeeksToken(text, semesterWeeks = DEFAULT_SEMESTER_WEEKS) {
  const parity = /双周/.test(text) ? 'even' : /单周/.test(text) ? 'odd' : 'all';
  const range = text.match(/(\d+)\s*[-–—_~至]\s*(\d+)\s*周/);
  if (range) {
    const from = Math.max(1, parseInt(range[1], 10));
    const to = Math.min(semesterWeeks, parseInt(range[2], 10));
    return from <= to ? {from, to, parity} : null;
  }
  if (/单周|双周/.test(text)) return {from: 1, to: semesterWeeks, parity};
  const single = text.match(/(\d+)\s*周/);
  if (single) {
    const week = parseInt(single[1], 10);
    return week >= 1 && week <= semesterWeeks ? {from: week, to: week, parity: 'all'} : null;
  }
  return null;
}

// ---------- 网格重建 ----------

// 词按纵向聚成文本行（OCR 的 blocks/lines 结构不同源，这里以 y 中心自聚，
// 与上游形状解耦）。输入词形状：{text, confidence, x0, y0, x1, y1}。
function clusterLines(words) {
  const height = median(words.map(word => word.y1 - word.y0)) || 20;
  const sorted = [...words].sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const lines = [];
  for (const word of sorted) {
    const center = (word.y0 + word.y1) / 2;
    const line = lines.at(-1);
    if (line && Math.abs(center - line.center) <= height * 0.7) {
      line.words.push(word);
      line.center = (line.center * (line.words.length - 1) + center) / line.words.length;
    } else {
      lines.push({center, words: [word]});
    }
  }
  for (const line of lines) line.words.sort((a, b) => a.x0 - b.x0);
  return lines;
}

// 表头行：含 ≥2 个不同星期标记的文本行。星期标记可能被 OCR 拆成两个词
// （「星期」「一」），也可能合成一个词（「周一」）——按词序配对识别，
// 返回 [{weekday, x}]（列锚点，x 为标记中心）。
function headerColumns(lines) {
  for (const line of lines) {
    const marks = [];
    for (let i = 0; i < line.words.length; i++) {
      const word = line.words[i];
      let match = word.text.match(/^(?:星期|周|礼拜)([一二三四五六日天])$/);
      if (match) { marks.push({weekday: weekdayNumber(match[1]), x: (word.x0 + word.x1) / 2}); continue; }
      // 前缀词 + 单字词的拆分形态：「星期」「一」。
      if (/^(?:星期|周|礼拜)$/.test(word.text) && line.words[i + 1]?.text.match(/^[一二三四五六日天]$/)) {
        const next = line.words[i + 1];
        marks.push({weekday: weekdayNumber(next.text), x: (word.x0 + next.x1) / 2});
        i++;
      }
    }
    const unique = new Map();
    for (const mark of marks) if (!unique.has(mark.weekday)) unique.set(mark.weekday, mark);
    if (unique.size >= 2) return {y: line.center, columns: [...unique.values()].sort((a, b) => a.x - b.x)};
  }
  return null;
}

// 主入口：词级 OCR 结果 → 网格与单元格。识别不出课表（无表头/无行锚点/无有效
// 单元格）返回 null，调用方回落到普通截图整理路径。
export function parseTimetableFromWords(words, {periodTimes = DEFAULT_PERIOD_TIMES} = {}) {
  const usable = words.filter(word => typeof word?.text === 'string' && word.text.trim() &&
    Number.isFinite(word.x0) && Number.isFinite(word.y0) && Number.isFinite(word.x1) && Number.isFinite(word.y1));
  if (usable.length < 6) return null;
  const lines = clusterLines(usable);
  const header = headerColumns(lines);
  if (!header) return null;
  // 锚点形态词（节次标记 / 显式时段）天然属于时段列——先全局收集，用其右缘推
  // 第一教学列的左界。不能把首列左界设为 -∞：那会把时段列的「第1-2节」吞进
  // 星期一列、污染单元格标题。没有锚点词则无行可分，直接放弃。
  const anchorWordOf = word => {
    const time = word.text.match(TIME_RANGE);
    if (time) {
      const start = parseInt(time[1], 10) * 60 + parseInt(time[2], 10);
      const end = parseInt(time[3], 10) * 60 + parseInt(time[4], 10);
      return start < end && end <= 24 * 60 ? {start, end, explicit: true} : null;
    }
    const period = word.text.match(PERIOD_LABEL);
    if (period) {
      const from = toInt(period[1]);
      const to = period[2] ? toInt(period[2]) : from;
      if (from >= 1 && to >= from && to <= periodTimes.length)
        return {start: periodTimes[from - 1].start, end: periodTimes[to - 1].end, explicit: false};
    }
    return null;
  };
  const anchorWords = usable.map(word => ({word, info: anchorWordOf(word)}))
    .filter(item => item.info && (item.word.x0 + item.word.x1) / 2 < header.columns[0].x);
  if (!anchorWords.length) return null;
  const timeRight = Math.max(...anchorWords.map(item => item.word.x1));
  const gaps = header.columns.slice(1).map((column, index) => column.x - header.columns[index].x);
  const columnGap = median(gaps) || 260;
  // 第一教学列左界：时段列右缘与首列锚点之间；末列右界对称收边（挡住右侧备注列）。
  const firstLeft = Math.min(timeRight + 40, header.columns[0].x - columnGap * 0.4);
  const lastRight = header.columns.at(-1).x + columnGap * 0.75;
  const columns = header.columns.map((column, index) => ({
    weekday: column.weekday,
    left: index === 0 ? firstLeft : (header.columns[index - 1].x + column.x) / 2,
    right: index === header.columns.length - 1 ? lastRight : (column.x + header.columns[index + 1].x) / 2
  }));
  // 行锚点：锚点词按 y 聚成表格行。同一表格行的「第1-2节」与「08:00-09:40」常被
  // 读成两条文本行（y 差一条行高左右）——纵向相近的合成一个锚点，显式时段覆盖
  // 节次默认时刻。
  const raw = anchorWords.map(item => ({y: (item.word.y0 + item.word.y1) / 2, ...item.info}))
    .sort((a, b) => a.y - b.y);
  const anchors = [];
  for (const item of raw) {
    const last = anchors.at(-1);
    if (last && item.y - last.y <= 60) {
      if (item.explicit) { last.start = item.start; last.end = item.end; last.explicit = true; }
      last.y = (last.y + item.y) / 2;
    } else anchors.push({...item});
  }
  if (anchors.length < 1) return null;

  // 行段边界：相邻锚点的中点；首段上界压到表头行下方（表头词不进单元格）。
  const height = median(usable.map(word => word.y1 - word.y0)) || 20;
  const bounds = anchors.map((anchor, index) => index === anchors.length - 1 ? Infinity :
    (anchor.y + anchors[index + 1].y) / 2);
  const topLimit = header.y + height;
  const segmentOf = word => {
    const center = (word.y0 + word.y1) / 2;
    if (center < topLimit) return -1;
    for (let index = 0; index < anchors.length; index++) if (center < bounds[index]) return index;
    return anchors.length - 1;
  };

  // 列内分词 → 按行段归组 → 相邻段内容纵向连贯（间距小于段高六成）时合并：
  // 合并格（一门课跨多个节次行）的判定。
  const segmentHeight = anchors.length > 1 ? median(anchors.slice(1).map((anchor, index) => anchor.y - anchors[index].y)) || 90 : 90;
  const cells = [];
  const issues = [];
  for (const column of columns) {
    const inColumn = usable.filter(word => {
      const center = (word.x0 + word.x1) / 2;
      return center >= column.left && center < column.right;
    }).map(word => ({word, segment: segmentOf(word)})).filter(item => item.segment >= 0)
      .sort((a, b) => (a.word.y0 + a.word.y1) / 2 - (b.word.y0 + b.word.y1) / 2);
    if (!inColumn.length) continue;
    const groups = [];
    for (const item of inColumn) {
      const group = groups.at(-1);
      const center = (item.word.y0 + item.word.y1) / 2;
      if (group && item.segment === group.segments.at(-1) + 1 && center - group.bottom <= segmentHeight * 0.6) {
        group.words.push(item.word);
        group.segments.push(item.segment);
        group.bottom = Math.max(group.bottom, item.word.y1);
      } else if (group && item.segment === group.segments.at(-1)) {
        group.words.push(item.word);
        group.bottom = Math.max(group.bottom, item.word.y1);
      } else {
        groups.push({words: [item.word], segments: [item.segment], bottom: item.word.y1});
      }
    }
    for (const group of groups) {
      const first = anchors[group.segments[0]];
      const last = anchors[group.segments.at(-1)];
      const textLines = clusterLines(group.words).map(line => line.words.map(word => word.text).join(''));
      // 第 38 轮 fuzz：行锚时段沿 y 倒置（OCR 错序/物理不可能的课表）会让合并格
      // 起止颠倒——不产出这种格子，进核对项请人工裁决（同「未识别课程名」路径）。
      if (first.start >= last.end) {
        issues.push({weekday: column.weekday, start: first.start, end: last.end,
          note: '时段起止颠倒（' + textLines.join(' / ').slice(0, 20) + '），请手工核对'});
        continue;
      }
      const parsed = parseCellText(textLines);
      const confidenceWord = group.words.filter(word => Number.isFinite(word.confidence));
      const base = confidenceWord.length ?
        confidenceWord.reduce((sum, word) => sum + word.confidence, 0) / confidenceWord.length : 60;
      if (!parsed.title) {
        issues.push({weekday: column.weekday, start: first.start, end: last.end,
          note: '未识别出课程名（' + textLines.join(' / ').slice(0, 20) + '），请手工补录'});
        continue;
      }
      const cell = {weekday: column.weekday, start: first.start, end: last.end,
        title: parsed.title, room: parsed.room, weeks: parsed.weeks,
        confidence: Math.round(base - (first.explicit ? 0 : 8) - (parsed.weeks ? 0 : 10)),
        merged: group.segments.length > 1};
      if (!parsed.weeks) cell.issue = '未标注周次，按整学期处理，请核对';
      if (cell.confidence < 55) cell.issue = (cell.issue ? cell.issue + '；' : '') + '识别把握较低，请核对';
      cells.push(cell);
    }
  }
  if (!cells.length) return null;
  cells.sort((a, b) => a.weekday - b.weekday || a.start - b.start);
  return {columns: columns.map(column => column.weekday), rows: anchors.length, cells, issues};
}

// 单元格文本行 → {title, room, weeks}。课程名 = 第一条 ≥2 个汉字的行（排除
// 周次/教室形态）；教室 = 含楼场馆藏或「教+编号」形态的行；周次交给 parseWeeksToken。
function parseCellText(textLines) {
  const weeks = parseWeeksToken(textLines.join(' '));
  const weeksLine = index => parseWeeksToken(textLines[index]);
  let title = null;
  let room = null;
  for (let index = 0; index < textLines.length; index++) {
    const line = textLines[index];
    if (weeksLine(index)) continue;
    const han = (line.match(/\p{Script=Han}/gu) || []).length;
    if (!title && han >= 2 && !/^(?:教|图|实验)[\p{Script=Han}]*\d|楼|场|馆$/.test(line)) {
      title = line.replace(/\s+/g, '');
      continue;
    }
    if (!room && (/[教室楼场馆藏]/.test(line) || /^(?:[A-Z]\d?|\d+)-\d+$/.test(line))) room = line.replace(/\s+/g, '');
  }
  return {title, room, weeks};
}

// ---------- 学期锚点与周次（第 41 轮 · 课表识别二期） ----------

// 事件集合 → 学期锚点集合（第 1 周周一，去重升序）。锚点来自系列实例的
// recurrence.semesterStart（第 41 轮起落盘；旧数据没有该键就不参与——
// 周导航对旧数据诚实不显示，不做「猜测的锚点」）。
export function semesterAnchors(events) {
  const anchors = new Set();
  for (const event of Array.isArray(events) ? events : []) {
    const rule = event?.recurrence;
    if (rule && typeof rule.semesterStart === 'string' && validDay(rule.semesterStart))
      anchors.add(rule.semesterStart);
  }
  return [...anchors].sort();
}

// 学期总周数：该锚点下所有系列推算出的最大末周（firstWeek + (count-1)×interval）。
// 无系列时回退 DEFAULT_SEMESTER_WEEKS。
export function semesterTotalWeeks(events, anchor) {
  let total = 0;
  for (const series of groupSeries(Array.isArray(events) ? events : [], anchor)) {
    const last = series.firstWeek + (series.count - 1) * series.interval;
    if (last > total) total = last;
  }
  return total || DEFAULT_SEMESTER_WEEKS;
}

// 锚点选择（跨学期并存规则，先定后写）：取「覆盖目标日」的学期——
// anchor ≤ day 且周次不超过该学期总周数；多个覆盖（数据异常，正常落盘不会
// 发生）取最近起点；无覆盖返回 null（目标日在任何学期之外，不显示周次）。
export function semesterForDay(events, day) {
  const anchors = semesterAnchors(events);
  let hit = null;
  for (const anchor of anchors) {
    const week = semesterWeek(anchor, day, semesterTotalWeeks(events, anchor));
    if (week && (!hit || anchor > hit.anchor)) hit = {anchor, week};
  }
  return hit ? {anchor: hit.anchor, ...hit.week} : null;
}

// 周次推导（纯日期数学）：day 在学期内返回 {week, total}，学期前/后返回 null。
// 周期是「周一到周日」：week = floor((day − anchor) / 7) + 1，anchor 必须是周一
// （落盘前 timetableToDrafts 已归整；防御起见这里再归整一次，非周一锚点向前归整）。
export function semesterWeek(anchor, day, total = DEFAULT_SEMESTER_WEEKS) {
  if (typeof anchor !== 'string' || !validDay(anchor) || typeof day !== 'string' || !validDay(day))
    return null;
  const weekday = (dayDate(anchor).getDay() + 6) % 7;
  const monday = weekday ? addDays(anchor, -weekday) : anchor;
  const diff = Math.round((dayDate(day) - dayDate(monday)) / 86400000);
  if (diff < 0) return null;
  const week = Math.floor(diff / 7) + 1;
  if (!Number.isInteger(total) || total < 1) return null;
  return week <= total ? {week, total} : null;
}

// 系列分组：同一张课表确认落盘的系列实例共享 recurrence 的
// firstDay/count/interval/semesterStart 与 title（改期实例 slot 保留原时段、
// index 不变，不影响分组）。返回每系列的结构化推算结果。
function groupSeries(events, anchor) {
  const groups = new Map();
  for (const event of events) {
    const rule = event?.recurrence;
    if (!rule || !rule.firstDay || rule.semesterStart !== anchor) continue;
    const weekday = Array.isArray(rule.byDay) ? rule.byDay[0] : null;
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) continue;
    // 第 45 轮风暴：键必须含槽位——同名、同首日、同周结构的两个不同时段系列
    // （先取消系列再两次贴不同版课表、两份草稿先后确认就会造出来）若并成
    // 一个格子，勾一行「调整」会移除全部实例而清单只显示其中一个槽位，其余
    // 是用户看不见的静默移除；且合并格的槽位取决于事件顺序，同一状态两次对比
    // 可能显示不同。同名不同时段分行呈现（取消行点明各自次数），与「同名多
    // 课次按 (weekday,start) 分行配对」的既有设计一致。
    const key = rule.firstDay + '|' + rule.count + '|' + rule.interval + '|' + event.title +
      '|' + (rule.slot?.start ?? event.start) + '|' + (rule.slot?.end ?? event.end);
    const group = groups.get(key) ?? {key, title: event.title, weekday, firstDay: rule.firstDay,
      count: rule.count ?? 1, interval: rule.interval ?? 1,
      start: rule.slot?.start, end: rule.slot?.end, ids: []};
    group.ids.push(event.id);
    if (group.start == null && Number.isInteger(event.start)) { group.start = event.start; group.end = event.end; }
    groups.set(key, group);
  }
  return [...groups.values()].map(group => {
    const offset = Math.round((dayDate(group.firstDay) - dayDate(anchor)) / 86400000) - (group.weekday - 1);
    group.firstWeek = Math.floor(offset / 7) + 1;
    group.parity = group.interval === 2 ? (group.firstWeek % 2 === 1 ? 'odd' : 'even') : 'all';
    return group;
  }).filter(group => Number.isInteger(group.firstWeek) && group.firstWeek >= 1 && group.count >= 1);
}

// 落盘系列 → 课程格（调课对比的既有侧输入，与 OCR 格子同形状）：
// {ids, weekday, start, end, title, weeks:{from,to,parity}}。无有效时段（start/end
// 非整数）的系列不参与对比——对比的意义就在时段，没有时段无从比起。
export function seriesCells(events, anchor) {
  return groupSeries(Array.isArray(events) ? events : [], anchor)
    .filter(series => Number.isInteger(series.start) && Number.isInteger(series.end) && series.start < series.end)
    .map(series => ({ids: series.ids, weekday: series.weekday, start: series.start, end: series.end,
      title: series.title, weeks: {from: series.firstWeek,
        to: series.firstWeek + (series.count - 1) * series.interval, parity: series.parity}}));
}

// ---------- 调课差异对比（第 41 轮） ----------

// 既有课程格 × 新课表格子 → 结构化差异。配对规则（先定后写，不猜）：
// - 匹配单位是「同名课次」：title 规范化（去空白）相同的格子按 (weekday, start)
//   排序一一同行配对；
// - 配对双方 weekday/start/end/weeks 全同 → unchanged；任一不同 → changed
//   （from → to，应用 = 移除旧系列 + 生成新系列草稿）；
// - 新表多出的课次 → added；既有侧多出的 → removed；
// - 新表里识别把握不足的格子（confidence < 55 或带 issue）不参与配对——
//   明示 unmatched「无法对应（识别把握低）」，由用户核对，绝不猜它是新增还是调整。
// 输出四类清单 + unchanged 计数，全部按 title 稳定排序（渲染顺序确定）。
const normalizeTitle = value => String(value ?? '').replace(/\s+/g, '');
// 最长公共子序列（课名长度 ≤ 十几字，O(n²) 足够）。
const lcsLength = (a, b) => {
  if (!a || !b) return 0;
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const next = [0];
    for (let j = 1; j <= b.length; j++)
      next[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], next[j - 1]);
    prev = next;
  }
  return prev[b.length];
};
// OCR 对同一门课的两张截图可能读出近形名（第 41 轮实测：「数据结构」在一张图
// 读作「数据结构结」、「体育课」的格子与教室并成「体育体育馆课」）——完全按
// 相等配对会把没调的课整批报成新增+取消。同名判定 = 精确相等，或最短侧 ≥2 字
// 且最长公共子序列覆盖最短侧 ≥60% 的近形匹配；配对结果仍逐行呈现给用户勾选，
// 不静默。组名取既有侧标题（相似匹配的格子挂到既有组下，配对自然发生）。
const titleGroup = (incomingTitle, existingTitles) => {
  if (existingTitles.includes(incomingTitle)) return incomingTitle;
  let best = null;
  let bestScore = 0;
  for (const title of existingTitles) {
    const shorter = Math.min(incomingTitle.length, title.length);
    if (shorter < 2) continue;
    const lcs = lcsLength(incomingTitle, title);
    // 第 45 轮风暴：较短侧「完全包含」是缩写归组（「毛概」⊂「毛泽东思想概论」、
    // 「自习」⊂「图书馆自习」），任意长度差都算同一门课；「部分重叠」只是近形
    // （「数据结构」→「数据结构结」），必须两侧长度接近。若部分重叠也只按较短
    // 侧归一，「概率论」会以 2/3≈0.67 挂到「毛泽东思想概论」名下，产出跨课程
    // 的「调整」行——默认勾选，应用即静默取消整个毛概系列。
    const longer = Math.max(incomingTitle.length, title.length);
    const score = lcs === shorter ? 1 : lcs / longer;
    if (score > bestScore) { bestScore = score; best = title; }
  }
  return bestScore >= 0.6 ? best : null;
};
export function diffTimetable(existingCells, incomingCells) {
  const incoming = (Array.isArray(incomingCells) ? incomingCells : []).filter(cell => cell && cell.title);
  const lowConfidence = cell => cell.confidence != null && cell.confidence < 55 || cell.issue;
  const unmatched = incoming.filter(lowConfidence)
    .map(cell => ({title: cell.title, weekday: cell.weekday, start: cell.start, end: cell.end,
      note: cell.issue || '识别把握较低'}));
  const comparable = incoming.filter(cell => !lowConfidence(cell));
  const byTitle = cells => {
    const map = new Map();
    for (const cell of cells) {
      // 第 45 轮 fuzz：既有侧直灌垃圾格子（null/无标题）不得崩——与 incoming
      // 侧同一条防线（生产路径 seriesCells 形状本就合法，这是对导出函数自身
      // 的防御，R38 同型）。无标题无从配对，直接不参与。
      if (!cell || !cell.title) continue;
      const title = normalizeTitle(cell.title);
      if (!map.has(title)) map.set(title, []);
      map.get(title).push(cell);
    }
    for (const list of map.values()) list.sort((a, b) => a.weekday - b.weekday || a.start - b.start);
    return map;
  };
  const existingMap = byTitle(Array.isArray(existingCells) ? existingCells : []);
  const existingTitles = [...existingMap.keys()];
  // incoming 侧按近形归组挂到既有标题下（组名可能不是它自己的字面标题）；
  // 低置信格子的归组结果同时进 unmatchedTitles——保护同组既有课不进 removed。
  const unmatchedTitles = new Set();
  for (const cell of unmatched)
    unmatchedTitles.add(titleGroup(normalizeTitle(cell.title), existingTitles) ?? normalizeTitle(cell.title));
  const incomingMap = new Map();
  for (const cell of comparable) {
    const group = titleGroup(normalizeTitle(cell.title), existingTitles) ?? normalizeTitle(cell.title);
    if (!incomingMap.has(group)) incomingMap.set(group, []);
    incomingMap.get(group).push(cell);
  }
  // 第 45 轮 fuzz：incoming 组内同样按 (weekday, start) 归位——既有侧 byTitle 排
  // 序而 incoming 原先保持读入序（网格行优先 = 时刻优先），同名多时段课（周一
  // 晚 + 周四早）两条序错开，同一批格子与自身对比也错位配对、报虚假「调整」
  // （默认勾选下整组无谓重建）。两侧同序后自反性成立：同批次必全「不变」。
  for (const list of incomingMap.values()) list.sort((a, b) => a.weekday - b.weekday || a.start - b.start);
  const added = [];
  const removed = [];
  const changed = [];
  let unchanged = 0;
  const sameSlot = (a, b) => a.weekday === b.weekday && a.start === b.start && a.end === b.end;
  // 周次比较按「有效周」归一（首个有效周 + 有效周数），不比原始 from/to 尾数：
  // 「1-16周单周」的有效末周是 15，落盘推算侧的 to 也是 15，但下一张同款课表
  // OCR 出的还是 1-16——按原始数字比会把没调课的单周课误报成「调整」。
  // parity 缺失（格子无周次标注）按整学期口径，两侧缺一侧即视为不同。
  const effectiveWeeks = weeks => {
    if (!weeks || !Number.isInteger(weeks.from) || !Number.isInteger(weeks.to)) return null;
    let first = null;
    let count = 0;
    for (let week = weeks.from; week <= weeks.to; week++) {
      const parityOk = weeks.parity !== 'odd' && weeks.parity !== 'even' ||
        (weeks.parity === 'odd' ? week % 2 === 1 : week % 2 === 0);
      if (!parityOk) continue;
      if (first === null) first = week;
      count++;
    }
    return count > 0 ? {first, count} : null;
  };
  const sameWeeks = (a, b) => {
    const left = effectiveWeeks(a.weeks);
    const right = effectiveWeeks(b.weeks);
    return left && right ? left.first === right.first && left.count === right.count : left === right;
  };
  const titles = [...new Set([...existingMap.keys(), ...incomingMap.keys()])].sort();
  for (const title of titles) {
    const oldCells = existingMap.get(title) ?? [];
    const newCells = incomingMap.get(title) ?? [];
    // 第 45 轮风暴：同槽位（星期+时段全同）先配对，余项再按 (weekday,start) 序
    // 位置配对。部分应用后重贴同一张表时，既有组只剩残项——如英语周一课已随
    // 调课移除（新时段草稿待确认）、只剩周四课，来表有周一+周四：纯位置配对
    // 会把不变的周四课报成「调整（周四→周一）+ 新增（周四）」，默认勾选应用
    // 即无谓拆掉整组重建、草稿不确认则整门课消失。两侧齐全同序时槽位优先与
    // 位置配对结果一致，只在残组时给出正确配对。
    const takenOld = new Set();
    const slotPair = new Map();
    newCells.forEach((newCell, newIndex) => {
      const oldIndex = oldCells.findIndex((oldCell, i) => !takenOld.has(i) && sameSlot(oldCell, newCell));
      if (oldIndex >= 0) { takenOld.add(oldIndex); slotPair.set(newIndex, oldIndex); }
    });
    const restOld = oldCells.map((cell, index) => index).filter(index => !takenOld.has(index));
    const restNew = newCells.map((cell, index) => index).filter(index => !slotPair.has(index));
    const emit = (oldCell, newCell) => {
      if (oldCell && newCell) {
        if (sameSlot(oldCell, newCell) && sameWeeks(oldCell, newCell)) unchanged++;
        else changed.push({from: oldCell, to: newCell});
      } else if (newCell) added.push(newCell);
      else if (!unmatchedTitles.has(title)) removed.push(oldCell);
    };
    // 行序保持两侧 (weekday,start) 序：槽位对按新侧序输出，残项位置配对随后。
    for (const [newIndex, oldIndex] of slotPair) emit(oldCells[oldIndex], newCells[newIndex]);
    for (let index = 0; index < Math.max(restOld.length, restNew.length); index++)
      emit(restOld[index] === undefined ? null : oldCells[restOld[index]],
        restNew[index] === undefined ? null : newCells[restNew[index]]);
  }
  return {added, removed, changed, unmatched, unchanged};
}

// ---------- 系列草稿 ----------

// 结构化课程 → 每周系列草稿（复用既有系列机制：freq weekly + byDay；单双周用
// interval 2 步进，周次范围决定首次日期与展开次数 recurrence.count）。
// semesterStart 是第 1 周周一（非周一时向前归整到所在周周一）。
export function timetableToDrafts(cells, {semesterStart, semesterWeeks = DEFAULT_SEMESTER_WEEKS,
  priority = 2, idFactory = () => crypto.randomUUID()} = {}) {
  // 第 38 轮 fuzz：'2026-13-45' 过正则但 dayDate 是 Invalid Date → 周一锚点会算出
  // 'NaN-NaN-NaN'。用 engine 的 validDay（正则 + 往返一致）做语义校验。
  if (typeof semesterStart !== 'string' || !validDay(semesterStart)) return {drafts: [], issues: ['学期起始日期无效']};
  const weekday = (dayDate(semesterStart).getDay() + 6) % 7;
  const week1Monday = weekday ? addDays(semesterStart, -weekday) : semesterStart;
  const drafts = [];
  const issues = [];
  for (const cell of cells) {
    // 第 38 轮 fuzz：直灌垃圾格子（星期/时段/标题形状非法）不进草稿——NaN 日期、
    // 越界时段、空标题会在确认落盘时才炸，提前按核对项拦下（生产路径来自网格
    // 重建，形状本就合法，这里是对导出函数自身的防御）。
    const shapeOk = Number.isInteger(cell?.weekday) && cell.weekday >= 1 && cell.weekday <= 7 &&
      Number.isInteger(cell.start) && Number.isInteger(cell.end) &&
      cell.start >= 0 && cell.end <= 1440 && cell.start < cell.end &&
      typeof cell.title === 'string' && cell.title.trim();
    if (!shapeOk) {
      issues.push('「' + (typeof cell?.title === 'string' && cell.title.trim() ? cell.title : '未识别课程') +
        '」的星期或时间无效，请手工补录');
      continue;
    }
    const weeks = cell.weeks ?? {from: 1, to: semesterWeeks, parity: 'all'};
    let firstWeek = -1;
    let count = 0;
    for (let week = weeks.from; week <= weeks.to; week++) {
      const parityOk = weeks.parity === 'all' || (weeks.parity === 'odd' ? week % 2 === 1 : week % 2 === 0);
      if (!parityOk) continue;
      if (firstWeek < 0) firstWeek = week;
      count++;
    }
    if (firstWeek < 0) { issues.push('「' + cell.title + '」的周次范围无有效周，请核对'); continue; }
    const firstDay = addDays(week1Monday, (firstWeek - 1) * 7 + (cell.weekday - 1));
    const parityLabel = weeks.parity === 'odd' ? '单周' : weeks.parity === 'even' ? '双周' : '';
    const label = (parityLabel || '每周') + WEEKDAY_LABELS[cell.weekday - 1];
    drafts.push({
      id: idFactory(), title: cell.title, day: firstDay, start: cell.start, end: cell.end,
      fixed: true, priority,
      recurrence: {label, freq: 'weekly', byDay: [cell.weekday], interval: weeks.parity === 'all' ? 1 : 2,
        firstDay, count, semesterStart: week1Monday},
      notes: [cell.room, '第 ' + weeks.from + (weeks.to > weeks.from ? '-' + weeks.to : '') + ' 周' +
        (weeks.parity === 'all' ? '' : ' · ' + parityLabel)].filter(Boolean).join(' · '),
      reason: '课程表识别' + (cell.issue ? '（' + cell.issue + '）' : '，请核对时间与周次')
    });
  }
  return {drafts, issues};
}
