// Dependencies belong to the todo, so edits, backups and undo retain them by ID.
export const prerequisiteIds = todo => [...new Set(
  (Array.isArray(todo?.prerequisiteIds) ? todo.prerequisiteIds : []).filter(id => typeof id === 'string' && id))];

export function dependencyStatus(todo, tasks) {
  const ids = prerequisiteIds(todo);
  if (!ids.length) return {total:0, done:0, missing:0, waiting:0};
  const byId = new Map(tasks.filter(t => t.kind === 'todo').map(t => [t.id, t]));
  const done = ids.filter(id => byId.get(id)?.completed).length;
  const missing = ids.filter(id => !byId.has(id)).length;
  return {total: ids.length, done, missing, waiting: ids.length - done};
}

export function validatePrerequisites(tasks, id, ids) {
  const byId = new Map(tasks.filter(t => t.kind === 'todo').map(t => [t.id, t]));
  if (ids.includes(id)) return '待办不能把自己设为前置任务。';
  if (ids.some(key => !byId.has(key))) return '有前置任务已被移除或尚未确认，请重新选择。';
  // Follow prerequisites iteratively, including deep chains and malformed old cycles.
  const seen = new Set();
  const queue = [...ids];
  while (queue.length) {
    const key = queue.pop();
    if (key === id) return '这会形成循环依赖，请取消相互依赖的前置任务。';
    if (seen.has(key)) continue;
    seen.add(key);
    queue.push(...prerequisiteIds(byId.get(key)));
  }
  return '';
}

export function removePrerequisite(tasks, id) {
  return tasks.map(t => prerequisiteIds(t).includes(id)
    ? {...t, prerequisiteIds: prerequisiteIds(t).filter(key => key !== id)} : t);
}

export function dependencyGraph(tasks, selected = '') {
  const todos = tasks.filter(t => t.kind === 'todo');
  const byId = new Map(todos.map(t => [t.id, t]));
  const edges = todos.flatMap(t => prerequisiteIds(t).filter(id => byId.has(id)).map(id => ({from: id, to: t.id})));
  const neighbors = new Map(todos.map(t => [t.id, []]));
  for (const {from, to} of edges) { neighbors.get(from).push(to); neighbors.get(to).push(from); }
  let visible = new Set(todos.filter(t => prerequisiteIds(t).length || neighbors.get(t.id).length).map(t => t.id));
  if (selected && byId.has(selected)) {
    visible = new Set([selected]);
    const queue = [selected];
    for (let i = 0; i < queue.length; i++) for (const id of neighbors.get(queue[i])) {
      if (!visible.has(id)) { visible.add(id); queue.push(id); }
    }
  }
  const nodes = todos.filter(t => visible.has(t.id));
  const links = edges.filter(e => visible.has(e.from) && visible.has(e.to));
  const indegree = new Map(nodes.map(t => [t.id, 0]));
  const children = new Map(nodes.map(t => [t.id, []]));
  const rank = new Map(nodes.map(t => [t.id, 0]));
  for (const e of links) { indegree.set(e.to, indegree.get(e.to) + 1); children.get(e.from).push(e.to); }
  const queue = nodes.filter(t => !indegree.get(t.id)).map(t => t.id);
  for (let i = 0; i < queue.length; i++) for (const id of children.get(queue[i])) {
    rank.set(id, Math.max(rank.get(id), rank.get(queue[i]) + 1));
    indegree.set(id, indegree.get(id) - 1);
    if (!indegree.get(id)) queue.push(id);
  }
  const unresolved = nodes.filter(t => indegree.get(t.id) > 0).map(t => t.id);
  const last = Math.max(0, ...rank.values()) + 1;
  for (const id of unresolved) rank.set(id, last);
  const levels = [];
  for (const t of nodes) (levels[rank.get(t.id)] ??= []).push(t);
  return {nodes, edges: links, levels: levels.filter(Boolean), unresolved};
}

// Keep each connected workflow together, including completed prerequisites.
export function todoFlowGroups(todos) {
  const byId = new Map(todos.map(t => [t.id, t]));
  const adjacent = new Map(todos.map(t => [t.id, []]));
  const usedAsPrerequisite = new Set();
  for (const todo of todos) for (const id of prerequisiteIds(todo)) if (byId.has(id)) {
    adjacent.get(todo.id).push(id); adjacent.get(id).push(todo.id); usedAsPrerequisite.add(id);
  }
  const seen = new Set(), groups = [];
  for (const todo of todos) {
    if (seen.has(todo.id)) continue;
    const ids = [todo.id]; seen.add(todo.id);
    for (let i=0;i<ids.length;i++) for (const id of adjacent.get(ids[i])) if (!seen.has(id)) {seen.add(id); ids.push(id);}
    const members = todos.filter(t => ids.includes(t.id));
    const roots = members.filter(t => !usedAsPrerequisite.has(t.id));
    groups.push({members, roots: roots.length ? roots : [members[0]], completed:members.every(t=>t.completed)});
  }
  return groups;
}

