// Opens Edge the way the app does (with the app's own code), prints what it sees, and keeps it open until this process is ended.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const folder = process.argv[2]; // <base>\data\<something>
const { findBrowser, openWindow } = await import(pathToFileURL(join(dirname(dirname(folder)), 'app', 'lib', 'cafe24.mjs')));
const exe = findBrowser();
if (!exe) throw new Error('Edge is not on this PC');

const window = await openWindow({ exe, profile: folder });
const page = await window.page();
console.log(`        ${await page.evaluate(() => navigator.userAgent.split(' ').at(-1))}`);
console.log(`        navigator.webdriver: ${await page.evaluate(() => navigator.webdriver)}`);
console.log(`        debugging port: ${existsSync(join(folder, 'DevToolsActivePort')) ? 'open' : 'none'}`);
console.log('ready');
setInterval(() => {}, 1000);
