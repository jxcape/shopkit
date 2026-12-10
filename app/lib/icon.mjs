// 바탕화면과 시작 메뉴의 아이콘. 만드는 것은 windows/icon.js이고, 언제 만들지를 여기서 정한다.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeFileSafe } from './env.mjs';
import { Say } from './http.mjs';

const PLACES = ['desktop', 'start'];

/* 만든 자리들을 준다: { desktop, start, hidden, error } */
function runScript(script, places) {
  const cscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cscript.exe');
  return new Promise((ok, fail) => {
    execFile(cscript, ['//nologo', '//E:JScript', script, ...places], { windowsHide: true, timeout: 30000 }, (err, out) => {
      try { ok(JSON.parse(out)); } catch (e) { fail(err ?? e); }
    });
  });
}

export class Icon {
  constructor({ root, data, onChange = () => {}, make }) {
    const script = path.join(root, 'windows', 'icon.js');
    this.make = make ?? (process.platform === 'win32' && fs.existsSync(script) ? (places) => runScript(script, places) : null);
    this.file = path.join(data, 'icon.json');
    this.onChange = onChange;
    this.state = readJson(this.file) ?? {}; // { desktop, start: 만든 자리, seen: 안내를 봤는지 }
  }

  /* 화면 위에 안내 한 줄을 보일지 */
  get hint() { return Boolean(this.state.desktop) && !this.state.seen; }

  #keep(more) {
    Object.assign(this.state, more);
    writeFileSafe(this.file, JSON.stringify(this.state));
    this.onChange();
  }

  async #put(places) {
    const out = await this.make(places);
    if (out.error) console.error('아이콘:', out.error);
    const made = Object.fromEntries(places.filter((p) => out[p]).map((p) => [p, out[p]]));
    console.log('아이콘:', JSON.stringify(made));
    this.#keep(made);
    return { ...made, hidden: out.hidden === true };
  }

  /* 켜질 때. 만든 적이 없는 자리에만 만든다. 만든 뒤에 사람이 지웠으면 그대로 둔다 */
  async start() {
    const places = PLACES.filter((p) => !this.state[p]);
    if (!this.make || !places.length) return;
    try { await this.#put(places); } catch (e) { console.error('아이콘을 만들지 못했습니다:', e?.message || e); }
  }

  /* [아이콘이 안 보여요]. 다시 만들고 어디에 있는지 알려 준다 */
  async again() {
    if (!this.make) throw new Say('이 컴퓨터에는 아이콘을 만들 수 없어요.');
    let made = {};
    try { made = await this.#put(PLACES); } catch (e) { console.error('아이콘을 만들지 못했습니다:', e?.message || e); }
    if (!made.desktop && !made.start) throw new Say('아이콘을 만들지 못했어요. 백신이 막았을 수 있어요.', 500);
    const start = "윈도우 키를 누르고 '매장'이라고 치면 나와요.";
    if (!made.desktop) return { text: `바탕화면에는 만들지 못했어요. ${start}` };
    const name = path.win32.basename(made.desktop, '.lnk');
    const look = made.hidden ? "이 PC는 바탕화면 아이콘을 숨겨 두었어요. 바탕화면 빈 곳을 마우스 오른쪽으로 누르고 '보기', '바탕 화면 아이콘 표시'를 차례로 누르면 보여요."
      : '윈도우 키와 D를 같이 누르면 바탕화면이 보여요.';
    return { text: `바탕화면에 '${name}'를 다시 만들었어요. ${look}${made.start ? ` 안 보이면 ${start}` : ''}` };
  }

  seen() { this.#keep({ seen: true }); }
}
