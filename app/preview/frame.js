/* 틀 후보(미리 보기에서만. 쓰는 사람의 대시보드에는 이 파일이 없다). 미리 보기 줄(bar.js)의 '틀'에서 고르면 불린다.
   위쪽 줄 한 곳에 모여 있던 것을 자리별로 나눈다. 화면 파일(web)은 그대로이고, 상태 줄이 다시 그려질 때마다 그 조각들을 옮겨 놓는다.
   - 맨 위 줄: 이름, 탭, 연결 상태(모두 이어져 있으면 '연결됨' 하나로 줄인다. 하나라도 할 일이 있으면 줄이지 않는다)
   - 본문 맨 위의 머리: 언제 재고인지, 마지막으로 확인한 때, 자동 스위치, [재고 가져오기]
   - 본문 맨 아래 한 줄: 판 번호, 읽는 길 바꾸기, 끄기
   side는 넓은 창에서 맨 위 줄을 왼쪽 메뉴로 세우고 아래 한 줄도 그 안에 둔다(looks/frame-side.css). 좁은 창에서는 top과 같다.
   대화 칸의 자리와 여닫는 띠는 건드리지 않는다 */
'use strict';
const Frame = (() => {
  let kind = '', when = null, acts = null, foot = null, footActs = null;
  const wide = window.matchMedia('(min-width: 1080px)');

  function build() {
    const main = $('main'), top = $('.top'), job = $('#job');
    $('.top-row').insertBefore($('.tabs'), $('#status'));
    when = el('p', { class: 'page-when' });
    acts = el('div', { class: 'page-head-acts' });
    main.prepend(el('div', { id: 'page-head', class: 'page-head' }, el('div', { class: 'page-head-text' }, $('#subtitle'), when), acts));
    const ver = el('span', { class: 'page-ver' }, '매장 대시보드');
    footActs = el('span', { class: 'page-foot-acts' });
    foot = el('footer', { id: 'page-foot', class: 'page-foot' }, ver, footActs);
    fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((h) => { if (h.version) ver.textContent = `매장 대시보드 ${h.version}`; }).catch(() => { /* 판 번호 없이 둔다 */ });
    /* 왼쪽 메뉴일 때는 아래 한 줄이 메뉴 안에, 하는 일 안내(#job)는 본문 위에 온다 */
    const seat = () => {
      const menu = kind === 'side' && wide.matches;
      (menu ? top : main).append(foot);
      if (menu) main.before(job); else top.append(job);
    };
    wide.addEventListener('change', seat);
    seat();
  }

  /* 방금 다시 그려진 상태 줄(#status)의 조각을 자리로 옮긴다. 연결 상태만 그 자리에 남는다 */
  function place() {
    const status = $('#status'), stay = [];
    when.replaceChildren();
    acts.replaceChildren();
    footActs.replaceChildren();
    for (const k of [...status.children]) {
      if (k.matches('.btn.fetch')) acts.append(k);
      else if (k.matches('.btn.ghost')) footActs.append(k);
      else if (k.matches('.steps-skip.how') && /읽기$/.test(k.textContent)) footActs.prepend(k);
      else if (k.matches('.auto')) {
        const sw = k.querySelector('.auto-sw');
        when.append(...[...k.children].filter((c) => c !== sw));
        if (sw) acts.prepend(sw);
        k.remove();
      } else if (k.matches('.st.last')) when.append(k);
      else stay.push(k);
    }
    const allOk = stay.length > 0 && stay.every((k) => k.matches('.st.ok'));
    status.classList.toggle('all-ok', allOk);
    if (allOk) status.append(el('span', { class: 'st ok st-sum', title: stay.map((k) => k.textContent).join(' · ') }, el('i'), '연결됨'));
  }

  function use(name) {
    if (!name || kind) return;
    kind = name;
    build();
    const real = setStatus;
    setStatus = function (st) { real(st); if (st) place(); };
  }
  return { use };
})();
