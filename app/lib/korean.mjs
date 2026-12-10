// 쉬운 한국어 문장을 만드는 작은 도우미.
const DIGIT = { 0: 1, 1: 8, 2: 0, 3: 1, 4: 0, 5: 0, 6: 1, 7: 8, 8: 8, 9: 0 };   // 영 일 이 삼 사 오 육 칠 팔 구
const LETTER = { L: 8, M: 1, N: 1, R: 8 };                                       // 엘 엠 엔 알
/* 끝소리: 0 없음, 8 ㄹ, 그 밖은 있음 */
function tail(word) {
  const c = String(word).replace(/[\s)\]'"’”]+$/, '').at(-1) ?? '';
  const n = c.charCodeAt(0);
  if (n >= 0xac00 && n <= 0xd7a3) return (n - 0xac00) % 28;
  return DIGIT[c] ?? LETTER[c.toUpperCase()] ?? 0;
}
const PAIRS = { 이: ['이', '가'], 은: ['은', '는'], 을: ['을', '를'] };
export const josa = (word, kind) => word + PAIRS[kind][tail(word) ? 0 : 1];
export const ro = (word) => { const t = tail(word); return word + (t && t !== 8 ? '으로' : '로'); };

export function clock(ms) {
  const d = new Date(ms), h = d.getHours(), m = d.getMinutes();
  const today = new Date().toDateString() === d.toDateString();
  return `${today ? '' : `${d.getMonth() + 1}월 ${d.getDate()}일 `}${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
}
