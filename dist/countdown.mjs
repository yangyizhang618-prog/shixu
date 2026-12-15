import {clock, validDay} from './engine.mjs?v=59070b1c0319';

// 每年重复的倒计时（生日、周年）：把日期滚到今天或之后的下一次。
export function nextYearlyDay(day, now, minute = null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const year = Number(now.day.slice(0, 4));
  // 2月29日在平年无效的年份直接跳过，否则会滚出「2027-02-29」这类不存在的日期，
  // 剩余时间算出 NaN。任何 30 年窗口内必有闰年，正常日期不受影响。
  for (let offset = 0; offset < 30; offset++) {
    const candidate = `${year + offset}-${day.slice(5)}`;
    if (!validDay(candidate)) continue;
    const passed = candidate < now.day || (candidate === now.day && minute != null && now.minute > minute);
    if (!passed) return candidate;
  }
  return day;
}

export function remaining(day, minute, now) {
  const days = (Date.parse(day) - Date.parse(now.day)) / 86400000;
  if (minute == null) {
    if (days < 0) return {label:'已到期', past:true};
    return {label:days === 0 ? '就是今天' : days === 1 ? '明天' : '还有 ' + days + ' 天', past:false};
  }
  const left = days * 1440 + minute - now.minute;
  if (left <= 0) return {label:'已到时间', past:true};
  if (left >= 1440) {
    const wholeDays = Math.floor(left / 1440);
    const hours = Math.floor(left % 1440 / 60);
    return {label:'还有 ' + wholeDays + ' 天' + (hours ? ' ' + hours + ' 小时' : ''), past:false};
  }
  const hours = Math.floor(left / 60);
  const minutes = left % 60;
  return {label:'还有 ' + [hours && hours + ' 小时', minutes && minutes + ' 分'].filter(Boolean).join(' '), past:false};
}

export function renderCountdowns(items, now, controls) {
  // 第 60 轮 fuzz：倒计时条目历史上无条目级门槛（服务端只查列表性），手改磁盘
  // 可带入非对象/无日期条目——过滤后再渲染，数据保留在存储里不静默丢弃。
  const safe = (Array.isArray(items) ? items : [])
    .filter(target => target && typeof target === 'object' && typeof target.day === 'string' &&
      Number.isFinite(Date.parse(target.day)));
  // 每年重复的倒计时先把日期滚到今天或之后的下一次，再排序和计算剩余时间。
  const rows = safe.map(target => ({target, shown: target.yearly ? nextYearlyDay(target.day, now, target.minute) : target.day}));
  const upcoming = [], past = [];
  for (const {target, shown} of rows.sort((a,b) => a.shown.localeCompare(b.shown) || (a.target.minute ?? 0) - (b.target.minute ?? 0))) {
    const {label, past:expired} = remaining(shown, target.minute, now);
    const card = document.createElement('article');
    card.className = 'count-card';
    card.id = (target.linked ? 'event-countdown-' : 'countdown-') + target.id;
    card.tabIndex = -1;
    for (const [tag, text] of [['strong',label], ['b',target.title], ['small',(target.yearly ? '每年 · ' : '') + shown + (target.minute == null ? '' : ' · ' + clock(target.minute))]]) {
      const line = document.createElement(tag);
      line.textContent = text;
      card.append(line);
    }
    const actions = document.createElement('div');
    actions.className = 'action-group';
    actions.append(...controls(target));
    card.append(actions);
    (expired ? past : upcoming).push(card);
  }
  document.getElementById('count-upcoming').replaceChildren(...upcoming);
  document.getElementById('count-past').replaceChildren(...past.reverse());
  document.getElementById('count-history').hidden = !past.length;
  document.getElementById('count-summary').textContent = '已到期 · ' + past.length;
}