// Pure, atomic graph editing. Callers save the returned whole task list once.
export function editFlow(tasks, operation) {
  let next=tasks.map(t=>({...t, ...(t.prerequisiteIds ? {prerequisiteIds:[...t.prerequisiteIds]}:{})}));
  if(operation.type==='layout')return next.map(t=>{if(!operation.ids.includes(t.id))return t;const {flowPosition,...rest}=t;return rest;});
  const get=id=>next.find(t=>t.kind==='todo'&&t.id===id);
  const requireTodo=id=>{const t=get(id);if(!t)throw Error('任务已不存在，请重新载入。');return t;};
  const removeEdge=(a,b)=>{const t=requireTodo(b);t.prerequisiteIds=prerequisiteIds(t).filter(id=>id!==a);};
  const addEdge=(a,b)=>{requireTodo(a);const t=requireTodo(b);t.prerequisiteIds=[...new Set([...prerequisiteIds(t),a])];};
  const id=operation.id;
  if(operation.type==='create') {if(get(operation.todo.id))throw Error('这项新任务已存在，请重新载入后核对。');next.push({...operation.todo,kind:'todo',flowIncluded:true});}
  const item=requireTodo(operation.type==='create'?operation.todo.id:id);
  if(operation.position)item.flowPosition=operation.position;
  if(operation.type==='include'||operation.type==='create')item.flowIncluded=true;
  if(operation.relocate){
    const before=prerequisiteIds(item),after=next.filter(t=>prerequisiteIds(t).includes(item.id)).map(t=>t.id);
    for(const target of after)removeEdge(item.id,target);item.prerequisiteIds=[];
    if(operation.bridge)for(const a of before)for(const b of after)if(a!==b)addEdge(a,b);
  }
  if(operation.type==='remove'||operation.type==='delete'){
    const before=prerequisiteIds(item),after=next.filter(t=>prerequisiteIds(t).includes(item.id)).map(t=>t.id);
    for(const target of after)removeEdge(item.id,target);
    item.prerequisiteIds=[];item.flowIncluded=false;
    if(operation.bridge)for(const a of before)for(const b of after)if(a!==b)addEdge(a,b);
    if(operation.type==='delete')next=next.filter(t=>t.id!==item.id&&t.todoId!==item.id);
  }
  for(const [a,b] of [...(operation.edges||[]),...(operation.edge?[operation.edge]:[])]){
    if(item.id===a||item.id===b)throw Error('不能把任务插入自己的连线。');
    if(!prerequisiteIds(requireTodo(b)).includes(a))throw Error('原连线已改变，请重新选择。');
    removeEdge(a,b);addEdge(a,item.id);addEdge(item.id,b);item.flowIncluded=true;
  }
  for(const [a,b] of operation.unlink||[])removeEdge(a,b);
  for(const [a,b] of operation.links||[]){if(prerequisiteIds(requireTodo(b)).includes(a))throw Error('这条前置关系已存在。');addEdge(a,b);}
  // Relationship insertion changes ranks. Re-layout only the resulting connected
  // workflow, retaining positions of unrelated workflows and allowing atomic undo.
  if(operation.relocate || (operation.type==='create' && operation.edge)) {
    const affected=new Set([item.id]); let changed=true;
    while(changed){changed=false;for(const t of next.filter(t=>t.kind==='todo')) for(const parent of prerequisiteIds(t)) {
      if(affected.has(t.id)||affected.has(parent)) for(const id of [t.id,parent]) if(!affected.has(id)){affected.add(id);changed=true;}
    }}
    next=next.map(t=>{if(!affected.has(t.id))return t;const {flowPosition,...rest}=t;return rest;});
  }
  for(const t of next.filter(t=>t.kind==='todo')){
    const original=tasks.find(o=>o.id===t.id);
    if(JSON.stringify(prerequisiteIds(original))===JSON.stringify(prerequisiteIds(t)))continue;
    const error=validatePrerequisites(next,t.id,prerequisiteIds(t));if(error)throw Error(error);
  }
  return next;
}
