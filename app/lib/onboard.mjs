// 처음 준비(Claude 연결, 카페24 로그인, 재고 한 번 가져오기)를 끝냈는지.
import path from 'node:path';
import { readJson, writeFileSafe } from './env.mjs';

/* 셋이 한 번이라도 모두 된 것을 보면 적어 둔다. 새 판으로 올린 PC도 지금 셋이 다 돼 있으면 끝낸 것으로 친다 */
export class Onboard {
  constructor({ dir }) {
    this.file = path.join(dir, 'onboard.json');
    this.saved = readJson(this.file) ?? {};
  }
  get done() { return this.saved.done === true; }
  see({ claude, cafe24, last }) {
    if (this.done || claude !== 'in' || cafe24 !== 'in' || !last) return false;
    this.saved = { done: true, at: Date.now() };
    writeFileSafe(this.file, JSON.stringify(this.saved));
    return true;
  }
}
