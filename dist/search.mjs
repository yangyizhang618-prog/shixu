import {nextYearlyDay} from './countdown.mjs?v=cf2862a3efbc';

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase();

export function searchPlanner({events, tasks, countdowns}, query, today) {
  const now = typeof today === 'string' ? {day: today, minute: 1440} : today;
  const words = normalize(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const matches = [];
  function collect(item, kind) {
    // 每年重复的倒计时按下一次发生的时间显示和检索。
    const day = kind === 'todo' ? item.deadline?.day || item.plannedDay
      : kind === 'countdown' && item.yearly ? nextYearlyDay(item.day, now, item.minute) : item.day;
    const minute = kind === 'todo' ? item.deadline?.minute : kind === 'countdown' ? item.minute : item.start;
    const title = normalize(item.title);
    const fields = [title, item.notes, item.goal, day, item.plannedDay].map(normalize).join('\n');
    if (!words.every(word => fields.includes(word))) return;
    const exact = words.length === 1 && title === words[0];
    const titleRank = exact ? 0 : words.every(word => title.includes(word)) ? 1 : 2;
    const whenRank = item.completed ? 3 : kind === 'todo' || !day || day >= now.day ? 0 : 1;
    matches.push({item, kind, day, minute, titleRank, whenRank});
  }
  for (const item of events) collect(item, 'event');
  for (const item of tasks) collect(item, item.kind === 'todo' ? 'todo' : 'draft');
  for (const item of countdowns) collect(item, 'countdown');
  return matches.sort((a, b) => a.titleRank - b.titleRank || a.whenRank - b.whenRank ||
    (a.whenRank === 1 ? -1 : 1) * (a.day ?? '9999').localeCompare(b.day ?? '9999') ||
    (a.minute ?? 1440) - (b.minute ?? 1440));
}
