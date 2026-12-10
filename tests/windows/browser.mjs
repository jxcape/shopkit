// Opens a browser the way the app does (with the app's own code), prints what it sees, and keeps it open until this process is ended.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [base, kind] = process.argv.slice(2);
const lib = (name) => import(pathToFileURL(join(base, 'app', 'lib', name)));
const { listBrowsers, runnable } = await lib('browser.mjs');
const { openWindow } = await lib('cafe24.mjs');

const browsers = await listBrowsers();
console.log(`        the app would try: ${browsers.map((b) => b.kind).join(', ')}`);
const browser = browsers.find((b) => b.kind === kind);
if (!browser) throw new Error(`${kind} is not on this PC`);

const profile = join(base, 'data', browser.folder);
const window = await openWindow({ exe: runnable(browser), profile });
const page = await window.page();
console.log(`        ${await page.evaluate(() => navigator.userAgent.split(' ').at(-1))}, ${browser.exe}`);
console.log(`        navigator.webdriver: ${await page.evaluate(() => navigator.webdriver)}`);
console.log(`        debugging port: ${existsSync(join(profile, 'DevToolsActivePort')) ? 'open' : 'none'}`);
console.log('ready');
setInterval(() => {}, 1000);
