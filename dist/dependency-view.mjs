import {bindDependencyInteractions} from './dependency-interaction.mjs?v=eb77d6803654';
import {dependencyGraph, dependencyStatus, prerequisiteIds, validatePrerequisites} from './dependencies.mjs?v=c90e1707c94d';

const $ = id => document.getElementById(id);
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text, callback) {
  const node = el('button', 'text-button', text);
  node.type = 'button'; node.onclick = callback;
  return node;
}

export function setupDependencies({getTasks, edit, complete, undo, move, connect, unlink, resetLayout,getDraftPositions,selectNode}) {
  let selection = new Set(), editingId = '', zoom = 1, drafts = [];
  try {const saved=Number(sessionStorage.getItem('shixu.flow.zoom'));if(saved>=.1&&saved<=2)zoom=saved;}catch{}
  $('dependency-canvas').style.zoom=zoom;
  $('dependency-zoom-reset').textContent=Math.round(zoom*100)+'%';
  $('dependency-canvas').addEventListener('flow-zoom',e=>setZoom(e.detail));
  let cleanup = () => {}, selectedEdge = null;
  let hintTimer; const hint = text => {clearTimeout(hintTimer); $('dependency-feedback').textContent=text; $('dependency-feedback').hidden=!text;hintTimer=setTimeout(()=>{$('dependency-feedback').hidden=true;},6000); };
  $('dependency-remove-link').onclick = () => { if(selectedEdge) unlink(...selectedEdge); };
  $('dependency-auto-layout').onclick = () => resetLayout([...$('dependency-canvas').querySelectorAll('.dependency-node')].map(n=>n.dataset.todoId));
  const picker = $('todo-prerequisites');
  function renderPicker() {
    const tasks = [...getTasks(), ...drafts];
    const query = $('prerequisite-search').value.trim().toLocaleLowerCase();
    const candidates = tasks.filter(t => t.kind === 'todo' && t.id !== editingId);
    const visible = candidates.filter(t => (t.title + ' ' + (t.goal ?? '')).toLocaleLowerCase().includes(query));
    picker.replaceChildren();
    for (const todo of visible) {
      const label = el('label', 'prerequisite-option');
      const input = document.createElement('input'); input.type = 'checkbox'; input.value = todo.id;
      input.checked = selection.has(todo.id);
      const error = validatePrerequisites(tasks, editingId, [todo.id]);
      input.disabled = Boolean(error) && !input.checked;
      const description = el('span', '', todo.title);
      description.append(el('small', '', error ? '会形成循环，不能选择' :
        [todo.completed ? '已完成' : '未完成', todo.goal, todo.deadline?.day].filter(Boolean).join(' · ')));
      input.onchange = () => { input.checked ? selection.add(todo.id) : selection.delete(todo.id); updateSelection(); };
      label.append(input, description); picker.append(label);
    }
    for (const id of selection) if (!candidates.some(t => t.id === id)) {
      const label = el('label', 'prerequisite-option');
      const input = document.createElement('input'); input.type = 'checkbox'; input.checked = true;
      input.onchange = () => { selection.delete(id); renderPicker(); };
      label.append(input, el('span', '', '前置任务已不存在（取消勾选以解除）')); picker.append(label);
    }
    if (!picker.childElementCount) picker.append(el('p', 'entry-meta', candidates.length ? '没有匹配的待办。' : '暂无其他待办，可以在上方直接新建。'));
    updateSelection();
  }
  function updateSelection() { $('prerequisite-count').textContent = '已选 ' + selection.size + ' 项'; }
  function createPrerequisite() {
    const title = $('prerequisite-new').value.trim();
    if (!title) { $('prerequisite-new').focus(); return; }
    const todo = {id:crypto.randomUUID(), title, kind:'todo', completed:false, priority:2, deadline:null};
    drafts.push(todo); selection.add(todo.id);
    $('prerequisite-new').value = ''; $('prerequisite-search').value = '';
    renderPicker(); $('prerequisite-new').focus();
  }
  $('prerequisite-create').onclick = createPrerequisite;
  $('prerequisite-new').onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); createPrerequisite(); }
  };
  $('prerequisite-search').oninput = renderPicker;
  $('prerequisite-clear').onclick = () => { selection.clear(); renderPicker(); };
  $('dependency-filter').onchange = render;
  $('dependency-add').onclick = () => edit();
  $('dependency-undo').onclick = undo;
  $('dependency-zoom-out').onclick = () => setZoom(zoom - .25);
  $('dependency-zoom-in').onclick = () => setZoom(zoom + .25);
  $('dependency-zoom-reset').onclick = () => setZoom(1);
  function setZoom(value) {
    cleanup();
    zoom = Math.max(.1, Math.min(2, value));
    $('dependency-canvas').style.zoom = zoom;
    try{sessionStorage.setItem('shixu.flow.zoom',String(zoom));}catch{}
    $('dependency-zoom-reset').textContent = Math.round(zoom * 100) + '%';
    render();
  }
  function route() {
    const open = location.hash === '#dependencies';
    document.body.classList.toggle('dependency-page', open);
    $('dependency-page').hidden = !open;
    $('dependencies-open').setAttribute('aria-current', open ? 'page' : 'false');
    if (open) render();
  }
  window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
  function open(id = '') {
    render();
    $('dependency-filter').value = id;
    if (location.hash !== '#dependencies') history.pushState(null, '', '#dependencies');
    route();
    window.scrollTo(0, 0);
  }
  function render() {
    cleanup(); selectedEdge=null; $('dependency-link-tools').hidden=true;
    const tasks = getTasks(), todos = tasks.filter(t => t.kind === 'todo' && t.flowIncluded !== false);
    const selected = $('dependency-filter').value;
    const options = [new Option('全部待办流程', ''), ...todos.map(t => new Option(t.title, t.id))];
    $('dependency-filter').replaceChildren(...options);
    $('dependency-filter').value = todos.some(t => t.id === selected) ? selected : '';
    const graph = dependencyGraph(todos, $('dependency-filter').value);
    if (!$('dependency-filter').value) {
      const isolated=todos.filter(t=>!graph.nodes.some(n=>n.id===t.id));
      graph.nodes.push(...isolated);
      if (isolated.length) { if (!graph.levels.length) graph.levels.push([]); graph.levels[0].push(...isolated); }
    }
    const completed = graph.nodes.filter(t => t.completed).length;
    $('dependency-summary').textContent = `${graph.nodes.length} 项任务 · ${graph.edges.length} 条前置关系 · 已完成 ${completed} 项`;
    $('dependency-undo').disabled = $('undo').disabled;
    $('dependency-warning').hidden = !graph.unresolved.length;
    $('dependency-warning').textContent = '已有数据中存在循环依赖，部分任务无法分层。请编辑任务，解除相互依赖。';
    const canvas = $('dependency-canvas'); canvas.replaceChildren();
    $('dependency-empty').hidden = graph.nodes.length > 0;
    $('dependency-scroll').hidden = false;
    if (!graph.nodes.length) {canvas.style.width='100%';canvas.style.height='320px';return;}
    const columns = new Map(graph.levels.flatMap((level, column) => level.map(todo => [todo.id, column])));
    // Lay out connected components independently, then align each layer around
    // the barycentre of its neighbours. The input order breaks ties consistently.
    const adjacent = new Map(graph.nodes.map(t => [t.id, []]));
    for (const {from,to} of graph.edges) { adjacent.get(from).push(to); adjacent.get(to).push(from); }
    const seen = new Set(), components = [];
    for (const todo of graph.nodes) if (!seen.has(todo.id)) {
      const ids = [todo.id]; seen.add(todo.id);
      for (let i=0;i<ids.length;i++) for (const id of adjacent.get(ids[i])) if (!seen.has(id)) { seen.add(id); ids.push(id); }
      components.push(ids);
    }
    const maxDegree = Math.max(1, ...graph.nodes.map(t => adjacent.get(t.id).length));
    const columnGap = 390 + Math.min(100, Math.max(0,maxDegree-3)*12);
    const rowGap = 204 + Math.min(36, Math.max(0,maxDegree-3)*6);
    const width = graph.levels.length * columnGap + 12;
    const coords = new Map(); let componentTop = 64;
    for (const ids of components) {
      const members = new Set(ids);
      const layers = graph.levels.map(level => level.filter(t => members.has(t.id)).map(t => t.id));
      const ys = new Map();
      layers.forEach(layer => layer.forEach((id,i) => ys.set(id,i*rowGap)));
      // Preserve root order and place each following layer around its inputs.
      for (let col=1;col<layers.length;col++) {
        const layer=layers[col];
        const desired=id=>{const links=graph.edges.filter(e=>e.to===id&&members.has(e.from)).map(e=>e.from);return links.length ? links.reduce((sum,n)=>sum+ys.get(n),0)/links.length : ys.get(id);};
        layer.sort((a,b)=>desired(a)-desired(b));
        const targets=layer.map(desired), placed=[];
        for(let i=0;i<layer.length;i++) placed[i]=Math.max(targets[i],i?placed[i-1]+rowGap:-Infinity);
        if(layer.length){const shift=placed.reduce((sum,y,i)=>sum+y-targets[i],0)/layer.length;layer.forEach((id,i)=>ys.set(id,placed[i]-shift));}
      }
      const minY=Math.min(...ys.values()), maxY=Math.max(...ys.values());
      for(const id of ids) coords.set(id,{x:24+columns.get(id)*columnGap,y:componentTop+ys.get(id)-minY});
      componentTop += maxY-minY+176+48;
    }
    const height = Math.max(320,componentTop);
    canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', width); svg.setAttribute('height', height);
    svg.classList.add('dependency-lines');
    const defs = document.createElementNS(ns, 'defs'), marker = document.createElementNS(ns, 'marker');
    for (const [key, value] of Object.entries({id:'dependency-arrow', markerWidth:8, markerHeight:8, refX:7, refY:4, orient:'auto'})) marker.setAttribute(key, value);
    const tip = document.createElementNS(ns, 'path'); tip.setAttribute('d', 'M0,0 L8,4 L0,8 Z'); tip.setAttribute('fill', '#8b9b94');
    marker.append(tip); defs.append(marker); svg.append(defs);
    const paths=[];
    for (const edge of graph.edges) {
      const path=document.createElementNS(ns,'path'), hit=document.createElementNS(ns,'path');
      path.setAttribute('fill','none'); path.setAttribute('stroke','#8b9b94'); path.setAttribute('stroke-width','1.5');
      path.setAttribute('marker-end','url(#dependency-arrow)'); path.classList.add('dependency-edge');
      hit.classList.add('dependency-edge-hit'); hit.dataset.from=edge.from; hit.dataset.to=edge.to;
      hit.setAttribute('tabindex','0'); hit.setAttribute('role','button');
      hit.setAttribute('aria-label',todos.find(t=>t.id===edge.from).title+' → '+todos.find(t=>t.id===edge.to).title+'，选择连线');
      const select=()=>{
        selectedEdge=[todos.find(t=>t.id===edge.from),todos.find(t=>t.id===edge.to)];
        $('dependency-link-tools').hidden=false;
        $('dependency-link-label').textContent=selectedEdge[0].title+' → '+selectedEdge[1].title;
        svg.querySelectorAll('.dependency-edge').forEach(n=>n.setAttribute('stroke','#8b9b94'));path.setAttribute('stroke','#315e91');
      };
      hit.onclick=select; hit.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();select();}};
      svg.append(path,hit); paths.push({edge,path,hit});
    }
    for(const todo of graph.nodes) if(Number.isFinite(todo.flowPosition?.x)&&Number.isFinite(todo.flowPosition?.y))
      coords.set(todo.id,{x:Math.max(24,Math.min(20000,todo.flowPosition.x)),y:Math.max(48,Math.min(20000,todo.flowPosition.y))});
    for(const [id,pos] of getDraftPositions?.()||[])if(coords.has(id))coords.set(id,pos);
    const redraw=()=>{
      let w=400,h=320;
      for(const [id,pos] of coords){
        const card=canvas.querySelector('[data-todo-id="'+CSS.escape(id)+'"]');
        if(card){card.style.left=pos.x+'px';card.style.top=pos.y+'px';}
        w=Math.max(w,pos.x+300);h=Math.max(h,pos.y+240);
      }
      canvas.style.width=w+'px';canvas.style.height=h+'px';svg.setAttribute('width',w);svg.setAttribute('height',h);
      const portOffset=(edge,side)=>{
        const group=paths.filter(p=>side==='out'?p.edge.from===edge.from:p.edge.to===edge.to)
          .sort((a,b)=>{const pa=coords.get(side==='out'?a.edge.to:a.edge.from),pb=coords.get(side==='out'?b.edge.to:b.edge.from);return pa.y-pb.y || pa.x-pb.x;});
        return (group.indexOf(paths.find(p=>p.edge===edge))-(group.length-1)/2)*Math.min(18,100/Math.max(1,group.length-1));
      };
      for(const [index,{edge,path,hit}] of paths.entries()){
        const a=coords.get(edge.from),b=coords.get(edge.to),x=a.x+250,y=a.y+88+portOffset(edge,'out'),ex=b.x-14,ey=b.y+88+portOffset(edge,'in');
        const obstacles=[...coords.entries()].filter(([id,p])=>id!==edge.from&&id!==edge.to&&p.x<ex&&p.x+236>x);
        let d;
        if(ex>x && !obstacles.some(([,p])=>p.y<Math.max(y,ey)+16&&p.y+176>Math.min(y,ey)-16)) {
          const bend=Math.max(30,(ex-x)*.48);
          d=`M${x},${y} C${x+bend},${y} ${ex-bend},${ey} ${ex},${ey}`;
        } else {
          // Reserve a distinct outside track when another card blocks the direct route.
          const lane=Math.max(...[...coords.values()].map(p=>p.y+176))+30+index*14;
          h=Math.max(h,lane+30);
          const sx=x+18+index%5*8, tx=ex-18-index%5*8;
          d=`M${x},${y} C${sx},${y} ${sx},${y+12} ${sx},${y+20} L${sx},${lane-12} Q${sx},${lane} ${sx+12},${lane} L${tx-12},${lane} Q${tx},${lane} ${tx},${lane-12} L${tx},${ey+20} C${tx},${ey+8} ${tx},${ey} ${ex},${ey}`;
        }
        path.setAttribute('d',d);hit.setAttribute('d',d);
      }
      canvas.style.height=h+'px';svg.setAttribute('height',h);
      canvas.querySelectorAll('.dependency-column-title').forEach(n=>{n.hidden=false;n.title='自动排列的分层参考；关系以连线为准';});
    };
    canvas.prepend(svg);
    const byId = new Map(todos.map(t => [t.id, t]));
    for (const todo of graph.nodes) {
      const status = dependencyStatus(todo, tasks), pos = coords.get(todo.id);
      const state = todo.completed ? 'done' : status.waiting ? 'waiting' : 'ready';
      const card = el('article', 'dependency-node dependency-' + state);
      card.dataset.todoId = todo.id; card.style.left = pos.x + 'px'; card.style.top = pos.y + 'px';
      const title = el('h3', '', todo.title); title.title = '拖动移动位置；聚焦后方向键微调'; title.tabIndex=0; title.setAttribute('aria-label','移动「'+todo.title+'」');
      const badge = el('span', 'dependency-badge', todo.completed ? '已完成' : status.waiting ? '等待前置' : '可开始');
      const detail = el('p', 'dependency-node-detail', status.total ? `前置已完成 ${status.done}/${status.total}` + (status.missing ? ' · 存在缺失任务' : '') : '无前置任务');
      const names = prerequisiteIds(todo).map(id => byId.get(id)?.title ?? '已缺失任务').join('、');
      const label = el('p', 'dependency-node-names', names ? '前置：' + names : todo.deadline?.day ? '截止：' + todo.deadline.day : '可以独立推进');
      label.title = label.textContent;
      const actions = el('div', 'dependency-node-actions');
      const check = document.createElement('input'); check.type = 'checkbox'; check.checked = Boolean(todo.completed);
      check.setAttribute('aria-label', (todo.completed ? '取消完成' : '完成') + '「' + todo.title + '」');
      check.onchange = () => complete(todo, check.checked);
      const editButton = button('编辑任务', () => edit(todo)); editButton.setAttribute('aria-label', '编辑待办「' + todo.title + '」');
      const inputPort=button('●',()=>{}),outputPort=button('●',()=>{});
      inputPort.className='dependency-port dependency-port-in';outputPort.className='dependency-port dependency-port-out';
      inputPort.title='接收前置连线';outputPort.title='拖到后续任务以连接';
      inputPort.setAttribute('aria-label','连接到「'+todo.title+'」');outputPort.setAttribute('aria-label','从「'+todo.title+'」连线');
      const successors=todos.filter(t=>prerequisiteIds(t).includes(todo.id));
      const follow=button('后续 '+successors.length+' 项',()=>selectNode(successors.length===1?successors[0].id:todo.id));follow.classList.add('dependency-followups');card.append(follow);
      actions.append(check, editButton); card.append(inputPort,outputPort,badge, title, detail, label, actions); canvas.append(card);
    }
    const highlight = predicate => paths.forEach(({edge,path}) => {
      path.classList.toggle('dependency-edge-active',Boolean(predicate && predicate(edge)));
      path.classList.toggle('dependency-edge-muted',Boolean(predicate && !predicate(edge)));
    });
    for (const {edge,hit} of paths) {
      hit.addEventListener('pointerenter',()=>highlight(e=>e===edge));
      hit.addEventListener('pointerleave',()=>highlight(null));
      hit.addEventListener('focus',()=>highlight(e=>e===edge));
      hit.addEventListener('blur',()=>highlight(null));
    }
    canvas.querySelectorAll('.dependency-node').forEach(card=>{
      const show=()=>highlight(e=>e.from===card.dataset.todoId||e.to===card.dataset.todoId);
      card.addEventListener('pointerenter',show);card.addEventListener('pointerleave',()=>highlight(null));
      card.addEventListener('focusin',show);card.addEventListener('focusout',e=>{if(!card.contains(e.relatedTarget))highlight(null);});
    });
    redraw();
    cleanup=bindDependencyInteractions({canvas,svg,coords,todos:graph.nodes,getZoom:()=>parseFloat(canvas.style.zoom)||zoom,redraw,move,connect,hint});
  }
  return {
    close() { history.pushState(null, '', '#'); route(); },
    prepare(todo) { drafts = []; $('prerequisite-new').value = ''; editingId = todo?.id ?? ''; selection = new Set(prerequisiteIds(todo)); $('prerequisite-search').value = ''; renderPicker(); },
    selected: () => [...selection],
    newTasks: () => drafts.filter(t => selection.has(t.id)),
    refresh() { route(); }, open
  };
}
