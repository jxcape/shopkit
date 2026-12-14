/* 화면 배치 견본(임시). 주소에 ?layout=0~4가 있을 때만 움직인다. 이 가지는 그림을 얻으려는 것이고 합치지 않는다.
   0 지금 배치 / 1 오른쪽 대화 칸 고정 / 2 대화를 접었다 펴기 / 3 아래 입력줄 / 4 오른쪽 칸을 접으면 아래 입력줄
   그림을 찍을 때 쓰는 것: &open=1(좁은 창에서 대화 열기) &fold=1(2·4번 접기) &badge=1(새 답 표시) &down=1(아래 판 내리기) */
'use strict';
(() => {
  const q = new URLSearchParams(location.search);
  const L = q.get('layout');
  if (!/^[0-4]$/.test(L || '')) return;
  const root = document.documentElement, body = document.body;
  root.classList.add('lo', 'L' + L);
  if (L !== '0') root.classList.add('shell');
  const wide = () => matchMedia('(min-width: 1080px)').matches;
  const log = $('#chat-log'), main = $('main');

  // ---------- 시트 탭: 가짜 넓은 표 (열 12개, 줄 40개) ----------
  TABS.push('sheets');
  $('.tabs a[data-tab="sheets"]').hidden = false;
  const GOODS = [['울 코트', 189000, 74000, ['검정', '베이지'], ['S', 'M', 'L']], ['패딩 조끼', 98000, 39000, ['카키'], ['M', 'L']],
    ['옥스퍼드 셔츠', 59000, 21000, ['흰색', '하늘'], ['M', 'L']], ['라운드 니트', 72000, 28000, ['회색', '남색'], ['M', 'L']],
    ['비니', 32000, 9000, ['검정', '회색', '밤색'], ['FREE']], ['머플러', 45000, 15000, ['빨강'], ['FREE']]];
  let seed = 11;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const won = (n) => nf.format(n);
  const HEAD = ['상품', '색상', '사이즈', '날짜', '주문번호', '수량', '판매가', '할인', '결제금액', '원가', '마진', '메모'];
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const [name, price, cost, colors, sizes] = pick(GOODS);
    const qty = rnd() < 0.8 ? 1 : 2, off = rnd() < 0.25 ? Math.round(price * qty * 0.1) : 0, pay = price * qty - off;
    const day = 14 - Math.floor(i / 4);
    rows.push([name, pick(colors), pick(sizes), `12월 ${day}일`, `A-${2140 - i}`, qty, won(price), off ? won(off) : '', won(pay), won(cost * qty), won(pay - cost * qty), rnd() < 0.15 ? pick(['지인', '교환', '선물 포장']) : '']);
  }
  const edited = [3, 5]; // 고친 칸 하나 (줄, 열)
  const cell = (v, ri, ci) => el('td', { class: [ci < 3 || ci === 11 ? 'l' : '', ci === 0 ? 'frz' : '', ri === edited[0] && ci === edited[1] ? 'edited' : ''].join(' ').trim() || null },
    ri === edited[0] && ci === edited[1] ? '2' : String(v));
  $('#view-sheets').append(
    el('div', { class: 'gs-bar' },
      el('div', null, el('h2', null, '12월 주문 정리'), el('p', { class: 'card-note' }, '구글 시트에서 2분 전에 가져옴 · 고친 칸 1개')),
      el('div', { class: 'controls' }, el('button', { type: 'button', class: 'btn on' }, '시트에 반영'), el('button', { type: 'button', class: 'btn' }, '다시 가져오기'))),
    el('div', { class: 'table-wrap gs-wrap' }, el('table', { class: 'gs' },
      el('thead', null, el('tr', null, el('th', { class: 'rn' }, ''), ...HEAD.map((h, ci) => el('th', { class: [ci < 3 || ci === 11 ? 'l' : '', ci === 0 ? 'frz' : ''].join(' ').trim() || null }, h)))),
      el('tbody', null, ...rows.map((r, ri) => el('tr', null, el('td', { class: 'rn' }, String(ri + 1)), ...r.map((v, ci) => cell(v, ri, ci))))))));
  const syncTab = () => { body.dataset.tab = currentTab(); main.scrollTop = 0; };
  window.addEventListener('hashchange', syncTab);
  syncTab();

  // ---------- 대화: 메신저처럼 하나로 잇고 날짜 줄을 넣는다 (가짜 말) ----------
  const me = (t) => el('div', { class: 'msg me' }, t);
  const cl = (lines) => el('div', { class: 'msg claude' }, ...lines.map((x) => (Array.isArray(x) ? el('ul', null, ...x.map((li) => el('li', null, li))) : el('p', null, x))));
  const asked = (t, a) => el('div', { class: 'ask chat-ask closed' }, el('p', { class: 'ask-q' }, t), el('div', { class: 'ask-btns' }, el('span', { class: 'dim' }, a)));
  const day = (t) => el('div', { class: 'day-line', role: 'separator' }, el('span', null, t));
  const LAST = '교환 1장으로 적었어요. 이제 숫자가 맞아요.';
  const TALK = () => [
    el('p', { class: 'day-more' }, '위로 올리면 더 지난 말이 나와요'),
    day('12월 12일'),
    me('이번 주 뭐 팔렸어?'),
    cl(['이번 주에는 모두 31장 팔렸어요.', ['비니 11장', '옥스퍼드 셔츠 8장', '울 코트 5장'], '그 밖에 몇 가지가 7장이에요.']),
    day('어제'),
    me('비니 검정 한 장 지인한테 팔았어'),
    asked('비니 검정 1장을 지인 판매로 장부에 적을까요?', '네'),
    cl(['장부에 적었어요. 비니 검정은 이제 14장 남았어요.']),
    me('리오더는 3주 걸려'),
    cl(['알겠어요. 리오더 기간을 3주로 적어 둘게요. 앞으로 품절 임박은 이 기간으로 셀게요.']),
    me('리오더 볼 거 있어?'),
    cl(['두 가지를 보시면 좋겠어요.', ['울 코트 검정 M: 2주 안에 다 팔릴 속도예요', '비니 회색: 지금 속도면 3주쯤 남았어요'], '나머지는 넉넉해요.']),
    day('오늘'),
    me('숫자 안 맞는 거 있어?'),
    cl(['하나 있어요. 라운드 니트 남색 M이 지난번보다 2장 줄었는데 판매에는 1장만 잡혀 있어요. 한 장은 어디로 갔는지 아세요?']),
    me('그거 교환으로 나간 거야'),
    asked('라운드 니트 남색 M 1장을 교환으로 장부에 적을까요?', '네'),
    cl([LAST]),
    me('이번 달 마진 제일 좋은 건 뭐야?'),
    cl(['비니예요. 한 장에 2만 3천 원쯤 남아서 마진율이 72%예요.', ['머플러 67%', '옥스퍼드 셔츠 64%'], '울 코트는 한 장에 많이 남지만 마진율은 61%예요.']),
  ];
  const toBottom = () => { log.scrollTop = log.scrollHeight; };
  // chat.js가 처음에 빈 화면을 그리므로 그 뒤에 채운다. 잠시 지켜보다 지워지면 다시 채운다
  let watch = 0;
  const fill = () => {
    if (!log.querySelector('.day-line')) { log.replaceChildren(...TALK()); toBottom(); }
    if (++watch < 40) setTimeout(fill, 100);
  };
  fill();

  // ---------- 배치마다 ----------
  // side: 넓은 창에서 오른쪽 칸(좁은 창은 서랍). bottom: 아래 입력줄과 올라오는 판. 4번은 펼치면 side, 접거나 좁은 창이면 bottom
  if (L === '1' || L === '2') root.classList.add('side');
  if (L === '3') root.classList.add('bottom');
  if (L === '2' || L === '4') root.classList.add('can-fold');
  const head = $('.chat-head'), tools = $('.chat-tools');
  head.querySelector('h2').after(el('span', { class: 'peek' }, el('b', { class: 'new-pill' }, '새 답'), `오늘 · ${LAST}`));
  head.prepend(el('i', { class: 'grip', 'aria-hidden': 'true' }));
  const toggle = el('button', { type: 'button', class: 'btn ghost loft-toggle' });
  const foldBtn = el('button', { type: 'button', class: 'btn ghost loft-fold', title: '대화를 접고 본문을 넓게 봐요' }, '접기 ›');
  tools.prepend(foldBtn, toggle);
  $('#chat-open').append(el('span', { class: 'new-badge' }, '새 답'));

  let folded = q.has('fold'), down = q.has('down');
  const sideNow = () => L === '4' && wide(); // 4번 넓은 창: 접힌 동안에만 아래 줄
  function apply() {
    if (L === '4') { root.classList.toggle('side', wide() && !folded); root.classList.toggle('bottom', !wide() || folded); }
    root.classList.toggle('folded', folded);
    const isDown = sideNow() ? folded : down;
    root.classList.toggle('down', isDown);
    toggle.textContent = sideNow() ? '‹ 옆에 펼치기' : isDown ? '대화 보기 ▴' : '내리기 ▾';
    if (!isDown) setTimeout(toBottom);
  }
  const unfold = () => { folded = false; root.classList.remove('has-new'); apply(); };
  foldBtn.addEventListener('click', () => { folded = true; apply(); });
  // 2번 넓은 창: 아래 구석 단추가 접힌 대화를 편다. 좁은 창에서는 원래대로 서랍이 열린다
  $('#chat-open').addEventListener('click', (ev) => { if (wide() && folded) { ev.stopImmediatePropagation(); unfold(); } }, true);
  toggle.addEventListener('click', (ev) => { ev.stopPropagation(); if (sideNow()) unfold(); else { down = !down; apply(); } });
  // 아래 판: 머리줄을 끌어 높이를 바꾼다. 내려 둔 채 누르기만 하면 올라온다(4번 넓은 창은 옆으로 펼친다)
  head.addEventListener('pointerdown', (ev) => {
    if (!root.classList.contains('bottom') || ev.target.closest('button')) return;
    if (sideNow()) { unfold(); return; }
    const y0 = ev.clientY, h0 = log.getBoundingClientRect().height, wasDown = down;
    let moved = false;
    const move = (e) => {
      const dy = y0 - e.clientY;
      if (Math.abs(dy) < 4 && !moved) return;
      moved = true;
      root.style.setProperty('--panel', Math.max(120, Math.min(window.innerHeight - 260, (wasDown ? 0 : h0) + dy)) + 'px');
      if (down) { down = false; apply(); }
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (!moved && wasDown) { down = false; apply(); } };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  });
  // 접히거나 내려 둔 채 말을 보내면 대화가 보이게 한다
  $('#chat-form').addEventListener('submit', () => { if (sideNow() || L === '2') unfold(); else { down = false; apply(); } }, true);
  matchMedia('(min-width: 1080px)').addEventListener('change', apply);
  if (q.has('badge')) root.classList.add('has-new');
  if (q.has('open') && (L === '1' || L === '2')) { body.classList.add('chat-on'); $('#chat-back').hidden = false; }
  apply();
})();
