// 1시간마다 재고를 가져오는 윈도우 예약 작업이 이 PC에 있는지 본다(이름은 하루 한 번이던 때의 daily 그대로).
// 등록과 지우기는 설치와 지우기가 windows/daily.js로 한다. 대시보드는 있는지 보고 위쪽에 '켜 둔 동안만 가져와요'를 보일지 정하는 데 쓴다.
// 작업은 스위치(auto.json)를 보고 스스로 쉰다.
// 켤 때 한 번, 등록된 작업의 간격이 이 판의 daily.js가 등록할 간격과 다르면 다시 등록한다. 설치 없이 새 판으로 바뀐 PC도 새 간격을 받게 하려는 것이다.
// 작업이 없거나 사람이 꺼 둔 것은 건드리지 않는다.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/* daily.js가 적은 JSON. query: { ok, name, enabled, every, want, … }, register: { ok, name } */
function call(script, what) {
  const cscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cscript.exe');
  return new Promise((ok) => {
    execFile(cscript, ['//nologo', '//E:JScript', script, what], { windowsHide: true, timeout: 30000 }, (err, out) => {
      try { ok(JSON.parse(out)); } catch { ok({ ok: false, error: String(err?.message ?? 'no answer').split('\n')[0] }); }
    });
  });
}

export class DailyTask {
  /* state: null 모름(윈도우가 아니거나 아직 보지 않음), on 있음, off 없음(등록하지 못했거나 사람이 지우거나 꺼 둠)
     ask(what): 시험이 주는 가짜. what은 'query'나 'register' */
  constructor({ root, onChange = () => {}, ask }) {
    const script = path.join(root, 'windows', 'daily.js');
    this.ask = ask ?? (process.platform === 'win32' && fs.existsSync(script) ? (what) => call(script, what) : null);
    this.onChange = onChange;
    this.state = null;
    this.pending = null;
  }
  check() {
    if (!this.ask) return Promise.resolve(this.state);
    this.pending ??= this.#check().finally(() => { this.pending = null; });
    return this.pending;
  }
  async #check() {
    let r = await this.ask('query');
    if (r.ok && r.enabled !== false && r.want && r.every !== r.want) {
      const done = await this.ask('register');
      console.log(`예약 작업: 간격 ${r.every || '없음'} → ${r.want}로 다시 등록 ${done.ok ? '함' : `못 함 (${done.error})`}`);
      if (done.ok) r = await this.ask('query');
    }
    const state = r.ok && r.enabled !== false ? 'on' : 'off';
    if (r.error) console.error('예약 작업 확인:', r.error);
    if (state !== this.state) { this.state = state; this.onChange(); }
    return state;
  }
}
