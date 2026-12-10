import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { askRegistry, browserAt, listBrowsers, rank, runnable } from '../lib/browser.mjs';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const WHALE = 'C:\\Program Files\\Naver\\Naver Whale\\Application\\whale.exe';
const BRAVE = 'C:\\Users\\매장 주인\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const FIREFOX = 'C:\\Program Files\\Mozilla Firefox\\firefox.exe';
const COMMANDS = { ChromeHTML: `"${CHROME}" --single-argument %1`, MSEdgeHTM: `"${EDGE}" --single-argument %1`, WhaleHTM: `"${WHALE}" --single-argument %1`, BraveHTML: `"${BRAVE}" --single-argument %1`, FirefoxURL: `"${FIREFOX}" -osint -url "%1"`, 빈것: null };
const ENV = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\매장 주인\\AppData\\Local' };
/* 기본 브라우저가 ids이고 installed만 깔린 PC에서 쓸 순서 */
const order = (ids, installed, more) => rank({ ids, commands: COMMANDS, paths: {}, ...more }, { env: ENV, exists: (p) => installed.includes(p) }).map((b) => b.kind);
const ALL = [CHROME, EDGE, WHALE, BRAVE, FIREFOX];

test('기본 브라우저가 크롬 계열이면 그것부터, 그다음 크롬, 엣지', () => {
  assert.deepEqual(order(['ChromeHTML'], ALL), ['chrome', 'edge']);
  assert.deepEqual(order(['MSEdgeHTM'], ALL), ['edge', 'chrome']);
  assert.deepEqual(order(['WhaleHTM'], ALL), ['whale', 'chrome', 'edge']);
  assert.deepEqual(order(['BraveHTML'], ALL), ['brave', 'chrome', 'edge']);
});

test('크롬 계열이 아니거나 알 수 없으면 크롬, 그다음 엣지', () => {
  assert.deepEqual(order(['FirefoxURL'], ALL), ['chrome', 'edge']);
  assert.deepEqual(order(['FirefoxURL'], [EDGE, FIREFOX]), ['edge']);
  for (const ids of [['빈것'], ['없는것'], [], undefined]) assert.deepEqual(order(ids, ALL), ['chrome', 'edge']);
  assert.deepEqual(rank({}, { env: ENV, exists: (p) => ALL.includes(p) }).map((b) => b.kind), ['chrome', 'edge']);
  assert.deepEqual(rank(undefined, { env: {}, exists: () => true }), []);
  assert.deepEqual(order(['ChromeHTML'], []), []);
});

test('지워진 브라우저는 건너뛴다', () => {
  assert.deepEqual(order(['WhaleHTM'], [EDGE]), ['edge']);
});

test('최근 윈도우 11: UserChoiceLatest에 적힌 것이 먼저다', () => {
  assert.deepEqual(order(['WhaleHTM', 'MSEdgeHTM'], ALL), ['whale', 'chrome', 'edge']);
  assert.deepEqual(order(['FirefoxURL', 'MSEdgeHTM'], ALL), ['chrome', 'edge']); // 옛 자리에 남은 것을 기본 브라우저로 보지 않는다
});

test('다른 자리에 깔린 크롬과 여러 모양의 실행 명령', () => {
  const D = 'D:\\앱\\크롬\\chrome.exe';
  assert.deepEqual(order([], [D], { paths: { 'chrome.exe': D } }), ['chrome']);
  assert.deepEqual(order([], [D], { paths: { 'chrome.exe': `"${D}"` } }), ['chrome']);
  assert.deepEqual(order(['x'], [WHALE], { commands: { x: `${WHALE} --single-argument %1` } }), ['whale']);
  assert.deepEqual(order(['x'], [WHALE], { commands: { x: WHALE.toUpperCase().replace(/^/, '"') + '" %1' } }), []); // 없는 자리
});

test('브라우저마다 전용 자리가 다르고, 이름으로 알아본다', () => {
  const all = [CHROME, EDGE, WHALE, BRAVE].map(browserAt);
  assert.deepEqual(all.map((b) => b.label), ['크롬', '엣지', '웨일', '브레이브']);
  assert.equal(new Set(all.map((b) => b.folder)).size, 4);
  assert.equal(browserAt(EDGE).folder, 'browser'); // 엣지만 쓰던 때의 자리를 그대로 쓴다
  assert.equal(browserAt(CHROME.replace('chrome.exe', 'CHROME.EXE')).kind, 'chrome');
  for (const no of [FIREFOX, 'C:\\x\\opera.exe', 'chrome', '', null, undefined]) assert.equal(browserAt(no), null, String(no));
});

test('웨일은 판 번호 폴더에 든 진짜를 켠다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shopkit-whale-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (...parts) => { const p = path.join(dir, ...parts); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, ''); return p; };
  const outer = put('whale.exe');
  assert.equal(runnable({ kind: 'whale', exe: outer }), outer);
  put('5.9.1.2', 'whale.exe');
  const newest = put('5.41.429.8', 'whale.exe');
  fs.mkdirSync(path.join(dir, '6.0.0.1')); // 깔다 만 판
  assert.equal(runnable({ kind: 'whale', exe: outer }), newest);
  assert.equal(runnable({ kind: 'chrome', exe: outer }), outer);
  assert.equal(runnable({ kind: 'whale', exe: path.join(dir, '없음', 'whale.exe') }), path.join(dir, '없음', 'whale.exe'));
});

test('진짜 윈도우의 레지스트리', { skip: process.platform !== 'win32' && '윈도우에서만' }, async (t) => {
  const answer = await askRegistry();
  t.diagnostic(JSON.stringify(answer));
  assert.ok(Array.isArray(answer.ids));
  assert.ok(Object.values(answer.paths).every((p) => p === null || /\.exe"?$/i.test(p)));
  const list = await listBrowsers();
  t.diagnostic(list.map((b) => `${b.kind} ${b.exe}`).join(', '));
  assert.ok(list.length > 0);
});
