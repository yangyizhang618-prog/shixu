import {editFlow,prerequisiteIds} from './dependencies.mjs?v=insert-layout-20261215';
const $=id=>document.getElementById(id);
const node=(tag,text)=>{const n=document.createElement(tag);if(text)n.textContent=text;return n;};
export function mountFlowWorkbench({getTasks,getEvents,save,refresh,edit,plan,reload}){
 let selected=null,edge=null,pending=null,doneOpen=false;
 const panel=$('dependency-panel')||document.querySelector('.dependency-panel');
 panel.append($('dependency-link-tools'));
 const layout=node('div');layout.className='flow-workbench';panel.before(layout);
 const pool=node('aside'),details=node('aside');pool.className='flow-pool';details.className='flow-details';layout.append(pool,panel,details);
 const search=node('input');search.placeholder='搜索待办';search.setAttribute('aria-label','搜索待办池');pool.append(node('h2','待办池'),search);
 const list=node('div');pool.append(list);
 const button=(text,fn)=>{const b=node('button',text);b.type='button';b.className='button secondary';b.onclick=fn;return b;};
 const dialog=node('dialog');dialog.className='flow-confirm';document.body.append(dialog);
 let messageTimer;function feedback(text){clearTimeout(messageTimer);$('dependency-feedback').textContent=text;$('dependency-feedback').hidden=!text;messageTimer=setTimeout(()=>{$('dependency-feedback').hidden=true;},6000);}
 function commit(op){
   try{const tasks=getTasks(),next=editFlow(tasks,op);pending=op;
     if(save(next,op.type==='delete'?op.id:null)){pending=null;refresh();feedback('已保存流程，可撤销。');return true;}
     renderPending();
   }catch(e){feedback(e.message);}return false;
 }
 function renderPending(){
  document.querySelector('.flow-save-retry')?.remove();if(!pending)return;
  const notice=node('div');notice.className='flow-save-retry';notice.setAttribute('role','status');
  notice.append(node('p','尚未保存，操作已保留。'),button('重试',()=>{try{reload();confirm(pending,'重新核对最新数据上的变更');}catch(e){feedback(e.message);}}),button('重新载入',()=>{try{reload();pending=null;refresh();}catch(e){feedback(e.message);}}));
  panel.prepend(notice);
 }
 function confirm(op,title){
  dialog.replaceChildren(node('h2',title));
  if(op.relocate) dialog.append(node('p','这会调整任务之间的先后依赖，并自动排列相关任务。请核对下方关系变更。'));
  const bridge=node('input');bridge.type='checkbox';bridge.checked=Boolean(op.relocate);const label=node('label',op.relocate?' 原位置接续前后（下方预览全部变更）':' 自动接上前后（默认不接续）');label.prepend(bridge);
  const preview=node('pre');let expected='';
  const update=()=>{try{const before=getTasks();expected=JSON.stringify(before);const after=editFlow(before,{...op,bridge:bridge.checked});const edges=ts=>ts.flatMap(t=>prerequisiteIds(t).map(a=>[a,t.id]));const a=edges(before),b=edges(after);const name=id=>before.find(t=>t.id===id)?.title||id;preview.textContent=[...a.filter(e=>!b.some(f=>String(e)===String(f))).map(e=>'解除 '+e.map(name).join(' → ')),...b.filter(e=>!a.some(f=>String(e)===String(f))).map(e=>'新增 '+e.map(name).join(' → '))].join('\n')||'不改变关系';}catch(e){preview.textContent=e.message;}};
  if(op.relocate||['remove','delete'].includes(op.type))dialog.append(label);bridge.onchange=update;update();
  dialog.append(preview,button('取消',()=>dialog.close()),button('确认'+(op.type==='delete'?'删除待办':'应用'),()=>{if(expected!==JSON.stringify(getTasks())){update();feedback('数据已变化，请核对更新后的关系再确认。');return;}if(commit({...op,bridge:bridge.checked}))dialog.close();}));dialog.showModal();
 }
 function focus(id){find.value='';filter.value='全部';applyFilter();selected=id;refreshDetails();const card=$('dependency-canvas').querySelector('[data-todo-id="'+CSS.escape(id)+'"]');if(card){card.scrollIntoView({block:'center',inline:'center'});card.querySelector('h3')?.focus();}}
 function refreshDetails(){details.replaceChildren(node('h2','节点详情'));canvas.querySelectorAll('.dependency-node').forEach(card=>card.classList.toggle('flow-selected',card.dataset.todoId===selected));const t=getTasks().find(t=>t.id===selected);if(!t){details.append(node('p','选择画布上的任务查看详情'));return;}
  const next=getTasks().filter(x=>prerequisiteIds(x).includes(t.id));details.append(node('h3',t.title),node('p','截止：'+(t.deadline?.day||'未设置')),node('p','预计耗时：'+(t.duration||'未设置')));
  for(const [name,items]of [['前置',prerequisiteIds(t).map(id=>getTasks().find(x=>x.id===id)).filter(Boolean)],['后续',next]]){details.append(node('h4',name+' '+items.length+' 项'));for(const x of items)details.append(button(x.title,()=>focus(x.id)));}
  details.append(button('编辑',()=>edit(t)),button('安排时间',()=>plan(t)),button('从流程移除',()=>confirm({type:'remove',id:t.id},'从流程移除：待办不会删除')));
  const target=node('select');target.setAttribute('aria-label','选择插入目标');for(const other of getTasks().filter(x=>x.kind==='todo'&&x.id!==t.id))target.append(new Option(other.title,other.id));
  const insert=before=>{const dest=getTasks().find(x=>x.id===target.value);if(!dest)return;const edges=before?prerequisiteIds(dest).map(a=>[a,dest.id]):getTasks().filter(x=>prerequisiteIds(x).includes(dest.id)).map(x=>[dest.id,x.id]);confirm({type:'include',id:t.id,relocate:true,edges,links:edges.length?[]:[before?[t.id,dest.id]:[dest.id,t.id]]},before?'先做「'+t.title+'」，再做「'+dest.title+'」':'先做「'+dest.title+'」，再做「'+t.title+'」');};
  details.append(node('h4','调整任务顺序'),node('p','先选择另一个任务，再选择谁先做。系统会把当前任务接入对方的任务链；原有依赖可能改变，确认前可查看具体变化。'),target,button('先做当前任务，再做所选任务',()=>insert(true)),button('先做所选任务，再做当前任务',()=>insert(false)));
  const danger=node('div');danger.className='flow-danger';danger.append(button('删除待办…',()=>confirm({type:'delete',id:t.id},'删除「'+t.title+'」？影响 '+next.length+' 项后续任务；关联时段也会删除。')));details.append(danger);
 }
 function renderPool(){list.replaceChildren();const done=node('details');done.open=doneOpen;done.ontoggle=()=>{if(done.isConnected)doneOpen=done.open;};done.append(node('summary','已完成'));
  for(const t of getTasks().filter(t=>t.kind==='todo'&&t.title.includes(search.value.trim()))){const row=node('div');row.className='flow-pool-item';row.draggable=true;row.dataset.id=t.id;
   const scheduled=getEvents().some(e=>e.todoId===t.id)||getTasks().some(e=>e.todoId===t.id);row.append(node('strong',t.title),node('small',`${scheduled?'已排':'未排'} · ${t.deadline?.day||'无截止'} · ${t.priority===3?'高优先':t.priority===1?'可延后':'普通'} · ${t.flowIncluded===false?'未在画布':'已在画布'}`),button(t.flowIncluded===false?'加入画布':'定位',()=>t.flowIncluded===false?commit({type:'include',id:t.id,position:center()}):focus(t.id)));
   row.ondragstart=e=>e.dataTransfer.setData('application/x-shixu-todo',t.id);(t.completed?done:list).append(row);
  }list.append(done);refreshDetails();
 }
 search.oninput=renderPool;
 const canvas=$('dependency-canvas'),scroll=$('dependency-scroll');
 const point=e=>{const r=canvas.getBoundingClientRect(),z=parseFloat(canvas.style.zoom)||1;return{x:Math.max(24,Math.round((e.clientX-r.left)/z)),y:Math.max(48,Math.round((e.clientY-r.top)/z))};};
 const center=()=>{const r=scroll.getBoundingClientRect();return point({clientX:r.left+r.width/2,clientY:r.top+r.height/2});};
 scroll.ondragover=e=>{if(e.dataTransfer.types.includes('application/x-shixu-todo'))e.preventDefault();};
 scroll.ondrop=e=>{const id=e.dataTransfer.getData('application/x-shixu-todo');if(id){e.preventDefault();commit({type:'include',id,position:point(e)});}};
 const tools=document.querySelector('.dependency-edit-tools');
 tools.append(button('适应画布',()=>{const cards=[...canvas.querySelectorAll('.dependency-node')];if(!cards.length)return;const w=Math.max(...cards.map(c=>parseFloat(c.style.left)+260)),h=Math.max(...cards.map(c=>parseFloat(c.style.top)+200));const z=Math.min(1,scroll.clientWidth/w,scroll.clientHeight/h);canvas.dispatchEvent(new CustomEvent('flow-zoom',{detail:z}));scroll.scrollTo(0,0);}),button('回到 100%',()=>$('dependency-zoom-reset').click()));
 let pan=null;
 scroll.addEventListener('pointerdown',e=>{if(e.target.closest('.dependency-node,button,input,.dependency-edge-hit'))return;pan={x:e.clientX,y:e.clientY,left:scroll.scrollLeft,top:scroll.scrollTop};});
 window.addEventListener('pointermove',e=>{if(pan){scroll.scrollLeft=pan.left+pan.x-e.clientX;scroll.scrollTop=pan.top+pan.y-e.clientY;}});
 window.addEventListener('pointerup',()=>pan=null);window.addEventListener('pointercancel',()=>{pan=null;dragging=null;drop=null;});window.addEventListener('blur',()=>{pan=null;dragging=null;drop=null;});
 function create(position,link=null){
  canvas.querySelectorAll('.flow-inline-create').forEach(n=>n.remove());
  const box=node('div');box.className='flow-inline-create';box.style.left=position.x+'px';box.style.top=position.y+'px';
  const input=node('input');input.placeholder='步骤名称，Enter 创建';input.maxLength=160;
  const only=node('input');only.type='checkbox';const label=node('label','只创建、不连接');label.prepend(only);
  box.append(input);if(link)box.append(node('p','插入选中的连线'),label);canvas.append(box);input.focus();
  input.onkeydown=e=>{if(e.isComposing)return;if(e.key==='Escape'){e.stopPropagation();box.remove();}if(e.key==='Enter'){e.preventDefault();const title=input.value.trim();if(!title)return;const id=crypto.randomUUID();if(commit({type:'create',todo:{id,title,kind:'todo',priority:2},position,edge:link&&!only.checked?link:null})){focus(id);feedback('已加入流程');}}};
 }
 $('dependency-add').textContent='＋ 新建步骤';$('dependency-add').onclick=()=>create(center(),edge);
 canvas.addEventListener('dblclick',e=>{if(e.target.closest('.dependency-node'))return;const hit=e.target.closest('.dependency-edge-hit');create(point(e),hit?[hit.dataset.from,hit.dataset.to]:null);});
 canvas.addEventListener('click',e=>{const card=e.target.closest('.dependency-node'),hit=e.target.closest('.dependency-edge-hit');if(card){selected=card.dataset.todoId;refreshDetails();}else if(hit)edge=[hit.dataset.from,hit.dataset.to];else{edge=null;selected=null;$('dependency-link-tools').hidden=true;refreshDetails();}});
 let dragging=null,drop=null;
 canvas.addEventListener('pointerdown',e=>{const card=e.target.closest('.dependency-node');if(card&&!e.target.closest('button,input,a')&&(e.pointerType!=='touch'||e.target.closest('h3')))dragging=card.dataset.todoId;},true);
 window.addEventListener('pointermove',e=>{
  if(!dragging)return;drop=null;
  for(const card of canvas.querySelectorAll('.dependency-node')){
   card.classList.remove('flow-drop-before','flow-drop-after');if(card.dataset.todoId===dragging)continue;
   const r=card.getBoundingClientRect();if(e.clientY<r.top||e.clientY>r.bottom)continue;
   if(e.clientX>r.left-30&&e.clientX<r.left+35){drop={id:card.dataset.todoId,before:true};card.classList.add('flow-drop-before');}
   else if(e.clientX>r.right-35&&e.clientX<r.right+30){drop={id:card.dataset.todoId,before:false};card.classList.add('flow-drop-after');}
  }
  if(!drop)for(const path of canvas.querySelectorAll('.dependency-edge-hit')){
   if(path.dataset.from===dragging||path.dataset.to===dragging)continue;
   const matrix=path.getScreenCTM(),length=path.getTotalLength();
   for(let i=1;i<12;i++){const p=path.getPointAtLength(length*i/12),screen=new DOMPoint(p.x,p.y).matrixTransform(matrix);
    if(Math.hypot(screen.x-e.clientX,screen.y-e.clientY)<18){drop={edge:[path.dataset.from,path.dataset.to]};feedback('插入连线：'+drop.edge.map(id=>getTasks().find(t=>t.id===id)?.title).join(' → '));break;}}
   if(drop)break;
  }
 },true);
 window.addEventListener('pointerup',e=>{
  const id=dragging,target=drop;dragging=null;drop=null;
  canvas.querySelectorAll('.flow-drop-before,.flow-drop-after').forEach(n=>n.classList.remove('flow-drop-before','flow-drop-after'));
  if(!id||!target)return;
  e.stopImmediatePropagation();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  if(target.edge){confirm({type:'include',id,relocate:true,position:point(e),edge:target.edge},'插入这条连线：'+target.edge.map(id=>getTasks().find(t=>t.id===id)?.title).join(' → '));return;}
  const t=getTasks().find(t=>t.id===target.id);
  const edges=target.before?prerequisiteIds(t).map(a=>[a,t.id]):getTasks().filter(x=>prerequisiteIds(x).includes(t.id)).map(x=>[t.id,x.id]);
  const op={type:'include',id,relocate:true,position:point(e),edges,links:edges.length?[]:[target.before?[id,t.id]:[t.id,id]]};
  const moving=getTasks().find(task=>task.id===id);
  confirm(op,target.before?'先做「'+moving.title+'」，再做「'+t.title+'」':'先做「'+t.title+'」，再做「'+moving.title+'」');
 },true);
 const clearDrop=()=>{dragging=null;drop=null;canvas.querySelectorAll('.flow-drop-before,.flow-drop-after').forEach(n=>n.classList.remove('flow-drop-before','flow-drop-after'));};
 window.addEventListener('pointercancel',clearDrop);document.addEventListener('keydown',e=>{if(e.key==='Escape')clearDrop();});
 const filter=node('select');filter.setAttribute('aria-label','流程状态筛选');for(const value of ['全部','未完成','可开始','等待中','已完成'])filter.append(new Option(value,value));
 const find=node('input');find.placeholder='搜索画布任务';find.setAttribute('aria-label','搜索画布任务');
 $('dependency-filter').parentElement.hidden=true;document.querySelector('.dependency-toolbar').prepend(find,filter);
 function applyFilter(){const hidden=new Set();for(const card of canvas.querySelectorAll('.dependency-node')){const t=getTasks().find(t=>t.id===card.dataset.todoId);const waiting=prerequisiteIds(t).some(id=>!getTasks().find(x=>x.id===id)?.completed);const ok=filter.value==='全部'||filter.value==='未完成'&&!t.completed||filter.value==='已完成'&&t.completed||filter.value==='可开始'&&!t.completed&&!waiting||filter.value==='等待中'&&!t.completed&&waiting;card.hidden=!ok||!t.title.includes(find.value);if(card.hidden)hidden.add(t.id);}
 for(const hit of canvas.querySelectorAll('.dependency-edge-hit')){const hide=hidden.has(hit.dataset.from)||hidden.has(hit.dataset.to);hit.style.display=hide?'none':'';if(hit.previousElementSibling)hit.previousElementSibling.style.display=hide?'none':'';}}
 tools.append(button('收起／展开已完成',()=>{filter.value=filter.value==='未完成'?'全部':'未完成';applyFilter();}));
 find.oninput=applyFilter;filter.onchange=applyFilter;
 canvas.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)&&e.target.matches('.dependency-edge-hit'))edge=[e.target.dataset.from,e.target.dataset.to];if(e.key==='Delete'&&e.target.matches('.dependency-edge-hit')){e.preventDefault();e.target.dispatchEvent(new MouseEvent('click',{bubbles:true}));$('dependency-remove-link').click();}});
 $('dependency-link-tools').append(button('跳过起点并接续…',()=>{if(edge)confirm({type:'remove',id:edge[0]},'移除起点：勾选自动接续后确认，待办不会删除');}),button('跳过终点并接续…',()=>{if(edge)confirm({type:'remove',id:edge[1]},'移除终点：勾选自动接续后确认，待办不会删除');}));
 const observer=new MutationObserver(()=>{renderPool();applyFilter();renderPending();});observer.observe(canvas,{childList:true});renderPool();
 return {focus,layout:ids=>commit({type:'layout',ids}),render:renderPool,getDraftPositions:()=>pending?.position?new Map([[pending.id||pending.todo?.id,pending.position]]):new Map(),relate:(from,to,add)=>commit({type:'include',id:to.id,...(add?{links:[[from.id,to.id]]}:{unlink:[[from.id,to.id]]})}),move:(id,position)=>commit({type:'include',id,position})};
}
