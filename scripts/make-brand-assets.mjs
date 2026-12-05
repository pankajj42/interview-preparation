// Generates the PrepPath icons (SVG + PNG) from the logo geometry (circles + links measured from the supplied artwork).
// Needs Playwright's Chromium for the PNGs:  npx playwright install chromium   (or set PW_CHROMIUM_PATH)
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const NAVY = '#111B31';
// geometry in a 512 box: [light dot], [mid pair], [dark chain]; r = 52, link width 46
const G = { r: 52, w: 46, light: [96, 402], mid: [[177, 260], [251, 399]], dark: [[262, 108], [338, 253], [414, 398]] };
const TILE = { light: '#C9C3FF', mid: '#8F88FF', dark: '#635BFF' };          // on navy
const ORIG = { light: '#9b66ff', mid: '#663398', dark: '#330065' };            // the original artwork
export const mark = (c, scale = 1, extra = '') => `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)" ${extra}>
  <g stroke-linecap="round" fill="none" stroke-width="${G.w}">
    <line x1="${G.mid[0][0]}" y1="${G.mid[0][1]}" x2="${G.mid[1][0]}" y2="${G.mid[1][1]}" stroke="${c.mid}"/>
    <polyline points="${G.dark.map((p) => p.join(',')).join(' ')}" stroke="${c.dark}" stroke-linejoin="round"/>
  </g>
  <circle cx="${G.light[0]}" cy="${G.light[1]}" r="${G.r}" fill="${c.light}"/>
  ${G.mid.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="${G.r}" fill="${c.mid}"/>`).join('')}
  ${G.dark.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="${G.r}" fill="${c.dark}"/>`).join('')}
</g>`;
const svg = (inner, bg = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${bg}${inner}</svg>\n`;

fs.writeFileSync(path.join(root, 'src/app/icon.svg'), svg(mark(TILE, 0.82), `<rect width="512" height="512" rx="112" fill="${NAVY}"/>`));
fs.writeFileSync(path.join(root, 'public/icons/mark.svg'), svg(mark(ORIG, 0.95)));
fs.writeFileSync(path.join(root, 'public/icons/mark-tile.svg'), svg(mark(TILE, 0.82), `<rect width="512" height="512" rx="112" fill="${NAVY}"/>`));

const fontUrl = (p) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(root, 'node_modules', p)).toString('base64');
const faces = `@font-face{font-family:'SG';src:url('${fontUrl('@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2')}');font-weight:300 700}
@font-face{font-family:'PX';src:url('${fontUrl('@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2')}');font-weight:500}`;
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
async function shot(file, w, h, html) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(`<style>${faces}html,body{margin:0}</style>${html}`);
  await page.evaluate(async () => { await document.fonts.load("700 40px SG"); await document.fonts.load("500 20px PX"); await document.fonts.ready; });
  await page.screenshot({ path: file, omitBackground: false });
  await page.close();
}
const inline = (inner, bg = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" style="display:block;width:100%;height:100%">${bg}${inner}</svg>`;
const full = (scale, rx = 0) => `<div style="width:100%;height:100%">${inline(mark(TILE, scale), `<rect width="512" height="512" rx="${rx}" fill="${NAVY}"/>`)}</div>`;
await shot(path.join(root, 'src/app/apple-icon.png'), 180, 180, `<div style="width:180px;height:180px">${full(0.78)}</div>`);
await shot(path.join(root, 'public/icons/icon-192.png'), 192, 192, `<div style="width:192px;height:192px">${full(0.82, 112)}</div>`);
await shot(path.join(root, 'public/icons/icon-512.png'), 512, 512, `<div style="width:512px;height:512px">${full(0.82, 112)}</div>`);
await shot(path.join(root, 'public/icons/maskable-512.png'), 512, 512, `<div style="width:512px;height:512px">${full(0.68)}</div>`);
const og = `<div style="width:1200px;height:630px;background:linear-gradient(135deg,#111B31 0%,#1b2850 100%);display:flex;align-items:center;font-family:'SG'">
  <div style="margin-left:92px;display:flex;align-items:center;gap:60px">
    <div style="width:300px;height:300px;border-radius:72px;background:#0c1426;box-shadow:inset 0 0 0 2px rgba(255,255,255,.09)">${inline(mark(TILE, 0.8))}</div>
    <div><div style="font-size:116px;font-weight:700;color:#fff;letter-spacing:-3px;line-height:1">PrepPath</div>
      <div style="font-size:46px;font-weight:600;color:#8F88FF;margin-top:14px">Think. Practice. Master.</div>
      <div style="font-size:27px;color:#b6c0d6;margin-top:26px;font-family:'PX';line-height:1.4">One workspace for DSA, dynamic programming,<br>system design and interview problems.</div></div>
  </div></div>`;
await shot(path.join(root, 'src/app/opengraph-image.png'), 1200, 630, og);
fs.copyFileSync(path.join(root, 'src/app/opengraph-image.png'), path.join(root, 'src/app/twitter-image.png'));
await browser.close();
console.log('brand assets written');
