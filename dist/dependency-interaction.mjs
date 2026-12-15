// Pointer positions are converted through the canvas rect so zoom and scrolling
// never change the saved diagram coordinates. Only pointer-up commits a move.
export function bindDependencyInteractions({canvas, svg, coords, todos, getZoom, redraw, move, connect, hint}) {
  const controller = new AbortController(), options = {signal:controller.signal};
  const byId = new Map(todos.map(t => [t.id, t]));
  let gesture = null, source = null, keyTimer=null, keyMove=null;
  const point = event => {
    const rect = canvas.getBoundingClientRect(), scale = getZoom();
    return {x:(event.clientX-rect.left)/scale, y:(event.clientY-rect.top)/scale};
  };
  const preview = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  preview.classList.add('dependency-link-preview'); svg.append(preview);
  const cleanSource = () => {
    source = null; preview.removeAttribute('d');
    canvas.querySelectorAll('.dependency-link-source,.dependency-link-target').forEach(n=>n.classList.remove('dependency-link-source','dependency-link-target'));
  };
  const cancel = () => {
    if (gesture?.kind === 'move') { coords.set(gesture.id, gesture.origin); redraw(); }
    canvas.classList.remove('dependency-dragging'); gesture = null; cleanSource();
  };
  const selectSource = card => {
    cleanSource(); source = card.dataset.todoId; card.classList.add('dependency-link-source');
    hint('已选择「'+byId.get(source).title+'」：点击另一张卡片左侧的圆点，或按 Esc 取消。');
  };
  const finishLink = target => {
    const from = byId.get(source), to = target && byId.get(target.dataset.todoId);
    cleanSource();
    if (from && to) connect(from, to);
  };
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const card = event.target.closest('.dependency-node');
    if (!card) {cleanSource();return;}
    if(event.pointerType==='touch'&&!event.target.closest('h3,.dependency-port'))return;
    if (!event.target.closest('.dependency-port')) cleanSource();
    if (event.target.closest('.dependency-port-out')) {
      event.preventDefault(); selectSource(card);
      gesture = {kind:'link', pointerId:event.pointerId, start:point(event), moved:false};
    } else if (!event.target.closest('button,input,a') && !source) {
      event.preventDefault();
      const id=card.dataset.todoId;
      gesture = {kind:'move', id, pointerId:event.pointerId, start:point(event), origin:{...coords.get(id)}, moved:false};
    }
  }, options);
  window.addEventListener('pointermove', event => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const viewport=canvas.parentElement,r=viewport.getBoundingClientRect();
    if(event.clientX>r.right-24)viewport.scrollLeft+=14;else if(event.clientX<r.left+24)viewport.scrollLeft-=14;
    if(event.clientY>r.bottom-24)viewport.scrollTop+=14;else if(event.clientY<r.top+24)viewport.scrollTop-=14;
    const p=point(event), dx=p.x-gesture.start.x, dy=p.y-gesture.start.y;
    if (Math.hypot(dx,dy)>4/getZoom()) gesture.moved=true;
    if (!gesture.moved) return;
    event.preventDefault();
    if (gesture.kind === 'move') {
      canvas.classList.add('dependency-dragging');
      coords.set(gesture.id, {x:Math.max(24,Math.round(gesture.origin.x+dx)),y:Math.max(48,Math.round(gesture.origin.y+dy))});
      redraw();
    } else {
      const a=coords.get(source), x=a.x+236, y=a.y+88;
      preview.setAttribute('d', `M${x},${y} C${x+60},${y} ${p.x-60},${p.y} ${p.x},${p.y}`);
      canvas.querySelectorAll('.dependency-link-target').forEach(n=>n.classList.remove('dependency-link-target'));
      const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('.dependency-node');
      if(target && target.dataset.todoId!==source) target.classList.add('dependency-link-target');
    }
  }, {...options, passive:false});
  window.addEventListener('pointerup', event => {
    if(!gesture || event.pointerId!==gesture.pointerId) return;
    const previous=gesture; gesture=null; canvas.classList.remove('dependency-dragging');
    if(previous.kind==='move' && previous.moved) move(byId.get(previous.id), coords.get(previous.id));
    else if(previous.kind==='link' && previous.moved) {
      finishLink(document.elementFromPoint(event.clientX,event.clientY)?.closest('.dependency-node'));
    }
  }, options);
  window.addEventListener('pointercancel', cancel, options);
  window.addEventListener('blur', cancel, options);
  document.addEventListener('keydown', event => {
    if(event.key==='Escape' && (gesture||source)) { cancel(); hint('已取消拖动或连线。'); }
  }, options);
  canvas.addEventListener('click', event => {
    const card=event.target.closest('.dependency-node');
    if (!card) return;
    if(event.target.closest('.dependency-port-out') && event.detail===0) selectSource(card);
    if(event.target.closest('.dependency-port-in') && source) finishLink(card);
  }, options);
  canvas.addEventListener('keydown', event => {
    if(!event.target.matches('.dependency-node h3')) return;
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!delta) return;
    event.preventDefault();
    const id=event.target.closest('.dependency-node').dataset.todoId, pos=coords.get(id), step=event.shiftKey?40:10;
    const position={x:Math.max(24,pos.x+delta[0]*step),y:Math.max(48,pos.y+delta[1]*step)};
    coords.set(id,position);redraw();keyMove={id,position};clearTimeout(keyTimer);keyTimer=setTimeout(()=>{const pending=keyMove;keyMove=null;if(pending)move(byId.get(pending.id),pending.position);},350);
    canvas.querySelector('[data-todo-id="'+CSS.escape(id)+'"] h3')?.focus({preventScroll:true});
  }, options);
  return () => { clearTimeout(keyTimer);cancel(); controller.abort(); };
}
