/* 설명 말풍선. helpIcon(글)이 작은 ⓘ 단추를 돌려주고, 모든 ⓘ가 body 끝의 말풍선 하나(#help-tip)를 함께 쓴다.
   말풍선은 fixed라서 표가 가로로 넘치거나 그릇이 잘라도 잘리지 않는다. 자리는 ⓘ의 아래이고, 창 아래 끝에서만 위로, 오른쪽 끝에서는 왼쪽으로 민다.
   글은 줄을 \n으로 나누고 **굵게**만 쓴다(HTML로 넣지 않는다). 마우스를 올리면, 키보드로 가면 뜨고 벗어나면 사라진다. 터치는 누르면 뜨고 다른 곳을 누르면 사라진다. Esc로 닫는다 */
'use strict';
function helpIcon(text) {
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  icon.setAttribute('class', 'ic');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  for (const [tag, attrs] of [['circle', { cx: 12, cy: 12, r: 10 }], ['path', { d: 'M12 16v-4' }], ['path', { d: 'M12 8h.01' }]]) {
    const part = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) part.setAttribute(k, v);
    icon.append(part);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'help';
  btn.setAttribute('aria-label', '설명');
  btn.setAttribute('aria-describedby', 'help-tip');
  btn.dataset.help = text;
  btn.append(icon);
  return btn;
}

(function () {
  const GAP = 6, EDGE = 8;
  const tip = document.createElement('div');
  tip.id = 'help-tip';
  tip.className = 'help-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let cur = null;

  const near = (n) => (n instanceof Element ? n.closest('.help') : null);
  const lines = (text) => text.split('\n').map((line) => {
    const row = document.createElement('div');
    line.split(/\*\*(.+?)\*\*/).forEach((part, i) => { if (part) row.append(i % 2 ? Object.assign(document.createElement('b'), { textContent: part }) : part); });
    return row;
  });
  function hide() { cur = null; tip.hidden = true; }
  function show(btn) {
    cur = btn;
    tip.replaceChildren(...lines(btn.dataset.help));
    // 이전 자리에서 좁아지지 않게 먼저 왼쪽 위 구석에 두고 잰다
    tip.style.left = '0px';
    tip.style.top = '0px';
    tip.hidden = false;
    const r = btn.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    let top = r.bottom + GAP;
    if (top + h > vh - EDGE && r.top - GAP - h >= EDGE) top = r.top - GAP - h;
    tip.style.left = `${Math.round(Math.max(EDGE, Math.min(r.left, vw - EDGE - w)))}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  document.addEventListener('pointerover', (ev) => { const b = ev.pointerType === 'mouse' && near(ev.target); if (b) show(b); });
  document.addEventListener('pointerout', (ev) => { if (ev.pointerType === 'mouse' && near(ev.target) && !near(ev.relatedTarget)) hide(); });
  // 마우스로 눌러 생긴 focus에는 띄우지 않는다(올렸을 때 이미 떠 있다). 키보드로 간 것만
  document.addEventListener('focusin', (ev) => { const b = near(ev.target); if (b && b.matches(':focus-visible')) show(b); });
  document.addEventListener('focusout', (ev) => { if (near(ev.target)) hide(); });
  // 표 머리 안의 ⓘ를 눌러도 그 칸 정렬이 바뀌지 않게 위로 올라가기 전에 멈춘다. 터치는 누르면 뜨고, 같은 것을 다시 누르면 닫는다
  document.addEventListener('click', (ev) => {
    const b = near(ev.target);
    if (!b) return;
    ev.stopPropagation();
    if (ev.pointerType === 'touch') { if (cur === b && !tip.hidden) hide(); else show(b); }
  }, true);
  document.addEventListener('pointerdown', (ev) => { if (!near(ev.target)) hide(); }, true);
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hide(); });
  // 그릇이 굴러가면 ⓘ를 따라 자리를 다시 잡고, ⓘ가 창 밖으로 나가면 닫는다. 창이 바뀌거나 다시 그려져 ⓘ가 사라져도 닫는다
  document.addEventListener('scroll', () => {
    if (!cur) return;
    const r = cur.getBoundingClientRect();
    if (r.bottom < 0 || r.top > document.documentElement.clientHeight) hide(); else show(cur);
  }, true);
  window.addEventListener('resize', hide);
  new MutationObserver(() => { if (cur && !cur.isConnected) hide(); }).observe(document.body, { childList: true, subtree: true });
})();
