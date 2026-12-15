export function compareDeadlines(a, b) {
  return (a.deadline?.day ?? '9999').localeCompare(b.deadline?.day ?? '9999') ||
    (a.deadline?.minute ?? 1440) - (b.deadline?.minute ?? 1440) || (b.priority ?? 2) - (a.priority ?? 2);
}

export function dayTodos(day, today, tasks, events) {
  const linked = new Set();
  const onDay = new Set();
  for (const entry of [...tasks, ...events]) {
    if (!entry.todoId) continue;
    linked.add(entry.todoId);
    if (entry.day === day) onDay.add(entry.todoId);
  }
  const daily = [];
  const backlog = [];
  const completed = [];
  for (const todo of tasks) {
    if (todo.kind !== 'todo') continue;
    if (todo.completed) {
      completed.push(todo);
      continue;
    }
    const due = todo.deadline?.day;
    const isLate = day === today && Boolean(due && due < today);
    const carried = day === today && Boolean(todo.plannedDay && todo.plannedDay < today) && !linked.has(todo.id);
    if (due === day || todo.plannedDay === day || onDay.has(todo.id) || isLate || carried) daily.push(todo);
    else backlog.push(todo);
  }
  return {daily: daily.sort(compareDeadlines), backlog: backlog.sort(compareDeadlines), completed};
}
