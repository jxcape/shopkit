// 하루 한 번 가져오는 윈도우 예약 작업이 이 PC에 있는지. 등록과 지우기는 설치와 지우기가 windows/daily.js로 한다.
// 대시보드는 있는지만 보고, 위쪽에 '켜 둔 동안만 가져와요'를 보일지 정하는 데 쓴다. 작업은 스위치(auto.json)를 보고 스스로 쉰다.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/* { ok, name, enabled } */
function query(script) {
  const cscript = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cscript.exe');
  return new Promise((ok) => {
    execFile(cscript, ['//nologo', '//E:JScript', script, 'query'], { windowsHide: true, timeout: 30000 }, (err, out) => {
      try { ok(JSON.parse(out)); } catch { ok({ ok: false, error: String(err?.message ?? 'no answer').split('\n')[0] }); }
    });
  });
}

export class DailyTask {
  /* state: null 모름(윈도우가 아니거나 아직 보지 않음), on 있음, off 없음(등록하지 못했거나 사람이 지움)
     ask: 시험이 주는 가짜 */
  constructor({ root, onChange = () => {}, ask }) {
    const script = path.join(root, 'windows', 'daily.js');
    this.ask = ask ?? (process.platform === 'win32' && fs.existsSync(script) ? () => query(script) : null);
    this.onChange = onChange;
    this.state = null;
  }
  async check() {
    if (!this.ask) return this.state;
    const r = await this.ask();
    const state = r.ok && r.enabled !== false ? 'on' : 'off';
    if (r.error) console.error('하루 한 번 작업 확인:', r.error);
    if (state !== this.state) { this.state = state; this.onChange(); }
    return state;
  }
}
