// Draws the phone app's icon and splash images: node tools/live/phone-icons.mjs
// The Cruzy mark (Sarah's pick 2026-12-17, "4 Medium, spread out" on just-three-dots.png): the three glowing status lights,
// green and amber side by side with red below, on the dark Neon Night tile. Board: /mnt/project-files/app-icon-2026-12-15/.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = (name) => path.join(here, '../../mobile/' + (name.startsWith('store/') ? '' : 'assets/'), name);
const BG = '#050506';
const FONT = '../../mobile/assets/fonts/Montserrat-ExtraBold.ttf';
const FACE = `<style>@font-face { font-family: 'Montserrat'; src: url(${FONT}) format('truetype'); }</style>`;
const page = path.join(here, '.phone-icon.html');

// The three lights in Android's 108-unit adaptive icon space (the phone shows the middle 72, the safe zone is the middle 66).
const LIGHTS = [[43.5, 45, '#3DDC84'], [64.5, 45, '#F5C542'], [54, 63, '#F0524B']];
const R = 6;

// view: the part of the 108 space to draw ('18 18 72 72' = what a phone shows). bg: draw the dark tile. white: one-colour
// (Android 13+ themed icons and the notification icon), no glow.
function mark({ view = '0 0 108 108', bg = false, white = false }) {
  const tile = bg ? `<defs><radialGradient id="t" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#15161B"/><stop offset="1" stop-color="${BG}"/></radialGradient></defs><rect x="-50" y="-50" width="208" height="208" fill="url(#t)"/>` : '';
  const glow = white ? '' : `<filter id="g" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="1.3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
  const dots = LIGHTS.map(([x, y, c]) => `<circle cx="${x}" cy="${y}" r="${R}" fill="${white ? '#fff' : c}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}" width="1024" height="1024">${tile}<defs>${glow}</defs><g${white ? '' : ' filter="url(#g)"'}>${dots}</g></svg>`;
}
const picture = (svg) => `<body style="margin:0;background:transparent"><div id="p" style="width:1024px;height:1024px;display:flex">${svg}</div></body>`;

const pictures = [
  // Home screen icon (and the App Store one): square, no transparency, framed like the phone shows the adaptive icon.
  ['icon.png', picture(mark({ view: '18 18 72 72', bg: true }))],
  // Android adaptive icon: the phone crops the 108 space to its shape, so the lights stay inside the middle.
  ['android-icon-foreground.png', picture(mark({}))],
  ['android-icon-background.png', picture(mark({ bg: true }).replace(/<g[\s\S]*<\/g>/, ''))],
  ['android-icon-monochrome.png', picture(mark({ white: true }))],
  // Notification icon: the same white lights cropped tight, so they fill the small status-bar circle (Sarah, 2026-12-18).
  ['notification-icon.png', picture(mark({ view: '32 32 44 44', white: true })), 96],
  // Splash screen: the lights alone on the dark background while the app opens.
  ['splash-icon.png', picture(mark({ view: '9 9 90 90' }))],
  ['favicon.png', picture(mark({ view: '18 18 72 72', bg: true })), 48],
  // Play Store listing icon.
  ['store/icon-512.png', picture(mark({ view: '18 18 72 72', bg: true })), 512],
];

// Play Store feature graphic (1024 x 500): the mark, the name and the line.
const feature = `${FACE}
<body style="margin:0"><div id="p" style="width:1024px;height:500px;background:radial-gradient(120% 90% at 50% 0%,#1a1b22,${BG} 70%);display:flex;align-items:center;justify-content:center;gap:40px;color:#fff">
<div style="width:260px;height:260px">${mark({ view: '22 22 64 64' }).replace('width="1024" height="1024"', 'width="260" height="260"')}</div>
<div><div style="font:800 120px/1 Montserrat,sans-serif;letter-spacing:14px;text-shadow:0 0 18px rgba(255,255,255,.5)">CRUZY</div>
<div style="font:700 32px/1.3 system-ui,sans-serif;color:#d8d8dc;margin-top:18px">Want off the apps?<br>Cruzy makes it cruisy.</div></div>
</div></body>`;

const b = await chromium.launch({ executablePath: process.env.CHROMIUM || '/opt/pw-browsers/chromium' });
for (const [name, html, size = 1024] of pictures) {
  const p = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: size / 1024 });
  fs.writeFileSync(page, html);
  await p.goto('file://' + page);
  await p.locator('#p').screenshot({ path: out(name), omitBackground: true });
  await p.close();
}
{
  const p = await b.newPage({ viewport: { width: 1024, height: 500 } });
  fs.writeFileSync(page, feature);
  await p.goto('file://' + page);
  await p.evaluate(() => document.fonts.ready);
  await p.locator('#p').screenshot({ path: out('store/feature-graphic.png') });
  await p.close();
}
await b.close();
fs.unlinkSync(page);
