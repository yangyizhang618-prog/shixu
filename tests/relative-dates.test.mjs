import assert from 'node:assert/strict';
import {test} from 'node:test';
import {extractScreenshotTasks, organizeText} from '../dist/screenshot.mjs';

const wednesday = '2026-11-25';
const thursday = '2026-11-26';
const friday = '2026-11-27';

for (const [description, today, first, second, days] of [
  ['repeated tomorrow', wednesday, '明天', '明天', [thursday, thursday]],
  ['omitted date inherits preceding appointment', wednesday, '明天', '', [thursday, thursday]],
  ['explicit today resets to reference date', wednesday, '明天', '今天', [thursday, wednesday]],
  ['different relative dates', wednesday, '明天', '后天', [thursday, friday]],
  ['repeated next Monday', wednesday, '下周一', '下周一', ['2026-11-30', '2026-11-30']],
  ['month boundary', '2026-11-30', '明天', '明天', ['2026-12-01', '2026-12-01']],
  ['year boundary', '2026-12-31', '明天', '后天', ['2027-01-01', '2027-01-02']],
]) {
  test(description, () => {
    const input = first + '1600-1700上课 ' + second + '1630-1700开会';
    const result = organizeText(input, today);
    assert.deepEqual(result.map(({kind,title,day,start,end}) => [kind,title,day,start,end]), [
      ['schedule', '上课', days[0], 960, 1020],
      ['schedule', '开会', days[1], 990, 1020],
    ]);
  });
}

test('Chinese and colon clocks reuse the reference date across lines', () => {
  const items = organizeText('明天下午三点开会\n明天16:00上课', wednesday);
  assert.deepEqual(items.map(({title,day,start}) => [title,day,start]), [
    ['开会', thursday, 900], ['上课', thursday, 960],
  ]);
});

test('a due time is independent of a preceding occupied slot', () => {
  const items = organizeText('明天1600-1700上课；明天1630前交作业', wednesday);
  assert.equal(items.length, 2);
  assert.equal(items[0].day, thursday);
  const [, todo] = items;
  assert.equal(todo.kind, 'todo');
  assert.deepEqual(todo.deadline, {day: thursday, minute: 990});
  assert.equal(todo.start, null);
  assert.equal(todo.end, null);
});

test('clock-only deadline inherits a preceding date or uses today for a first clause', () => {
  const [, inherited] = organizeText('明天1600-1700上课 1630前交作业', wednesday);
  const [standalone] = organizeText('1630前交作业', wednesday);
  assert.deepEqual(inherited.deadline, {day: thursday, minute: 990});
  assert.deepEqual(standalone.deadline, {day: wednesday, minute: 990});
});

test('screenshot text and typed text agree on the same relative dates', () => {
  const input = '明天1600-1700上课\n明天1630-1700开会';
  const observed = extractScreenshotTasks(input, wednesday);
  assert.deepEqual(observed.map(({title, day, start, end}) => [title, day, start, end]), [
    ['上课', thursday, 960, 1020], ['开会', thursday, 990, 1020],
  ]);
});
