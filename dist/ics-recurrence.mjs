export const ICS_RECURRENCE_DAYS = 90;

const weekdays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const dayNumber = day => Date.parse(day) / 86400000;
const weekday = day => ((day + 4) % 7 + 7) % 7;
const fixedZone = time => !time.zone || time.zone === 'UTC' || time.zone === 'Asia/Shanghai';
const beijingSeconds = time => dayNumber(time.day) * 86400 + (time.minute + (time.zone === 'UTC' ? 480 : 0)) * 60 + time.second;

export function parseIcsDate({head, value} = {}) {
  const parts = value?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i);
  if (!parts) return null;
  const [, year, month, date, h, m, s, utc] = parts;
  const day = [year, month, date].join('-');
  const timestamp = Date.parse(day);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== day ||
      (h && (+h > 23 || +m > 59 || +s > 59))) return null;
  const type = head?.match(/;VALUE="?([^";]+)"?(?=;|$)/i)?.[1].toUpperCase();
  const tzid = head?.match(/;TZID="?([^";]+)"?(?=;|$)/i)?.[1];
  if ((type && type !== (h ? 'DATE-TIME' : 'DATE')) || (tzid && (!h || utc))) return null;
  const zone = utc || /^UTC$/i.test(tzid) ? 'UTC' : /^Asia\/Shanghai$/i.test(tzid) ? 'Asia/Shanghai' : tzid;
  return {day, minute: h ? +h * 60 + +m : 0, second: h ? +s : 0, utc: Boolean(utc), zone, allDay: !h};
}

const ruleFields = new Set(['FREQ', 'COUNT', 'UNTIL', 'INTERVAL', 'BYDAY', 'WKST']);

function positiveInteger(value) {
  const number = Number(value);
  return /^\d+$/.test(value) && number > 0 && number <= 2147483647 ? number : null;
}

function parseRule(rule, start) {
  const fields = new Map();
  for (const part of rule.toUpperCase().split(';')) {
    const [name, value, extra] = part.split('=');
    if (!ruleFields.has(name) || !value || extra !== undefined || fields.has(name)) return null;
    fields.set(name, value);
  }
  const freq = fields.get('FREQ');
  const interval = positiveInteger(fields.get('INTERVAL') ?? '1');
  const count = fields.has('COUNT') ? positiveInteger(fields.get('COUNT')) : Infinity;
  if (!['DAILY', 'WEEKLY'].includes(freq) || !interval || !count || (fields.has('COUNT') && fields.has('UNTIL'))) return null;
  const weekStart = weekdays.indexOf(fields.get('WKST') ?? 'MO');
  const startWeekday = weekday(dayNumber(start.day));
  const byDay = fields.get('BYDAY')?.split(',').map(name => weekdays.indexOf(name));
  if (weekStart < 0 || (byDay && (byDay.includes(-1) || !byDay.includes(startWeekday)))) return null;
  const until = parseIcsDate({value: fields.get('UNTIL')});
  if (fields.has('UNTIL') && (!until || until.allDay !== start.allDay || until.utc !== Boolean(start.zone))) return null;
  return {freq, interval, count, weekStart, byDay, until};
}

export function supportsRecurrenceTime(start, end) {
  return fixedZone(start) && (!end || (fixedZone(end) && start.allDay === end.allDay));
}

export function icsOccurrenceOffset(start, occurrence) {
  if (!occurrence || start.allDay !== occurrence.allDay || !fixedZone(occurrence)) return null;
  const offset = (beijingSeconds(occurrence) - beijingSeconds(start)) / 86400;
  return Number.isInteger(offset) && offset >= 0 ? offset : null;
}

export function recurrenceOffsets(rule, exclusions, start, beijingDay, referenceDay) {
  const config = parseRule(rule, start);
  if (!config) return null;
  const excluded = new Set();
  for (const {head, value} of exclusions) {
    for (const token of value.split(',')) {
      const time = parseIcsDate({head, value: token});
      if (!time || time.allDay !== start.allDay || !fixedZone(time)) return null;
      excluded.add(beijingSeconds(time));
    }
  }

  const anchor = dayNumber(start.day);
  const {freq, interval, count, weekStart, byDay, until} = config;
  const origin = freq === 'WEEKLY' ? anchor - (weekday(anchor) - weekStart + 7) % 7 : anchor;
  const cycleLength = interval * 7;
  const offsets = [];
  const activeDays = freq === 'WEEKLY' ? byDay ?? [weekday(anchor)] : byDay;
  for (let index = 0; index < 7; index++) {
    const offset = freq === 'WEEKLY' ? index : index * interval;
    if (!activeDays || activeDays.includes(weekday(origin + offset))) offsets.push(offset);
  }

  const lower = anchor + dayNumber(referenceDay) - dayNumber(beijingDay);
  const upper = lower + ICS_RECURRENCE_DAYS - 1;
  const beforeStart = offsets.filter(offset => origin + offset < anchor).length;
  const startSeconds = beijingSeconds(start);
  const lastSeconds = until ? beijingSeconds(until) : Infinity;
  function* offsetsInRange({firstOffset = -Infinity, lastOffset = Infinity, includeExcluded = false} = {}) {
    const first = Math.max(lower, anchor + firstOffset);
    const last = Math.min(upper, anchor + lastOffset);
    // Jump directly to the first cycle in the window. COUNT still includes earlier occurrences.
    if (first > last) return;
    for (let cycle = Math.max(0, Math.floor((first - origin) / cycleLength)); origin + cycle * cycleLength <= last; cycle++) {
      const cycleStart = origin + cycle * cycleLength;
      for (const [index, offset] of offsets.entries()) {
        const day = cycleStart + offset;
        const delta = day - anchor;
        const occurrence = startSeconds + delta * 86400;
        if (day > last || cycle * offsets.length + index + 1 - beforeStart > count || occurrence > lastSeconds) return;
        if (delta >= 0 && day >= first && (includeExcluded || !excluded.has(occurrence))) yield delta;
      }
    }
  }
  const excludedOffsets = [...excluded].map(time => (time - startSeconds) / 86400)
    .filter(offset => Number.isInteger(offset) && offset >= 0);
  return {offsetsInRange, excludedOffsets};
}
