import {dayTodos} from './unified.mjs?v=a52411bb5c5f';

const verses = [
  {theme: /阅读|读书|作业|学习|课|复习|考试|写作|报告|论文/, line: '读书破万卷，下笔如有神。', source: '杜甫《奉赠韦左丞丈二十二韵》'},
  {theme: /散步|登山|徒步|郊游|公园|爬山/, line: '行到水穷处，坐看云起时。', source: '王维《终南别业》'},
  {theme: /种花|浇水|园艺|养花|栽种/, line: '采菊东篱下，悠然见南山。', source: '陶渊明《饮酒·其五》'},
  {theme: /练琴|弹琴|古琴|排练|钢琴/, line: '独坐幽篁里，弹琴复长啸。', source: '王维《竹里馆》'},
  {theme: /调试|排查|解题|攻关|修复/, line: '山重水复疑无路，柳暗花明又一村。', source: '陆游《游山西村》'},
  {theme: /朋友|聚餐|同学聚会|访友|接风/, line: '海内存知己，天涯若比邻。', source: '王勃《送杜少府之任蜀州》'}
];

export function updateVerse(day, events, tasks) {
  const {daily} = dayTodos(day, day, tasks, events);
  const choices = verses.filter(({theme}) => daily.some(todo => theme.test(todo.title)));
  const verse = choices.length ? choices[Number(day.replaceAll('-', '')) % choices.length] : null;
  const figure = document.getElementById('day-verse');
  figure.hidden = !verse;
  if (verse) {
    document.getElementById('verse-line').textContent = verse.line;
    document.getElementById('verse-source').textContent = verse.source;
  }
}

export function setupComposer() {
  const composer = document.getElementById('composer');
  const input = document.getElementById('task-input');
  if (matchMedia('(pointer: fine)').matches) {
    document.getElementById('enter-hint').textContent = /Mac/i.test(navigator.platform)
      ? '按 ⌘ Enter 整理。' : '按 Ctrl Enter 整理。';
  }
  const draftKey = 'shixu.intake.draft';
  try {
    input.value = sessionStorage.getItem(draftKey) ?? '';
    if (input.value) composer.open = true;
  } catch { /* The input also works with browser storage disabled. */ }
  function remember() {
    try {
      if (input.value) sessionStorage.setItem(draftKey, input.value);
      else sessionStorage.removeItem(draftKey);
    } catch { /* Keep the in-memory input when storage is unavailable. */ }
  }
  composer.addEventListener('toggle', () => {
    if (composer.open && document.activeElement === composer.querySelector('summary')) input.focus();
  });
  input.addEventListener('input', remember);
  input.addEventListener('keydown', event => {
    if (!event.isComposing && event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      document.getElementById('analyze').click();
    }
  });
  return remember;
}
