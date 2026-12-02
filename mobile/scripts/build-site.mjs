// Builds the phone app's screens for the website: npm run build-site
// The output goes to docs/app/, which GitHub Pages serves at https://cruzy.au/app/. People going out who log in on
// cruzy.au (on a computer or a phone's browser) are sent there, so the website shows the same app as the phone.
// cruzy.au/ itself stays the login page (with the venue and staff log-ins) and the venue and Admin website.
// The "Website app" workflow runs this after every change to mobile/ that reaches main.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(mobile, '../docs');
const out = path.join(docs, 'app');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cruzy-site-'));

execSync('node scripts/bundle-web.mjs', { cwd: mobile, stdio: 'inherit' });
execSync(`npx expo export --platform web --output-dir ${tmp} --clear`, {
  cwd: mobile, stdio: 'inherit',
  env: { ...process.env, CI: '1', CRUZY_SITE: '1', EXPO_PUBLIC_SITE: '1', EXPO_PUBLIC_NATIVE_MAP: '1' }
});

// The page around the app: the same security policy as docs/index.html (plus images from anywhere on https, for
// event pictures), Leaflet for the map, the icons, and a phone-width column on a computer.
const config = fs.readFileSync(path.join(docs, 'config.js'), 'utf8');
const api = (config.match(/url: '([^']+)'/) || [])[1];
if (!api) throw new Error('build-site: no url in docs/config.js');
const csp = `default-src 'none'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; font-src 'self' data:; ` +
  `img-src 'self' data: blob: https:; connect-src ${api}; frame-src https://challenges.cloudflare.com; manifest-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'`;
const head = `<meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="theme-color" content="#050506">
    <meta name="description" content="The social app that gets you off the apps and out with your mates.">
    <link rel="manifest" href="/manifest.webmanifest">
    <link rel="apple-touch-icon" href="/icon-180.png">
    <link rel="stylesheet" href="/vendor/leaflet/leaflet.css">
    <script src="/vendor/leaflet/leaflet.js"></script>
    <style>
      body { background: #050506; }
      #root { max-width: 480px; margin: 0 auto; width: 100%; }
      @media (min-width: 520px) { #root { box-shadow: 0 0 0 1px rgba(255,255,255,0.08); } }
      /* The map's pins (NativeMap.web.tsx). */
      [data-look="dark"] .leaflet-tile-pane { filter: invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9) saturate(0.6); }
      .leaflet-container { background: transparent; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
      .leaflet-control-attribution { margin-bottom: 86px !important; font-size: 9px; opacity: 0.75; }
      .cz-pin { background: none; border: 0; }
      .cz-venue { width: 30px; height: 30px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.85); display: flex; align-items: center; justify-content: center; font-size: 15px; color: #fff; cursor: pointer; }
      .cz-venue.goal { width: 36px; height: 36px; margin: -3px; border-width: 3px; }
      .cz-venue.far { opacity: 0.7; }
      .cz-venue.done { opacity: 0.55; }
      .cz-name { position: absolute; top: 34px; left: 50%; transform: translateX(-50%); white-space: nowrap; font-size: 11px; font-weight: 700; color: #fff; text-shadow: 0 1px 3px #000, 0 0 2px #000; pointer-events: none; }
      .cz-tag { position: absolute; top: -14px; left: 50%; transform: translateX(-50%); white-space: nowrap; font-size: 10px; font-weight: 700; color: #050506; padding: 1px 6px; border-radius: 8px; pointer-events: none; }
      .cz-me { width: 44px; height: 44px; border-radius: 50%; border: 3px solid; background: #050506; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 18px; overflow: hidden; }
      .cz-me img { width: 100%; height: 100%; object-fit: cover; }
      .cz-me-label { text-align: center; font-size: 11px; font-weight: 800; }
      .cz-spot { width: 14px; height: 14px; margin: 15px; border-radius: 50%; border: 2px solid #fff; }
    </style>`;
let html = fs.readFileSync(path.join(tmp, 'index.html'), 'utf8');
if (!html.includes('</head>')) throw new Error('build-site: the exported index.html has no </head>');
html = html.replace('<meta httpEquiv="X-UA-Compatible" content="IE=edge" />\n', '')
  .replace(/<link rel="icon" href="[^"]*"\/?>/, '<link rel="icon" href="/icon-192.png">')
  .replace('</head>', head + '\n  </head>');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(tmp, out, { recursive: true });
fs.rmSync(path.join(out, 'favicon.ico'), { force: true });
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.rmSync(tmp, { recursive: true, force: true });
console.log('build-site: docs/app/ is ready');
