/* 틀 후보(미리 보기에서만. 쓰는 사람의 대시보드에는 이 파일이 없다). 미리 보기 줄(bar.js)의 '틀'에서 고르면 불린다.
   위쪽 줄 한 곳에 모여 있던 것을 자리별로 나눈다. 화면 파일(web)은 그대로이고, 상태 줄이 다시 그려질 때마다 그 조각들을 옮겨 놓는다.
   - 맨 위 줄: 이름, 연결 상태(모두 이어져 있으면 '연결됨' 하나로 줄인다. 하나라도 할 일이 있으면 줄이지 않는다)
   - 본문 맨 위의 머리: 언제 재고인지, 마지막으로 확인한 때
   - 그 아래 탭 줄: 탭 셋, 오른쪽 끝에 자주 누르는 것(자동 스위치, [재고 가져오기]). 본문과 함께 굴러간다
   - 본문 맨 아래 한 줄: 판 번호, 읽는 길 바꾸기, 끄기
   대화 칸은 건드리지 않는다(여닫는 모양은 '대화 칸' 후보가 맡는다) */
'use strict';
const Frame = (() => {
  let on = false, when = null, acts = null, footActs = null;

  function build() {
    const main = $('main');
    when = el('p', { class: 'page-when' });
    acts = el('div', { class: 'page-head-acts' });
    main.prepend(el('div', { id: 'page-head', class: 'page-head' }, el('div', { class: 'page-head-text' }, $('#subtitle'), when)), el('div', { class: 'page-tabs' }, $('.tabs'), acts));
    const ver = el('span', { class: 'page-ver' }, '매장 대시보드');
    footActs = el('span', { class: 'page-foot-acts' });
    main.append(el('footer', { id: 'page-foot', class: 'page-foot' }, ver, footActs));
    fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((h) => { if (h.version) ver.textContent = `매장 대시보드 ${h.version}`; }).catch(() => { /* 판 번호 없이 둔다 */ });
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

  function use() {
    if (on) return;
    on = true;
    build();
    const real = setStatus;
    setStatus = function (st) { real(st); if (st) place(); };
  }
  return { use };
})();
