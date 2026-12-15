// 键盘效率体系的纯函数层：全局快捷键与待确认区卡片的键位分流决策 + 帮助数据。
// DOM 层（app.mjs）负责接线与环境判断（焦点是否在输入元素、对话框是否打开），
// 这里只做「这个按键该触发什么动作」的决策——保证规则可契约测试，E2E 验证链路。
//
// 原则：输入态不劫持（焦点在输入框时 ? 就是问号字符、/ 就是斜杠）；
// 对话框打开时全局键让位（Esc 由 dialog 原生 cancel 处理）；
// 带修饰键（Ctrl/Cmd/Alt）的普通字符键不劫持（Ctrl+X 是剪切，不是移除卡）。

// 帮助浮层的数据源（单一来源，浮层与 guide.html 的说明都从这里出发）。
// 每组：{group, items: [{keys, label}]}。
export const SHORTCUT_HELP = [
  {group: '全局', items: [
    {keys: '/', label: '聚焦录入框（输入日程或待办）'},
    {keys: 'Ctrl/⌘ + K', label: '查找事项'},
    {keys: 'Ctrl/⌘ + Z', label: '撤销上一次修改'},
    {keys: '?', label: '显示快捷键帮助'},
    {keys: 'Esc', label: '关闭对话框或帮助'}
  ]},
  {group: '录入框', items: [
    {keys: 'Enter', label: '整理事项（提交录入文字）'},
    {keys: 'Shift + Enter', label: '换行（一次录入多个事项）'}
  ]},
  {group: '待确认区', items: [
    {keys: 'Tab', label: '在卡片与其中的按钮间移动'},
    {keys: '↑ ↓', label: '在待确认卡片间移动焦点'},
    {keys: 'Home / End', label: '跳到第一张 / 最后一张卡'},
    {keys: 'Enter 或 空格', label: '勾选 / 取消勾选当前卡（有冲突的卡先按建议改期才能确认）'},
    {keys: 'X', label: '移除当前卡'},
    {keys: 'Enter（有冲突的卡）', label: '聚焦「按建议改期」按钮'}
  ]}
];

const isPlain = event => !event.ctrlKey && !event.metaKey && !event.altKey;

// 全局快捷键分流。环境由 DOM 层提供：dialogOpen=有对话框打开；editingText=焦点在
// 输入元素（input/textarea/select/contenteditable）。返回动作名或 null（不处理）。
export function globalKeyAction(event, {dialogOpen = false, editingText = false} = {}) {
  if (event.isComposing) return null;
  if (dialogOpen || editingText) return null;
  if (!isPlain(event)) return null;
  if (event.key === '/') return 'focus-input';
  if (event.key === '?') return 'help';
  return null;
}

// 待确认区卡片的键位分流（焦点在卡容器上时；卡内按钮的按键交给浏览器默认行为，
// 空格在按钮上就是点击按钮）。返回动作名或 null。
export function pendingCardKey(event) {
  if (event.isComposing || !isPlain(event)) return null;
  switch (event.key) {
    case 'ArrowUp': return 'prev';
    case 'ArrowDown': return 'next';
    case 'Home': return 'first';
    case 'End': return 'last';
    case 'Enter': case ' ': return 'toggle';
    case 'x': case 'X': case 'Backspace': case 'Delete': return 'remove';
    default: return null;
  }
}

// 录入框（textarea）的提交键分流（第 37 轮 F1：单行输入的肌肉记忆是 Enter 提交，
// 不必 Tab 到「整理事项」按钮）。Shift+Enter 留给换行——多行批量录入的既有习惯
// 不被打断；输入法组词中的 Enter 是选词不是提交；Ctrl/⌘/Alt 组合不劫持。
// 返回 'submit' 或 null。
export function composerSubmitKey(event) {
  if (event.isComposing || !isPlain(event)) return null;
  if (event.key === 'Enter' && !event.shiftKey) return 'submit';
  return null;
}
