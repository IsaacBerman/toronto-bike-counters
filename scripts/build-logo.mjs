// Writes the site icons from the mark in app/components/site-mark.js: the SVG
// favicon, PNG icons (rendered with headless Chrome) and favicon.ico.
//   node scripts/build-logo.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const src = fs.readFileSync('app/components/site-mark.js', 'utf8');
const inner = src.match(/MARK_INNER = `([^`]*)`/)[1];
// The mark spans x 2..122, y 4..68; centre it on the tile.

// The mark on a rounded paper tile, so it holds up on dark browser tabs.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="#f3f2ec"/><g transform="translate(50 50) scale(0.74) translate(-62 -36)">${inner}</g></svg>\n`;
fs.writeFileSync('public/icon.svg', svg);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'logo-'));
function png(size, out) {
  const html = path.join(tmp, `${size}.html`);
  fs.writeFileSync(html, `<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars',
    '--default-background-color=00000000',
    `--window-size=${size},${size}`,
    `--screenshot=${path.resolve(out)}`,
    `file://${html}`,
  ], { stdio: 'ignore' });
}
png(180, 'public/apple-touch-icon.png');
png(192, 'public/icon-192.png');
png(48, 'public/icon-48.png');

// favicon.ico wrapping the 48px PNG (ICO files may hold PNG data as is).
const pngData = fs.readFileSync('public/icon-48.png');
const head = Buffer.alloc(22);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
head[6] = 48; head[7] = 48;
head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
head.writeUInt32LE(pngData.length, 14); head.writeUInt32LE(22, 18);
fs.writeFileSync('app/favicon.ico', Buffer.concat([head, pngData]));
fs.rmSync(tmp, { recursive: true });
console.log('icons written');
