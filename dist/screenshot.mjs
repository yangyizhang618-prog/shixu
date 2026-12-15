import {normalizeCompactTimes, addDays, findTimeReference, minutes, parseTasks, locateDay, splitAppointments, extractDuration, stripUrgency, capTitle, markerOnlyPiece, dateTokens} from './engine.mjs?v=59070b1c0319';

const label = /(?:提交截止(?:于|时间|日期)?|最后提交(?:时间|日期)?|最晚(?:提交|上交|交)?(?:时间|日期)?|提交期限|提交时间|应交时间|(?:截止|截至)(?:时间|日期)?|(?:到期|满期)(?:日|时间|日期)?|deadline|\bddl\b|due(?:\s+(?:date|by|on))?|\b(?:by|before|until)\b)/i;
const submitted = /已提交|已完成|已批改|已结束|已过期|\b(?:submitted|completed|closed|graded)\b/i;
const waiting = /未提交|待提交|未完成|待完成|进行中|\b(?:not submitted|in progress|to do|pending)\b/i;
const interfaceLabel = /^(?:(?:全部|我的|课程|近期|当前)?(?:作业(?:列表|中心)?|待办(?:事项)?|任务(?:列表|中心)?)|课程|首页|返回|搜索|筛选|状态|操作|详情|提交|查看(?:详情)?|作业详情|作业名称|任务名称|名称|未开始|日期|标题|homework|assignments?|dashboard|details|course|status|view|submit|all|next|previous)$/i;
const taskWords = /作业|习题|练习|测验|测试|考试|预习|复习|阅读|背诵|提交|提交材料|交付|撰写|整理|完成|答题|答辩|实验|论文|报告|订正|背单词|写(?:信|邮件|总结|代码|文档)|开会|会议|培训|打电话|预约|上课|缴费|交费|\b(?:assignment|homework|quiz|paper|worksheet|exam|review|finish|submit|read|write|complete|study|study guide|meeting)\b/i;
const assignment = /作业|习题|练习|测验|实验|论文|报告|\b(?:assignment|homework|quiz|paper|worksheet)\b/i;
const bullet = /^(?:[-*•·▪☐□]|\d{1,2}[.、)）]|[（(][一二三四五六七八九十0-9]{1,3}[)）]|[一二三四五六七八九十]{1,3}、)\s*/;
const timeToken = /(?:(?:凌晨|上午|早上|中午|下午|傍晚|晚上)\s*)?(?:\d{1,2}:\d{2}|[0-9零一二三四五六七八九十两]{1,3}(?:点|时)(?:半|[0-9零一二三四五六七八九十两]{1,3}分?)?)/;
function normalizeLine(line) {
  return normalizeCompactTimes(line.normalize('NFKC')).replace(/\p{Cf}/gu, '')
    .replace(/(?<=[\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, '')
    .replace(/(\d)\s*:\s*(\d{2})(?!\d)/g, '$1:$2')
    .replace(/\s+/g, ' ').trim();
}

function deadlineAt(text, date) {
  if (!date?.day) return null;
  const dayWord = text.slice(date.index, date.index + date.length);
  const tail = text.slice(date.index + date.length).trimStart();
  const period = {'今晚': '晚上', '明晚': '晚上', '今早': '上午', '明早': '上午', '今晨': '凌晨', '明晨': '凌晨'}[dayWord];
  const clockText = period && !/^(?:凌晨|早上|上午|中午|下午|傍晚|晚上)/.test(tail) ? period + tail : tail;
  const english = clockText.match(/^(\d{1,2}):(\d{2})\s*([ap])\.?m\.?\b/i);
  const midnight = /^24:00\b/.test(clockText);
  let minute = midnight ? 1440 : findTimeReference(clockText);
  // 「明晚之前给妈打电话」：只有时段词没有钟点时，按该时段的起点算截止。
  if (minute === null) {
    const bare = /^(凌晨|上午|早上|中午|下午|傍晚|晚上)/.exec(clockText);
    if (bare) minute = {凌晨: 300, 上午: 720, 早上: 480, 中午: 720, 下午: 840, 傍晚: 1080, 晚上: 1080}[bare[1]];
  }
  if (english && +english[1] >= 1 && +english[1] <= 12 && +english[2] < 60) {
    minute = ((+english[1] % 12) + (english[3].toLowerCase() === 'p' ? 12 : 0)) * 60 + +english[2];
  }
  return {day: date.day, minute};
}

function deadlineLine(line, base, tableHasDeadline) {
  const marker = line.match(label);
  let date = locateDay(line, base);
  if (marker) {
    const markerEnd = marker.index + marker[0].length;
    const suffix = locateDay(line.slice(markerEnd), base);
    if (suffix) date = {...suffix, index: markerEnd + suffix.index};
    else if (date) {
      let next;
      while ((next = locateDay(line.slice(date.index + date.length, marker.index), base))) {
        date = {...next, index: date.index + date.length + next.index};
      }
    }
  }
  // by/before 后面没有日期时多半是普通英文，不当截止标记。
  if (marker && !date && /^(?:by|before|until)$/i.test(marker[0].trim())) return null;
  const tail = date ? line.slice(date.index + date.length) : '';
  // 「周五之前给妈打电话」「周五晚上11点前交」：日期（可带钟点）后面紧跟「之前/前」就是截止。
  const dueAfterDate = date && new RegExp('^\\s*(?:(?:凌晨|上午|早上|中午|下午|傍晚|晚上)\\s*)?' +
    '(?:\\d{1,2}:\\d{2}|[0-9零一二三四五六七八九十两]{1,3}(?:点|时)(?:半|[0-9零一二三四五六七八九十两]{1,3}分?)?)?\\s*' +
    '(?:之前|以前|前(?![台门后往进来排面额提程景方世言夕]))').test(tail);
  // 「下周一交报告」「月底交房租」：日期后面紧跟提交/缴纳类动词时，这个日期就是截止日。
  // 动词后跟数字也算（「12月20日交2026年度总结」），标题里的年份/编号不截断截止语义。
  // 中英混排截图里「12月20日 submit final report」的英文提交动词同样表示截止。
  const submitVerbs = '补交|递交|提交|上交|交付|缴纳|缴费|交费|交|缴|完成|上传|付|submit|hand\\s*in|turn\\s*in';
  const submitAfterDate = date && new RegExp('^\\s*(?:(?:凌晨|上午|早上|中午|下午|傍晚|晚上)\\s*)?(?:' + submitVerbs + ')\\s*[\\p{L}\\d]', 'u')
    .test(tail);
  // 「期末paper 12月18号交」：动词收尾但事名写在前面，同样是截止。
  const submitEndsLine = date && new RegExp('^\\s*(?:(?:凌晨|上午|早上|中午|下午|傍晚|晚上)\\s*)?(?:' + submitVerbs + ')\\s*$', 'u')
    .test(tail) && /[\p{L}]/u.test(line.slice(0, date.index));
  // 「本周内看完三章」：日期后跟「内/以内/里」表示到那天为止。
  const dueWithinDate = date && /^\s*(?:之?内|以内|里)(?![部面边])/.test(tail);
  if (marker) {
    // A date before a trailing deadline marker is also a deadline.
    const prefix = date && date.index < marker.index ? date.index : marker.index;
    const before = line.slice(0, prefix).trim();
    return {before, date, deadline: deadlineAt(line, date), raw: line};
  }
  if (date) {
    const before = line.slice(0, date.index);
    const assignmentDate = assignment.test(before) && !/(?:开始|安排|发布|更新|上课|会议)/.test(before) &&
      /^(?:[\s,，|·、:：-]*)(?:\d{1,2}:\d{2}(?:\s*[ap]m)?|(?:凌晨|上午|中午|下午|晚上)?\s*[0-9一二三四五六七八九十两]{1,3}点(?:半|\d{1,2}分?)?)?\s*$/i
        .test(line.slice(date.index + date.length));
    if (dueAfterDate || submitAfterDate || submitEndsLine || dueWithinDate || tableHasDeadline || waiting.test(line) || assignmentDate) {
      return {before, date, deadline: deadlineAt(line, date), raw: line};
    }
  }
  return null;
}

function cleanTitle(line) {
  return line.replace(bullet, '').replace(/^(?:作业名称|任务名称|事项名称|标题|作业|任务|事项)\s*[:：]\s*/i, '')
    // 「有空的时候整理云盘」的「有空的时候」表达的是优先级，不是事项名。
    .replace(/^(?:有空的时候|得空的时候|有空时|有空)(?=\S)/, '')
    .replace(/^(?:然后|接着|随后|其次)\s*/, '')
    .replace(/\s*(?:[|·-]\s*)?(?:未提交|待提交|未完成|待完成|进行中|pending|not submitted|in progress)\s*$/i, '')
    .replace(/^[\s:：,，|\-—]+|[\s:：,，|\-—]+$/g, '').trim().slice(0, 160);
}

function usableTitle(title) {
  return title.length >= 2 && !interfaceLabel.test(title) && /[\p{L}]/u.test(title) &&
    !/^(?:发布(?:时间|日期)?|创建时间|开始时间|来自|总分|分值|得分|附件|状态|第\s*\d+\s*页|共\s*\d+\s*(?:项|条|个)|©)/i.test(title);
}

const scheduleWords = /(?:课程|上课|课表|讲座|会议|开会|预约|活动|聚会|培训|面试|考试|[\p{Script=Han}]课(?=$|[^\p{Script=Han}])|class|meeting|lecture|appointment|seminar)/iu;

function isScheduleRow(line) {
  const matches = [...line.matchAll(new RegExp(timeToken.source, 'g'))];
  return matches.length >= 2 || (matches.length === 1 && scheduleWords.test(line));
}

// origin 区分整理来源：截图草稿提示「来自截图」，文字录入不该这么说。
function draftFromRow(row, base, minuteOfDay, inheritedDay = base, origin = 'screenshot') {
  if (!row.deadline && !row.dueLine && isScheduleRow(row.title)) {
    const task = parseTasks(row.title, base, inheritedDay)[0];
    if (task && task.start !== null && !task.issue)
      return {...task, source: origin === 'text' ? undefined : 'screenshot',
        reason: origin === 'text' ? '按录入文字整理，请核对名称和时间。' : '来自截图，请核对名称和时间。'};
  }
  const tomorrow = addDays(base, 1);
  const estimate = row.title.match(/(?:\s*[,，(（]?\s*)(\d{1,3})\s*分钟[)）]?$/);
  const duration = estimate && +estimate[1] > 0 ? +estimate[1] : 60;
  const day = minuteOfDay + duration > 19 * 60 && (!row.deadline || row.deadline.day >= tomorrow) ? tomorrow : base;
  const urgent = /紧急|必须|重要|考试|urgent|important/i.test(row.title) || (row.deadline && row.deadline.day <= tomorrow);
  return {
    id: crypto.randomUUID(), source: origin === 'text' ? undefined : 'screenshot', title: estimate ? row.title.slice(0, estimate.index).trim() || row.title : row.title,
    day, start: null, end: null, duration, fixed: false, priority: urgent ? 3 : 2,
    issue: Boolean(row.dueLine && !row.deadline), deadline: row.deadline,
    reason: origin === 'text' ? '按录入文字整理，请核对。'
      : row.dueLine && !row.deadline ? '截图中的截止时间需要核对。' : '来自截图，请核对识别结果。'
  };
}

function assignmentDetail(lines, base) {
  const requirements = lines.findIndex(line => /^(?:作业|任务|提交)(?:要求|内容|说明)[:：]?$/.test(line));
  if (requirements < 2) return null;
  const headers = lines.slice(0, requirements);
  const deadlines = headers.map((line, index) => ({index, due: deadlineLine(line, base, false)}))
    .filter(entry => entry.due?.deadline);
  if (deadlines.length !== 1) return null;
  const [{index, due}] = deadlines;
  if (index > 9) return null;
  const after = headers.slice(index + 1);
  const course = after.findIndex(line => /《[^》]+》/.test(line));
  const from = course >= 0 ? course + 1 : 0;
  const title = after.slice(from).find(line => usableTitle(line) && !submitted.test(line) &&
    !waiting.test(line) && !locateDay(line, base));
  const fallback = cleanTitle(due.before);
  const name = title || (usableTitle(fallback) && !/^(?:开启中|进行中|提交)$/.test(fallback) ? fallback : '');
  if (!name) return null;
  const body = title ? headers.slice(headers.indexOf(title, index + 1) + 1) : [];
  const instructions = [];
  let end = requirements + 1;
  for (; end < lines.length; end++) {
    const line = lines[end];
    if (/^(?:暂无附件|附件[:：]?$|说明[:：]?$|上传文件|开始录音|在此输入内容|提交$|本作业当前)/.test(line) ||
        (isScheduleRow(line) && !bullet.test(line)) || /^(?:日程|待办|课程安排|会议安排|活动安排)[:：]?$/.test(line)) break;
    instructions.push(line);
  }
  const notes = [...body, ...(instructions.length ? [lines[requirements], ...instructions] : [])].join('\n').slice(0, 2400);
  return {row: {title: cleanTitle(name), deadline: due.deadline, dueLine: due.raw, notes}, start: Math.min(index, headers.indexOf(name) < 0 ? index : headers.indexOf(name)), end};
}

export function extractScreenshotTasks(text, base, minuteOfDay = 0) {
  const lines = text.split(/\r?\n/).map(normalizeLine).filter(Boolean).flatMap(splitAppointments);
  const detail = assignmentDetail(lines, base);
  const rows = detail ? [detail.row] : [];
  const candidates = detail ? [...lines.slice(0, detail.start), ...lines.slice(detail.end)] : lines;
  const tableHasDeadline = lines.some(line => /(?:作业名称|任务名称|标题|assignment name|task name).*?(?:截止|due date|deadline)/i.test(line));
  let latest = null;
  let awaitingDeadline = null;
  let possibleTitle = '';
  for (const line of candidates) {
    if (interfaceLabel.test(line) || waiting.test(line) && /^(?:未提交|待提交|未完成|待完成|进行中|not submitted|pending|in progress)$/i.test(line) ||
        /^(?:作业名称|任务名称|标题|assignment name|task name).*?(?:截止|due date|deadline)/i.test(line)) continue;
    if (submitted.test(line) && !waiting.test(line)) {
      if (latest && /^(?:状态\s*[:：]\s*)?(?:已提交|已完成|已批改|已结束|已过期|submitted|completed|closed|graded)$/i.test(line)) latest.closed = true;
      latest = null;
      awaitingDeadline = null;
      possibleTitle = '';
      continue;
    }

    const date = locateDay(line, base);
    if (awaitingDeadline && date && date.index <= 4) {
      awaitingDeadline.deadline = deadlineAt(line, date);
      awaitingDeadline.dueLine = line;
      awaitingDeadline = null;
      continue;
    }

    const due = deadlineLine(line, base, tableHasDeadline);
    if (due) {
      const title = cleanTitle(due.before);
      if (usableTitle(title) && !/^(?:发布|创建|开始|布置)$/.test(title)) {
        latest = {title};
        rows.push(latest);
      } else if (possibleTitle) {
        latest = {title: possibleTitle};
        rows.push(latest);
      }
      if (latest) {
        latest.deadline = due.deadline;
        latest.dueLine = due.raw;
        awaitingDeadline = due.date ? null : latest;
      }
      possibleTitle = '';
      continue;
    }

    if (isScheduleRow(line)) {
      const timed = parseTasks(line, base)[0];
      if (timed && timed.start !== null && usableTitle(cleanTitle(timed.title)) && timed.title !== line) {
        latest = {title: line};
        rows.push(latest);
        possibleTitle = '';
        continue;
      }
      const previousTitle = possibleTitle || latest?.title;
      if (previousTitle && (possibleTitle || !latest?.dueLine) && !isScheduleRow(previousTitle)) {
        const entry = {title: previousTitle + ' ' + line};
        if (possibleTitle) rows.push(entry);
        else rows[rows.indexOf(latest)] = entry;
        latest = entry;
        possibleTitle = '';
        continue;
      }
    }
    const title = cleanTitle(line);
    if (detail) {
      if (usableTitle(title) && taskWords.test(title) &&
          !/^(?:本作业|若手机|最后一次提交|在PC|作业要求|暂无附件)/.test(title)) possibleTitle = title;
      continue;
    }
    if (!usableTitle(title) || (date?.index === 0 && !taskWords.test(title))) continue;
    awaitingDeadline = null;
    if (taskWords.test(title) || bullet.test(line) || /^(?:作业名称|任务名称|事项名称|标题|作业|任务|事项)\s*[:：]/.test(line)) {
      latest = {title};
      rows.push(latest);
      possibleTitle = '';
    } else {
      possibleTitle = title.length <= 100 ? title : '';
    }
  }

  const seen = new Set();
  const drafts = [];
  let inheritedDay = base;
  for (const row of rows) {
    if (row.closed) continue;
    const draft = draftFromRow(row, base, minuteOfDay, inheritedDay);
    if (draft.start !== null) inheritedDay = draft.day;
    const key = JSON.stringify([draft.title, draft.day, draft.start, draft.end, row.deadline]);
    if (seen.has(key)) continue;
    seen.add(key);
    drafts.push({...draft, notes: row.notes});
  }
  return drafts;
}

// 缓急标记判定（第 30 轮 fuzz 起模块级共享，早退兜底与主路径同一口径）：「很重要/急！」
// 提优先级，「不急/有空再说/不太急/别太急」降；标记本身已从标题剥掉，以整句为准。
// 「很急/超急」带程度副词才算紧迫（裸「急」在句中多为「着急」，不误升）；程度急词
// 与重要系词前加负向前瞻（排除「不/别」），「不太急」「别太急」「不重要」不会误升；
// 后接汉字的搭配（「别急着」「不太急躁」）不算标记。
const URGENT_MARK = /(?:(?:很|十分|非常|特别|超级)?(?:重要|紧急|关键)|(?<![不别])(?:很|十分|非常|特别|超级|超|太)急|加急|特急|必须|一定(?:要|得)|^急\s*[!！：:]|\b(?:urgent|important|asap)\b)/i;
const CHILL_MARK = /不急|不着急|不[太很]急(?!\p{L})|别[太很]?急(?!\p{L})|有空的时候|有空再说|不忙|慢慢来/u;

export function parseTodoInput(input, base, deadlineOnly = false, inheritedDay = base, origin = 'screenshot') {
  let line = normalizeLine(input).replace(/今晚(?=\s*[0-9一二三四五六七八九十两])/, '今天晚上');
  if (!line) return null;
  // 整行只剩缓急/紧迫标记（无日期钟点、无事名）：不是事项，与 parseTasks 的分片
  // 丢弃同口径，别让「提醒」这类裸标记变成幽灵待办（第 30 轮 fuzz）。
  if (markerOnlyPiece(line)) return null;
  // 「中午前订好聚餐位置」这种裸时段词加「前」：按该时段起点当作今天的截止时间。
  const barePeriod = !locateDay(line, base) &&
    line.match(/^(凌晨|早上|上午|中午|下午|傍晚|晚上)\s*(?:之?前|以前)(?![台门后往进来排面额提程景方世言夕])/);
  if (barePeriod) {
    const minute = {凌晨: 300, 早上: 480, 上午: 720, 中午: 720, 下午: 840, 傍晚: 1080, 晚上: 1080}[barePeriod[1]];
    const {title, minutes: estimated} = extractDuration(stripUrgency(cleanTitle(line.slice(barePeriod[0].length))));
    if (title) {
      const draft = draftFromRow({title, deadline: {day: base, minute}}, base, 0, base, origin);
      return {...draft, duration: estimated ?? draft.duration,
        kind: 'todo', plannedDay: undefined, source: undefined, start: null, end: null};
    }
  }
  // A clock-only deadline uses the current clause context.
  if (!locateDay(line, base)) {
    const time = line.match(timeToken);
    if (time && (label.test(line) || /^\s*(?:之前|以前|前(?![台门后往进来排面额提程景方世言夕]))/.test(line.slice(time.index + time[0].length)))) {
      line = line.slice(0, time.index) + inheritedDay + ' ' + line.slice(time.index);
    }
  }
  const due = deadlineLine(line, base, false);
  if (deadlineOnly && !due) return null;
  const prefix = due ? due.before : line;
  const planned = locateDay(prefix, base);
  let taskText = planned?.day ? prefix.slice(0, planned.index) + prefix.slice(planned.index + planned.length) : prefix;
  if (due && planned?.day) taskText = taskText.replace(timeToken, '');
  const after = due?.date ? line.slice(due.date.index + due.date.length)
    .replace(timeToken, '')
    .replace(/^\s*(?:截止|截至|到期|满期|deadline|ddl|due)\s*/i, '')
    .replace(/^\s*(?:凌晨|上午|早上|中午|下午|傍晚|晚上)\s*/, '')
    .replace(/^\s*(?:之前|以前|前(?![台门后往进来排面额提程景方世言夕]))\s*/, '')
    .replace(/^\s*(?:之?内|以内|里)\s*/, '')
    .replace(/^\s*(?:补交|递交|提交|上交|交付|缴纳|缴费|交费|交|缴|完成|上传|付)\s*/, '').replace(/^\s*(?:截止|截至)\s*$/, '')
    .replace(/^\s*[的之]\s*/, '') : '';
  // 「很重要：」这类前缀只贡献优先级，事项名取日期后面的部分。
  let taskCore = stripUrgency(taskText);
  // 「订下周五晚上的电影票」：日期拿掉后残留的「晚上/的」不是事项名。
  if (planned?.day) taskCore = taskCore.replace(/^(?:凌晨|上午|早上|中午|下午|傍晚|晚上)的?\s*/, '')
    .replace(/(?:今|明|后天?)?(?:凌晨|上午|早上|中午|下午|傍晚|晚上)的(?=\p{L})/gu, '');
  // 「考研：背完单词列表」的「考研：」是目标前缀；「两门课的作业：周三交高数」是长引导语，挪到备注。
  let notesHint = '';
  let goalHint = '';
  const colonPrefix = taskCore.match(/^([\p{L}\d]{1,6})[：:]\s*(.*)$/u);
  if (colonPrefix && (colonPrefix[2].trim() || after)) {
    const intro = cleanTitle(colonPrefix[1]);
    if (/^(?:时间|日期|地点|备注|说明|要求|内容)$/.test(intro)) taskCore = colonPrefix[2].trim();
    else if (intro && !/作业|任务|事项|东西|事情|清单/.test(intro)) {
      goalHint = intro;
      taskCore = colonPrefix[2].trim();
    } else {
      notesHint = intro;
      taskCore = colonPrefix[2].trim();
    }
  }
  const rawTitle = stripUrgency(cleanTitle(taskCore || after));
  if (!rawTitle) {
    // 截止明确但没写事项名（如「周五之前完成」）：保留整句作为名称，别把整条悄悄丢掉。
    // 仅在最终解析时兜底；分句阶段仍返回 null，让「明天整理笔记，截止后天17:00」这类写法合并成一条。
    if (due?.deadline && !deadlineOnly) {
      // 第 30 轮 fuzz：整句兜底此前把紧迫词原样留在标题（「周五之前，很急」），且早退
      // 分支跳过了缓急判定——标记词在这里同样只折进优先级，不进标题。
      const whole = capTitle((cleanTitle(stripUrgency(line)) || cleanTitle(line) || line)
        .replace(/[\s，,、；;]+$/u, ''));
      const draft = draftFromRow({title: whole || line, deadline: due.deadline, dueLine: due.raw}, base, 0, base, origin);
      return {...draft,
        priority: URGENT_MARK.test(line) ? 3 : CHILL_MARK.test(line) && draft.priority < 3 ? 1 : draft.priority,
        kind: 'todo', plannedDay: undefined, source: undefined, start: null, end: null};
    }
    return null;
  }
  // 「两小时复习数学」这类时长写成待办的预计耗时，而不是留在标题里。
  const {title, minutes: estimated} = extractDuration(rawTitle);
  const draft = draftFromRow({title: title || rawTitle, deadline: due?.deadline, dueLine: due?.raw}, base, 0, base, origin);
  const duration = estimated ?? draft.duration;
  // 缓急判定与早退兜底分支共用模块级口径（URGENT_MARK/CHILL_MARK）。
  const urgentMark = URGENT_MARK.test(line);
  const chillMark = CHILL_MARK.test(line);
  let priority = draft.priority;
  if (urgentMark) priority = 3;
  else if (chillMark && priority < 3) priority = 1;
  return {...draft, duration: Number.isFinite(duration) && duration >= 1 && duration <= 1440 ? Math.round(duration) : draft.duration,
    priority, goal: goalHint || draft.goal, notes: notesHint || draft.notes,
    kind: 'todo', plannedDay: planned?.day ?? undefined, source: undefined, start: null, end: null};
}

// 「周三交论文周五交报告」：语音里两条截止连着说、没有标点，也按「日期＋动词/钟点」切开。
// 只切「前半句本身也是日期开头」的位置，避免误伤「写完报告下周一交」这类事名在前、日期动词收尾的写法。
const chainFollow = /^\s*(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?\s*(?:补交|递交|提交|上交|交付|缴纳|缴费|交费|交|缴|完成|上传|付|\d{1,2}[:：点]|[0-9零一二三四五六七八九十两]{1,3}点)/;
function splitChainedItems(line) {
  const cuts = [];
  const headLeadPattern = new RegExp('^\\s*(?:' + dateTokens + ')\\s*', 'i');
  for (const match of line.matchAll(new RegExp(dateTokens, 'gi'))) {
    if (!match.index) continue;
    const head = line.slice(0, match.index);
    // 前半句必须本身是日期开头的事项（如「周三交论文」），纯动词短语不切。
    const headLead = headLeadPattern.exec(head);
    if (!headLead) continue;
    const after = line.slice(match.index + match[0].length);
    const verbLed = chainFollow.test(after);
    // 两栏截图被 OCR 并读成一行时（「周三交高数作业周四实验报告」），后半没有动词也得分开：
    // 前半句去掉日期后要有实际内容、新日期后也要直接跟内容，「周四周五都有课」这类并列才不会拆散。
    const columnLed = !verbLed && /[\p{L}]{2}/u.test(head.slice(headLead[0].length)) &&
      /^[\p{L}]{2}/u.test(after.replace(/^\s+/, ''));
    if (!verbLed && !columnLed) continue;
    // 「……截止周五」「等到周四」这类引导语后的日期不是新事项；逗号留给逗号分句处理。
    if (/(?:截止|截至|最晚|提交期限|deadline|ddl|due)\s*$/i.test(head) ||
        /[在于把将从跟被与和或及等请到至每个前后内里，,、；;]\s*$/u.test(head)) continue;
    cuts.push(match.index);
  }
  if (!cuts.length) return [line];
  return [...cuts, line.length].map((cut, index) => line.slice(index ? cuts[index - 1] : 0, cut))
    .filter(part => part.trim());
}

// 聊天截图特有的噪声：整行只是一个时间戳（可带「昨天/今天」等日子词），没有任何事项内容。
// 「昨天/前天」不在日期文法里（产品只认未来日期），这里单独补上。
const stampLine = new RegExp('^(?:(?:昨天|前天|大前天|' + dateTokens + ')\\s*)?\\d{1,2}\\s*[:：]\\s*\\d{2}\\s*$', 'i');
// 「备注：带课本」「注：自备文具」是说明行，不是事项。
const noteLine = /^\s*(?:备注|附注|说明|注)\s*[:：]/;
// 「收到」「好的」「对了」这类应答语分句后也没有事项内容，并进标题只会弄脏事项名。
const fillerWords = '收到|好的|好滴|好嘞|好呀|好呢|嗯{1,3}|哦{1,3}|噢{1,3}|呃{1,3}|唉|哎|嘿|哈哈+|嘻嘻+|呵呵+|行吧?|可以|没问题|谢谢|谢谢你|感谢|多谢|辛苦了|辛苦啦|明白|明白了|知道|知道了|对了|哦对了|顺便说一?下|ok|okay|okk|thx|thanks';
const fillerTail = '\\s*[!！。．.,，~～呀啊哈哦哒呢的吧?？啦]*';
// 聊天截图里「好的 对了」「收到 谢谢 辛苦了」这类空格分隔的纯应答组合行同样不是事项；
// 只要混入任一真实内容（如「对了 明天开会」，日期词前瞻已先切开），整行仍按原有逻辑保留。
const fillerClause = new RegExp('^\\s*(?:' + fillerWords + ')' + fillerTail +
  '(?:\\s+(?:' + fillerWords + ')' + fillerTail + ')*\\s*$', 'i');
// 头置标记碎片（「别急，周五再交报告」「不太急，明天交材料」）在下面的分句贴回
// 里并入后一条事项，缓急语义才不会丢；判定与 engine 的 markerOnlyPiece 同口径
// （第 30 轮 fuzz 统一，含「别急/不太急」否定形）。

export function organizeText(input, base, prefs = null, nowMinute = null) {
  const rows = normalizeCompactTimes(input.normalize('NFKC')).split(/[\n；;。]+/).flatMap(line => {
    // 聊天截图里的居中时间戳和「备注：」说明行不是事项，直接跳过。
    if (stampLine.test(line) || noteLine.test(line)) return [];
    // 「明天买蛋糕 后天交论文」用空格分开的两条事，遇到日期词开头就切一刀。
    // 重复词（每天/每周/每隔/每个工作日…）同样开启新事项：否则「交报告 每天晚上9点跑步」
    // 会把「每天」拼进报告标题、跑步丢掉重复语义。裸「工作日」不进词表——
    // 解析层只认「每个工作日」，切开后反而留半截在标题里。
    const spaced = line.split(/(?<=[\p{Script=Han}，,。、])\s+(?=(?:大后天|后天|明天|今天|今晚|明早|明晚|下周|本周|这周|这月|本月|每天|每晚|每晨|每周|每月|每隔|每个工作日|(?:周|星期|礼拜)[一二三四五六日天0-9]|\d{1,2}\s*月\s*\d{1,2}|\d{4}-\d{1,2}-\d{1,2}))/u);
    const clauses = spaced.flatMap(splitChainedItems).flatMap(line => line.split(/[，,]/))
      .filter(clause => !fillerClause.test(clause));
    // 「超急 明天交表格」：纯紧迫度/缓急碎片在分句时被日期词切开，单独成项只会多出
    // 一条「超急」待办；贴回后面那条事项（补个逗号当分隔符），让标记作用于事项本身。
    for (let i = clauses.length - 2; i >= 0; i--) {
      if (markerOnlyPiece(clauses[i])) {
        clauses[i + 1] = clauses[i].trim() + '，' + clauses[i + 1];
        clauses.splice(i, 1);
      }
    }
    const combined = [];
    for (const clause of clauses) {
      const current = combined.at(-1);
      const trimmed = clause.trim();
      const date = locateDay(trimmed, base);
      // 「下午两点开组会 下周一」「编号1234的设备检修 下周三上午」：整句只剩日期（可带时段或「之前」）
      // 的碎片是前一项的落点，不是新事项——把日期并回前一项，别让它被丢掉。
      const leftover = date?.index === 0 ? trimmed.slice(date.length).trim() : null;
      if (current && leftover !== null &&
          /^(?:(?:凌晨|早上|上午|中午|下午|傍晚|晚上)的?)?(?:\s*(?:之?前|以前|之?内|以内))?$/.test(leftover)) {
        const whole = /前|内/.test(leftover);
        combined[combined.length - 1] += ' ' + (whole ? trimmed : trimmed.slice(date.index, date.index + date.length));
        continue;
      }
      const deadline = parseTodoInput(clause, base, true, base, 'text');
      const clockAndTitle = !deadlineLine(clause, base, false) && timeToken.test(clause) && /[\p{Script=Han}]/u.test(clause.replace(timeToken, '')) &&
        !/^(?:截止|截至|最晚|提交时间|ddl|due|by|before|until)/i.test(clause.trim());
      const tail = date?.index === 0 ? trimmed.slice(date.length).trim() : '';
      const newDatedItem = /[\p{L}]/u.test(tail) && !deadlineLine(trimmed, base, false);
      if (current && !(deadline || clockAndTitle || newDatedItem)) {
        combined[combined.length - 1] += '，' + clause;
      } else combined.push(clause);
    }
    return combined.flatMap(clause => {
      const marker = clause.match(label);
      if (!marker) return splitAppointments(clause);
      const head = splitAppointments(clause.slice(0, marker.index));
      head[head.length - 1] += clause.slice(marker.index);
      return head;
    });
  }).map(normalizeLine).filter(Boolean);
  const results = [];
  let day = base;
  for (const row of rows) {
    const due = parseTodoInput(row, base, true, day, 'text');
    if (due) {
      day = due.deadline?.day ?? day;
      results.push(due);
      continue;
    }
    const parsedList = parseTasks(row, base, day, prefs, nowMinute);
    const parsed = parsedList[0];
    const hasDateOrTime = Boolean(locateDay(row, base)) || timeToken.test(row);
    // 「预约导师聊论文 30分钟」：写了预计耗时又没有钟点的，按待办处理，别生成空日程。
    const durationOnly = parsed && parsed.start === null && !parsed.recurring && !isScheduleRow(row) &&
      extractDuration(row).minutes !== null;
    // 解析失败的日期/时间（2月30日、25:00）留在待确认里提示核对，不要悄悄变成待办。
    if (parsed && !durationOnly && (parsed.recurring || parsed.start !== null || isScheduleRow(row) ||
        (scheduleWords.test(row) && !parsed.issue) || (parsed.issue && hasDateOrTime))) {
      // 同一行里逗号隔开的多个日程都要保留，「9点晨跑，然后30分钟拉伸」不能只留第一个。
      for (const piece of parsedList) {
        if (piece === parsedList[0] || piece.start !== null || piece.recurring) {
          day = piece.day;
          results.push({...piece, kind: 'schedule', requiresTime: true});
        } else {
          const rest = parseTodoInput(piece.title, base, false, day, 'text');
          if (rest) {
            day = rest.plannedDay ?? day;
            results.push(rest);
          }
        }
      }
    } else {
      const todo = parseTodoInput(row, base, false, base, 'text');
      if (todo) {
        day = todo.plannedDay ?? day;
        results.push(todo);
      }
    }
  }
  return results;
}

// 图片录入入口的三态决策：粘贴/拖拽面对的是「一批文件或什么都没有」的原始输入。
// 有图片取第一张进入识别（其余图片随队列继续）；有文件但都不是图片给拒绝提示；
// 根本没有文件（纯文本/链接拖拽、无图粘贴）静默忽略，不惊扰正常输入。粘贴与拖拽
// 与文件选择器共用 importScreenshot 这条 OCR→整理→待确认 链路，这里只做入口分流。
export function resolveIntake(files) {
  // 空值条目先剔除（防御性：FileList 正常不会给出，但混入时不应触发
  // 「只能拖入图片」的误导性提示，按没有文件处理）。
  const list = Array.from(files ?? []).filter(Boolean);
  const images = list.filter(item => item?.type?.startsWith('image/'));
  if (images.length) return {kind: 'image', file: images[0], more: images.slice(1)};
  return list.length ? {kind: 'reject'} : {kind: 'ignore'};
}

// 连续录入排队：OCR 是互斥的异步过程，一张在识别时后续的先排队（而不是丢弃或拒绝），
// 识别完成后按录入顺序继续，保证「识别结果并入待确认区后立即可录下一张」。
export function createIntakeQueue() {
  const queue = [];
  return {
    add: entry => queue.push(entry),
    next: () => queue.shift() ?? null,
    get size() { return queue.length; }
  };
}
