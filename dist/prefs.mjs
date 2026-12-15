// 用户偏好：工作时段、默认时长、每日负担上限与间隙阈值。
// 保存进 planner state 的 prefs 字段，随备份与恢复一起迁移；旧数据缺省时读作默认值。
// 第 31 轮新增日程提醒字段（remindLead / remindEnabled），旧数据缺省读默认值。
// 第 35 轮新增系统通知开关（notifyHidden：页面隐藏时用 Notification API），默认关。

export const defaultPrefs = Object.freeze({
  workStart: 9 * 60,      // 可排时段的最早开始（分钟）
  workEnd: 19 * 60,       // 可排时段的最晚结束（分钟）
  defaultDuration: 60,    // 录入未注明时长时的默认分钟数
  dailyBudget: 8 * 60,    // 每日负担上限（占用分钟数）
  breakGap: 15,           // 相邻日程之间的最小休息间隙（分钟）
  focusStart: 9 * 60,     // 专注时段开始：高优先事项优先排入
  focusEnd: 11 * 60,      // 专注时段结束
  remindLead: 10,         // 日程开始前提醒的提前量（分钟），区间与 reminders.mjs 一致
  remindEnabled: true,    // 提醒开关：日程开始前提示 + 当天到期倒计时轻提示 + 晨间摘要
  notifyHidden: false     // 页面隐藏时改用系统通知（Notification API）；不授权则保留标题提醒
});

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function readMinutes(value, fallback, min, max) {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), min, max);
}

// 任何缺失或非法字段都回落到默认值；workStart 必须早于 workEnd。
export function normalizePrefs(raw) {
  const prefs = {
    workStart: readMinutes(raw?.workStart, defaultPrefs.workStart, 0, 1439),
    workEnd: readMinutes(raw?.workEnd, defaultPrefs.workEnd, 1, 1440),
    defaultDuration: readMinutes(raw?.defaultDuration, defaultPrefs.defaultDuration, 5, 720),
    dailyBudget: readMinutes(raw?.dailyBudget, defaultPrefs.dailyBudget, 30, 1440),
    breakGap: readMinutes(raw?.breakGap, defaultPrefs.breakGap, 0, 120),
    focusStart: readMinutes(raw?.focusStart, defaultPrefs.focusStart, 0, 1439),
    focusEnd: readMinutes(raw?.focusEnd, defaultPrefs.focusEnd, 1, 1440),
    remindLead: readMinutes(raw?.remindLead, defaultPrefs.remindLead, 1, 120),
    // 仅显式 false 关闭；undefined / 空字符串 / 垃圾值都按默认开启读。
    remindEnabled: raw?.remindEnabled === false ? false : true,
    // 系统通知仅显式 true 开启（默认关：权限要用户主动启用时才请求）。
    notifyHidden: raw?.notifyHidden === true
  };
  if (prefs.workStart >= prefs.workEnd) {
    prefs.workStart = defaultPrefs.workStart;
    prefs.workEnd = defaultPrefs.workEnd;
  }
  // 专注时段必须落在工作时段内；工作时段变窄时自动夹紧而不是丢弃设置。
  const defaultFocusStart = Math.max(defaultPrefs.focusStart, prefs.workStart);
  const defaultFocusEnd = Math.min(defaultPrefs.focusEnd, prefs.workEnd);
  if (prefs.focusStart >= prefs.focusEnd || prefs.focusStart < prefs.workStart || prefs.focusEnd > prefs.workEnd) {
    prefs.focusStart = defaultFocusStart;
    prefs.focusEnd = defaultFocusEnd;
    if (prefs.focusStart >= prefs.focusEnd) {
      prefs.focusStart = prefs.workStart;
      prefs.focusEnd = Math.min(prefs.workEnd, prefs.workStart + 120);
    }
  }
  return prefs;
}
