// Takes app.json as it is and adds two things that come from outside the repo, each only when it exists, so the app
// builds and opens without them:
//
// 1. Firebase's google-services.json for Android push notifications (notifications simply stay off until Firebase is set up).
//    Two ways to provide it: save the file as mobile/google-services.json, or add it on Expo as a file environment
//    variable named GOOGLE_SERVICES_JSON (Expo > project > Environment variables > type "File").
//
// 2. The Google Maps key for the native Map tab on Android: the environment variable GOOGLE_MAPS_ANDROID_KEY (on Expo:
//    project > Environment variables, visibility "Secret" or "Sensitive"; for a local build, export it in the shell).
//    The key is only ever read from the environment at build time and is never written into this repo. With the key,
//    the build gets the native Google map and the Map tab uses it (extra.nativeMap is true, which only says that a key was
//    given, not what it is). Without it the build is exactly as before and the Map tab stays the packed web map.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  let out = config;

  // The name is matched whatever its capitals (Expo's dashboard once saved it as Google_services_json).
  const envName = Object.keys(process.env).find((k) => k.toUpperCase() === 'GOOGLE_SERVICES_JSON');
  const fromEnv = envName ? process.env[envName] : undefined;
  const local = path.join(__dirname, 'google-services.json');
  const file = fromEnv && fs.existsSync(fromEnv) ? fromEnv : fs.existsSync(local) ? './google-services.json' : null;
  if (file) out = { ...out, android: { ...out.android, googleServicesFile: file } };

  // An over-the-air update (.github/workflows/phone-app-update.yml) is made without the Secret key, but goes to phones whose
  // build already has it, so that workflow sets FRENDZY_NATIVE_MAP=1 to keep extra.nativeMap on.
  const mapsKey = String(process.env.GOOGLE_MAPS_ANDROID_KEY || '').trim();
  if (!mapsKey && process.env.FRENDZY_NATIVE_MAP === '1') {
    out = { ...out, extra: { ...out.extra, nativeMap: true } };
  }
  if (mapsKey) {
    out = {
      ...out,
      android: { ...out.android, config: { ...(out.android && out.android.config), googleMaps: { apiKey: mapsKey } } },
      extra: { ...out.extra, nativeMap: true }
    };
  }
  // The website build (scripts/build-site.mjs): the same screens served from cruzy.au/app/ for people on a computer or a
  // phone browser. Only the web export reads this; phone builds and updates never set CRUZY_SITE.
  if (process.env.CRUZY_SITE === '1') {
    out = { ...out, experiments: { ...out.experiments, baseUrl: '/app' } };
  }
  return out;
};
