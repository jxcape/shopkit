// 이 PC 안에서만 열리는 웹 서버. 모든 요청에서 token·Host·Origin을 확인한다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const MAX_BODY = 64 * 1024;

export const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: https://*.cafe24img.com https://*.cafe24.com; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/* 화면에 그대로 보여 줘도 되는 쉬운 글이 담긴 오류 */
export class Say extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function same(a, b) {
  const x = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const y = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(x, y);
}
function cookieOf(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/* 이 요청을 받아도 되는지. 되면 null, 안 되면 [상태, 까닭] */
export function refuse(req, { port, token }) {
  const origin = `http://127.0.0.1:${port}`;
  // 다른 이름으로 들어온 요청(DNS 되묶기)은 받지 않는다
  if (req.headers.host !== `127.0.0.1:${port}`) return [403, 'host'];
  if (req.headers.origin != null && req.headers.origin !== origin) return [403, 'origin'];
  const site = req.headers['sec-fetch-site'];
  if (site != null && site !== 'same-origin' && site !== 'none') return [403, 'site'];
  const url = new URL(req.url, origin);
  if (req.method === 'GET' && url.pathname === '/api/health') return null;
  if (req.method === 'GET' && url.pathname === '/' && url.searchParams.has('token')) {
    return same(url.searchParams.get('token'), token) ? null : [401, 'token'];
  }
  if (!same(cookieOf(req, `shopkit_${port}`), token)) return [401, 'token'];
  if (req.method !== 'GET') {
    // 바꾸는 요청은 우리 화면에서 온 것만. 이 머리글은 다른 사이트가 허락 없이 붙일 수 없다
    if (req.headers.origin !== origin) return [403, 'origin'];
    if (req.headers['x-shopkit'] !== '1') return [403, 'header'];
  }
  return null;
}

const CLOSED_PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>매장 대시보드</title><link rel="stylesheet" href="/closed.css"></head><body><p>바탕화면의 <b>매장 대시보드</b> 아이콘을 눌러 열어 주세요.</p></body></html>`;

/* extra: 미리 보기(app/preview/hook.mjs)만 준다. { open: 주소에 열쇠가 없어도 첫 화면을 연다, health: /api/health에 붙일 것,
   file(name): 화면 폴더 밖에서 내줄 파일의 자리, page(html): 첫 화면(index.html)에 덧붙이기 }. 쓰는 사람의 대시보드는 주지 않는다 */
export function createServer({ token, webDir, version, routes, extra = null }) {
  let port = 0;
  let key = token; // 새 판에서 넘겨받은 열쇠를 다른 자리에서 쓰게 되면 새것으로 바꾼다(rekey)
  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    try {
      const no = refuse(req, { port, token: key });
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const isApi = url.pathname.startsWith('/api/');
      if (no) {
        if (no[0] === 401 && extra?.open && req.method === 'GET' && url.pathname === '/' && !url.searchParams.has('token')) { res.writeHead(303, { Location: `/?token=${key}` }); return res.end(); }
        if (no[0] === 401 && !isApi && req.method === 'GET') return send(res, 401, 'text/html; charset=utf-8', CLOSED_PAGE);
        return json(res, no[0], { error: '이 화면은 바탕화면 아이콘으로 다시 열어 주세요.' });
      }
      if (url.pathname === '/api/health') return json(res, 200, { ok: true, version, ...extra?.health });
      if (url.pathname === '/' && url.searchParams.has('token')) {
        res.setHeader('Set-Cookie', `shopkit_${port}=${key}; Path=/; HttpOnly; SameSite=Strict`);
        res.writeHead(303, { Location: '/' });
        return res.end();
      }
      if (isApi) {
        const handler = routes[`${req.method} ${url.pathname}`];
        if (!handler) return json(res, 404, { error: '없는 기능이에요.' });
        const body = req.method === 'GET' ? null : await readBody(req);
        const out = await handler({ req, res, url, body });
        if (!res.headersSent && !res.writableEnded) json(res, 200, out ?? { ok: true });
        return;
      }
      if (req.method !== 'GET') return json(res, 405, { error: '없는 기능이에요.' });
      return serveFile(res, webDir, url.pathname, extra);
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof Say) return json(res, e.status, { error: e.message });
      console.error('요청 처리 중 오류:', e?.stack || e);
      json(res, 500, { error: '잠시 문제가 생겼어요. 다시 해 주세요.' });
    }
  });
  server.requestTimeout = 0; // 대답을 흘려보내는 연결이 끊기지 않게
  return {
    server,
    rekey(t) { key = t; },
    /* 늘 같은 자리를 먼저 쓴다. 누가 쓰고 있으면 whenTaken()을 부르고(참이면 켜지 않는다), 그 밖에는 빈 자리 아무 데나 */
    async listen(preferred, whenTaken = async () => false) {
      const tryPort = (p) => new Promise((ok, fail) => {
        const onErr = (e) => fail(e);
        server.once('error', onErr);
        server.listen({ host: '127.0.0.1', port: p, exclusive: true }, () => { server.off('error', onErr); ok(); });
      });
      try { await tryPort(preferred); } catch (e) {
        if (!['EADDRINUSE', 'EACCES'].includes(e.code)) throw e;
        if (await whenTaken()) return null;
        await tryPort(0);
      }
      port = server.address().port;
      return port;
    },
  };
}

export function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}
export function json(res, status, obj) { send(res, status, 'application/json; charset=utf-8', JSON.stringify(obj)); }

function readBody(req) {
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { fail(new Say('글이 너무 길어요.', 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!size) return ok({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
        ok(v);
      } catch { fail(new Say('알아볼 수 없는 요청이에요.')); }
    });
    req.on('error', fail);
  });
}

function serveFile(res, webDir, pathname, extra) {
  let name;
  try { name = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).slice(1); } catch { name = ''; }
  const type = MIME[path.extname(name)];
  // 화면 폴더에는 하위 폴더가 없다. 이름에 빗금이나 점 두 개가 있으면 없는 것으로 친다
  if (!type || !/^[a-z0-9-]+\.[a-z]+$/.test(name)) return send(res, 404, 'text/plain; charset=utf-8', '없는 화면이에요.');
  const file = extra?.file?.(name) ?? path.join(webDir, name);
  fs.readFile(file, (err, buf) => (err ? send(res, 404, 'text/plain; charset=utf-8', '없는 화면이에요.')
    : send(res, 200, type, name === 'index.html' && extra?.page ? extra.page(buf.toString('utf8')) : buf)));
}

/* 한 줄에 하나씩 흘려보내는 대답 */
export function stream(res) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' });
  return { write: (obj) => res.write(JSON.stringify(obj) + '\n'), end: () => res.end() };
}
