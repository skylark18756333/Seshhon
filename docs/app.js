// Cruzy web app. Loaded by index.html; kept in its own file so the page can forbid inline scripts.
(function () {
  'use strict';
  var CFG = window.SESHHON_CONFIG || window.SESSHON_CONFIG || {};
  var API_URL = String(CFG.url || '').replace(/\/+$/, '');
  var API_KEY = String(CFG.key || '');
  var POLL_MS = Number(CFG.pollMs) || 5000;
  var CHAT_POLL_MS = Number(CFG.chatPollMs) || 2500;
  var DEALS_ON = CFG.deals === true;
  var CAPTCHA_KEY = String(CFG.captchaSiteKey || '');   // Cloudflare Turnstile site key; when set, sign-up asks for a quick human check   // deals are switched off for now; set deals: true in config.js to bring them back
  var SESSION_KEY = 'seshhon-session-v1';
  var INVITE_KEY = 'seshhon-pending-invite';
  // Set when someone taps "Sign up a new venue" on the login page: after sign-up they stay here and get the "Run a
  // venue?" request form, instead of being sent to the app at /app/.
  var VENUE_SIGNUP_KEY = 'cruzy-venue-signup';
  var DEVICE_KEY = 'seshhon-remembered-phone';   // per account: the secret that lets this phone skip the email code (migration 0023)
  var LAST_USER_KEY = 'seshhon-last-username';   // filled in on the login screen next time
  var UNDERAGE_KEY = 'seshhon-under-18';
  var AGE_BLOCKED_KEY = 'seshhon-age-blocked';   // this browser used up its 3 age check tries (0097): sign-up shows only blockedScreen()
  var AGE_DEVICE_KEY = 'seshhon-age-device';     // a random id for this browser, sent with each age check so 3 fails block it
  var SUPPORT_EMAIL = 'support@cruzy.au';
  var TOUR_KEY = 'seshhon-tour-pending';   // set at sign-up, cleared once the walkthrough is finished or skipped, so a reload mid-tour shows it again
  var SIGNUP_KEY = 'seshhon-signup-waiting';   // name and date of birth, kept in this tab only while the age check runs
  var PROVIDER_NAMES = { yoti: 'Yoti', didit: 'Didit' };

  var COLORS = { on: 'var(--on)', thinking: 'var(--thinking)', off: 'var(--off)' };
  var LABELS = { on: 'Green', thinking: 'Amber', off: 'Red' };
  var STOPS = ['on', 'thinking', 'off'];   // left to right on the status switch: G, A, R
  var SWITCH = ['off', 'thinking', 'on'];   // left to right on the status switch and the top logo: R, A, G (as the phone app)
  var STATUS_ICON = { on: 'tick', thinking: 'query', off: 'cross' };
  var TAGS = ['Good vibe', 'Good value', 'Fast service'];
  var RADIUS_KEY = 'seshon-radius-km';
  var MAP_CENTRE = Array.isArray(CFG.mapCentre) ? CFG.mapCentre : [-31.9523, 115.8613];   // where the venue map starts: Perth CBD unless config.js says otherwise

  /* ---------- small helpers ---------- */
  function store(key, value) {
    if (key === SESSION_KEY && value !== undefined) { sessionVersion += 1; refreshing = null; }
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
      if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value));
      // In the phone app the app itself keeps the sign-in, so it hears about every change: sign-up, login,
      // a refreshed token, log out. On the website there is no phone app listening and nothing happens.
      if (key === SESSION_KEY && window.ReactNativeWebView) {
        if (!value) toldNative = false;   // signed out: the app waits to be told when the next sign-up is finished
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'session', session: value }));
      }
      // The app's own You page also changes these (remembered phone, last username, walkthrough), so it keeps a copy.
      if ((key === DEVICE_KEY || key === LAST_USER_KEY || key === TOUR_KEY) && window.ReactNativeWebView) tellStored(key);
    } catch (e) {}
    return null;
  }
  function tellStored(key) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'store', key: key, value: localStorage.getItem(key) }));
  }
  // The phone app shows its own Home screen, but only once this page is past sign-up, the login code and the
  // age check — until then it keeps showing this page, so none of those steps is cut off. Nothing on the website.
  var toldNative = false;
  function tellNative() {
    if (!window.ReactNativeWebView) return;
    // The app has native screens for some tabs (Home, Sesh): when this page moves to another tab by itself
    // (closing a venue, a "Catch-up map" button, voting from a venue page), the app is told so it can show its own.
    if (!ui.screen && ui.tab !== toldTab) {
      toldTab = ui.tab;
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tab', tab: ui.tab }));
    }
    if (toldNative) return;
    toldNative = true;
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ready' }));
  }
  var toldTab = null;   // set at start-up to the tab the app opened this page on
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function initials(n) { var p = String(n || '?').trim().split(/\s+/); return esc(((p[0] || '?').charAt(0) + (p[1] ? p[1].charAt(0) : '')).toUpperCase()); }
  function first(n) { return String(n || 'Someone').trim().split(/\s+/)[0]; }
  function fmtLeft(ms) {
    if (ms < 0) ms = 0;
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    if (h > 0) return h + 'h ' + m + 'm';
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }
  function fmtClock(hhmm) {
    var parts = String(hhmm).split(':'), h = Number(parts[0]), m = Number(parts[1]);
    if (h === 23 && m === 59) return 'midnight';
    var suffix = h >= 12 ? 'pm' : 'am', twelve = h % 12 || 12;
    return twelve + (m ? ':' + (m < 10 ? '0' : '') + m : '') + suffix;
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return '';
    var h = d.getHours(), m = d.getMinutes();
    return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h >= 12 ? ' pm' : ' am');
  }

  /* ---------- talking to the database ---------- */
  var session = store(SESSION_KEY);
  var refreshing = null, sessionVersion = 0, readVersion = 0;
  // What a sign-in token says about itself (who, and how they signed in). Only read here, never trusted by the server.
  function jwtClaims(token) {
    try {
      var b = String(token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(decodeURIComponent(escape(atob(b + '==='.slice((b.length + 3) % 4)))));
    } catch (e) { return {}; }
  }
  // Signed in with "Continue with Google" (migration 0076)?
  function isGoogle() {
    var a = session ? (jwtClaims(session.access_token).app_metadata || {}) : {};
    return a.provider === 'google' || (Array.isArray(a.providers) && a.providers.indexOf('google') >= 0);
  }
  // Back from Google: Supabase puts the sign-in in the address after #. Keep it, then tidy the address.
  var googleNote = null;
  (function () {
    var h = location.hash || '';
    if (h.indexOf('access_token=') < 0 && h.indexOf('error_description=') < 0) return;
    var p = {};
    h.slice(1).split('&').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) { try { p[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); } catch (e) {} } });
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (!p.access_token) { googleNote = 'Google sign-in didn\'t work' + (p.error_description ? ': ' + p.error_description : '.') + ' Try again.'; return; }
    session = {
      access_token: p.access_token, refresh_token: p.refresh_token,
      expires_at: Number(p.expires_at) || Math.floor(Date.now() / 1000) + (Number(p.expires_in) || 3600),
      user_id: jwtClaims(p.access_token).sub || null
    };
    store(SESSION_KEY, session);
  })();
  function request(url, options) {
    var controller = new AbortController(), timer;
    return Promise.race([
      fetch(url, Object.assign({}, options, { signal: controller.signal })).then(function (res) {
        return res.text().then(function (text) { return new Response([204, 205, 304].indexOf(res.status) >= 0 ? null : text, { status: res.status, statusText: res.statusText, headers: res.headers }); });
      }),
      new Promise(function (_, reject) {
        timer = setTimeout(function () {
          var error = new Error('The connection took too long. Try again.'); error.network = true; error.code = 'timeout';
          reject(error); controller.abort();
        }, 15000);
      })
    ]).catch(function (error) {
      if (error instanceof TypeError) { var offline = new Error('Could not connect. Check your signal and try again.'); offline.network = true; throw offline; }
      throw error;
    }).finally(function () { clearTimeout(timer); });
  }
  function changedSession() { var error = new Error('Your sign-in changed. Please try again.'); error.signedOut = true; return error; }


  function saveSession(body) {
    if (!body || !body.access_token) throw new Error('Sign-in did not work. Try again.');
    session = {
      access_token: body.access_token,
      refresh_token: body.refresh_token,
      expires_at: body.expires_at || Math.floor(Date.now() / 1000) + (body.expires_in || 3600),
      user_id: (body.user && body.user.id) || (session && session.user_id) || null
    };
    store(SESSION_KEY, session);
  }
  function authCall(path, body) {
    return request(API_URL + '/auth/v1/' + path, {
      method: 'POST',
      headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok) {
          var msg = (json && (json.msg || json.message || json.error_description)) || 'Sign-in did not work. Try again.';
          var code = (json && (json.error_code || json.error)) || '';
          // Supabase answers "captcha protection: request disallowed (...)" when the human check is missing, used or expired.
          var captcha = code === 'captcha_failed' || /captcha/i.test(msg);
          // Keep Supabase's reason in brackets (e.g. "invalid-input-secret" means the secret key in Supabase is wrong).
          var why = (msg.match(/\(([^)]*)\)\s*$/) || [])[1];
          var err = new Error(captcha ? 'The "are you human" check didn\'t go through. Wait for it to finish, then try again.' + (why ? ' (' + why + ')' : '') : msg);
          err.status = res.status; err.code = captcha ? 'captcha_failed' : code;
          if (captcha) reportProblem('turnstile');
          else if (/^token\?grant_type=password/.test(path)) reportProblem('login_failed');
          else if (path === 'signup') reportProblem('signup_failed');
          throw err;
        }
        return json;
      });
    });
  }
  function signInAnonymously(captchaToken) {
    return authCall('signup', { data: {}, gotrue_meta_security: captchaToken ? { captcha_token: captchaToken } : {} }).then(saveSession);
  }
  // Username and password logins. Supabase Auth logs in with an email, so the username becomes an address at
  // a domain that can never receive mail (see supabase/migrations/0008_username_login.sql). No real email is used.
  function loginEmail(username) { return String(username || '').trim().toLowerCase() + '@users.seshon.invalid'; }
  // Speed limit on log-ins (migration 0073): the database checks the password first, so 5 wrong tries lock that
  // username for 15 minutes. Before 0073 is run (404) or if the check can't be reached, the log-in goes ahead as before.
  function loginGate(username, password) {
    return request(API_URL + '/rest/v1/rpc/login_gate', {
      method: 'POST',
      headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_username: username, p_password: password })
    }).then(function (res) { return res.ok ? res.json() : null; }).catch(function () { return null; }).then(function (r) {
      if (r && r.locked) throw new Error('Too many wrong passwords. Try again in ' + r.minutes + ' minute' + (r.minutes === 1 ? '' : 's') + ', or reset your password.');
      if (r && r.wrong) throw new Error('That username and password don\'t match.' + (r.left <= 2 ? ' ' + r.left + (r.left === 1 ? ' try' : ' tries') + ' left before a 15 minute wait.' : ''));
    });
  }
  function signInWithPassword(username, password, captchaToken) {
    return loginGate(username, password).then(function () { return authCall('token?grant_type=password', {
      email: loginEmail(username), password: password,
      gotrue_meta_security: captchaToken ? { captcha_token: captchaToken } : {}
    }).then(saveSession, function (e) {
      // Only a wrong username or password is reported as one; a failed human check says so instead.
      if (e.code === 'invalid_credentials' || e.code === 'invalid_grant' || /invalid login credentials/i.test(e.message)) throw new Error('That username and password don\'t match.');
      throw e;
    }); });
  }
  // Logging in with the confirmed email instead (migration 0028): the database gives back the username behind
  // the email, but only to someone with the right password, so it never shows whether an email has an account.
  function emailLoginName(email, password) {
    return request(API_URL + '/rest/v1/rpc/email_login_name', {
      method: 'POST',
      headers: { apikey: API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_email: email, p_password: password })
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (r) {
        if (res.status === 404) throw new Error('Logging in with your email isn\'t switched on yet. Use your username for now.');
        if (!res.ok || !r || !r.ok) throw new Error((r && r.message) || 'That didn\'t work. Try again.');
        return r.username;
      });
    });
  }

  // The human check on sign-up (Cloudflare Turnstile), so bots can't make accounts in bulk.
  // Only used when config.js has a captchaSiteKey, and Supabase Auth has CAPTCHA protection switched on.
  var captchaToken = '', captchaWidget = null, captchaLoading = false;
  function mountCaptcha() {
    var box = document.getElementById('captcha');
    if (!CAPTCHA_KEY || !box || box.childNodes.length) return;
    if (!window.turnstile) {
      if (captchaLoading) return;
      captchaLoading = true;
      var s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = function () { captchaLoading = false; mountCaptcha(); };
      s.onerror = function () {
        captchaLoading = false;
        var b = document.getElementById('captcha');
        if (b && !b.childNodes.length) b.innerHTML = '<p class="error">The "are you human" check couldn\'t load. Check your internet connection, then reload the page.</p>';
      };
      document.head.appendChild(s);
      return;
    }
    // A new screen means a new box: drop the old check, whose box is gone, so its answer can't be mixed up with this one.
    if (captchaWidget !== null) { try { window.turnstile.remove(captchaWidget); } catch (e) {} captchaWidget = null; }
    captchaToken = '';
    captchaWidget = window.turnstile.render(box, {
      sitekey: CAPTCHA_KEY,
      callback: function (t) { captchaToken = t; },
      'expired-callback': function () { captchaToken = ''; },
      // Turnstile shows its own message and tries again. The code (e.g. 110200 = this web address isn't on the
      // widget's hostname list in Cloudflare) goes in the browser console to help find the problem.
      'error-callback': function (code) { captchaToken = ''; reportProblem('turnstile'); if (window.console) console.warn('Turnstile error ' + code); }
    });
  }
  // Waits for the human check to finish (it can take a few seconds, or ask for a tap) instead of turning the person away.
  function captchaReady(btn) {
    if (!CAPTCHA_KEY) return Promise.resolve('');
    if (captchaToken) return Promise.resolve(useCaptcha());
    var label = btn && btn.textContent;
    if (btn) btn.textContent = 'Checking you\'re human…';
    var started = Date.now();
    return new Promise(function (resolve, reject) {
      (function wait() {
        if (captchaToken) return resolve(useCaptcha());
        if (Date.now() - started > 30000) return reject(new Error('The "are you human" check didn\'t finish. If it asks you to tap it, tap it, then try again.'));
        setTimeout(wait, 200);
      })();
    }).then(function (t) { if (btn) btn.textContent = label; return t; }, function (e) { if (btn) btn.textContent = label; throw e; });
  }
  function useCaptcha() {   // a token works once, so get a fresh one for any retry
    var t = captchaToken;
    captchaToken = '';
    if (window.turnstile && captchaWidget !== null) { try { window.turnstile.reset(captchaWidget); } catch (e) {} }
    return t;
  }
  function refreshSession() {
    if (refreshing) return refreshing;
    if (!session) return Promise.reject(changedSession());
    var version = sessionVersion, token = session.refresh_token;
    var task = authCall('token?grant_type=refresh_token', { refresh_token: token })
      .then(function (body) { if (version !== sessionVersion) throw changedSession(); saveSession(body); })
      .catch(function (e) {
        if (version !== sessionVersion) throw changedSession();
        if (e.status === 400 || e.status === 401 || e.status === 403) { session = null; store(SESSION_KEY, null); }
        throw e;
      });
    var pending = task.finally(function () { if (refreshing === pending) refreshing = null; });
    refreshing = pending; return pending;
  }
  // Database messages still say "sesh"; people see "catch-up" (Sarah, 2026-12-02). Internal names stay sesh_*.
  function catchUpWords(m) {
    return String(m).replace(/\bSesh Map\b/g, 'Catch-up map').replace(/\bSeshes\b/g, 'Catch-ups').replace(/\bseshes\b/g, 'catch-ups')
      .replace(/\bSesh\b/g, 'Catch-up').replace(/\bsesh\b/g, 'catch-up');
  }
  function rpc(fn, args, retried) {
    var owner = session && session.user_id;
    var ready = session && session.expires_at - Date.now() / 1000 < 60 ? refreshSession() : Promise.resolve();
    return ready.then(function () {
      if (!session) { var gone = new Error('You have been signed out.'); gone.signedOut = true; throw gone; }
      owner = session.user_id;
      return request(API_URL + '/rest/v1/rpc/' + fn, {
        method: 'POST',
        headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
      });
    }).then(function (res) {
      // Only a different account (or a sign-out) counts; a routine token renewal keeps the same account.
      if (!session || session.user_id !== owner) throw changedSession();
      if (res.status === 401 && !retried) return refreshSession().then(function () { return rpc(fn, args, true); });
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok && json && json.code === 'PGRST202') {
          // The database is missing a function this page calls: an update in supabase/ has not been run yet.
          console.error('Cruzy database is out of date. Run supabase/update.sql in the Supabase SQL editor.', json.message);
          var old = new Error('Cruzy is being updated. Try again soon.'); old.missing = true; throw old;
        }
        if (!res.ok) { var failed = new Error(catchUpWords((json && json.message) || 'Something went wrong. Try again.')); failed.status = res.status; failed.code = json && json.code; throw failed; }
        return json;
      });
    });
  }

  // The age check runs in a Supabase Edge Function, which holds the provider's keys.
  function ageCheckCall(action, extra) {
    var ready = session && session.expires_at - Date.now() / 1000 < 60 ? refreshSession() : Promise.resolve();
    return ready.then(function () {
      if (!session) { var gone = new Error('You have been signed out.'); gone.signedOut = true; throw gone; }
      var body = { action: action };
      for (var k in extra || {}) body[k] = extra[k];
      return request(API_URL + '/functions/v1/age-check', {
        method: 'POST',
        headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    }).then(function (res) {
      return res.text().then(function (text) {
        var json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) {}
        if (!res.ok) throw new Error((json && json.message) || 'The age check is not working right now. Try again soon.');
        return json;
      });
    });
  }
  // Login codes are emailed by the email-code Edge Function, which holds the email service key.
  function emailCode(action, extra) {
    var body = { action: action };
    for (var k in extra || {}) body[k] = extra[k];
    var ready = session && session.expires_at - Date.now() / 1000 < 60 ? refreshSession() : Promise.resolve();
    return ready.then(function () {
      if (!session) throw new Error('You have been signed out.');
      return request(API_URL + '/functions/v1/email-code', {
        method: 'POST',
        headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (json) {
        if (!res.ok) throw new Error((json && json.message) || 'The email could not be sent. Try again soon.');
        return json;
      });
    });
  }
  // A PDF copy of a sent invoice is emailed to the venue, with the accounts inbox copied in (invoice-email function, 0068).
  function invoiceEmail(id) {
    var ready = session && session.expires_at - Date.now() / 1000 < 60 ? refreshSession() : Promise.resolve();
    return ready.then(function () {
      if (!session) throw new Error('You have been signed out.');
      return request(API_URL + '/functions/v1/invoice-email', {
        method: 'POST',
        headers: { apikey: API_KEY, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id })
      });
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (json) {
        if (!res.ok) throw new Error((json && json.message) || 'The email could not be sent. Try again soon.');
        return json;
      });
    });
  }
  function waiting(value) {   // the sign-up details waiting on the age check; sessionStorage, so they go when the tab closes
    try {
      if (value === undefined) return JSON.parse(sessionStorage.getItem(SIGNUP_KEY) || 'null');
      if (value === null) sessionStorage.removeItem(SIGNUP_KEY); else sessionStorage.setItem(SIGNUP_KEY, JSON.stringify(value));
    } catch (e) {}
    return null;
  }

  /* ---------- state ---------- */
  var D = null;            // the latest answer from api_state()
  var lastKey = '';        // used to skip redraws when nothing changed
  var clockOffset = 0;     // server time minus this phone's time
  var ui = { messages: [], tab: 'home', screen: null, confirm: null, staffError: '', offline: false, booted: false, linkShown: false, age: null, ageNote: '', ageBusy: false, auth: null, account: undefined, editAccount: false, twoStep: undefined, emailStep: null, sets: {} };
  ui.radiusKm = Math.min(25, Math.max(1, Number(store(RADIUS_KEY)) || 5));
  var seen = null;         // friend id -> colour at the last look, for "just went on" notices
  var acting = false;

  var view = document.getElementById('view'), tabs = document.getElementById('tabs'), toastEl = document.getElementById('toast');
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.hidden = true; }, 3600);
  }
  function now() { return Date.now() + clockOffset; }
  function perthHour() {
    try {
      var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Perth', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(now())).split(':');
      return (Number(parts[0]) % 24) + Number(parts[1]) / 60;
    } catch (e) { var d = new Date(now()); return d.getHours() + d.getMinutes() / 60; }
  }
  function todayPerth() {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Perth', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now())); }
    catch (e) { return new Date(now()).toISOString().slice(0, 10); }
  }
  function eighteenYearsAgo() {
    var t = todayPerth().split('-');
    return (Number(t[0]) - 18) + '-' + t[1] + '-' + t[2];   // someone born on or before this date is 18 or over
  }
  function venueById(id) { return (D.venues || []).filter(function (v) { return v.id === id; })[0]; }
  function dealById(id) { return (D.deals || []).filter(function (d) { return d.id === id; })[0]; }
  // Planned seshes (migration 0025) start later. Until then they only show under "Planned", and never as tonight's sesh.
  function isPlanned(s) { return !!(s && s.planned && new Date(s.starts_at).getTime() > now()); }
  function liveSesh() { return (D.seshes || []).filter(function (s) { return s.am_member && !isPlanned(s); })[0] || null; }
  // The sesh the Sesh tab shows: one opened from the Planned list, or else the one you're in tonight.
  function mySesh() {
    var open = ui.seshId && (D.seshes || []).filter(function (s) { return s.am_member && s.id === ui.seshId; })[0];
    return open || liveSesh();
  }
  function plannedSeshes() {
    return (D.seshes || []).filter(isPlanned).sort(function (a, b) { return new Date(a.starts_at) - new Date(b.starts_at); });
  }
  // "Tonight, 8 pm", "Tomorrow, 7:30 pm" or "Sat 10 Oct, 8 pm", in this phone's time.
  function fmtWhen(iso) {
    var d = new Date(iso), t = new Date(now()), day = 86400000;
    if (isNaN(d)) return '';
    var midnight = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime(), diff = Math.floor((d.getTime() - midnight) / day);
    var dayText = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow'
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] + ' ' + d.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
    return dayText + ', ' + fmtTime(iso);
  }
  // A datetime-local value ("2026-10-10T20:00") in this phone's time.
  function localInput(ms) {
    var d = new Date(ms), two = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes());
  }
  // A fresh 7-day link that makes you friends straight away (quick_invite, 0051); the permanent one if that isn't there yet.
  function inviteLink() { return location.origin + location.pathname + '?invite=' + (ui.quickCode || D.me.invite_code); }

  // Whether this person still needs the third-party age check. An older database without it means "no".
  function loadAge() {
    return rpc('age_check_state').then(function (a) { if (!a || typeof a.required !== 'boolean') throw new Error('Could not check your age verification. Try again.'); ui.age = a; });
  }
  function needsAgeCheck() { return !!(session && ui.age && ui.age.required && !ui.age.passed && !store(VENUE_SIGNUP_KEY)); }
  // The username, if this account has one. An older database without it means the feature is hidden.
  function loadAccount() {
    return rpc('my_account').then(function (a) { ui.account = a || null; }, function () { ui.account = 'off'; });
  }
  // Account type: user, venue or admin. An older database without roles means everyone is a user.
  function loadRole() {
    return rpc('my_role').then(function (r) {
      if (!r || typeof r.role !== 'string') throw new Error('Could not check your account. Try again.');
      ui.role = r;
      if (role() === 'venue' && VENUE_TABS.concat([['you']]).map(function (t) { return t[0]; }).indexOf(ui.tab) < 0) { ui.tab = 'vhome'; ui.screen = null; }
      var picked = ui.loginAs; ui.loginAs = null;
      if (picked && picked !== 'user' && picked !== role()) toast(picked === 'venue' ? 'This isn\'t a venue account, so the normal app is open.' : 'This isn\'t a Cruzy staff account, so the normal app is open.');
      // On the website a staff account gets only the Admin site (the app side is for the phone app).
      if (role() === 'admin' && !ui.asVenue && ui.tab !== 'admin' && ui.tab !== 'you') { ui.tab = 'admin'; ui.screen = null; if (!staffNeedsTwoStep()) loadAdminData().then(render); }
      else if (role() === 'admin' && window.SESHHON_ADMIN && ui.tab === 'admin' && !ui.adata && !staffNeedsTwoStep()) loadAdminData().then(render);   // the phone app's Admin portal opens straight on Admin
      if (role() === 'venue') return loadVenueData();
    });
  }
  var photos = {}, photosKey = '', photosAt = 0;
  function loadPhotos() {
    return rpc('friend_photos').then(function (p) { photos = p || {}; photosAt = Date.now(); }, function () { photosAt = Date.now(); });
  }
  function loadSafety() {
    return Promise.all([
      rpc('my_safety').then(function (sf) { ui.safety = sf || { gender: null, women_only: false }; }, function () { ui.safety = 'off'; }),
      // Friends you've hidden your status from (0029). An older database without it hides the switch.
      rpc('my_status_hides').then(function (h) { ui.hides = h || []; }, function () { ui.hides = 'off'; })
    ]);
  }
  // Venues come from api_venues(), fetched on their own and kept, so the refresh every few seconds stays small.
  // An older database still sends them inside api_state(); then that copy is used.
  var VENUES = null, venuesAt = 0, venuesAsked = false;
  function loadVenues() {
    venuesAsked = true;
    return rpc('api_venues').then(function (list) {
      VENUES = Array.isArray(list) ? list : []; venuesAt = Date.now();
      if (D) { D.venues = VENUES; lastKey = ''; }
    }, function () { venuesAt = Date.now(); });
  }
  // Busy and trending venues for the map (api_buzz): counts only, never who is going where.
  var BUZZ = {}, buzzAt = 0;
  function loadBuzz() {
    buzzAt = Date.now();
    return rpc('api_buzz').then(function (list) {
      BUZZ = {};
      (Array.isArray(list) ? list : []).forEach(function (b) { BUZZ[b.id] = b; });
      if (ui.tab === 'map' && !ui.screen) { drawMap(); var l = document.getElementById('venue-list'); if (l) l.innerHTML = venueList(); }
    }, function () {});   // an older database without api_buzz: the map just has no glows
  }
  function freshVenues(maxAgeMs) {   // fetch again if older than maxAgeMs, then redraw
    if (D && D.legacyVenues) return Promise.resolve();
    if (VENUES && Date.now() - venuesAt < maxAgeMs) return Promise.resolve();
    return loadVenues().then(function () { render(); });
  }
  // Whether this login still needs its email code (migration 0018). An older database without it means "no".
  function loadTwoStep() {
    return rpc('two_step_state').then(function (t) { if (!t || typeof t.needed !== 'boolean') throw new Error('Could not check your sign-in. Try again.'); ui.twoStep = t; });
  }
  // The login email also has a "Verify me" button (0092). Tapped anywhere, it lets this sign-in in, so keep
  // checking while the code screen is up and carry on by ourselves when it has.
  setInterval(function () {
    if (!session || !ui.twoStep || !ui.twoStep.needed || twoStepMode() !== 'email' || ui.twoStep.linkBusy) return;
    ui.twoStep.linkBusy = true;
    rpc('two_step_state').then(function (t) {
      if (!t || t.needed !== false || !ui.twoStep || !ui.twoStep.needed) { if (ui.twoStep) ui.twoStep.linkBusy = false; return; }
      var keep = document.getElementById('ts-remember');
      return refreshSession().then(function () {
        if (!keep || keep.checked) return rememberPhone();
        if (session && session.user_id) forgetPhone(session.user_id);
      }).then(function () {
        ui.twoStep = { needed: false }; document.activeElement && document.activeElement.blur(); view.innerHTML = '';
        return load().then(function () { if (D && D.me) return sendPendingInvite(); });
      });
    }).catch(function () { if (ui.twoStep) ui.twoStep.linkBusy = false; });
  }, 3000);
  function sendLoginCode() {
    var note = document.getElementById('ts-note'), err = document.getElementById('ts-error');
    if (note) note.textContent = 'Sending a code...';
    if (err) err.hidden = true;
    return emailCode('login').then(function (r) {
      var n = document.getElementById('ts-note');
      if (n) n.textContent = 'We sent a 6-digit code to ' + r.hint + '. It works for 10 minutes.';
    }, function (x) {
      var n = document.getElementById('ts-note'), e = document.getElementById('ts-error');
      if (n) n.textContent = '';
      if (e) { e.textContent = x.message; e.hidden = false; }
    });
  }
  // Remembered phones (migration 0023): after the email code, this phone keeps a secret for that account,
  // and its next logins skip the code for 30 days. The password is still needed.
  function rememberedPhones() { var all = store(DEVICE_KEY); return all && typeof all === 'object' ? all : {}; }
  function forgetPhone(userId) { var all = rememberedPhones(); delete all[userId]; store(DEVICE_KEY, all); }
  function rememberPhone() {
    var uid = session && session.user_id;
    if (!uid) return Promise.resolve();
    return rpc('two_step_remember_device').then(function (token) {
      var all = rememberedPhones();
      if (token) all[uid] = token; else delete all[uid];
      store(DEVICE_KEY, all);
    }, function () {});   // an older database without 0023: the code is just asked for next time
  }
  function useRememberedPhone() {
    var uid = session && session.user_id, token = uid && rememberedPhones()[uid];
    if (!token) return Promise.resolve(false);
    return rpc('two_step_use_device', { p_token: token }).then(function (ok) {
      if (!ok) { forgetPhone(uid); return false; }
      return refreshSession().then(function () { return true; });   // a fresh sign-in token, now with full access
    }, function () { return false; });
  }
  var loading = false;
  // Once a day: tell Cruzy this person opened the app (only the day, for active-user counts on Admin, migration 0070).
  var seenDay = '';
  function seenToday() {
    var day = new Date().toDateString();
    if (seenDay === day) return;
    seenDay = day;
    rpc('seen_today').catch(function () { seenDay = ''; });
  }
  // Tells Cruzy a problem happened (only the kind, never who or what), for App health on Admin. Works signed out.
  function reportProblem(kind) {
    try { fetch(API_URL + '/rest/v1/rpc/app_problem', { method: 'POST', headers: { apikey: API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_kind: kind }) }).catch(function () {}); } catch (e) {}
  }
  function load(quiet) {
    if (quiet && loading) return Promise.resolve();
    var ticket = ++readVersion, owner = session && session.user_id;
    loading = true;
    return loadOnce(quiet, ticket, owner).finally(function () { if (ticket === readVersion) loading = false; });
  }
  function loadOnce(quiet, ticket, owner) {
    if (session && ui.twoStep === undefined) {
      return loadTwoStep().then(function () {
        if (!ui.twoStep.needed) return loadOnce(quiet, ticket, owner);
        return useRememberedPhone().then(function (skipped) {
          if (skipped) { ui.twoStep = { needed: false }; return loadOnce(quiet, ticket, owner); }
          ui.booted = true; render(); return ui.twoStep.app ? null : sendLoginCode();
        });
      }).catch(function (e) { if (ticket !== readVersion || owner !== (session && session.user_id)) return; ui.booted = true; ui.offline = e.network === true; ui.loadError = e.message; toast(e.message); render(); });
    }
    if (session && ui.twoStep.needed) { render(); return Promise.resolve(); }
    return (session && !ui.age ? loadAge() : Promise.resolve()).then(function () { return rpc('api_state'); }).then(function (data) {
      if (data && data.me && ui.account === undefined) return Promise.all([loadAccount(), loadSafety(), loadRole()]).then(function () { return data; });
      return data;
    }).then(function (data) {
      if (ticket !== readVersion || owner !== (session && session.user_id)) return;
      ui.offline = false; ui.loadError = null;
      if (data && data.me) seenToday();
      clockOffset = new Date(data.now).getTime() - Date.now();
      tidyState(data);
      noticeFriends(data);
      if (data.venues) data.legacyVenues = true; else data.venues = VENUES || [];
      var key = JSON.stringify([data.me, data.friends, data.requests_in, data.requests_out, data.seshes, data.legacyVenues ? data.venues : venuesAt, data.deals, data.staff_venues, data.blocked]);
      D = data; ui.booted = true;
      if (ui.tab === 'map' && !ui.screen && Date.now() - buzzAt > 60000) loadBuzz();
      if (data.me && !data.legacyVenues && !venuesAsked) loadVenues().then(function () { render(); });
      if (data.me && !pins && !pinsAsked) { pinsAsked = true; loadPins().then(function () { render(); }); }   // venue distances for the sesh vote list
      if (!quiet || key !== lastKey) { lastKey = key; render(); }
      if (data.me) loadCrawl().then(function (changed) { if (changed) render(); });
      // Photos change rarely: fetch them when the friend list changes, and otherwise once a minute.
      var pk = data.me ? JSON.stringify([data.me.id].concat((data.friends || []).map(function (f) { return f.id; }))) : '';
      if (pk && (pk !== photosKey || Date.now() - photosAt > 60000)) {
        photosKey = pk; photosAt = Date.now();
        var before = JSON.stringify(photos);
        loadPhotos().then(function () { if (JSON.stringify(photos) !== before) render(); });
      }
    }).catch(function (e) {
      if (ticket !== readVersion || owner !== (session && session.user_id)) return;
      if (e.signedOut || !session) { D = null; ui.booted = true; render(); return; }
      ui.offline = e.network === true; ui.loadError = e.message; ui.booted = true;
      if (!quiet || !e.network) toast(e.message);
      render();
    });
  }
  // Every list the screens read is always a list, even if the database leaves one out (an update not run yet),
  // so one missing piece can't stop the whole app with "Cannot read properties of undefined".
  function tidyState(data) {
    ['friends', 'requests_in', 'requests_out', 'seshes', 'deals', 'staff_venues', 'blocked'].forEach(function (k) {
      if (!Array.isArray(data[k])) data[k] = [];
    });
    if (data.venues && !Array.isArray(data.venues)) delete data.venues;
    data.seshes.forEach(function (s) {
      if (!Array.isArray(s.members)) s.members = [];
      if (!Array.isArray(s.votes)) s.votes = [];
    });
  }
  function noticeFriends(data) {
    var next = {};
    (data.friends || []).forEach(function (f) { next[f.id] = f.colour; });
    if (seen && data.me && data.me.colour !== 'off') {
      (data.friends || []).forEach(function (f) {
        if (f.colour === 'on' && seen[f.id] && seen[f.id] !== 'on') toast(first(f.name) + ' just went on.');
      });
    }
    seen = next;
  }
  // Taps are never dropped: if one action is still running, the next waits its turn.
  var actQueue = Promise.resolve(), actWaiting = 0;
  function act(fn, args, okMsg) {
    actWaiting += 1; acting = true;
    var run = function () {
      return rpc(fn, args).then(function (result) {
        if (okMsg) toast(okMsg);
        return load().then(function () { return result; });
      }).catch(function (e) { toast(e.message); return null; });
    };
    var p = actQueue.then(run);
    actQueue = p.then(function () {}, function () {});
    return p.then(function (result) { actWaiting -= 1; acting = actWaiting > 0; return result; });
  }

  var ICON = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    sesh: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M17 4a4 4 0 0 1 0 8"/><path d="M22 21c0-3-1-5-4-6"/>',
    deals: '<path d="M3 12V3h9l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
    events: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    map: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    venues: '<path d="M5 3h14l-7 9z"/><path d="M12 12v8"/><path d="M8 21h8"/>',
    you: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
    send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
    place: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    arrow: '<path d="M21 3L3 10.5l7.5 3 3 7.5z"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    vhome: '<path d="M3 9l1.5-5h15L21 9"/><path d="M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M5 13v8h14v-8"/>',
    vevents: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    vdeals: '<path d="M3 12V3h9l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
    vbills: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
    vstats: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
    admin: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    adash: '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>',
    aannounce: '<path d="M3 11v2a1 1 0 0 0 1 1h3l5 4V6L7 10H4a1 1 0 0 0-1 1z"/><path d="M16 9a4 4 0 0 1 0 6"/><path d="M19 6a8 8 0 0 1 0 12"/>',
    ainvoice: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
    areport: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    amodlog: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    ahold: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    agrowth: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    asafety: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    ahealth: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    acost: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2"/>',
    afeedback: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8 11h8M8 14h5"/>',
    apeople: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M18 14a6 6 0 0 1 3.5 6"/>',
    asettings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
    fork: '<path d="M7 3v8"/><path d="M4 3v5a3 3 0 0 0 6 0V3"/><path d="M7 11v10"/><path d="M17 21V3c-2.5 1-4 4-4 8h4"/>',
    // Status lamps: a tick for green (out), a question mark for amber (maybe), a cross for red (off)
    tick: '<path d="M4.5 12.5l5 5L19.5 7"/>',
    query: '<path d="M8.5 8.5a3.5 3.5 0 1 1 5.2 3c-1.1.7-1.7 1.4-1.7 2.7v.6"/><circle cx="12" cy="19" r=".6"/>',
    cross: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
    up: '<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>',
    down: '<path d="M12 5v14"/><path d="M5 12l7 7 7-7"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1L3.2 9.4l6.1-.8z"/>'
  };
  function svg(name, size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';
  }
  function hue(name) {   // a steady colour per person for their circle until faces can be added
    var h = 0, t = String(name || '');
    for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 360;
    return h;
  }
  function avatar(name, colour, dashed, id) {
    return '<div class="avatar' + (dashed ? ' dashed' : '') + '" style="--c:' + (colour || 'var(--line)') + '">' + face(id, name) + '</div>';
  }
  // A person's photo if they added one and you are allowed to see it, otherwise their initials.
  function face(id, name) {
    return id && photos[id] ? '<img class="pic" src="' + esc(photos[id]) + '" alt="">' : initials(name);
  }

  // The brush-script name with the traffic light beside it. With a status, only that light is lit.
  // Signed in (live), the traffic light is the status switch: tap a light to change it from any screen.
  // Before signing in (log in, sign up, codes, age check): the logo big and centred at the top.
  var SLOGAN = 'Want off the apps? Cruzy makes it cruisy.';
  function heroLogo() { return '<div class="hero-top">' + logo().replace('class="logo"', 'class="logo hero"') + '<p class="slogan">' + SLOGAN + '</p></div>'; }
  // The Cruzy logo: "Cruzy" in a sixties sign-writer script with a bigger "Cr" and the three status lights over u, z and y
  // (Sarah's pick 2026-12-07). Drawn as an SVG path so it matches the phone app (mobile/src/logoPath.ts, same path).
  // The Cruzy logo (Sarah's pick 2026-12-13, "Status bar"): CRUZY in spaced Montserrat caps over a red, amber, green strip.
  // Signed in, the strip is the status switch: tap a bar. Your status is the lit bar.
  function logo(status, live) {
    var bars = SWITCH.map(function (k) {
      var cls = 'lz' + (k === status ? ' lit' : '') + (status && k !== status ? ' dim' : ''), at = '--c:' + COLORS[k];
      if (live) return '<button class="' + cls + '" style="' + at + '" data-act="status-here" data-v="' + k + '" aria-label="Switch to ' + LABELS[k] + '" aria-pressed="' + (k === status) + '"><i></i></button>';
      return '<span class="' + cls + '" style="' + at + '"><i></i></span>';
    }).join('');
    return '<div class="logo"><span class="cz"' + (live ? ' role="group" aria-label="Your status"' : '') + '><span class="wordmark" role="img" aria-label="Cruzy">CRUZY</span><span class="strip">' + bars + '</span></span></div>';
  }

  /* ---------- screens ---------- */
  function notConnected() {
    return '<div class="stack" style="gap:20px;margin-block:auto">' + heroLogo() + '<h1>Not connected yet</h1>' +
      '<p class="muted">This copy of Cruzy has not been pointed at its database. Add the project address and public key to config.js.</p></div>';
  }
  function starting() {
    // The phone app's Admin portal: the Admin page's own outline while it loads, never the big logo.
    if (window.SESHHON_ADMIN) return '<div class="admin-head"><h1>Dashboard</h1></div>' + '<div class="card skel"></div><div class="card skel"></div><div class="card skel"></div>';
    return '<div class="stack" style="gap:20px;margin-block:auto">' + heroLogo() + '<p class="muted">Loading…</p></div>';
  }
  function tooYoung() {
    return '<div class="stack" style="gap:20px;margin-block:auto">' + heroLogo() + '<h1>Cruzy is for people aged 18 and over.</h1>' +
      '<p class="muted">We can\'t set up an account for you. If you entered your date of birth wrongly, contact us through the Privacy Policy page.</p></div>';
  }
  // Out of age check tries (AgeBlocked in mobile/src/AgeCheck.tsx).
  function blockedScreen() {
    return '<div class="stack" style="gap:20px;margin-block:auto">' + heroLogo() + '<h1>We can\'t make a Cruzy account for you</h1>' +
      '<p class="muted">Cruzy is for people aged 18 and over, and the age check didn\'t pass after 3 tries, so sign-up is blocked.</p>' +
      '<p class="muted">If you are 18 or over and think this is a mistake, contact support and we\'ll look into it.</p>' +
      '<a class="btn" style="display:flex;align-items:center;justify-content:center;text-decoration:none" href="mailto:' + SUPPORT_EMAIL + '?subject=' + encodeURIComponent('Cruzy age check') + '">Contact support</a>' +
      '<p class="muted small" style="text-align:center">' + SUPPORT_EMAIL + '</p>' +
      '<button class="btn ghost" data-act="auth" data-v="login">Back to log in</button></div>';
  }
  // The age check's random id for this browser (the server keeps only a hash of it).
  function ageDevice() {
    var d = store(AGE_DEVICE_KEY);
    if (!d) {
      d = 'web-' + Date.now().toString(36) + '-';
      for (var i = 0; i < 32; i++) d += Math.floor(Math.random() * 16).toString(16);
      store(AGE_DEVICE_KEY, d);
    }
    return d;
  }
  // Out of tries: this browser shows only blockedScreen() for sign-up, and the half-made sign-up is gone.
  function ageBlocked() {
    store(AGE_BLOCKED_KEY, true);
    if (!(D && D.me)) { waiting(null); session = null; store(SESSION_KEY, null); D = null; ui.age = null; ui.auth = 'join'; }
  }
  function ageCheck() {
    var who = PROVIDER_NAMES[ui.age && ui.age.provider] || 'Our age check partner';
    var signUp = !(D && D.me);   // the last step of sign-up: no account until it is passed
    var left = ui.age && typeof ui.age.tries_left === 'number' ? ui.age.tries_left : 3;
    var h = '<div class="stack" style="gap:20px;margin-block:auto">' + heroLogo() + '<h1>' + (signUp ? 'Last step: quick age check' : 'Quick age check') + '</h1>' +
      '<p class="muted">Cruzy is for people aged 18 and over' + (signUp ? ', so your account is only made once you pass' : '') + '. ' + esc(who) + ' checks your age with a quick selfie. If it can\'t tell from your face, it asks you to show ID instead.</p>' +
      '<p class="muted">You get ' + (left === 3 ? '3 tries' : left + (left === 1 ? ' try' : ' tries') + ' left') + '. If the check doesn\'t pass after 3 tries, you can\'t sign up.</p>' +
      '<p class="muted small">' + esc(who) + ' only tells us whether you passed. Cruzy never sees or keeps your photo or ID. See the <a href="privacy.html">Privacy Policy</a>.</p>';
    if (ui.ageNote) h += '<p class="error" id="age-note">' + esc(ui.ageNote) + '</p>';
    if (ui.age && ui.age.pending) h += '<button class="btn" data-act="age-finish"' + (ui.ageBusy ? ' disabled' : '') + '>I\'ve finished, check again</button><button class="btn ghost" data-act="age-start"' + (ui.ageBusy ? ' disabled' : '') + '>Start again</button>';
    else h += '<button class="btn" data-act="age-start"' + (ui.ageBusy ? ' disabled' : '') + '>Start age check</button>';
    return h + '</div>';
  }
  function welcome() {
    if (store(UNDERAGE_KEY)) return tooYoung();
    if (store(AGE_BLOCKED_KEY)) return blockedScreen();
    var invited = store(INVITE_KEY);
    return '<div class="stack" style="gap:24px;margin-block:auto">' +
      heroLogo() +
      '<h1>The social app that gets you off the apps and out with your mates.</h1>' +
      '<p class="muted">' + (invited ? 'A friend invited you. Sign up and they will get your friend request.' : 'Go green when you\'re keen, see which friends are too, and pick a place together.') + '</p>' +
      '<div class="data-promise"><h2>What Cruzy never keeps</h2><ul>' +
      '<li>Your location. Maps work it out on your phone.</li>' +
      '<li>Your friend messages. They\'re scrambled so even we can\'t read them.</li>' +
      '<li>Selfies or ID photos from the age check.</li>' +
      '<li>Your full date of birth.</li>' +
      '<li>Catch-up chats once the catch-up ends.</li></ul>' +
      '<h3>What we do keep</h3><p class="muted small">Your name, username, email, photos, friends and plans, so the app works. Never sold, never used for ads.</p>' +
      '<p class="muted small"><a href="privacy.html">Read the full Privacy Policy</a></p></div>' +
      googleButton() + (googleButton() ? '<p class="muted small" style="text-align:center;margin:0">or sign up with a username</p>' : '') +
      '<form id="join" class="stack" style="gap:16px" novalidate>' +
      '<div class="field"><label for="name">Your first name</label><input id="name" type="text" autocomplete="given-name" maxlength="24"></div>' +
      '<div class="field"><label for="dob">Date of birth</label><input id="dob" type="date" autocomplete="bday" min="1900-01-01"><span class="muted small">Cruzy is for people aged 18 and over. We only use this to check your age and do not keep it.</span></div>' +
      '<div class="field"><label for="join-user">Pick a username</label><input id="join-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20"><span class="muted small">3 to 20 letters, numbers or _. Friends add you with it.</span></div>' +
      '<div class="field"><label for="join-pass">Make a password</label>' + passwordInput('join-pass', 'new-password') + '<span class="muted small">At least 10 characters. You use it to log in on another phone.</span></div>' +
      '<div class="field"><label for="join-email">Your email</label><input id="join-email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254"><span class="muted small">We email you a code to confirm it, and again whenever you log in on a new phone. Nobody else ever sees it.</span></div>' +
      (CAPTCHA_KEY ? '<div id="captcha"></div>' : '') +
      '<p id="join-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="join-btn">Get started</button>' +
      '<p class="muted small">By continuing you agree to the <a href="terms.html">Terms</a> and <a href="privacy.html">Privacy Policy</a>.</p>' +
      '</form><button class="btn ghost" data-act="auth" data-v="login">I already have an account</button></div>';
  }
  // "Continue with Google": Google's page, then back here signed in (the hash handler near the top). Not inside the
  // phone app, which has its own button.
  function googleButton() {
    if (window.ReactNativeWebView || !API_URL) return '';
    return '<button class="btn ghost gbtn" type="button" data-act="google">' +
      '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>' +
      'Continue with Google</button>';
  }
  // After a first Google sign-in: the name friends see, date of birth (18+) and a username. Google gave the email.
  function googleFinish() {
    var md = jwtClaims(session && session.access_token).user_metadata || {};
    var given = String(md.given_name || String(md.full_name || md.name || '').split(' ')[0] || '').slice(0, 24);
    return '<div class="stack" style="gap:24px;margin-block:auto" id="google-finish-screen">' + heroLogo() + '<h1>Nearly there</h1>' +
      '<p class="muted">You\'re signed in with Google. Pick the name your friends see and a username, and you\'re in.</p>' +
      '<form id="google-finish" class="stack" style="gap:16px" novalidate>' +
      '<div class="field"><label for="g-name">Your first name</label><input id="g-name" type="text" autocomplete="given-name" maxlength="24" value="' + esc(given) + '"></div>' +
      '<div class="field"><label for="g-dob">Date of birth</label><input id="g-dob" type="date" autocomplete="bday" min="1900-01-01"><span class="muted small">Cruzy is for people aged 18 and over. We only use this to check your age and do not keep it.</span></div>' +
      '<div class="field"><label for="g-user">Pick a username</label><input id="g-user" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20"><span class="muted small">3 to 20 letters, numbers or _. Friends add you with it.</span></div>' +
      '<p id="g-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="g-btn">Finish</button>' +
      '<p class="muted small">By continuing you agree to the <a href="terms.html">Terms</a> and <a href="privacy.html">Privacy Policy</a>.</p>' +
      '</form><button class="btn ghost" data-act="logout">Use a different account</button></div>';
  }
  // A password box with an eye button that shows what was typed, so typos are easy to spot.
  function passwordInput(id, autocomplete, keep) {
    return '<div class="pw"><input id="' + id + '"' + (keep ? ' data-keep' : '') + ' type="password" autocomplete="' + autocomplete + '" maxlength="72">' +
      '<button type="button" class="peek" data-act="peek" data-v="' + id + '" aria-label="Show password" aria-pressed="false">' + svg('eye', 20) + '</button></div>';
  }
  function loginScreen() {
    // One login for everyone; the account itself decides which site opens (people get the app at /app/, venues their
    // venue pages, Cruzy staff the Admin dashboard). The venue box and the staff address (cruzy.au/admin/) only
    // change the wording and check the account matches.
    var as = ui.loginAs || 'user';
    return '<div class="stack" style="gap:24px;margin-block:auto">' + heroLogo() + '<h1>' + ({ user: 'Log in', venue: 'Venue log in', admin: 'Staff log in' })[as] + '</h1>' +
      (as !== 'user' ? '<p class="muted small">' + (as === 'venue' ? 'Log in with your venue account. You\'ll go straight to your venue pages.' : 'You\'ll go straight to the Admin dashboard.') + ' Best on a computer.</p>' : '') +
      (ui.loginNote ? '<p class="muted" id="login-note">' + esc(ui.loginNote) + '</p>' : '') +
      '<form id="login" class="stack" style="gap:16px" novalidate>' +
      '<div class="field"><label for="login-user">Username or email</label><input id="login-user" data-keep type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254" value="' + esc(ui.loginName || store(LAST_USER_KEY) || '') + '"></div>' +
      '<div class="field"><label for="login-pass">Password</label>' + passwordInput('login-pass', 'current-password', true) + '</div>' +
      (CAPTCHA_KEY ? '<div id="captcha"></div>' : '') +
      '<p id="login-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="login-btn">Log in</button></form>' + (as === 'user' ? googleButton() : '') +
      (googleNote ? '<p class="error">' + esc(googleNote) + '</p>' : '') +
      '<button class="btn ghost" data-act="auth" data-v="reset">Forgot your password?</button>' +
      (as === 'venue'
        ? '<div class="venue-box"><p><strong>New venue on Cruzy?</strong></p><p class="muted small">Make an account for your venue, then tell us which venue it is. The Cruzy team calls to check, then switches it to a venue account.</p>' +
          '<button class="btn ghost" data-act="venue-join">Sign up a venue</button></div>' +
          '<button class="link-btn" data-act="login-as" data-v="user">Not a venue? Back to the normal log in</button>'
        : '<p class="muted" style="text-align:center;margin-top:8px">New to Cruzy?</p>' +
          '<button class="btn ghost" data-act="auth" data-v="join">Sign up</button>' +
          (as === 'user' ? '<div class="venue-box row between"><span><strong>Are you a venue?</strong></span><button class="btn small-btn ghost" data-act="login-as" data-v="venue">Click here</button></div>' : '')) +
      '</div>';
  }
  // After the password, a login on an account with login codes waits here for the code: from the authenticator
  // app (migration 0034) if it's on, otherwise from the email. With both, either one works.
  function twoStepMode() { var t = ui.twoStep || {}; return t.mode || (t.app ? 'app' : 'email'); }
  function twoStepScreen() {
    var t = ui.twoStep || {}, app = twoStepMode() === 'app';
    return '<div class="stack" style="gap:24px;margin-block:auto" id="two-step-screen">' + heroLogo() + '<h1>' + (app ? 'Enter your app code' : 'Check your email') + '</h1>' +
      '<p class="muted" id="ts-note">' + (app ? 'Open your authenticator app and type the 6-digit code it shows for Cruzy.'
        : t.hint ? 'We sent a 6-digit code to ' + esc(t.hint) + '.' : '') + '</p>' +
      '<form id="two-step" class="stack" style="gap:16px" novalidate>' +
      '<div class="field"><label for="ts-code">' + (app ? 'Code from your authenticator app' : 'Code from the email') + '</label><input id="ts-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" spellcheck="false"></div>' +
      '<label class="check"><input id="ts-remember" type="checkbox" checked> Remember this phone for 30 days</label>' +
      '<p id="ts-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="ts-btn">Log in</button></form>' +
      (app ? (t.email ? '<button class="btn ghost" data-act="ts-email">Email me a code instead</button>' : '')
        : '<button class="btn ghost" data-act="ts-resend">Send a new code</button>' + (t.app ? '<button class="btn ghost" data-act="ts-app">Use your authenticator app instead</button>' : '')) +
      '<button class="btn ghost" data-act="logout">Cancel</button></div>';
  }
  // Confirming the login email, right after saving a username and password (or adding an email later).
  function emailCard() {
    return '<div class="stack" style="gap:12px"><h2>Confirm your email</h2>' +
      '<p class="muted small">We sent a 6-digit code to <strong>' + esc(ui.emailStep.hint) + '</strong>. Once it\'s confirmed, every new login asks for a code from this email as well as your password.</p>' +
      '<form id="email-confirm" class="stack" style="gap:12px" novalidate>' +
      '<div class="field"><label for="ec-code">Code from the email</label><input id="ec-code" data-keep type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" spellcheck="false"></div>' +
      '<p id="ec-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="ec-btn">Confirm email</button></form>' +
      '<div class="row"><button class="btn small-btn ghost" data-act="email-resend">Send again</button><button class="btn small-btn ghost" data-act="email-skip">Later</button></div></div>';
  }
  function emailField(label) {
    return '<div class="field"><label for="save-email">' + label + '</label><input id="save-email" data-keep type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254"><span class="muted small">For login codes only. Nobody else ever sees it.</span></div>';
  }
  function emailsOn() { return !!(ui.twoStep && !ui.twoStep.off); }
  // Forgot your password: a 6-digit code goes to the account's confirmed email (migration 0032), then a new password.
  // The answer is the same whether or not the email has an account.
  function resetScreen() {
    var top = '<div class="stack" style="gap:24px;margin-block:auto" id="reset">' + heroLogo() + '<h1>Forgot your password?</h1>';
    var bottom = '<button class="btn ghost" data-act="auth" data-v="login">Back</button></div>';
    if (!ui.resetEmail) {
      return top + '<p class="muted">Enter the email you confirmed for Cruzy. We\'ll send it a code to choose a new password.</p>' +
        '<form id="reset-send" class="stack" style="gap:16px" novalidate>' +
        '<div class="field"><label for="rs-email">Email</label><input id="rs-email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" value="' + esc(ui.loginName && ui.loginName.indexOf('@') > 0 ? ui.loginName : '') + '"></div>' +
        (CAPTCHA_KEY && !session ? '<div id="captcha"></div>' : '') +
        '<p id="rs-error" class="error" hidden></p>' +
        '<button class="btn" type="submit" id="rs-btn">Email me a code</button></form>' + bottom;
    }
    return top + '<p class="muted">If <strong>' + esc(ui.resetEmail) + '</strong> has a Cruzy account, we sent it a 6-digit code. Check your junk folder too.</p>' +
      '<form id="reset-new" class="stack" style="gap:16px" novalidate>' +
      '<div class="field"><label for="rn-code">Code from the email</label><input id="rn-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" spellcheck="false"></div>' +
      '<div class="field"><label for="rn-pass">New password</label>' + passwordInput('rn-pass', 'new-password') + '<span class="muted small">At least 10 characters.</span></div>' +
      '<p id="rn-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="rn-btn">Set new password</button></form>' +
      '<button class="btn ghost" data-act="reset-again">Use a different email, or send a new code</button>' + bottom;
  }
  function saveForm(username, askEmail) {
    return '<form id="save-account" class="stack" style="gap:12px" novalidate>' +
      '<div class="field"><label for="save-user">Username</label><input id="save-user" data-keep type="text" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="20" value="' + esc(username || '') + '"><span class="muted small">3 to 20 letters, numbers or _. Friends who know it can add you.</span></div>' +
      '<div class="field"><label for="save-pass">' + (username ? 'New password' : 'Password') + '</label>' + passwordInput('save-pass', 'new-password', true) + '<span class="muted small">At least 10 characters.</span></div>' +
      (askEmail ? emailField('Email') : '') +
      '<p id="save-error" class="error" hidden></p>' +
      '<button class="btn" type="submit" id="save-btn">' + (username ? 'Save' : 'Save my account') + '</button></form>';
  }

  function home() {
    var me = D.me, s = me.colour;
    var copy = {
      on: ["You're green.", "Ready to go out. Friends on green or amber can see you're up for a catch-up."],
      thinking: ["You're amber.", "Thinking about it. Friends see you might be keen."],
      off: ["You're red.", "You're off and hidden, and you can't see who else is out until you slide back."]
    }[s];
    var h = '<section class="stack"><div class="eyebrow">Your status</div>' +
      '<div class="status-word" id="status-word" style="color:' + COLORS[s] + '">' + copy[0] + '</div>' +
      '<p class="muted">' + copy[1] + (s !== 'off' && me.expires_at ? ' Back to red in <span data-until="' + new Date(me.expires_at).getTime() + '" data-kind="status">' + fmtLeft(new Date(me.expires_at).getTime() - now()) + '</span>.' : '') + '</p>' +
      '<div class="slide" id="status-slide" role="group" aria-label="Set your status" style="--c:' + COLORS[s] + ';--i:' + SWITCH.indexOf(s) + '"><span class="knob"></span>' +
      SWITCH.map(function (k) {
        return '<button class="stop" style="--l:' + COLORS[k] + '" data-act="status" data-v="' + k + '" aria-label="' + LABELS[k] + '" aria-pressed="' + (s === k) + '">' + svg(STATUS_ICON[k], 28) + '</button>';
      }).join('') + '</div></section>';

    if (D.requests_in.length) {
      h += '<section class="stack"><h2>Friend requests</h2>' + D.requests_in.map(function (r) {
        return '<div class="card"><div class="row">' + avatar(r.name) + '<div class="grow"><strong>' + esc(r.name) + '</strong> wants to add you</div></div>' +
          (ui.confirm === 'blockreq:' + r.friendship
            ? '<div class="row"><span class="small grow">Block ' + esc(first(r.name)) + '? They won\'t be able to add you again.</span><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="block-request" data-v="' + esc(r.friendship) + '">Block</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div></div>'
            : '<div class="row"><button class="btn small-btn" data-act="accept" data-v="' + esc(r.friendship) + '">Accept</button>' +
              '<button class="btn small-btn ghost" data-act="unfriend" data-v="' + esc(r.friendship) + '">Decline</button>' +
              '<button class="linkbtn" data-act="ask" data-v="blockreq:' + esc(r.friendship) + '">Block</button></div></div>');
      }).join('') + '</section>';
    }

    var friends = D.friends;
    if (!friends.length) {
      h += '<div class="card"><h2>Add your friends</h2><p class="muted small">Cruzy only works with friends on it. Add them by username or send them your invite link, then accept their request when it arrives.</p>' +
        addFriendForm() + '<button class="btn ghost" data-act="share">Send your invite link</button>' + linkBox() + '</div>';
    } else if (s === 'off') {
      h += '<div class="card"><h2>Friends are hidden while you\'re red</h2><p class="muted small">Slide to green or amber to see who\'s up for it tonight.</p></div>';
    } else {
      var on = friends.filter(function (f) { return f.colour === 'on'; }).length;
      var th = friends.filter(function (f) { return f.colour === 'thinking'; }).length;
      h += '<section class="stack" style="gap:4px"><div class="row between"><h2>Up for it now</h2><span class="muted small">' + on + ' green, ' + th + ' amber</span></div>' +
        '<div class="faces">' + friends.filter(function (f) { return f.colour !== 'off'; }).sort(function (x, y) { return STOPS.indexOf(x.colour) - STOPS.indexOf(y.colour); }).map(function (f) {
          var c = f.colour === 'off' ? 'var(--line)' : COLORS[f.colour];
          return '<div class="friend face' + (f.colour === 'off' ? ' away' : '') + '" style="--c:' + c + ';--h:' + hue(f.name) + '"><div class="face-pic">' + face(f.id, f.name) + '</div>' +
            '<div class="face-name">' + esc(first(f.name)) + '</div><div class="state" style="--c:' + (f.colour === 'off' ? 'var(--muted)' : COLORS[f.colour]) + '">' + LABELS[f.colour] + '</div></div>';
        }).join('') + '</div></section>';
      var sesh = liveSesh();
      if (s === 'on') h += '<button class="btn" data-act="go-sesh">' + (sesh ? 'Open tonight\'s catch-up' : 'Start a catch-up') + '</button>';
      else h += '<button class="btn" style="--c:var(--thinking);--cf:var(--ink)" data-act="tab" data-v="events">See what\'s on tonight</button>';
    }
    if (friends.length && s !== 'on') h += '<button class="btn ghost" data-act="go-plan">' + svg('clock', 16) + ' Plan a catch-up for later</button>';   // any colour (migration 0033)
    return h;
  }

  // Add a friend by their exact username. Hidden if the database is older than usernames.
  function addFriendForm() {
    if (ui.account === 'off') return '';
    var mine = ui.account && ui.account.username;
    return '<form id="add-friend" class="stack" style="gap:8px" novalidate>' +
      '<div class="field"><label for="friend-user">Add by username</label><div class="row"><input id="friend-user" data-keep class="grow" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="21" placeholder="their username">' +
      '<button class="btn small-btn" type="submit" id="friend-btn">Add</button></div></div>' +
      (ui.addFriendError ? '<p class="error" id="friend-error">' + esc(ui.addFriendError) + '</p>' : '') +
      '<p class="muted small">' + (mine ? 'Your username is <strong>' + esc(mine) + '</strong>. Tell your friends so they can add you.' : 'Pick a username on the You page so friends can add you too.') + '</p></form>';
  }
  function linkBox() {
    return ui.linkShown ? '<p class="muted small">Copy this link and send it to a friend:</p><div class="linkbox" id="invite-link">' + esc(inviteLink()) + '</div>' : '';
  }

  // Same rule as the database: most votes wins, and a tie goes to the venue that reached its votes first.
  function leaderOf(sesh) {
    var by = {};
    sesh.votes.forEach(function (v) {
      var t = new Date(v.voted_at).getTime();
      if (!by[v.venue_id]) by[v.venue_id] = { n: 0, firstAt: t };
      by[v.venue_id].n += 1;
      if (t < by[v.venue_id].firstAt) by[v.venue_id].firstAt = t;
    });
    var best = null;
    Object.keys(by).forEach(function (id) {
      if (!best || by[id].n > by[best].n || (by[id].n === by[best].n && by[id].firstAt < by[best].firstAt)) best = id;
    });
    return { best: best, by: by };
  }

  function chatItems() {
    if (!ui.messages.length) return '<p class="muted small">No messages yet. Say where you\'re heading.</p>';
    return ui.messages.map(function (m) {
      var mineMsg = m.sender === D.me.id;
      var h = '<div class="msg-row' + (mineMsg ? ' me' : '') + '">' + (mineMsg ? '' : avatar(m.name, 'var(--line)', false, m.sender)) + '<div class="msg-wrap">' +
        (mineMsg ? '' : '<div class="who">' + esc(first(m.name)) + '</div>') +
        '<div class="msg' + (mineMsg ? ' me' : '') + '"><div>' + esc(m.body) + '</div><span class="when">' + fmtTime(m.at) + '</span>';
      if (!mineMsg) {
        if (ui.confirm === 'report:' + m.id) h += '<div class="acts"><span class="small">Report this message?</span><button class="linkbtn" data-act="report-msg" data-v="' + esc(m.id) + '">Report</button><button class="linkbtn" data-act="cancel-confirm">Cancel</button></div>';
        else if (ui.confirm === 'block:' + m.sender) h += '<div class="acts"><span class="small">Block ' + esc(first(m.name)) + '?</span><button class="linkbtn" data-act="block-user" data-v="' + esc(m.sender) + '">Block</button><button class="linkbtn" data-act="cancel-confirm">Cancel</button></div>';
        else h += '<div class="acts"><button class="linkbtn" data-act="ask" data-v="report:' + esc(m.id) + '">Report</button><button class="linkbtn" data-act="ask" data-v="block:' + esc(m.sender) + '">Block</button></div>';
      }
      return h + '</div></div></div>';
    }).join('');
  }
  function chatHtml() {
    return '<section class="stack"><h2>Chat</h2>' +
      '<p class="muted small">Messages disappear when the catch-up ends. Friends can still screenshot, so only send what you\'re happy for them to keep.</p>' +
      '<div id="chat-list" class="chat" aria-live="polite">' + chatItems() + '</div>' +
      '<form id="chat-form" class="chat-form" novalidate><input id="chat-input" type="text" maxlength="500" autocomplete="off" aria-label="Message your mates" placeholder="Type a message..."><button class="send" type="submit" id="chat-send" aria-label="Send">' + svg('send', 22) + '</button></form></section>';
  }
  function paintChat(stick) {
    var el = document.getElementById('chat-list');
    if (!el) return;
    var nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    el.innerHTML = chatItems();
    if (stick || nearEnd) el.scrollTop = el.scrollHeight;
  }
  var chatKey = '';
  function refreshChat(force) {
    var s = D && D.me ? mySesh() : null;
    if (!s || ui.tab !== 'sesh' || ui.screen) { return Promise.resolve(); }
    return rpc('get_messages', { p_sesh: s.id }).then(function (list) {
      var key = JSON.stringify((list || []).map(function (m) { return m.id; }));
      if (!force && key === chatKey) return;
      var firstLoad = chatKey === '';
      chatKey = key; ui.messages = list || [];
      paintChat(firstLoad || force);
    }).catch(function () {});
  }

  /* ---------- venue map ----------
     Venue pins come from the database. The search centre is either a spot tapped on the map or, if the person
     asks, their location from the phone. That location is kept in memory on this phone only: it is never sent,
     saved or shown to anyone else, and it is gone when the page closes. */
  var pins = null;          // venue id -> [lat, lng], or null until loaded
  var pinsAsked = false;
  // Festivals, concerts and other events not tied to a venue (migration 0039). null until loaded.
  var STANDALONE = null, standaloneAsked = false;
  function loadStandalone() {
    return rpc('api_events').then(function (list) { STANDALONE = list || []; }, function () { STANDALONE = STANDALONE || []; });
  }
  function dayLine(iso) {
    try { return new Date(iso).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Australia/Perth' }); } catch (e) { return ''; }
  }
  function whenLine(iso) {
    try { return new Date(iso).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Perth' }); } catch (e) { return ''; }
  }
  // chosen: false until the person taps the map or shares their location. Until then no venues are shown
  // (a search still finds them), so the map isn't covered in 1,500 pins nobody asked for.
  var geo = { centre: MAP_CENTRE.slice(), mine: false, busy: false, chosen: false };
  var M = { el: null, map: null, circle: null, centre: null, dots: {} };

  function loadPins() {
    return rpc('venue_pins').then(function (list) {
      pins = {};
      (list || []).forEach(function (p) { pins[p.id] = [Number(p.lat), Number(p.lng)]; });
    }, function () { pins = pins || {}; });
  }
  function km(a, b) {   // distance between two [lat, lng] points along the earth's surface
    var r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  // Opening hours (docs/hours.js reads OpenStreetMap's format). Times are Perth time.
  var hoursCache = {};
  function hoursOf(ven) {
    if (!ven.hours || !window.SeshHours) return null;
    if (!(ven.hours in hoursCache)) hoursCache[ven.hours] = window.SeshHours.parse(ven.hours);
    return hoursCache[ven.hours];
  }
  function perthNow() {
    var dow = 0, min = 0;
    try {
      var parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Perth', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(now()));
      parts.forEach(function (p) {
        if (p.type === 'weekday') dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.value);
        if (p.type === 'hour') min += (Number(p.value) % 24) * 60;
        if (p.type === 'minute') min += Number(p.value);
      });
    } catch (e) { var d = new Date(now()); dow = (d.getDay() + 6) % 7; min = d.getHours() * 60 + d.getMinutes(); }
    return { dow: Math.max(0, dow), min: min };
  }
  function openState(ven) {   // { open, soon, text } or null when the hours are unknown
    var h = hoursOf(ven), t = perthNow();
    return h ? window.SeshHours.status(h, t.dow, t.min) : null;
  }
  function hoursLine(ven) { var st = openState(ven); return st ? st.text : (ven.closes || 'Hours unknown'); }
  function fmtKm(d) { return d < 1 ? Math.max(100, Math.round(d * 10) * 100) + ' m' : (d < 10 ? d.toFixed(1) : Math.round(d)) + ' km'; }
  function venueCard(ven, dist, onMap) {
    return '<div class="card"><div class="row between"><div class="grow">' + (ven.is_example ? '<div class="eyebrow">Example venue</div>' : '') +
      '<div style="font-weight:700;font-size:17px">' + esc(ven.name) + '</div>' +
      '<div class="muted small">' + esc([ven.kind, hoursLine(ven)].filter(Boolean).join(', ')) + '</div>' +
      '<div class="small">' + (dist != null ? '<strong>' + fmtKm(dist) + '</strong> away, ' : '') +
      (ven.ratings ? '<strong>' + Number(ven.average).toFixed(1) + '</strong> from ' + ven.ratings + ' rating' + (ven.ratings === 1 ? '' : 's') : 'no ratings yet') + '</div></div>' +
      '<button class="btn small-btn ghost" data-act="' + (onMap && pins && pins[ven.id] ? 'map-pick' : 'venue') + '" data-v="' + esc(ven.id) + '">' + (onMap && pins && pins[ven.id] ? 'Show' : 'Open') + '</button></div></div>';
  }
  // Snap Map style tags and filters. Busy and trending come from counts (api_buzz), never anyone's location.
  var FILTERS = [['popular', 'Popular'], ['trending', 'Trending'], ['deals', 'Deals'], ['open', 'Open now']];
  function topPick(ven) { return ven.ratings >= 3 && Number(ven.average) >= 4.3; }
  function hasDeal(ven) { return DEALS_ON && D.deals.some(function (d) { return d.venue_id === ven.id; }); }
  function busyOf(ven) { return (BUZZ[ven.id] && BUZZ[ven.id].busy) || 0; }
  function tagOf(ven) {
    if (busyOf(ven)) return 'Busy tonight';
    if (BUZZ[ven.id] && BUZZ[ven.id].trending) return 'Trending this week';
    if (topPick(ven)) return 'Top pick';
    if (hasDeal(ven)) return 'Deal on';
    return '';
  }
  function filterOk(ven) {
    var f = ui.mapFilter;
    if (!f) return true;
    if (f === 'popular') return busyOf(ven) > 0 || topPick(ven);
    if (f === 'trending') return !!(BUZZ[ven.id] && BUZZ[ven.id].trending);
    if (f === 'deals') return hasDeal(ven);
    var st = openState(ven); return !!(st && st.open);
  }
  function filterChips() {
    return '<div class="map-chips" role="group" aria-label="Show only">' + FILTERS.filter(function (f) { return f[0] !== 'deals' || DEALS_ON; }).map(function (f) {
      return '<button class="chip" data-act="map-filter" data-v="' + f[0] + '" aria-pressed="' + (ui.mapFilter === f[0]) + '">' + f[1] + '</button>';
    }).join('') + '</div>';
  }
  function filterName() { return (FILTERS.filter(function (f) { return f[0] === ui.mapFilter; })[0] || [])[1] || ''; }
  // With a filter on but no spot chosen, it searches all venues, like the search box does.
  function filterHits() {
    if (!ui.mapFilter || geo.chosen) return null;
    return D.venues.filter(filterOk).map(function (ven) { return { ven: ven, d: null }; })
      .sort(function (a, b) { return busyOf(b.ven) - busyOf(a.ven) || (b.ven.ratings || 0) - (a.ven.ratings || 0) || a.ven.name.localeCompare(b.ven.name); });
  }
  // Venue search on the Map tab: matches venue names and kinds anywhere, whatever the radius.
  var SEARCH_MAX = 30, SEARCH_LIST = 6;   // pins on the map, cards under the search box
  function fold(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
  function searchHits() {
    var words = fold(ui.venueQuery).split(' ').filter(Boolean);
    if (!words.length) return null;
    var hits = D.venues.filter(function (ven) {
      var text = ' ' + fold(ven.name + ' ' + (ven.kind || ''));
      return words.every(function (w) { return text.indexOf(' ' + w) >= 0; }) && filterOk(ven);
    }).map(function (ven) { return { ven: ven, d: pins && pins[ven.id] && geo.chosen ? km(geo.centre, pins[ven.id]) : null }; });
    var q = fold(ui.venueQuery);
    hits.sort(function (a, b) {
      var sa = fold(a.ven.name).indexOf(q) === 0 ? 0 : 1, sb = fold(b.ven.name).indexOf(q) === 0 ? 0 : 1;
      if (sa !== sb) return sa - sb;
      if (a.d != null && b.d != null) return a.d - b.d;
      return a.ven.name.localeCompare(b.ven.name);
    });
    return hits;
  }
  function searchList(hits, list) {   // list: the long list under the map (filters), else the few under the search box
    var what = ui.venueQuery && ui.venueQuery.trim() ? '<strong>' + esc(ui.venueQuery.trim()) + '</strong>' : '';
    if (ui.mapFilter) what = (what ? what + ' and ' : '') + '<strong>' + esc(filterName()) + '</strong>';
    var count = list ? ' id="venue-count"' : '', max = list ? SEARCH_MAX : SEARCH_LIST;
    if (!hits.length) return '<p class="small"' + count + '>No venues match ' + what + '.</p>';
    return '<p class="small"' + count + '><strong>' + hits.length + ' venue' + (hits.length === 1 ? '' : 's') + '</strong> match' + (hits.length === 1 ? 'es' : '') +
      (hits.length > max ? '<span class="muted">' + (list ? '. Showing the first ' + max + '.' : '. Showing the closest matches, so type more to narrow it down.') + '</span>' : '') + '</p>' +
      hits.slice(0, max).map(function (x) { return venueCard(x.ven, x.d, true); }).join('');
  }
  function searchBox() {   // results sit right under the box, so they're visible above the phone keyboard
    var hits = searchHits();
    return hits ? searchList(hits, false) : '';
  }
  function venueList() {
    var hits = filterHits();
    if (hits) return searchList(hits, true);
    if (!geo.chosen) return '<div class="card" id="venue-count"><div style="font-weight:700">Choose where to look</div>' +
      '<p class="muted small">Tap the arrow on the map to search near you, or tap the map to pick a spot. Or search for a venue by name above.</p></div>';
    if (!pins) return D.venues.map(function (v) { return venueCard(v, null); }).join('');
    var near = [], far = 0, unpinned = [];
    D.venues.forEach(function (ven) {
      if (!filterOk(ven)) return;
      if (!pins[ven.id]) { unpinned.push(ven); return; }
      var d = km(geo.centre, pins[ven.id]);
      if (d <= ui.radiusKm) near.push({ ven: ven, d: d }); else far += 1;
    });
    near.sort(function (a, b) { return a.d - b.d; });
    var h = '<p class="small" id="venue-count"><strong>' + near.length + (ui.mapFilter ? ' ' + esc(filterName().toLowerCase()) : '') + ' venue' + (near.length === 1 ? '' : 's') + '</strong> within ' + ui.radiusKm + ' km' +
      (geo.mine ? ' of you' : ' of the pin') + (far ? '<span class="muted">. ' + far + ' more further away.</span>' : '') + '</p>';
    h += near.map(function (n) { return venueCard(n.ven, n.d); }).join('');
    if (unpinned.length) h += '<div class="eyebrow" style="padding-top:8px">Not on the map yet</div>' + unpinned.map(function (v) { return venueCard(v, null); }).join('');
    return h;
  }
  function venues() {
    var h = '<div class="stack" style="gap:6px"><h1>Venues</h1><p class="muted small">Places to pick from when you start a catch-up. Use the Map tab to find ones near you.</p></div><div class="stack" style="gap:12px">';
    D.venues.forEach(function (ven) { h += venueCard(ven, null); });
    return h + '</div>';
  }
  // The venues offered for a vote: anything already voted for, then the nearest few inside the map's radius,
  // so a sesh never shows hundreds of venues at once. Any other venue can be voted for from the map.
  var VOTE_PICKS = 8;
  function votePicks(tallyInfo) {
    var voted = D.venues.filter(function (v) { return tallyInfo.by[v.id]; });
    if (!pins) return voted.length ? voted : D.venues.slice(0, VOTE_PICKS);
    var near = D.venues.filter(function (v) { return pins[v.id] && !tallyInfo.by[v.id]; })
      .map(function (v) { return { v: v, d: km(geo.centre, pins[v.id]) }; })
      .filter(function (x) { return x.d <= ui.radiusKm; })
      .sort(function (a, b) { return a.d - b.d; })
      .slice(0, VOTE_PICKS).map(function (x) { return x.v; });
    return voted.concat(near);
  }
  function mapTab() {
    var h = '<div class="stack" style="gap:6px"><h1>Map</h1><p class="muted small">Pick how far you want to go.</p></div>' +
      '<div class="venue-search" role="search"><label for="venue-search" class="sr-only">Search venues</label>' + svg('search', 18) +
      '<input type="search" id="venue-search" data-keep placeholder="Search venues" autocomplete="off" enterkeyhint="search" value="' + esc(ui.venueQuery || '') + '">' +
      (ui.venueQuery ? '<button class="back" data-act="clear-search" aria-label="Clear search">' + svg('close', 16) + '</button>' : '') + '</div>' + filterChips() +
      '<div class="stack search-results" id="search-results" aria-live="polite">' + searchBox() + '</div>';
    if (window.L) {
      h += '<div class="stack" style="gap:12px"><div class="map-box"><div id="map-slot" class="map big"></div>' + mapFriends() +
        '<button class="map-fab" data-act="locate" aria-label="' + (geo.busy ? 'Finding you' : 'Near me') + '" aria-pressed="' + geo.mine + '"' + (geo.busy ? ' disabled' : '') + '>' + svg('arrow', 20) + '</button></div>' + mapPick() +
        '<div class="radius"><div class="row between"><label for="radius" class="eyebrow">How far</label><div class="radius-num"><span id="radius-label">' + ui.radiusKm + '</span><small>km</small></div></div>' +
        '<input type="range" id="radius" min="1" max="25" step="1" value="' + ui.radiusKm + '" style="--p:' + radiusFill() + '" aria-valuetext="' + ui.radiusKm + ' km">' +
        '<div class="scale" aria-hidden="true"><span>1 km</span><span>25 km</span></div></div>' +
        '<p class="muted small">' + (geo.busy ? 'Finding you...' : geo.mine ? 'Searching around you. Your location stays on this phone and is never saved or shown to friends.' : geo.chosen ? 'Tap the map to search somewhere else, or the arrow to search near you.' : '') + '</p></div>';
    }
    return h + '<div class="stack" style="gap:12px" id="venue-list">' + venueList() + '</div>';
  }
  // Friends who are out, as faces along the bottom of the map. Faces only: never where anyone is.
  function mapFriends() {
    if (D.me.colour === 'off') return '';
    var out = D.friends.filter(function (f) { return f.colour === 'on' || f.colour === 'thinking'; })
      .sort(function (x, y) { return STOPS.indexOf(x.colour) - STOPS.indexOf(y.colour); });
    if (!out.length) return '';
    return '<div class="map-friends" aria-label="Friends out tonight">' + out.map(function (f) {
      return '<div class="mini-face" style="--c:' + COLORS[f.colour] + ';--h:' + hue(f.name) + '" title="' + esc(first(f.name)) + ', ' + LABELS[f.colour] + '">' +
        '<div class="face-pic">' + face(f.id, f.name) + '</div><span>' + esc(first(f.name)) + '</span></div>';
    }).join('') + '</div>';
  }
  // The venue picked on the map, with its deals, shown straight under the map.
  function mapPick() {
    var ven = ui.mapPick && venueById(ui.mapPick);
    if (!ven) return '';
    var here = DEALS_ON ? D.deals.filter(function (d) { return d.venue_id === ven.id; }) : [], mine = mySesh(), away = geo.chosen ? awayText(ven) : '';
    return '<div class="card map-pick" id="map-pick"><div class="row between"><div class="grow">' + (ven.is_example ? '<div class="eyebrow">Example venue</div>' : '') +
      '<h2 style="font-size:22px">' + esc(ven.name) + '</h2><div class="muted small">' + esc([ven.kind, hoursLine(ven), away].filter(Boolean).join(', ')) + '</div></div>' +
      '<button class="back" data-act="map-pick" data-v="" aria-label="Close">' + svg('close', 18) + '</button></div>' +
      ratingRow(ven) +
      here.map(dealBanner).join('') +
      '<div class="row"><button class="btn small-btn" data-act="venue" data-v="' + esc(ven.id) + '">Open venue</button>' +
      (mine && !mine.locked_venue ? '<button class="btn small-btn ghost" data-act="suggest" data-v="' + esc(ven.id) + '">Vote for it</button>' : '') + '</div>' +
      (mine ? crawlButton(ven.id, true) : '') + '</div>';
  }
  // Ratings on the card under a tapped pin: Cruzy's own average and tap-a-star to rate.
  function ratingRow(ven) {
    return '<div class="stack" style="gap:4px"><div class="small">' + (ven.ratings ? '<strong>' + Number(ven.average).toFixed(1) + '</strong> ★ on Cruzy (' + ven.ratings + ')' : 'No Cruzy ratings yet') + '</div>' +
      '<div class="stars small-stars" role="group" aria-label="Rate ' + esc(ven.name) + '">' + [1, 2, 3, 4, 5].map(function (n) {
        return '<button class="star" data-act="quick-star" data-v="' + esc(ven.id) + ':' + n + '" aria-label="Rate ' + n + ' star' + (n > 1 ? 's' : '') + '" aria-pressed="' + (ven.my_stars >= n) + '"><svg width="24" height="24" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">' + ICON.star + '</svg></button>';
      }).join('') + '</div></div>';
  }
  var PIN_FILL = { near: '#1F7BFF', far: '#8A90A0', goal: '#FF4757' };
  function pinIcon(kind, open) {   // open: true, false, or null (hours unknown, no badge)
    return L.divIcon({ className: '', iconSize: [30, 40], iconAnchor: [15, 39],
      html: '<span class="pin' + (kind === 'far' ? ' far' : '') + '">' + (open === null ? '' : '<i class="pin-badge ' + (open ? 'open' : 'shut') + '"></i>') + '<svg width="30" height="40" viewBox="0 0 30 40" aria-hidden="true"><path d="M15 38.5S2.5 23.6 2.5 14a12.5 12.5 0 0 1 25 0c0 9.6-12.5 24.5-12.5 24.5z" fill="' + PIN_FILL[kind] + '" stroke="#0B0B0D" stroke-width="2"/><circle cx="15" cy="14" r="5" fill="#fff"/></svg></span>' });
  }
  // Snap Map style venue bubble: a round icon with a bold name, a tag like "Top pick", and a glow where it's busy.
  function kindGlyph(ven) {
    var k = String(ven.kind || '').toLowerCase();
    return /club|night|music|live/.test(k) ? 'events' : /restaurant|cafe|food|eat|kitchen/.test(k) ? 'fork' : 'venues';
  }
  function bubbleIcon(ven, kind, open) {
    var tag = kind === 'far' ? '' : tagOf(ven), busy = busyOf(ven);
    return L.divIcon({ className: '', iconSize: [40, 40], iconAnchor: [20, 20],
      html: '<span class="bub ' + kind + (tag ? ' tagged' : '') + (busy ? ' busy-' + busy : '') + '">' + (busy ? '<i class="heat"></i>' : '') +
        (tag ? '<b class="bub-tag">' + esc(tag) + '</b>' : '') +
        '<span class="bub-disc">' + svg(kindGlyph(ven), 20) + (open === null ? '' : '<i class="pin-badge ' + (open ? 'open' : 'shut') + '"></i>') + '</span>' +
        '<span class="bub-name">' + esc(ven.name) + '</span></span>' });
  }
  function meIcon() {   // you, as your own face, only when you chose "Near me". Never sent to anyone.
    return L.divIcon({ className: '', iconSize: [48, 48], iconAnchor: [24, 24],
      html: '<span class="me-mark"><span class="face-pic me" style="--c:var(--accent);--h:' + hue(D.me.name) + '">' + face(D.me.id, D.me.name) + '</span><b>Me</b></span>' });
  }
  function youIcon() { return L.divIcon({ className: '', iconSize: [44, 44], iconAnchor: [22, 22], html: '<span class="you-dot"></span>' }); }
  function fromName() {
    if (geo.mine) return 'you';
    return geo.centre[0] === MAP_CENTRE[0] && geo.centre[1] === MAP_CENTRE[1] ? 'the city centre' : 'the map pin';
  }
  function awayText(ven) {
    var at = pins && pins[ven.id];
    if (!at) return '';
    var d = fmtKm(km(geo.centre, at));
    return geo.mine ? d + ' away' : d + ' from ' + fromName();
  }

  // One small map, moved between screens: the route to the venue above the sesh chat, and the top of a venue page.
  var MINI = { el: null, map: null, layers: null };
  function miniSlot(kind, venueId) { return '<div id="mini-slot" class="map ' + kind + '" data-venue="' + esc(venueId) + '"></div>'; }
  function mountMini() {
    var slot = document.getElementById('mini-slot');
    if (!slot || !window.L) return;
    var ven = venueById(slot.getAttribute('data-venue')), at = ven && pins && pins[ven.id], route = slot.classList.contains('route');
    if (!at) { slot.hidden = true; return; }
    if (!MINI.map) {
      MINI.el = document.createElement('div');
      MINI.map = L.map(MINI.el, { center: at, zoom: 15, scrollWheelZoom: false, dragging: !L.Browser.mobile, attributionControl: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(MINI.map);
      MINI.map.attributionControl.setPrefix(false);
      MINI.layers = L.layerGroup().addTo(MINI.map);
    }
    MINI.el.className = slot.className;
    MINI.el.setAttribute('aria-label', route ? 'Map from ' + fromName() + ' to ' + ven.name : 'Map showing where ' + ven.name + ' is');
    slot.parentNode.replaceChild(MINI.el, slot);
    MINI.map.invalidateSize();
    MINI.layers.clearLayers();
    var goal = L.marker(at, { icon: pinIcon('goal'), keyboard: false, interactive: false }).addTo(MINI.layers);
    if (route) {
      // A straight dotted line: how far it is as the crow flies, not a walking route.
      L.polyline([geo.centre, at], { color: '#1F7BFF', weight: 6, opacity: 0.95, dashArray: '0.1 12', lineCap: 'round', interactive: false }).addTo(MINI.layers);
      L.marker(geo.centre, { icon: youIcon(), keyboard: false, interactive: false }).addTo(MINI.layers)
        .bindTooltip(geo.mine ? 'You' : fromName() === 'the city centre' ? 'City' : 'Pin', { permanent: true, direction: 'bottom', offset: [0, 10], className: 'tag you' });
      goal.bindTooltip(esc(ven.name) + '<small>' + fmtKm(km(geo.centre, at)) + '</small>', { permanent: true, direction: 'right', offset: [12, -24], className: 'tag' });
      MINI.map.fitBounds(L.latLngBounds([geo.centre, at]), { animate: false, padding: [46, 46], maxZoom: 16 });
    } else {
      MINI.map.setView(at, 16, { animate: false });
    }
  }

  function mountMap() {
    var slot = document.getElementById('map-slot');
    if (!slot || !window.L) return;
    if (!M.map) {
      M.el = document.createElement('div');
      M.el.className = 'map big';
      M.el.setAttribute('aria-label', 'Map of venues');
      M.map = L.map(M.el, { center: geo.centre, zoom: 13, attributionControl: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(M.map);
      M.map.attributionControl.setPrefix(false);
      M.circle = L.circle(geo.centre, { radius: ui.radiusKm * 1000, color: '#1F7BFF', weight: 2, dashArray: '6 6', fillColor: '#1F7BFF', fillOpacity: 0.1, interactive: false }).addTo(M.map);
      M.centre = L.marker(geo.centre, { icon: youIcon(), interactive: false, keyboard: false }).addTo(M.map);
      M.centre.look = 'pin';
      var zoomClass = function () { M.el.classList.toggle('names', M.map.getZoom() >= 15); };
      M.map.on('zoomend', zoomClass); zoomClass();
      M.map.on('click', function (e) { geo.centre = [e.latlng.lat, e.latlng.lng]; geo.mine = false; geo.chosen = true; render(); });
      M.fit = true;
    }
    slot.parentNode.replaceChild(M.el, slot);
    M.map.invalidateSize();
    drawMap();
  }
  function drawMap() {
    if (!M.map) return;
    M.circle.setLatLng(geo.centre).setRadius(ui.radiusKm * 1000).setStyle({ opacity: geo.chosen ? 1 : 0, fillOpacity: geo.chosen ? 0.1 : 0 });
    M.centre.setLatLng(geo.centre).setOpacity(geo.chosen ? 1 : 0);
    var meLook = geo.mine ? 'me:' + (photos[D.me.id] ? 1 : 0) : 'pin';
    if (M.centre.look !== meLook) { M.centre.look = meLook; M.centre.setIcon(geo.mine ? meIcon() : youIcon()); }
    // Which pins: search matches while searching; otherwise the venues inside the circle once a spot is chosen.
    var hits = searchHits() || filterHits(), show = null;
    if (hits) { show = {}; hits.slice(0, SEARCH_MAX).forEach(function (x) { show[x.ven.id] = true; }); }
    var keep = {};
    D.venues.forEach(function (ven) {
      var at = pins && pins[ven.id];
      if (!at) return;
      var inside = geo.chosen && km(geo.centre, at) <= ui.radiusKm;
      if (ui.mapPick !== ven.id && (show ? !show[ven.id] : !inside || !filterOk(ven))) return;
      keep[ven.id] = true;
      var kind = ui.mapPick === ven.id ? 'goal' : inside || show ? 'near' : 'far';
      var st = openState(ven), open = st ? st.open : null, look = [kind, open, tagOf(ven), busyOf(ven)].join(':');
      var dot = M.dots[ven.id];
      if (!dot) {
        dot = M.dots[ven.id] = L.marker(at, { icon: bubbleIcon(ven, kind, open), title: ven.name, alt: ven.name }).addTo(M.map);
        dot.look = look;
        dot.on('click', function () { ACT['map-pick'](ven.id); });
      }
      if (dot.look !== look) { dot.look = look; dot.setIcon(bubbleIcon(ven, kind, open)); }
      dot.setZIndexOffset(kind === 'goal' ? 1000 : busyOf(ven) * 100 + (tagOf(ven) ? 50 : 0));
      dot.setLatLng(at);
    });
    Object.keys(M.dots).forEach(function (id) { if (!keep[id]) { M.map.removeLayer(M.dots[id]); delete M.dots[id]; } });
    if (M.fitHits && hits && hits.length) {
      var spots = hits.slice(0, SEARCH_MAX).map(function (x) { return pins[x.ven.id]; }).filter(Boolean);
      if (spots.length) M.map.fitBounds(L.latLngBounds(spots), { animate: false, padding: [40, 40], maxZoom: 16 });
      M.fit = false;
    }
    M.fitHits = false;
    if (M.fit) { M.fit = false; M.map.fitBounds(M.circle.getBounds(), { animate: false, padding: [12, 12] }); }
  }
  function radiusFill() { return ((ui.radiusKm - 1) / 24 * 100).toFixed(1) + '%'; }
  function setRadius(v) {   // the slider moves without redrawing the page, so dragging it stays smooth
    ui.radiusKm = Math.min(25, Math.max(1, Math.round(Number(v)) || 5));
    store(RADIUS_KEY, ui.radiusKm);
    var label = document.getElementById('radius-label'), list = document.getElementById('venue-list');
    if (label) label.textContent = ui.radiusKm;
    var range = document.getElementById('radius');
    if (range) { range.style.setProperty('--p', radiusFill()); range.setAttribute('aria-valuetext', ui.radiusKm + ' km'); }
    if (list) list.innerHTML = venueList();
    drawMap();
  }

  var searchTimer = null;
  function setSearch(v) {   // updates the list and pins in place, so typing keeps the keyboard open
    ui.venueQuery = v;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      var box = document.getElementById('search-results');
      if (box) box.innerHTML = searchBox();
      M.fitHits = true; drawMap();
    }, 150);
  }

  // Picking friends for a private sesh (migration 0024): when starting one, or inviting more to it.
  function pickerHtml() {
    var p = ui.picker, mine = mySesh(), skip = {};
    if (p.mode === 'invite' && mine) {
      (mine.invited || []).forEach(function (id) { skip[id] = true; });
      mine.members.forEach(function (m) { skip[m.id] = true; });
    }
    var list = D.friends.filter(function (f) { return !skip[f.id]; });
    var n = Object.keys(p.picked).length;
    var h = '<div class="stack" style="gap:6px"><div class="eyebrow">' + svg('lock', 14) + ' Private catch-up</div><h1>' + (p.mode === 'invite' ? 'Invite more friends' : 'Who\'s invited?') + '</h1>' +
      '<p class="muted">Only the friends you pick can see this catch-up and join it. Your other friends won\'t know it\'s on.</p></div>';
    if (!list.length) {
      h += '<p class="muted">' + (p.mode === 'invite' ? 'All your friends are already invited.' : 'Add some friends first, then you can pick who comes.') + '</p>';
    } else {
      h += pickRows(list, p.picked) + '<p class="muted small">Friends on red see it once they go green or amber.</p>';
    }
    h += '<button class="btn" data-act="picker-go"' + (n ? '' : ' disabled') + '>' +
      (p.mode === 'invite' ? (n ? 'Invite ' + n : 'Pick friends to invite') : (n ? 'Start private catch-up with ' + n : 'Pick at least one friend')) + '</button>' +
      '<button class="btn ghost" data-act="picker-cancel">Cancel</button>';
    return h;
  }
  function pickRows(list, picked) {
    return '<div class="stack" style="gap:8px">' + list.map(function (f) {
      var on = !!picked[f.id];
      return '<button class="card pick-row' + (on ? ' picked' : '') + '" data-act="pick" data-v="' + esc(f.id) + '" aria-pressed="' + on + '">' +
        avatar(f.name, COLORS[f.colour] || COLORS.off, false, f.id) +
        '<span class="grow"><span style="font-weight:700">' + esc(f.name) + '</span><span class="muted small" style="display:block">' + esc(LABELS[f.colour] || 'Red') + '</span></span>' +
        '<span class="pick-box">' + (on ? svg('tick', 18) : '') + '</span></button>';
    }).join('') + '</div>';
  }

  // Planning a sesh for later (migration 0025): when, and for all friends or only the ones picked.
  function planHtml() {
    var p = ui.plan, n = Object.keys(p.picked).length, t = now();
    var h = '<div class="stack" style="gap:6px"><div class="eyebrow">' + svg('clock', 14) + ' Plan a catch-up</div><h1>When\'s it on?</h1>' +
      '<p class="muted">Up to a year ahead. Friends can say they\'re in, vote on where to go and chat about it before it starts. It goes live at this time.</p></div>' +
      '<div class="field"><label for="plan-at">Date and time</label><input id="plan-at" data-keep type="datetime-local" step="900" value="' + esc(p.at) + '"' +
      ' min="' + localInput(t + 10 * 60000) + '" max="' + localInput(t + 365 * 86400000) + '"></div>' +
      '<div class="stack" style="gap:8px"><h2>Who\'s it for?</h2><div class="row">' +
      '<button class="btn small-btn' + (p.pick ? ' ghost' : '') + '" data-act="plan-who" data-v="all" aria-pressed="' + !p.pick + '">All my friends</button>' +
      '<button class="btn small-btn' + (p.pick ? '' : ' ghost') + '" data-act="plan-who" data-v="pick" aria-pressed="' + !!p.pick + '">' + svg('lock', 14) + ' Pick friends</button></div>';
    if (p.pick) {
      h += D.friends.length ? '<p class="muted small">Only the friends you pick can see it and join. Friends on red see it once they go green or amber.</p>' + pickRows(D.friends, p.picked)
        : '<p class="muted small">Add some friends first, then you can pick who comes.</p>';
    } else {
      h += '<p class="muted small">Your friends on green or amber can see it and join.</p>';
    }
    h += '</div><button class="btn" data-act="plan-go"' + (p.pick && !n ? ' disabled' : '') + '>' + (p.pick ? (n ? 'Plan it with ' + n : 'Pick at least one friend') : 'Plan it') + '</button>' +
      '<button class="btn ghost" data-act="plan-cancel">Cancel</button>';
    return h;
  }
  // The Planned list under the Sesh tab: seshes still to come that you're in or can join.
  function plannedHtml(skipId) {
    var list = plannedSeshes().filter(function (s) { return s.id !== skipId; });
    var canPlan = true;   // planning works on any colour (migration 0033); starting a sesh now needs green
    if (!list.length && !canPlan) return '';
    var h = '<section class="stack" style="gap:10px;padding-top:18px;border-top:1px solid var(--line)"><h2>Planned</h2>';
    h += list.map(function (s) {
      return '<div class="card"><div class="row between"><div class="grow"><div class="eyebrow" style="color:var(--thinking)">' + esc(fmtWhen(s.starts_at)) + '</div>' +
        '<div style="font-weight:700;font-size:17px">' + (s.mine ? 'Your catch-up' : esc(first(s.creator_name)) + '\'s catch-up') + '</div>' +
        (s.private ? '<div class="small" style="color:var(--accent)">' + svg('lock', 12) + (s.mine ? ' Private' : ' Private, you\'re invited') + '</div>' : '') +
        '<div class="muted small">' + s.members.length + ' in' + (s.locked_venue && venueById(s.locked_venue) ? ', going to ' + esc(venueById(s.locked_venue).name) : '') + '</div></div>' +
        (s.am_member ? '<button class="btn small-btn ghost" data-act="open-sesh" data-v="' + esc(s.id) + '">Open</button>'
          : '<button class="btn small-btn" data-act="join-planned" data-v="' + esc(s.id) + '">I\'m in</button>') + '</div></div>';
    }).join('');
    if (!list.length) h += '<p class="muted small">Nothing planned yet. Plan a catch-up for later and your friends can say they\'re in.</p>';
    if (canPlan) h += '<button class="btn ghost" data-act="plan-sesh">' + svg('clock', 16) + ' Plan a catch-up for later</button>';
    return h + '</section>';
  }

  // The private pres (pre-drinks) address (migration 0025). The database only sends the address to people who
  // are in the sesh, from 4 hours before it starts; the host always sees it. It is never put on the map.
  function presHtml(s) {
    var p = s.pres, h;
    if (s.mine && ui.presEdit === s.id) {
      var at = p && p.at ? new Date(p.at) : null, two = function (n) { return (n < 10 ? '0' : '') + n; };
      return '<div class="card"><h2>Pres</h2><div class="field"><label for="pres-address">Address</label><input id="pres-address" data-keep type="text" maxlength="200" autocomplete="off" placeholder="e.g. 12 Smith St, Northbridge" value="' + esc(p && p.address || '') + '"></div>' +
        '<div class="field"><label for="pres-time">Pres from (optional)</label><input id="pres-time" data-keep type="time" step="900" value="' + (at ? two(at.getHours()) + ':' + two(at.getMinutes()) : '') + '"></div>' +
        '<p class="muted small">Only the people who have said they\'re in see it, from 4 hours before the catch-up starts. It\'s never shown on the map, and it\'s deleted with the catch-up.</p>' +
        '<div class="row"><button class="btn small-btn" data-act="pres-save">Save</button><button class="btn small-btn ghost" data-act="pres-cancel">Cancel</button>' +
        (p ? '<button class="btn small-btn ghost" data-act="pres-remove">Remove</button>' : '') + '</div></div>';
    }
    if (!p) return s.mine ? '<button class="btn ghost" data-act="pres-edit">' + svg('home', 16) + ' Add a private pres address</button>' : '';
    var when = p.at ? 'From ' + fmtTime(p.at) : '';
    if (p.address) {
      h = '<div class="card"><div class="row between"><div class="grow"><div class="eyebrow">' + svg('lock', 12) + ' Pres</div><div style="font-weight:700;font-size:17px">' + esc(p.address) + '</div>' +
        (when ? '<div class="muted small">' + when + '</div>' : '') + '</div>' +
        (s.mine ? '<button class="btn small-btn ghost" data-act="pres-edit">Edit</button>' : '') + '</div>' +
        '<a class="btn small-btn ghost" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;align-self:flex-start" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.address) + '">Directions</a>' +
        (s.mine && new Date(p.shows_at).getTime() > now() ? '<p class="muted small">The people who are in see it from ' + esc(fmtWhen(p.shows_at).replace(/^(Today|Tomorrow)/, function (w) { return w.toLowerCase(); })) + '.</p>' : '<p class="muted small">Private: only the people in this catch-up can see it.</p>') + '</div>';
      return h;
    }
    return '<div class="card"><div class="eyebrow">' + svg('lock', 12) + ' Pres</div><div class="muted small">' + (when ? when + '. ' : '') +
      esc(first(s.creator_name)) + ' added a private pres address. You\'ll see it from ' + esc(fmtWhen(p.shows_at).replace(/^(Today|Tomorrow)/, function (w) { return w.toLowerCase(); })) + '.</div></div>';
  }

  function sesh() {
    var me = D.me, mine = mySesh();
    if (ui.picker) return pickerHtml();
    if (ui.plan) return planHtml();
    var later = isPlanned(mine), startMs = later ? new Date(mine.starts_at).getTime() : 0;
    var h = later
      ? '<button class="linkbtn" style="align-self:flex-start" data-act="sesh-back">' + svg('back', 16) + ' All catch-ups</button>' +
        '<div class="stack" style="gap:6px"><div class="eyebrow" style="color:var(--thinking)">' + svg('clock', 14) + ' Planned' +
        (startMs - now() < 86400000 ? ', starts in <span data-until="' + startMs + '">' + fmtLeft(startMs - now()) + '</span>' : '') + '</div>' +
        '<h1>' + esc(fmtWhen(mine.starts_at)) + '</h1><p class="muted small">' + (mine.mine ? 'Your catch-up' : esc(first(mine.creator_name)) + '\'s catch-up') +
        '. It goes live at this time and is deleted 8 hours after, with the votes and chat.</p></div>'
      : (mine && mine.locked_venue && venueById(mine.locked_venue) ? '<div class="bleed">' + miniSlot('route', mine.locked_venue) + '</div>' : '') +
        '<div class="stack" style="gap:6px"><div class="eyebrow" style="color:var(--on)">' + (mine ? 'Live now' : 'Tonight') + '</div><h1>Tonight\'s catch-up</h1></div>';
    if (!mine) {
      var others = D.seshes.filter(function (s) { return !s.am_member && !isPlanned(s); });
      if (others.length) {
        h += '<div class="stack">' + others.map(function (s) {
          return '<div class="card"><div class="row between"><div class="grow"><div style="font-weight:700;font-size:17px">' + esc(first(s.creator_name)) + '\'s catch-up</div>' +
            (s.private ? '<div class="small" style="color:var(--accent)">' + svg('lock', 12) + ' Private, you\'re invited</div>' : '') +
            '<div class="muted small">' + s.members.length + ' in' + (s.locked_venue && venueById(s.locked_venue) ? ', going to ' + esc(venueById(s.locked_venue).name) : ', still choosing where') + '</div></div>' +
            '<button class="btn small-btn" data-act="join" data-v="' + esc(s.id) + '">Join</button></div></div>';
        }).join('') + '</div>';
      }
      if (me.colour === 'on') {
        h += '<p class="muted">' + (others.length ? 'Or start your own.' : 'Nobody has started one yet. Start a catch-up and your friends on green or amber can join and vote on where to go.') + '</p>' +
          '<button class="btn' + (others.length ? ' ghost' : '') + '" data-act="start-sesh">Start a catch-up</button>' +
          '<button class="btn ghost" data-act="private-sesh">' + svg('lock', 16) + ' Start a private catch-up</button>';
      } else if (me.colour === 'thinking') {
        h += '<p class="muted">' + (others.length ? 'Slide the switch up top to green to start your own now, or plan one for later on any colour.' : 'No catch-up yet. Slide the switch up top to green to start one now, or plan one for later on any colour.') + '</p>';
      } else {
        h += '<p class="muted">You\'re red, so tonight\'s catch-ups are hidden. Slide the switch up top to green, or plan one for later and see your friends\' plans below.</p>';
      }
      return h + plannedHtml();
    }

    h += '<div class="card"><div class="avatars">' + mine.members.map(function (m) { return avatar(m.name || '?', 'var(--on)', false, m.id); }).join('') + '</div>' +
      '<div><div style="font-weight:700">' + mine.members.length + ' in</div><div class="muted small">' +
      esc(mine.members.map(function (m) { return m.id === me.id ? 'You' : first(m.name); }).join(', ')) + '</div></div></div>';
    if (!later && me.colour !== 'on') {   // a planned sesh has gone live: ask, never switch anyone automatically
      h += '<div class="card lead"><h2>Your catch-up is on</h2><p class="muted small">Go green so your friends can see you\'re out.</p>' +
        '<button class="btn" style="--c:var(--on);--cf:var(--ink)" data-act="status-here" data-v="on">Go green</button></div>';
    }
    h += presHtml(mine);
    if (mine.private) {
      var asked = (mine.invited || []).length;
      h += '<div class="card"><div class="row between"><div class="grow"><div style="font-weight:700">' + svg('lock', 14) + ' Private catch-up</div><div class="muted small">' +
        (mine.mine ? 'Only you and the ' + asked + ' friend' + (asked === 1 ? '' : 's') + ' you picked can see it.' : 'Only the friends ' + esc(first(mine.creator_name)) + ' picked can see it.') + '</div></div>' +
        (mine.mine ? '<button class="btn small-btn ghost" data-act="invite-more">Invite</button>' : '') + '</div></div>';
    }

    if (mine.locked_venue) {
      var lv = venueById(mine.locked_venue);
      h += '<div class="card lead"><div class="eyebrow" style="color:var(--on)">Locked in</div><h2>' + esc(lv ? lv.name : 'A venue') + '</h2>' +
        (lv ? '<p class="muted small">' + esc([lv.kind, hoursLine(lv), awayText(lv)].filter(Boolean).join(', ')) + '</p><button class="btn" data-act="venue" data-v="' + esc(lv.id) + '">' + (DEALS_ON ? 'See venue and deals' : 'See venue') + '</button>' : '') + '</div>';
    } else {
      var tallyInfo = leaderOf(mine), total = mine.votes.length;
      var myVote = (mine.votes.filter(function (v) { return v.user_id === me.id; })[0] || {}).venue_id;
      h += '<div class="row between"><h2>Where to?</h2><span class="muted small">' + total + ' vote' + (total === 1 ? '' : 's') + ' in</span></div><div class="stack">';
      var picks = votePicks(tallyInfo);
      if (!picks.length) h += '<p class="muted small">No venues within ' + ui.radiusKm + ' km yet. Find one on the map and vote for it there.</p>';
      picks.forEach(function (ven) {
        var n = tallyInfo.by[ven.id] ? tallyInfo.by[ven.id].n : 0, isMine = myVote === ven.id, isLead = tallyInfo.best === ven.id;
        var deal = DEALS_ON ? D.deals.filter(function (d) { return d.venue_id === ven.id && d.running; })[0] : null;
        h += '<div class="card' + (isLead ? ' lead' : '') + '"><div class="row between"><div class="grow"><div style="font-weight:700;font-size:17px">' + esc(ven.name) + '</div>' +
          '<div class="muted small">' + esc([ven.kind, hoursLine(ven), pins && pins[ven.id] ? fmtKm(km(geo.centre, pins[ven.id])) + ' away' : ''].filter(Boolean).join(', ')) + '</div></div>' +
          '<button class="btn small-btn' + (isMine ? '' : ' ghost') + '" data-act="vote" data-v="' + esc(ven.id) + '" aria-pressed="' + isMine + '">' + (isMine ? 'Your vote' : 'Vote') + '</button></div>' +
          (deal ? '<div class="deal-title small">' + esc(deal.title) + '</div>' : '') +
          '<div class="row"><div class="bar"><i style="width:' + (total ? Math.round(n / total * 100) : 0) + '%"></i></div><div class="small" style="font-weight:700">' + n + ' vote' + (n === 1 ? '' : 's') + '</div></div></div>';
      });
      h += '</div><button class="btn ghost" data-act="tab" data-v="map">Find more on the map</button>';
      if (mine.mine) {
        h += tallyInfo.best && venueById(tallyInfo.best)
          ? '<button class="btn" data-act="lock" id="lock">Lock in ' + esc(venueById(tallyInfo.best).name) + '</button>'
          : '<button class="btn" disabled id="lock">Lock in once someone votes</button>';
      } else {
        h += '<p class="muted small">' + esc(first(mine.creator_name)) + ' started this catch-up and locks in the venue.</p>';
      }
    }
    h += crawlHtml(mine);
    h += chatHtml(mine);
    if (later) {
      h += mine.mine
        ? '<button class="btn" data-act="start-planned">' + (me.colour === 'on' ? 'Start it now' : 'Go green and start it now') + '</button><button class="btn ghost" data-act="end-sesh">Cancel the catch-up</button>'
        : '<button class="btn ghost" data-act="leave-sesh">Can\'t make it</button>';
      return h;
    }
    h += mine.mine
      ? '<button class="btn ghost" data-act="end-sesh">End the catch-up</button>'
      : '<button class="btn ghost" data-act="leave-sesh">Leave the catch-up</button>';
    return h + plannedHtml(mine.id);
  }

  /* ---------- Sesh Map ----------
     A crawl planned for tonight's sesh: venues as numbered stops, in order, on a small map. Only people in the
     sesh see it, and it is deleted with the sesh. Stops are venues only: nobody's location is used or shown. */
  var crawl = { sesh: null, stops: [], key: '', off: false };   // off: the database doesn't have the Sesh Map yet
  var CRAWL_MAX = 12;
  var CR = { el: null, map: null, layers: null, key: '' };
  function loadCrawl() {
    var s = mySesh();
    if (!s || crawl.off) {
      var had = crawl.key !== '';
      crawl.sesh = null; crawl.stops = []; crawl.key = '';
      return Promise.resolve(had);
    }
    return rpc('sesh_crawl', { p_sesh: s.id }).then(function (list) {
      list = Array.isArray(list) ? list : [];
      var key = s.id + JSON.stringify(list), changed = key !== crawl.key;
      crawl.sesh = s.id; crawl.stops = list; crawl.key = key;
      return changed;
    }, function (e) {
      if (e.missing) { crawl.off = true; return true; }
      return false;
    });
  }
  function crawlStops() { var s = mySesh(); return s && crawl.sesh === s.id ? crawl.stops : []; }
  function crawlStopOf(venueId) { return crawlStops().filter(function (c) { return c.venue_id === venueId; })[0] || null; }
  function crawlRun(fn, venueId, extra, okMsg) {
    var s = mySesh(); if (!s) return;
    var args = { p_sesh: s.id, p_venue: venueId };
    Object.keys(extra).forEach(function (k) { args[k] = extra[k]; });
    act(fn, args, okMsg).then(function (list) {
      if (!Array.isArray(list) || !mySesh() || mySesh().id !== s.id) return;
      crawl.sesh = s.id; crawl.stops = list; crawl.key = s.id + JSON.stringify(list);
      render();
    });
  }
  // "Add to the Catch-up map" on a venue, or which stop it already is.
  function crawlButton(venueId, small) {
    if (crawl.off) return '';
    var c = crawlStopOf(venueId), cls = 'btn' + (small ? ' small-btn' : '') + ' ghost';
    if (c) return '<button class="' + cls + '" data-act="tab" data-v="sesh">Stop ' + c.position + ' on the Catch-up map</button>';
    if (crawlStops().length >= CRAWL_MAX) return '';
    return '<button class="' + cls + '" data-act="crawl-add" data-v="' + esc(venueId) + '">Add to the Catch-up map</button>';
  }
  function stopIcon(n, done) {
    return L.divIcon({ className: '', iconSize: [34, 34], iconAnchor: [17, 17],
      html: '<span class="stop-num' + (done ? ' done' : '') + '">' + (done ? svg('tick', 16) : n) + '</span>' });
  }
  function crawlHtml(mine) {
    if (crawl.off) return '';
    var stops = crawlStops(), boss = mine.mine;
    var h = '<div class="stack" style="gap:12px" id="crawl"><div class="row between"><h2>Catch-up map</h2><span class="muted small">' +
      (stops.length ? stops.length + ' stop' + (stops.length === 1 ? '' : 's') : 'Plan a crawl') + '</span></div>';
    if (!stops.length) {
      return h + '<p class="muted small">Doing a pub crawl? Add the places you want to hit from the map. Everyone in the catch-up sees the stops here, in order.</p>' +
        '<button class="btn ghost" data-act="tab" data-v="map">Add stops from the map</button></div>';
    }
    if (window.L && pins) h += '<div class="bleed"><div id="crawl-slot" class="map crawl"></div></div>';
    var started = stops.some(function (c) { return c.done; }), next = (stops.filter(function (c) { return !c.done; })[0] || {}).venue_id;
    var prev = null, total = 0;
    h += '<div class="stack">' + stops.map(function (c, i) {
      var ven = venueById(c.venue_id), at = pins && pins[c.venue_id], step = '';
      if (at && prev) { var d = km(prev.at, at); total += d; step = fmtKm(d) + ' from stop ' + prev.n; }
      if (at) prev = { at: at, n: c.position };
      var isNext = started && c.venue_id === next, id = esc(c.venue_id), name = ven ? ven.name : 'A venue';
      var tools = '';
      if (boss) {
        tools += '<button class="back" data-act="crawl-up" data-v="' + id + '" aria-label="Move ' + esc(name) + ' earlier"' + (i === 0 ? ' disabled' : '') + '>' + svg('up', 18) + '</button>' +
          '<button class="back" data-act="crawl-down" data-v="' + id + '" aria-label="Move ' + esc(name) + ' later"' + (i === stops.length - 1 ? ' disabled' : '') + '>' + svg('down', 18) + '</button>' +
          '<button class="back" data-act="crawl-done" data-v="' + id + '" aria-label="' + (c.done ? 'Not done yet: ' : 'Done with ') + esc(name) + '" aria-pressed="' + !!c.done + '">' + svg('tick', 18) + '</button>';
      }
      if (boss || c.mine) tools += '<button class="back" data-act="crawl-remove" data-v="' + id + '" aria-label="Remove ' + esc(name) + '">' + svg('close', 16) + '</button>';
      return '<div class="card crawl-stop' + (c.done ? ' done' : '') + (isNext ? ' lead' : '') + '"><div class="row">' +
        '<span class="stop-num' + (c.done ? ' done' : '') + '" aria-hidden="true">' + (c.done ? svg('tick', 16) : c.position) + '</span>' +
        '<button class="grow stop-name" data-act="venue" data-v="' + id + '">' + (isNext ? '<span class="eyebrow" style="color:var(--on)">Next stop</span>' : '') +
        '<span class="stop-title">' + esc(name) + '</span><span class="muted small">' + esc([ven && ven.kind, ven ? hoursLine(ven) : '', step].filter(Boolean).join(', ')) + '</span></button></div>' +
        (tools ? '<div class="row crawl-tools">' + tools + '</div>' : '') + '</div>';
    }).join('') + '</div>';
    if (total) h += '<p class="muted small">About ' + fmtKm(total) + ' from the first stop to the last, as the crow flies.</p>';
    if (stops.length < CRAWL_MAX) h += '<button class="btn ghost" data-act="tab" data-v="map">Add more stops from the map</button>';
    if (!boss) h += '<p class="muted small">' + esc(first(mine.creator_name)) + ' started this catch-up, so they set the order and tick off stops.</p>';
    return h + '</div>';
  }
  function mountCrawl() {
    var slot = document.getElementById('crawl-slot');
    if (!slot || !window.L) return;
    var spots = crawlStops().map(function (c) { return { c: c, at: pins && pins[c.venue_id], ven: venueById(c.venue_id) }; }).filter(function (x) { return x.at; });
    if (!spots.length) { slot.hidden = true; return; }
    if (!CR.map) {
      CR.el = document.createElement('div');
      CR.map = L.map(CR.el, { center: spots[0].at, zoom: 15, scrollWheelZoom: false, dragging: !L.Browser.mobile, attributionControl: true });
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(CR.map);
      CR.map.attributionControl.setPrefix(false);
      CR.layers = L.layerGroup().addTo(CR.map);
    }
    CR.el.className = slot.className;
    CR.el.setAttribute('aria-label', 'Catch-up map: ' + spots.map(function (x) { return x.c.position + '. ' + (x.ven ? x.ven.name : 'A venue'); }).join(', '));
    slot.parentNode.replaceChild(CR.el, slot);
    CR.map.invalidateSize();
    var key = JSON.stringify(spots.map(function (x) { return [x.c.venue_id, x.c.position, x.c.done]; }));
    if (CR.key === key) return;   // same stops: leave the map where the person moved it
    CR.key = key;
    CR.layers.clearLayers();
    // Straight dotted lines between stops, in order: the order of the crawl, not a walking route.
    L.polyline(spots.map(function (x) { return x.at; }), { className: 'crawl-line', weight: 5, opacity: 0.9, dashArray: '0.1 11', lineCap: 'round', interactive: false }).addTo(CR.layers);
    spots.forEach(function (x) {
      var mk = L.marker(x.at, { icon: stopIcon(x.c.position, x.c.done), title: x.ven ? x.ven.name : '', alt: x.ven ? x.ven.name : '', zIndexOffset: x.c.done ? 0 : 500 - x.c.position }).addTo(CR.layers);
      if (spots.length <= 6 && x.ven) mk.bindTooltip(esc(x.ven.name), { permanent: true, direction: 'right', offset: [16, 0], className: 'tag' });
      mk.on('click', function () { ACT.venue(x.c.venue_id); });
    });
    if (spots.length === 1) CR.map.setView(spots[0].at, 16, { animate: false });
    else CR.map.fitBounds(L.latLngBounds(spots.map(function (x) { return x.at; })), { animate: false, paddingTopLeft: [40, 40], paddingBottomRight: [spots.length <= 6 ? 130 : 40, 40], maxZoom: 17 });
  }

  function dealLabel(d) {
    if (d.running) return 'Until ' + fmtClock(d.end_time);
    var h = perthHour(), start = Number(d.start_time.split(':')[0]) + Number(d.start_time.split(':')[1]) / 60;
    return h < start ? 'Starts ' + fmtClock(d.start_time) : 'Ended ' + fmtClock(d.end_time);
  }
  function redeemBtn(d) {
    return '<button class="btn small-btn" style="--c:var(--zest);--cf:var(--ink)" data-act="redeem" data-v="' + esc(d.id) + '"' + (d.running && !d.used ? '' : ' disabled') + '>' + (d.used ? 'Used tonight' : d.running ? (d.code ? 'Show code' : 'Use deal') : 'Not on now') + '</button>';
  }
  function dealBanner(d) {
    return '<div class="deal-banner' + (d.running ? '' : ' off') + '"><div class="row between"><span class="sub">' + esc(d.type) + '</span><span class="small muted">' + dealLabel(d) + '</span></div>' +
      '<div class="big">' + esc(d.title) + '</div>' +
      (d.is_alcohol ? '<div class="small muted">18+. Bring photo ID. Please drink responsibly.</div>' : '') +
      '<div class="row">' + redeemBtn(d) + '</div></div>';
  }
  // What's on: gigs, quiz nights and live music that venues list as events. Never drink promotions.
  function events() {
    var list = D.deals.filter(function (d) { return d.type === 'Events' && !d.is_alcohol; }).map(function (d) {
      var at = pins && pins[d.venue_id];
      return { d: d, ven: venueById(d.venue_id), km: at ? km(geo.centre, at) : null };
    }).sort(function (x, y) { return (y.d.running - x.d.running) || ((x.km == null ? 1e9 : x.km) - (y.km == null ? 1e9 : y.km)); });
    if (!standaloneAsked) { standaloneAsked = true; loadStandalone().then(function () { render(); }); }
    var h = '<div class="stack" style="gap:6px"><h1>Events</h1><p class="muted small">What\'s on at venues, festivals and concerts.</p></div>';
    var extra = (STANDALONE || []).map(function (s) {
      return '<div class="deal-banner"><div class="row between"><span class="sub">' + esc(s.kind) + '</span><span class="small muted">' + esc(s.place) + '</span></div>' +
        '<div class="big">' + esc(s.title) + '</div><div class="small muted">' + esc(s.time_to_confirm ? dayLine(s.starts_at) + ', time to confirm' : whenLine(s.starts_at)) + '</div>' +
        (s.source_url ? '<div class="row"><a class="btn small-btn ghost" href="' + esc(s.source_url) + '" target="_blank" rel="noopener">More info</a></div>' : '') + '</div>';
    }).join('');
    if (!list.length && !extra) return h + (STANDALONE == null ? '<p class="muted small">Loading events...</p>' : '<div class="card"><h2>Nothing listed yet</h2><p class="muted small">Gigs, festivals and live music show up here when they are added.</p></div>');
    return h + '<div class="stack" style="gap:14px">' + list.map(function (e) {
      var d = e.d, ven = e.ven;
      return '<div class="deal-banner' + (d.running ? '' : ' off') + '"><div class="row between"><span class="sub">' + esc(ven ? ven.name : 'A venue') + '</span><span class="small muted">' + dealLabel(d) + '</span></div>' +
        '<div class="big">' + esc(d.title) + '</div>' +
        (e.km != null ? '<div class="small muted">' + esc(fmtKm(e.km) + (geo.mine ? ' away' : ' from ' + fromName())) + '</div>' : '') +
        '<div class="row">' + (ven ? '<button class="btn small-btn ghost" data-act="venue" data-v="' + esc(ven.id) + '">See venue</button>' : '') + (DEALS_ON ? redeemBtn(d) : '') + '</div></div>';
    }).join('') + extra + '</div>';
  }

  function venue(id) {
    var ven = venueById(id);
    if (!ven) return topBar(true) + '<p class="muted">That venue is no longer listed.</p>';
    var away = awayText(ven), fact = function (icon, text) { return '<div class="row">' + svg(icon, 20) + '<span class="grow">' + text + '</span></div>'; };
    var h = topBar(true) + '<div class="bleed">' + miniSlot('hero', id) + '</div>' +
      '<div class="stack" style="gap:12px">' + (ven.is_example ? '<div class="eyebrow">Example venue</div>' : '') + '<h1 class="venue-name">' + esc(ven.name) + '</h1><div class="facts">' +
      (ven.kind ? fact('place', esc(ven.kind)) : '') +
      fact('clock', esc(hoursLine(ven))) +
      (away ? fact('arrow', esc(away)) : '') +
      fact('star', ven.ratings ? '<strong>' + Number(ven.average).toFixed(1) + '</strong> from ' + ven.ratings + ' rating' + (ven.ratings === 1 ? '' : 's') : 'No ratings yet') +
      '</div></div>';
    h += hoursBlock(ven);
    var here = D.deals.filter(function (d) { return d.venue_id === id; });
    if (DEALS_ON) h += '<div class="stack" style="gap:12px"><h2>Deals here</h2>' + (here.length ? here.map(dealBanner).join('') : '<p class="muted small">No deals here right now.</p>') + '</div>';
    if (role() === 'venue') return h;
    h += '<div class="stack" style="gap:12px;padding-top:18px;border-top:1px solid var(--line)"><h2>Rate this venue</h2>' +
      '<div class="stars" role="group" aria-label="Star rating">' + [1, 2, 3, 4, 5].map(function (n) {
        return '<button class="star" data-act="star" data-v="' + n + '" aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '" aria-pressed="' + (ven.my_stars >= n) + '"><svg width="30" height="30" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">' + ICON.star + '</svg></button>';
      }).join('') + '</div>' +
      '<div class="chips">' + TAGS.map(function (t) {
        return '<button class="chip" data-act="tag" data-v="' + t + '" aria-pressed="' + (ven.my_tags.indexOf(t) >= 0) + '">' + t + '</button>';
      }).join('') + '</div></div>';
    var mine = mySesh();
    if (mine && !mine.locked_venue) h += '<button class="btn" data-act="suggest" data-v="' + esc(id) + '">Vote for this in ' + (isPlanned(mine) ? 'your planned catch-up' : 'tonight\'s catch-up') + '</button>';
    if (mine) h += crawlButton(id, false);
    return h;
  }
  // The week's hours on a venue page, and for staff at that venue, a box to change them.
  function hoursBlock(ven) {
    var rows = window.SeshHours ? window.SeshHours.table(hoursOf(ven)) : null, today = perthNow().dow;
    var h = '<div class="stack" style="gap:8px"><h2>Opening hours</h2>';
    h += rows ? '<div class="hours">' + rows.map(function (r, i) { return '<div class="row between' + (i === today ? ' today' : '') + '"><span>' + r.day + '</span><span>' + esc(r.text) + '</span></div>'; }).join('') + '</div>'
      : '<p class="muted small">' + (ven.hours ? 'Listed as: ' + esc(ven.hours) : 'Hours unknown. Check with the venue before you go.') + '</p>';
    if ((D.staff_venues || []).indexOf(ven.id) >= 0) {
      h += '<form id="hours-form" class="stack" novalidate><div class="field"><label for="hours-input">You work here. Change the hours</label>' +
        '<input id="hours-input" type="text" autocomplete="off" maxlength="255" value="' + esc(ven.hours || '') + '" placeholder="Mo-Th 16:00-24:00; Fr,Sa 16:00-02:00; Su off"></div>' +
        '<p class="muted small">Days are Mo Tu We Th Fr Sa Su. Use 24-hour times; past midnight is fine (16:00-02:00). Leave it empty if unsure.</p>' +
        (ui.hoursError ? '<p class="error">' + esc(ui.hoursError) + '</p>' : '') +
        '<button class="btn small-btn" type="submit">Save hours</button></form>';
    }
    return h + '</div>';
  }
  // Shown above every tab: the name on the left, and your profile (the You page) at the top right.
  function topBar(back) {
    var me = D.me;
    if (role() === 'admin' && (!window.ReactNativeWebView || window.SESHHON_ADMIN) && !back) return '';   // staff: the logo, profile and Log out are in the left menu
    return '<div class="top"><div class="row" style="gap:6px">' + (back ? backBtn() : '') + logo(me.colour, true) + '</div><div class="row" style="gap:10px">' +
      (ui.offline ? '<span class="pill" style="border-color:var(--off);color:var(--off)">Offline</span>' : '') +
      (venueMode() && !window.ReactNativeWebView ? lookDots() : '') +
      (window.ReactNativeWebView || role() === 'user' ? '' : '<button class="btn small-btn ghost" data-act="logout" id="top-logout">Log out</button>') +
      '<button class="avatar profile-btn" style="--c:' + COLORS[me.colour] + '" data-act="tab" data-v="you" aria-label="You"' + (ui.tab === 'you' ? ' aria-current="page"' : '') + '>' + face(me.id, me.name) + '</button></div></div>';
  }
  function backBtn() { return '<button class="back" data-act="close" aria-label="Back">' + svg('back', 20) + '</button>'; }

  function redeem(id) {
    var d = dealById(id);
    if (!d) return topBar(true) + '<p class="muted">That deal is no longer listed.</p>';
    var ven = venueById(d.venue_id) || { name: 'the venue', id: null };
    var h = topBar(true) + '<div class="eyebrow">' + esc(ven.name) + '</div>';
    if (d.used) {
      return h + '<h1>Deal used</h1><p class="deal-title">' + esc(d.title) + '</p><p class="muted">Each person can use a deal once per night. It will be available again tomorrow.</p>' +
        (ven.id ? '<button class="btn" data-act="venue" data-v="' + esc(ven.id) + '">Rate ' + esc(ven.name) + '</button>' : '');
    }
    h += '<div class="stack" style="gap:8px"><h1>Show this to staff</h1><p class="deal-title">' + esc(d.title) + '</p>' + (d.is_alcohol ? '<p class="muted small">18+. Staff will check your photo ID. Please drink responsibly.</p>' : '') + '</div>';
    if (d.code) {
      var until = new Date(d.code_expires_at).getTime();
      h += '<div class="code-box"><div class="code" id="code">' + esc(d.code) + '</div><div class="note">Staff enter this code on their phone to confirm it</div></div>' +
        '<div class="tiles"><div class="card" style="gap:2px"><div class="muted small">Code runs out in</div><div class="tile-num" data-until="' + until + '" data-kind="code">' + fmtLeft(until - now()) + '</div></div>' +
        '<div class="card" style="gap:2px"><div class="muted small">Limit</div><div class="tile-num">1 per night</div></div></div>' +
        '<p class="muted small">This screen changes by itself once staff confirm the code.</p>';
    } else if (d.running) {
      h += '<div class="card"><h2>This code ran out</h2><p class="muted small">Codes last 15 minutes so they can\'t be passed around.</p></div><button class="btn" style="--c:var(--zest);--cf:var(--ink)" data-act="redeem" data-v="' + esc(id) + '">Get a new code</button>';
    } else {
      h += '<div class="card"><h2>This deal has finished for today</h2></div>';
    }
    return h;
  }

  function you() {
    var me = D.me;
    if (role() === 'venue') return venueYou();
    var h = '<div class="row">' + '<div class="avatar" style="width:56px;height:56px;font-size:18px;--c:' + COLORS[me.colour] + '">' + face(me.id, me.name) + '</div><div class="grow"><h1 style="font-size:28px">' + esc(me.name) + '</h1><p class="muted small">Status: ' + LABELS[me.colour] + '</p></div></div>';

    h += '<p class="pill set-label">Settings</p>';
    h += sec('photo', '<div class="card"><h2>Your photo</h2><div class="row"><div class="face-pic me" style="--c:' + COLORS[me.colour] + ';--h:' + hue(me.name) + '">' + face(me.id, me.name) + '</div>' +
      '<p class="muted small grow">Only your friends see it on your circle, never strangers or anyone you block. Use a photo of you.</p></div>' +
      '<input type="file" id="photo-file" accept="image/*" hidden>' +
      '<div class="row"><button class="btn small-btn" data-act="pick-photo"' + (ui.photoBusy ? ' disabled' : '') + '>' + (ui.photoBusy ? 'Saving...' : photos[me.id] ? 'Change photo' : 'Add a photo') + '</button>' +
      (photos[me.id] && !ui.photoBusy ? '<button class="btn small-btn ghost" data-act="remove-photo">Remove</button>' : '') + '</div></div>', ui.photoBusy, photos[me.id] ? 'Added' : 'None yet');

    h += sec('add', '<div class="card"><h2>Add a friend</h2>' + addFriendForm() +
      '<p class="muted small">Not on Cruzy yet? Send them your invite link. When they join with it you\'re friends straight away. It works for 7 days.</p>' +
      '<button class="btn ghost" data-act="share">Send your invite link</button>' + linkBox() + '</div>', !D.friends.length);

    if (DEALS_ON && D.staff_venues.length) {
      h += '<div class="card" style="border-color:var(--thinking)"><h2>Staff: confirm a deal code</h2><p class="muted small">Type the code from the customer\'s phone. Each code works once.</p>' +
        '<form id="staff" class="stack" novalidate><div class="field"><label for="staff-code">Deal code</label><input id="staff-code" type="text" autocomplete="off" autocapitalize="characters" placeholder="SESH-0000" maxlength="12"></div>' +
        (ui.staffError ? '<p class="error" id="staff-error">' + esc(ui.staffError) + '</p>' : '') +
        '<button class="btn" style="--c:var(--zest);--cf:var(--ink)" type="submit">Confirm code</button></form></div>';
    }

    if (D.friends.length || D.requests_out.length) {
      h += sec('friends', '<div class="card"><h2>Your friends</h2>' +
        D.friends.map(function (f) {
          var asking = ui.confirm === 'unfriend:' + f.friendship, blocking = ui.confirm === 'block:' + f.id;
          var canHide = Array.isArray(ui.hides), hidden = canHide && ui.hides.indexOf(f.id) >= 0;
          return '<div class="row between"><div class="grow">' + esc(f.name) +
            (blocking ? '<div class="muted small">They won\'t see you or be able to add you again.</div>'
              : hidden ? '<div class="muted small">Your status is hidden. They always see you as Red.</div>' : '') +
            (canHide && !asking && !blocking ? '<div><button class="linkbtn small" data-act="' + (hidden ? 'show-status' : 'hide-status') + '" data-v="' + esc(f.id) + '">' + (hidden ? 'Show my status again' : 'Hide my status') + '</button></div>' : '') + '</div>' +
            (asking
              ? '<button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="unfriend" data-v="' + esc(f.friendship) + '">Remove</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button>'
              : blocking
              ? '<button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="block-user" data-v="' + esc(f.id) + '">Block</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button>'
              : '<button class="btn small-btn ghost" data-act="ask" data-v="unfriend:' + esc(f.friendship) + '">Remove</button><button class="btn small-btn ghost" data-act="ask" data-v="block:' + esc(f.id) + '">Block</button>') + '</div>';
        }).join('') +
        D.requests_out.map(function (r) {
          return '<div class="row between"><div class="grow">' + esc(r.name) + '<div class="muted small">Waiting for them to accept</div></div>' +
            '<button class="btn small-btn ghost" data-act="unfriend" data-v="' + esc(r.friendship) + '">Cancel</button></div>';
        }).join('') + '</div>', /^(unfriend|block):/.test(ui.confirm || ''), String(D.friends.length));
    }

    h += sec('safety', safetyCard(), false, ui.safety && ui.safety.women_only ? 'Women only on' : '');
    h += sec('venue', claimCard(), !!(ui.claimOpen || ui.claimError), ui.role && ui.role.claim && ui.role.claim.status === 'pending' ? 'Waiting for Cruzy' : '');

    if (D.blocked && D.blocked.length) {
      h += sec('blocked', '<div class="card"><h2>Blocked people</h2>' + D.blocked.map(function (b) {
        return '<div class="row between"><div class="grow">' + esc(b.name) + '</div><button class="btn small-btn ghost" data-act="unblock" data-v="' + esc(b.id) + '">Unblock</button></div>';
      }).join('') + '</div>', false, String(D.blocked.length));
    }


    return h + accountCards(me);
  }

  // The account section at the bottom of the You page, for every kind of account.
  function accountCards(me) {
    var h = '';

    if (ui.account !== 'off' && ui.account !== undefined) {
      var a = ui.account;
      if (ui.emailStep) h += '<div class="card" style="border-color:var(--on)">' + emailCard() + '</div>';
      else if (a && !ui.editAccount) {
        h += sec('login', '<div class="card"><h2>Username and password</h2><p class="muted small">You\'re logged in as <strong>' + esc(a.username) + '</strong>. Use it to log in on another phone.</p>' +
          (a.email && !ui.changeEmail ? '<p class="muted small">New logins also need a code sent to <strong>' + esc(a.email) + '</strong>.</p>'
            : emailsOn() ? '<form id="add-email" class="stack" style="gap:12px" novalidate><p class="muted small">' +
              (a.email ? 'We\'ll send a code to the new email. Until you type it, codes keep going to <strong>' + esc(a.email) + '</strong>.'
                : 'Add an email so every new login needs a code from it as well as your password.') + '</p>' +
              emailField(a.email ? 'New email' : 'Email for login codes') +
              '<p id="save-error" class="error" hidden></p><div class="row"><button class="btn small-btn" type="submit" id="save-btn">Send me a code</button>' +
              (a.email ? '<button class="btn small-btn ghost" type="button" data-act="change-email">Cancel</button>' : '') + '</div></form>' : '') +
          '<div class="row">' + (a.email && !ui.changeEmail && emailsOn() ? '<button class="btn small-btn ghost" data-act="change-email">Change email</button>' : '') +
          '<button class="btn small-btn ghost" data-act="edit-account">Change password</button><button class="btn small-btn ghost" data-act="logout">Log out</button></div></div>', false, a.username);
        h += appCard(a);
      } else {
        h += '<div class="card"><h2>' + (a ? 'Change password' : 'Keep your account') + '</h2>' +
          (a ? '' : '<p class="muted small">Right now your account only lives in this browser. Add a username and password so you can log in on a new phone.' + (emailsOn() ? ' Each new login will also need a code we email you.' : '') + '</p>') +
          saveForm(a ? a.username : '', !a && emailsOn()) + (a ? '<button class="btn ghost" data-act="edit-account">Cancel</button>' : '') + '</div>';
      }
    }

    h += sec('account', '<div class="card"><h2>Your account</h2><p class="muted small">' + (ui.account && ui.account !== 'off' ? 'You can log in on any phone with your username and password.' : 'Your account lives in this browser on this phone.') + ' If Cruzy staff ask for your account ID, it\'s this:</p>' +
      '<div class="linkbox" id="my-id">' + esc(me.id) + '</div>' +
      (ui.confirm === 'delete'
        ? '<p class="error">You\'ll be hidden and logged out now, and your name, friends, votes and ratings are deleted for good after 24 hours. Log in before then to keep your account.</p><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="delete-account">Delete my account</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep my account</button></div>'
        : ui.confirm === 'deactivate'
        ? '<p class="muted small">You\'ll be hidden from everyone and logged out. Nothing is deleted. Log in with your username and password any time to come back.</p><div class="row"><button class="btn small-btn" style="--c:var(--thinking);--cf:var(--ink)" data-act="deactivate-account">Deactivate</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div>'
        : '<div class="row">' + (ui.account && ui.account !== 'off' ? '<button class="btn small-btn ghost" data-act="ask" data-v="deactivate">Deactivate</button>' : '') + '<button class="btn small-btn ghost" data-act="ask" data-v="delete">Delete my account</button></div>') + '</div>', ui.confirm === 'delete' || ui.confirm === 'deactivate');

    if (role() !== 'venue') h += sec('tour', '<div class="card"><h2>How Cruzy works</h2><p class="muted small">A quick look at status, friends, catch-ups and the map.</p><button class="btn small-btn ghost" data-act="tour">Show the tour</button></div>');
    h += sec('install', '<div class="card"><h2>Put Cruzy on your home screen</h2><p class="muted small">On iPhone, tap the Share button in Safari, then Add to Home Screen. On Android, open the browser menu and tap Add to Home screen.</p></div>');
    h += sec('about', '<div class="card"><h2>About</h2><p class="small"><a href="privacy.html">Privacy Policy</a></p><p class="small"><a href="terms.html">Terms of use</a></p><p class="small"><a href="complaints.html">Safety, reports and complaints</a></p>' +
      (document.lastModified ? '<p class="muted small">App version from ' + esc(new Date(document.lastModified).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })) + '</p>' : '') + '</div>');
    return h;
  }
  function venueYou() {
    var me = D.me;
    return '<div class="stack" style="gap:6px"><div class="eyebrow">Venue account</div><h1 style="font-size:28px">' + esc(me.name) + '</h1></div>' + accountCards(me);
  }

  // Settings are drop-down sections: a card whose title you tap to open or close it. Each remembers whether it's open
  // while the screen redraws, and one with something waiting for you (a form step, a question) is always open.
  // Login codes from an authenticator app (0034), an optional extra to the emailed codes.
  function appCard(a) {
    var t = ui.totpSetup;
    if (a.app) return sec('app', '<div class="card"><h2>Authenticator app</h2><p class="muted small">On. New logins ask for the 6-digit code your authenticator app shows for Cruzy' +
      (a.email ? ', or you can get a code by email instead.' : '.') + '</p>' +
      (ui.confirm === 'app-off'
        ? '<p class="muted small">Turn it off? New logins will only need ' + (a.email ? 'your password and an email code.' : 'your password.') + '</p><div class="row"><button class="btn small-btn" data-act="app-off">Turn it off</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep it on</button></div>'
        : '<button class="btn small-btn ghost" data-act="ask" data-v="app-off">Turn off</button>') + '</div>', ui.confirm === 'app-off', 'On');
    if (!t) return sec('app', '<div class="card"><h2>Authenticator app</h2><p class="muted small">For extra safety, use an app like Google Authenticator or Microsoft Authenticator. New logins will ask for the code it shows as well as your password.</p>' +
      '<button class="btn small-btn ghost" data-act="app-start">Set up an authenticator app</button></div>', false, 'Off');
    var qr = '';
    try { var q = qrcode(0, 'M'); q.addData(t.uri); q.make(); qr = '<div class="qr" style="width:min(220px,100%);align-self:center;border-radius:12px;overflow:hidden;line-height:0">' + q.createSvgTag({ cellSize: 4, margin: 4, scalable: true }).replace('<svg ', '<svg style="display:block;width:100%;height:auto" aria-label="QR code for your authenticator app" ') + '</div>'; } catch (x) { qr = ''; }
    return sec('app', '<div class="card"><h2>Authenticator app</h2><form id="app-confirm" class="stack" style="gap:12px" novalidate>' +
      '<p class="muted small">1. In your authenticator app, add an account and scan this code. On this phone, tap Open in authenticator app.</p>' + qr +
      '<a class="btn small-btn ghost" style="text-decoration:none;align-self:flex-start;display:inline-flex;align-items:center;justify-content:center" href="' + esc(t.uri) + '">Open in authenticator app</a>' +
      '<p class="muted small">Or type this key into the app:</p><div class="linkbox" id="app-secret">' + esc(t.secret.replace(/(.{4})/g, '$1 ').trim()) + '</div>' +
      '<p class="muted small">2. Type the 6-digit code the app now shows for Cruzy.</p>' +
      '<div class="field"><label for="app-code">Code from the app</label><input id="app-code" data-keep type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" spellcheck="false"></div>' +
      '<p id="app-error" class="error" hidden></p><div class="row"><button class="btn small-btn" type="submit" id="app-btn">Turn on</button><button class="btn small-btn ghost" type="button" data-act="app-cancel">Cancel</button></div></form></div>', true);
  }
  function sec(key, card, force, hint) {
    var m = card && /^<div class="card"( style="[^"]*")?><h2>([\s\S]*?)<\/h2>([\s\S]*)<\/div>$/.exec(card);
    if (!m) return card || '';
    return '<details class="card set" data-set="' + key + '"' + (m[1] || '') + (force || ui.sets[key] ? ' open' : '') + '><summary><h2>' + m[2] + '</h2>' +
      (hint ? '<span class="muted small set-hint">' + esc(hint) + '</span>' : '') + '</summary><div class="set-body">' + m[3] + '</div></details>';
  }

  // Gender is optional and private. Women and non-binary people can turn on the women and non-binary only mode. Hidden if the database is older.
  function safetyCard() {
    var sf = ui.safety;
    if (!sf || sf === 'off') return '';
    var opts = [['woman', 'Woman'], ['man', 'Man'], ['nonbinary', 'Non-binary'], ['', 'Rather not say']];
    var h = '<div class="card"><h2>Safety</h2><p class="muted small">Your gender is private. It is never shown to anyone, and you don\'t have to say.</p><div class="row" style="flex-wrap:wrap">' +
      opts.map(function (o) {
        var on = (sf.gender || '') === o[0];
        return '<button class="btn small-btn' + (on ? '' : ' ghost') + '" data-act="gender" data-v="' + o[0] + '" aria-pressed="' + on + '">' + o[1] + '</button>';
      }).join('') + '</div>';
    if (sf.gender === 'woman' || sf.gender === 'nonbinary') {
      h += '<h2 style="margin-top:8px">Women and non-binary only</h2><p class="muted small">' + (sf.women_only
        ? 'On. Only women and non-binary people can see your status, add you, or join and chat in catch-ups you start. Anyone else just sees you as red. In someone else\'s catch-up, the people in it can still see you.'
        : 'When it\'s on, only women and non-binary people can see your status, add you, or join and chat in catch-ups you start.') + '</p>' +
        '<button class="btn small-btn' + (sf.women_only ? ' ghost' : '') + '" data-act="women-only" data-v="' + (sf.women_only ? 'off' : 'on') + '" aria-pressed="' + !!sf.women_only + '">' + (sf.women_only ? 'Turn off' : 'Turn on') + '</button>';
    }
    return h + '</div>';
  }

  /* ---------- account types: venue page and admin page ---------- */
  // ui.role comes from my_role(): { role: 'user' | 'venue' | 'admin', venues, claim }. An older database means everyone is a user.
  // Inside the phone app, a Cruzy staff account works like a normal user; Admin is only on the website.
  // On the website, people going out use the app at /app/ (the phone app's own screens, built for the web), so a normal
  // account goes there once it is signed in. Not inside the phone app, not for venues or Cruzy staff, and not while an
  // invite is still being sent or someone is signing up a venue.
  function toWebApp() {
    if (window.ReactNativeWebView || window.top !== window) return false;
    if (!/(^|\.)cruzy\.au$/.test(location.hostname)) return false;   // the live site only, so the browser tests keep this page
    if (!ui.role || ui.role === 'off' || role() !== 'user') return false;
    return !store(VENUE_SIGNUP_KEY) && !store(INVITE_KEY) && !ui.emailStep;
  }
  // Inside the phone app a staff account works like a normal user, except in the app's Admin portal (SESHHON_ADMIN),
  // which shows the Admin pages. The database (private.roles) still decides who is staff and refuses everyone else.
  function role() { var r = ui.role && ui.role.role || 'user'; return r === 'admin' && window.ReactNativeWebView && !window.SESHHON_ADMIN ? 'user' : r; }
  var VENUE_TABS = [['vhome', 'Venue'], ['vstats', 'Stats'], ['vevents', 'Events'], ['vdeals', 'Offers'], ['vbills', 'Invoices']];
  function loadVenueData() {
    var call = asVenue() ? rpc('admin_venue_overview', { p_venue: ui.asVenue }) : rpc('venue_overview');
    rpc('venue_in_review').then(function (d) { ui.vreview = d || []; render(); }, function () { ui.vreview = []; });
    return call.then(function (v) { ui.vdata = v || []; }, function (x) { ui.vdata = ui.vdata || []; toast(x.message); });
  }
  // An admin managing a venue sees the venue pages exactly as that venue would, with a bar to go back to Admin.
  function asVenue() { return role() === 'admin' && !!ui.asVenue; }
  function venueMode() { return role() === 'venue' || asVenue(); }
  function asVenueBar() {
    if (!asVenue() || !/^v/.test(ui.tab)) return '';
    var v = myVenue();
    return '<div class="card wide adminbar"><div class="row between"><div class="grow"><div class="eyebrow">Admin</div><strong>Managing ' + esc(v ? v.name : 'a venue') + '</strong><div class="muted small">Every change you make here is logged.</div></div>' +
      '<div class="row"><button class="btn small-btn ghost" data-act="ask" data-v="rm-venue">Remove listing</button><button class="btn small-btn ghost" data-act="leave-venue">Back to Admin</button></div></div>' +
      (ui.confirm === 'rm-venue' ? '<p class="error">This removes ' + esc(v ? v.name : 'the venue') + ' from Cruzy for good, with its deals and events. Use it for fake or offensive listings.</p><div class="field"><label for="rmv-reason">Why? (kept on record)</label><input id="rmv-reason" data-keep type="text" maxlength="200"></div>' +
        '<div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="rm-venue" data-v="' + esc(ui.asVenue) + '">Remove for good</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>' : '') + '</div>';
  }
  function loadAdminData() {
    return Promise.all([
      rpc('admin_overview').then(function (a) { ui.adata = a; }, function (x) { toast(x.message); }),
      rpc('admin_dashboard').then(function (d) { ui.adash = d; }, function () { ui.adash = null; }),
      rpc('admin_app_settings').then(function (d) { ui.asettings = d; }, function () { ui.asettings = null; }),
      rpc('admin_announcements').then(function (d) { ui.anns = d; }, function () { ui.anns = null; }),
      rpc('admin_events').then(function (d) { ui.aevents = d || []; }, function () { ui.aevents = null; }),
      rpc('admin_reports').then(function (d) { ui.areports = d || []; }, function () { ui.areports = null; }),
      rpc('admin_insights').then(function (d) { ui.ains = d; }, function () { ui.ains = null; }),
      rpc('admin_moderation_log').then(function (d) { ui.amodlog = d || []; ui.amodMore = (d || []).length === 100; }, function () { ui.amodlog = null; }),
      rpc('admin_review_queue').then(function (d) { ui.areview = d; }, function () { ui.areview = null; }),
      rpc('admin_holds').then(function (d) { ui.aholds = d || []; }, function () { ui.aholds = null; }),
      rpc('admin_growth_more').then(function (d) { ui.agrow = d; }, function () { ui.agrow = null; }),
      rpc('admin_limits').then(function (d) { ui.alimits = d; }, function () { ui.alimits = null; }),
      rpc('admin_security_alerts').then(function (d) { ui.asec = d; }, function () { ui.asec = null; }),
      rpc('admin_feedback').then(function (d) { ui.afeed = d || []; }, function () { ui.afeed = null; }),
      rpc('admin_invoices').then(function (d) { ui.ainvoices = d || []; }, function () { ui.ainvoices = null; }),
      rpc('admin_billing_settings').then(function (d) { ui.billing = d; }, function () { ui.billing = null; }),
      rpc('admin_removed_accounts').then(function (r) { ui.removed = r || []; }, function () { ui.removed = null; }),
      loadAccountList()
    ]);
  }
  function myVenue() {
    var list = ui.vdata || [];
    return list.filter(function (v) { return v.id === ui.vpick; })[0] || list[0] || null;
  }
  function venuePicker() {
    var list = ui.vdata || [];
    if (list.length < 2) return '';
    return '<div class="chips">' + list.map(function (v) {
      var on = myVenue() && myVenue().id === v.id;
      return '<button class="chip" data-act="vpick" data-v="' + esc(v.id) + '" aria-pressed="' + on + '">' + esc(v.name) + '</button>';
    }).join('') + '</div>';
  }
  function venueHome() {
    if (!ui.vdata) return '<p class="muted">Loading your venue...</p>';
    var v = myVenue();
    if (!v) return '<div class="card"><h2>No venue yet</h2><p class="muted small">Cruzy hasn\'t linked a venue to this account. Contact the Cruzy team.</p></div>';
    var events = v.deals.filter(function (d) { return d.type === 'Events'; }), deals = v.deals.filter(function (d) { return d.type !== 'Events'; });
    var live = function (l) { return l.filter(function (d) { return d.active; }).length; };
    return '<div class="stack" style="gap:6px"><div class="eyebrow">Venue account</div><h1>' + esc(v.name) + '</h1><p class="muted small">' + esc(v.kind || '') +
      ' <span class="verified-tag">&#10003; Verified on Cruzy</span></p></div>' + venuePicker() + liveTiles(v) +
      '<div class="tiles"><div class="card" style="gap:2px"><div class="muted small">Events coming up</div><div class="tile-num">' + (ui.vevs && Array.isArray(ui.vevs[v.id]) ? ui.vevs[v.id].length : (loadVenueEvents(v).then(render), 0)) + '</div></div>' +
      '<div class="card" style="gap:2px"><div class="muted small">Offers listed</div><div class="tile-num">' + live(deals) + '</div></div></div>' +
      '<div class="card"><h2>Opening hours</h2><p class="muted small">' + (v.hours ? esc(v.hours) : 'Not set yet.') + '</p>' +
      '<button class="btn small-btn" data-act="venue" data-v="' + esc(v.id) + '">See your public page and change hours</button></div>' +
      listingCards(v) + boostCard(v) + teamCard(v) + weeklyCard(v) + (asVenue() ? '' : venueFeedbackCard()) +
      (asVenue() ? venueDetailsCard(v) : '') +
      (asVenue() ? '' : '<div class="card"><h2>About venue accounts</h2><p class="muted small">This account is just for your venue. It can\'t go green, add friends or join catch-ups, and customers never see who runs it. Use a personal account for going out.</p></div>');
  }
  // ---- Venue extras (0086): live counts, featured boosts, team logins, weekly email, feedback ----
  function loadVenueExtras(v) {
    ui.vx = ui.vx || {};
    var x = ui.vx[v.id] = ui.vx[v.id] || {};
    var keep = function (k) { return function (r) { x[k] = r; }; }, none = function () {};
    return Promise.all([rpc('venue_live', { p_venue: v.id }).then(keep('live'), none), rpc('venue_team', { p_venue: v.id }).then(keep('team'), none),
      rpc('venue_boosts', { p_venue: v.id }).then(keep('boosts'), none)]).then(function () { x.ready = true; });
  }
  function vx(v) { var x = ui.vx && ui.vx[v.id]; if (!x) { loadVenueExtras(v).then(render); return {}; } return x; }
  function liveTiles(v) {
    var l = vx(v).live; if (!l) return '';
    var tile = function (label, n, note) { return '<div class="card" style="gap:2px"><div class="muted small">' + label + '</div><div class="tile-num">' + Number(n || 0) + '</div>' + (note ? '<div class="muted small">' + note + '</div>' : '') + '</div>'; };
    var diff = Number(l.views_week || 0) - Number(l.views_last_week || 0);
    return '<div class="tiles">' + tile('Heading here now', l.heading, 'In live catch-ups that picked you') + tile('Planned for later', l.later, 'In planned catch-ups that picked you') +
      tile('Thinking about you', l.voting, 'Catch-ups voting on you tonight') + tile('Listing views this week', l.views_week, (diff >= 0 ? '+' : '') + diff + ' on last week, ' + Number(l.views_today || 0) + ' today') + '</div>' +
      '<p class="muted small">Counts only. Cruzy never shows you who, and never keeps anyone\'s location.</p>';
  }
  var BOOST_WORDS = { requested: 'Waiting for Cruzy', approved: 'Approved', declined: 'Turned down', cancelled: 'Cancelled' };
  function boostCard(v) {
    var b = vx(v).boosts; if (!b) return '';
    var pr = b.prices || {}, evs = (ui.vevs && Array.isArray(ui.vevs[v.id]) ? ui.vevs[v.id] : []).filter(function (e) { return !e.in_review; });
    var what = ui.boostWhat || '', days = ui.boostDays || 7, today = localInput(new Date().toISOString(), 'date');
    var h = '<div class="card" id="boost-card"><h2>Get featured</h2><p class="muted small">Featured events go to the top of everyone\'s Events tab, and a featured venue shows first on the map list, each with a clear "Featured" label. ' +
      money(pr.three_day) + ' for 3 days or ' + money(pr.week) + ' for a week. Cruzy checks each request, then sends an invoice.</p>' +
      '<div class="field"><label for="boost-what">What to feature</label><select id="boost-what" data-keep><option value="">Your venue listing</option>' + evs.map(function (e) {
        return '<option value="' + esc(e.id) + '"' + (e.id === what ? ' selected' : '') + '>' + esc(e.title + ', ' + evWhen(e)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap"><button class="chip" data-act="boost-days" data-v="3" aria-pressed="' + (days === 3) + '">3 days, ' + money(pr.three_day) + '</button>' +
      '<button class="chip" data-act="boost-days" data-v="7" aria-pressed="' + (days === 7) + '">A week, ' + money(pr.week) + '</button></div>' +
      '<div class="field"><label for="boost-start">Starting</label><input id="boost-start" data-keep type="date" min="' + today + '" value="' + esc(ui.boostStart || today) + '"></div>' +
      (ui.boostError ? '<p class="error">' + esc(ui.boostError) + '</p>' : '') +
      '<button class="btn small-btn" data-act="boost-ask">Ask to be featured</button>';
    (b.boosts || []).forEach(function (x) {
      var d = function (t) { return new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }); };
      h += '<div class="row between" style="padding-top:8px;border-top:1px solid var(--line)"><div class="grow">' + esc(x.title) + '<div class="muted small">' + d(x.starts_at) + ' to ' + d(x.ends_at) + ', ' + money(x.price_cents) + ', ' +
        '<span style="color:' + (x.status === 'approved' ? 'var(--on)' : x.status === 'requested' ? 'var(--thinking)' : 'var(--muted)') + '">' + BOOST_WORDS[x.status] + '</span>' + (x.note ? ': ' + esc(x.note) : '') + '</div></div>' +
        (x.status === 'requested' ? '<button class="btn small-btn ghost" data-act="boost-cancel" data-v="' + esc(x.id) + '">Cancel</button>' : '') + '</div>';
    });
    return h + '</div>';
  }
  function teamCard(v) {
    var t = vx(v).team; if (!t) return '';
    var h = '<div class="card"><h2>Your team</h2><p class="muted small">Give each staff member their own login, so nobody shares a password. Staff can do everything except manage the team. Up to 10 logins.</p>';
    h += (t.team || []).map(function (m) {
      var asking = ui.confirm === 'staff-rm:' + m.id;
      return '<div class="row between" style="padding-top:8px;border-top:1px solid var(--line)"><div class="grow">' + esc(m.name || 'Staff') + (m.me ? ' (you)' : '') +
        '<div class="muted small">' + esc([m.username ? '@' + m.username : '', m.owner ? 'Owner' : 'Staff', m.last_login ? 'Last in ' + new Date(m.last_login).toLocaleDateString('en-AU') : 'Not logged in yet'].filter(Boolean).join(', ')) + '</div></div>' +
        (!t.me_owner || m.owner ? '' : asking ? '<div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="staff-rm" data-v="' + esc(m.id) + '">Remove login</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>'
          : '<button class="btn small-btn ghost" data-act="ask" data-v="staff-rm:' + esc(m.id) + '">Remove</button>') + '</div>';
    }).join('');
    if (ui.staffMade) h += '<div class="card" style="border-color:var(--on)"><strong>Login made for ' + esc(ui.staffMade.name) + '</strong><p class="small">Username: <b>' + esc(ui.staffMade.username) + '</b><br>Recovery code: <b>' + esc(ui.staffMade.recovery_code) +
      '</b></p><p class="muted small">Give them the username and password you picked, and this recovery code. It is shown only once.</p><button class="btn small-btn ghost" data-act="staff-made-ok">Done</button></div>';
    else if (t.me_owner) h += '<form id="staff-form" class="stack" style="gap:8px;padding-top:8px;border-top:1px solid var(--line)" novalidate><strong class="small">Add a staff login</strong>' +
      '<div class="grid2"><div class="field"><label for="st-name">First name</label><input id="st-name" data-keep type="text" maxlength="24"></div>' +
      '<div class="field"><label for="st-user">Username</label><input id="st-user" data-keep type="text" maxlength="20" autocomplete="off" autocapitalize="none" placeholder="sam_bar"></div></div>' +
      '<div class="field"><label for="st-pass">Password (10+ characters)</label><input id="st-pass" type="password" autocomplete="new-password" maxlength="72"></div>' +
      (ui.staffError2 ? '<p class="error">' + esc(ui.staffError2) + '</p>' : '') + '<button class="btn small-btn" type="submit">Add login</button></form>';
    else h += '<p class="muted small">Only the owner login can add or remove staff.</p>';
    return h + '</div>';
  }
  function weeklyCard(v) {
    var t = vx(v).team; if (!t) return '';
    return '<form id="weekly-form" class="card" novalidate><h2>Weekly stats email</h2><p class="muted small">Every Monday morning: listing views, catch-ups that picked you and event saves for the week. Counts only.</p>' +
      '<div class="field"><label for="wk-email">Send to</label><input id="wk-email" data-keep type="email" maxlength="254" placeholder="you@yourvenue.com.au" value="' + esc(t.email || '') + '"></div>' +
      '<label class="row"><input id="wk-on" type="checkbox"' + (t.weekly !== false ? ' checked' : '') + '> <span>Send me the weekly email</span></label>' +
      '<button class="btn small-btn" type="submit">Save</button></form>';
  }
  function venueFeedbackCard() {
    return '<form id="vfeed-form" class="card" novalidate><h2>Tell Cruzy</h2><p class="muted small">Ideas, problems or anything else. It goes straight to the Cruzy team.</p>' +
      '<div class="row" style="gap:8px;flex-wrap:wrap">' + [['idea', 'Idea'], ['problem', 'Something broke'], ['other', 'Other']].map(function (k) {
        return '<button type="button" class="chip" data-act="vfeed-kind" data-v="' + k[0] + '" aria-pressed="' + ((ui.vfeedKind || 'idea') === k[0]) + '">' + k[1] + '</button>'; }).join('') + '</div>' +
      '<div class="field"><label for="vfeed-body">Your message</label><textarea id="vfeed-body" data-keep maxlength="1000" rows="3"></textarea></div>' +
      '<button class="btn small-btn" type="submit">Send</button></form>';
  }
  function venueDetailsCard(v) {
    return '<div class="card"><h2>Venue details</h2><p class="muted small">Only Cruzy staff can change these.</p>' +
      '<div class="field"><label for="av-name">Name</label><input id="av-name" data-keep type="text" maxlength="80" value="' + esc(v.name) + '"></div>' +
      '<div class="field"><label for="av-kind">Kind</label><input id="av-kind" data-keep type="text" maxlength="40" placeholder="bar, pub, restaurant, cafe, nightclub" value="' + esc(v.kind || '') + '"></div>' +
      '<button class="btn small-btn" data-act="save-venue" data-v="' + esc(v.id) + '">Save details</button></div>';
  }
  // ---- Stats: anonymous counts for this venue (venue_stats, migration 0050). Nobody is named and nothing says where
  // anyone was: only how many seshes voted for or picked the venue, added it to a Sesh Map, and used its deal codes.
  function loadVenueStats() {
    var v = myVenue();
    if (!v) return Promise.resolve();
    ui.vstats = ui.vstats || {};
    return rpc('venue_stats', { p_venue: v.id }).then(function (st) { ui.vstats[v.id] = st || null; }, function (x) { ui.vstats[v.id] = { error: x.message }; });
  }
  function venueStats() {
    if (!ui.vdata) return '<p class="muted">Loading your venue...</p>';
    var v = myVenue();
    if (!v) return venueHome();
    var st = ui.vstats && ui.vstats[v.id];
    var head = '<div class="stack" style="gap:6px"><div class="eyebrow">Stats</div><h1>' + esc(v.name) + '</h1><p class="muted small">How Cruzy users are choosing you. Counts only: nobody is named and no locations are kept.</p></div>' + venuePicker();
    if (st === undefined) { loadVenueStats().then(render); return head + '<p class="muted">Loading stats...</p>'; }
    if (!st || st.error) return head + '<div class="card"><h2>Stats aren\'t switched on yet</h2><p class="muted small">Cruzy is setting this up. Check back soon.</p></div>';
    var w = st.week || {}, lw = st.last_week || {};
    var tile = function (label, key, note) {
      var n = Number(w[key] || 0), was = Number(lw[key] || 0), diff = n - was;
      var trend = !was && !n ? 'Nothing yet' : diff > 0 ? '▲ ' + diff + ' on last week' : diff < 0 ? '▼ ' + (-diff) + ' on last week' : 'Same as last week';
      return '<div class="card" style="gap:2px"><div class="muted small">' + label + '</div><div class="tile-num">' + n + '</div><div class="muted small">' + trend + '</div>' + (note ? '<div class="muted small">' + note + '</div>' : '') + '</div>';
    };
    var h = head + '<h2>Last 7 nights</h2><div class="tiles">' +
      tile('Catch-ups that picked you', 'picks', 'A catch-up set to meet here') + tile('Catch-up votes for you', 'votes', 'People voting on where to go') +
      tile('Added to a Catch-up map', 'stops', 'A stop on a pub crawl') + tile('Deal codes used', 'uses', 'Codes you confirmed') + '</div>';
    // The last 28 nights as bars: picks + votes + stops, the interest in going out here.
    var nights = st.nights || [], top = 1;
    nights.forEach(function (d) { top = Math.max(top, d.picks + d.votes + d.stops); });
    h += '<div class="card wide"><h2>Interest, night by night</h2><p class="muted small">Picks, votes and Catch-up map stops over the last 4 weeks.</p><div class="vbars">' +
      nights.map(function (d) {
        var n = d.picks + d.votes + d.stops, day = new Date(d.night + 'T12:00:00');
        return '<div class="vbar" title="' + esc(day.toDateString()) + ': ' + n + '"><span style="height:' + Math.round(100 * n / top) + '%"></span><em>' + (day.getDay() === 5 ? day.getDate() : '') + '</em></div>';
      }).join('') + '</div><p class="muted small">Dates mark Fridays.</p></div>';
    // Busy times: weekday by hour over 8 weeks. Hours run from noon to 3am, the going-out day.
    var grid = {}, peak = 0, HOURS = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3], DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], DOW = [1, 2, 3, 4, 5, 6, 0];
    (st.busy || []).forEach(function (b) { grid[b.dow + ':' + b.hour] = b.n; peak = Math.max(peak, b.n); });
    var cell = function (dow, hr) { var n = grid[dow + ':' + hr] || 0; return '<td title="' + n + '" style="--lvl:' + (peak ? (0.08 + 0.92 * n / peak).toFixed(2) : 0.05) + '"></td>'; };
    h += '<div class="card wide"><h2>Busy times</h2><p class="muted small">When catch-ups choose you, by night and hour, over the last 8 weeks. Brighter is busier.' + (peak ? '' : ' Nothing yet.') + '</p>' +
      '<div class="vheat-wrap"><table class="vheat"><thead><tr><th></th>' + HOURS.map(function (x) { return '<th>' + (x % 12 || 12) + (x < 12 ? 'a' : 'p') + '</th>'; }).join('') + '</tr></thead><tbody>' +
      DAYS.map(function (dn, i) { return '<tr><th>' + dn + '</th>' + HOURS.map(function (hr) { return cell(DOW[i], hr); }).join('') + '</tr>'; }).join('') + '</tbody></table></div></div>';
    // Deal usage: codes confirmed per deal, week by week (this week first).
    var deals = st.deals || [];
    h += '<div class="card wide"><h2>Deal usage</h2>' + (deals.length ? '<p class="muted small">Codes confirmed per deal, over the last 8 weeks.</p><div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Deal</th><th>This week</th><th>Last week</th><th>8 weeks</th></tr></thead><tbody>' +
      deals.map(function (d) {
        var wk = [0, 0]; (d.weeks || []).forEach(function (x) { if (x.week < 2) wk[x.week] += x.uses; });
        return '<tr><td>' + esc(d.title) + '</td><td>' + wk[0] + '</td><td>' + wk[1] + '</td><td>' + d.total + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="muted small">No deal codes used yet. Uses show here once you confirm a code on the Deals page.</p>') + '</div>';
    return h;
  }
  function fmtSpan(d) { return fmtClock(d.start_time) + ' to ' + fmtClock(d.end_time); }
  function venueItems(isEvents) {
    if (!ui.vdata) return '<p class="muted">Loading your venue...</p>';
    var v = myVenue();
    if (!v) return venueHome();
    var list = v.deals.filter(function (d) { return (d.type === 'Events') === isEvents; });
    var h = '<div class="stack" style="gap:6px"><h1>' + (isEvents ? 'Events' : 'Offers') + '</h1><p class="muted small">' +
      (isEvents ? 'Gigs, quiz nights and live music at ' + esc(v.name) + '. They show on the Events tab and your venue page.'
        : 'Food and entry offers at ' + esc(v.name) + ', like a free share plate for groups or free entry before 9pm. They show on your map pop-up and venue page. Cruzy never lists drink offers (WA liquor rules).') + '</p></div>' + venuePicker();
    if (!isEvents && DEALS_ON) {
      h += '<div class="card" style="border-color:var(--thinking)"><h2>Confirm a deal code</h2><p class="muted small">Type the code from the customer\'s phone. Each code works once.</p>' +
        '<form id="staff" class="stack" novalidate><div class="field"><label for="staff-code">Deal code</label><input id="staff-code" type="text" autocomplete="off" autocapitalize="characters" placeholder="SESH-0000" maxlength="12"></div>' +
        (ui.staffError ? '<p class="error" id="staff-error">' + esc(ui.staffError) + '</p>' : '') +
        '<button class="btn" style="--c:var(--zest);--cf:var(--ink)" type="submit">Confirm code</button></form></div>';
    }
    if (ui.editDeal) return h + dealForm(isEvents, ui.editDeal === 'new' ? null : v.deals.filter(function (d) { return d.id === ui.editDeal; })[0]);
    h += '<button class="btn" data-act="deal-edit" data-v="new">' + (isEvents ? 'Add an event' : 'Add a deal') + '</button>';
    if (!list.length) return h + '<p class="muted small">Nothing listed yet.</p>';
    return h + '<div class="stack" style="gap:12px">' + list.map(function (d) {
      var asking = ui.confirm === 'deal-delete:' + d.id;
      return '<div class="card"' + (d.active || inReview(d.id) ? '' : ' style="opacity:.6"') + '><div class="row between"><span class="sub">' + esc(isEvents ? 'Event' : d.type) + '</span><span class="small muted">' + fmtSpan(d) + '</span></div>' +
        '<div class="big">' + esc(d.title) + '</div>' +
        (inReview(d.id) ? '<p class="small" style="color:var(--thinking)">Waiting for Cruzy to check it. It goes live once approved, usually within a day.</p>' : d.active ? '' : '<p class="muted small">Paused. Customers can\'t see it.</p>') +
        (!isEvents && DEALS_ON ? '<p class="muted small">Used tonight: ' + Number(d.used_tonight || 0) + '</p>' : '') +
        (asking
          ? '<div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="deal-delete" data-v="' + esc(d.id) + '">Delete</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>'
          : '<div class="row"><button class="btn small-btn ghost" data-act="deal-edit" data-v="' + esc(d.id) + '">Edit</button>' +
            (inReview(d.id) ? '' : '<button class="btn small-btn ghost" data-act="deal-toggle" data-v="' + esc(d.id) + '">' + (d.active ? 'Pause' : 'Show again') + '</button>') +
            '<button class="btn small-btn ghost" data-act="ask" data-v="deal-delete:' + esc(d.id) + '">Delete</button></div>') + '</div>';
    }).join('') + '</div>';
  }
  function dealForm(isEvents, d) {
    var type = d ? d.type : isEvents ? 'Events' : 'Food';
    var h = '<form id="deal-form" class="card stack" style="gap:12px" novalidate><h2>' + (d ? 'Change ' : 'Add ') + (isEvents ? 'event' : 'deal') + '</h2>';
    if (!isEvents) {
      h += '<div class="field"><label for="deal-type">Kind</label><select id="deal-type" data-keep>' + ['Food', 'Entry'].map(function (t) {
        return '<option value="' + t + '"' + (t === type ? ' selected' : '') + '>' + t + '</option>';
      }).join('') + '</select></div>';
    }
    h += '<div class="field"><label for="deal-title">' + (isEvents ? 'What\'s on' : 'The deal') + '</label><input id="deal-title" data-keep type="text" maxlength="80" value="' + esc(d ? d.title : '') + '" placeholder="' + (isEvents ? 'Trivia night from 7pm' : 'Free share plate for groups of 4+') + '"></div>' +
      '<div class="row"><div class="field grow"><label for="deal-start">Starts</label><input id="deal-start" data-keep type="time" value="' + esc(d ? d.start_time : '17:00') + '"></div>' +
      '<div class="field grow"><label for="deal-end">Ends</label><input id="deal-end" data-keep type="time" value="' + esc(d ? d.end_time : '21:00') + '"></div></div>' +
      '<p class="muted small">Same night only: it has to finish by midnight (use 23:59).</p>';
    if (!isEvents) {
      h += '<div class="field"><label for="deal-discount">Discount % (optional)</label><input id="deal-discount" data-keep type="number" inputmode="numeric" min="0" max="100" value="' + esc(d && d.discount_pct != null ? d.discount_pct : '') + '"></div>' +
        '<p class="muted small">Food or entry only. Offers that mention drinks are turned down.</p>';
    }
    return h + (ui.dealError ? '<p class="error">' + esc(ui.dealError) + '</p>' : '') +
      '<div class="row"><button class="btn small-btn" type="submit">Save</button><button class="btn small-btn ghost" type="button" data-act="deal-edit" data-v="">Cancel</button></div></form>';
  }

  // ---- Venue listing (0085): the venue edits what people see when they tap its pin. About and pictures wait for Cruzy to check.
  var VKINDS = ['Pub', 'Bar', 'Small bar', 'Cocktail bar', 'Wine bar', 'Brewery', 'Restaurant', 'Cafe', 'Nightclub', 'Live music venue', 'Karaoke', 'Cinema', 'Games', 'Rooftop bar', 'Food hall'];
  var VTAGS = ['Live music', 'DJs', 'Beer garden', 'Rooftop', 'Karaoke', 'Trivia', 'Dance floor', 'Sports on TV', 'Pool table', 'Food late', 'Dog friendly', 'Wheelchair access', 'Outdoor seating', 'Vegan options', 'Quiet', 'Waterfront'];
  var ACCENTS = [['pink', '#FF4FA0'], ['teal', '#2EC4B6'], ['violet', '#7C6CFF'], ['orange', '#FF8A3D'], ['blue', '#4FA3FF'], ['lime', '#C9F24A']];
  var VEV_KINDS = ['Gig', 'Concert', 'Comedy', 'Trivia', 'Karaoke', 'DJ', 'Club night', 'Sport', 'Food and drink', 'Theatre', 'Art', 'Market', 'Other'];
  var waitPill = '<span class="pill" style="border-color:var(--thinking);color:var(--thinking);font-size:12px">Waiting for Cruzy to check</span>';
  function loadListing(v) {
    ui.vlist = ui.vlist || {};
    return rpc('venue_listing_edit', { p_venue: v.id }).then(function (l) { ui.vlist[v.id] = l; ui.ldraft = null; }, function (x) { ui.vlist[v.id] = { error: x.message }; });
  }
  function listingDraft(l) {
    if (!ui.ldraft || ui.ldraft.id !== l.id) ui.ldraft = { id: l.id, tags: (l.tags || []).slice(), price: l.price || null, accent: l.accent || null };
    return ui.ldraft;
  }
  function listingCards(v) {
    var l = ui.vlist && ui.vlist[v.id];
    if (l === undefined) { loadListing(v).then(render); return '<div class="card"><p class="muted small">Loading your listing...</p></div>'; }
    if (!l || l.error) return '<div class="card"><h2>Your map listing</h2><p class="muted small">Cruzy is switching this on. Check back soon.</p></div>';
    var d = listingDraft(l), pics = l.pictures || [];
    var about = l.about_pending != null ? l.about_pending : (l.about || '');
    var h = '<div class="card wide"><h2>Pictures' + (pics.some(function (p) { return p.in_review; }) ? ' ' + waitPill : '') + '</h2>' +
      '<p class="muted small">Your cover shows first when people tap your pin. Add up to 6 more for your venue page. New pictures go live once Cruzy has checked them.</p>' +
      '<div class="vpics">' + pics.map(function (p) {
        var asking = ui.confirm === 'vpic-rm:' + p.id;
        return '<div class="vpic' + (p.cover ? ' cover' : '') + '"><img src="' + esc(p.picture) + '" alt="">' +
          '<div class="vpic-tags">' + (p.cover ? '<span>Cover</span>' : '') + (p.in_review ? '<span class="wait">Checking</span>' : '') + '</div>' +
          '<div class="vpic-btns">' + (asking ? '<button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="vpic-rm" data-v="' + esc(p.id) + '">Remove</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button>'
            : (!p.cover && !p.in_review ? '<button class="btn small-btn ghost" data-act="vpic-cover" data-v="' + esc(p.id) + '">Make cover</button>' : '') + '<button class="btn small-btn ghost" data-act="ask" data-v="vpic-rm:' + esc(p.id) + '">Remove</button>') + '</div></div>';
      }).join('') +
      (pics.length < 7 ? '<label class="vpic add"><input type="file" id="vpic-file" accept="image/*" hidden><span>' + (ui.vpicBusy ? 'Saving...' : '+ Add a picture') + '</span><em>' + (pics.length ? 'Landscape works best' : 'This one becomes your cover') + '</em></label>' : '') + '</div></div>';
    h += '<form id="listing-form" class="card wide stack" style="gap:14px" novalidate><h2>Your map listing</h2><p class="muted small">What people see when they tap your pin on the map and open your venue page.</p>' +
      '<div class="field"><label for="ls-about">About ' + (l.about_pending != null ? waitPill : '') + '</label><textarea id="ls-about" data-keep maxlength="200" rows="3" placeholder="Big beer garden, live bands Thursday to Sunday, kitchen till 10.">' + esc(about) + '</textarea>' +
      '<span class="muted small" id="ls-count">' + about.length + ' / 200. Changes to About are checked by Cruzy before they show.</span></div>' +
      '<div class="row" style="gap:14px;flex-wrap:wrap"><div class="field grow"><label for="ls-kind">Kind</label><select id="ls-kind" data-keep>' +
      (VKINDS.indexOf(l.kind) < 0 && l.kind ? '<option value="' + esc(l.kind) + '" selected>' + esc(l.kind) + '</option>' : '') +
      VKINDS.map(function (k) { return '<option' + (k === l.kind ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label>Price</label><div class="chips">' + [1, 2, 3, 4].map(function (n) { return '<button type="button" class="chip" data-act="ls-price" data-v="' + n + '" aria-pressed="' + (d.price === n) + '">' + '$$$$'.slice(0, n) + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="field"><label>Tags <span class="muted small">(up to 8)</span></label><div class="chips">' + VTAGS.map(function (t) { return '<button type="button" class="chip" data-act="ls-tag" data-v="' + esc(t) + '" aria-pressed="' + (d.tags.indexOf(t) >= 0) + '">' + t + '</button>'; }).join('') + '</div></div>' +
      '<div class="grid2"><div class="field"><label for="ls-web">Website</label><input id="ls-web" data-keep type="url" maxlength="200" value="' + esc(l.website || '') + '" placeholder="yourvenue.com.au"></div>' +
      '<div class="field"><label for="ls-phone">Phone</label><input id="ls-phone" data-keep type="tel" maxlength="16" value="' + esc(l.phone || '') + '" placeholder="08 9000 0000"></div>' +
      '<div class="field"><label for="ls-book">Booking link</label><input id="ls-book" data-keep type="url" maxlength="200" value="' + esc(l.booking_url || '') + '" placeholder="yourvenue.com.au/book"></div>' +
      '<div class="field"><label for="ls-ig">Instagram</label><input id="ls-ig" data-keep type="text" maxlength="40" value="' + esc(l.instagram ? '@' + l.instagram : '') + '" placeholder="@yourvenue"></div></div>' +
      '<div class="field"><label>Accent colour</label><span class="muted small">Used on your pop-up and venue page. Map pins keep the Cruzy colours.</span><div class="row" style="gap:10px;margin-top:6px">' +
      ACCENTS.map(function (a) { return '<button type="button" class="accent-dot" style="--a:' + a[1] + '" data-act="ls-accent" data-v="' + a[0] + '" aria-label="' + a[0] + '" aria-pressed="' + (d.accent === a[0]) + '"></button>'; }).join('') +
      '<button type="button" class="btn small-btn ghost" data-act="ls-accent" data-v="">None</button></div></div>' +
      (ui.lsError ? '<p class="error">' + esc(ui.lsError) + '</p>' : '') +
      '<div class="row"><button class="btn" type="submit"' + (ui.lsBusy ? ' disabled' : '') + '>' + (ui.lsBusy ? 'Saving...' : 'Save listing') + '</button></div></form>';
    return h;
  }
  // A wide picture for venues and events: at most 1000 x 700, kept under the 300 KB the database allows.
  function shrinkWide(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function () {
        var img = new Image();
        img.onerror = reject;
        img.onload = function () {
          var w = img.naturalWidth, hh = img.naturalHeight;
          if (!w || !hh) return reject(new Error('empty'));
          var s = Math.min(1, 1000 / w, 700 / hh), c = document.createElement('canvas');
          c.width = Math.round(w * s); c.height = Math.round(hh * s);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          var q = 0.82, out = c.toDataURL('image/jpeg', q);
          while (out.length > 280000 && q > 0.4) { q -= 0.12; out = c.toDataURL('image/jpeg', q); }
          if (out.length > 280000) return reject(new Error('big'));
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function saveListing() {
    var v = myVenue(), l = v && ui.vlist && ui.vlist[v.id], d = l && listingDraft(l);
    if (!d) return;
    var val = function (id) { return String((document.getElementById(id) || {}).value || '').trim(); };
    ui.lsBusy = true; ui.lsError = ''; render();
    rpc('venue_save_listing', { p_venue: v.id, p_kind: val('ls-kind') || null, p_about: val('ls-about'), p_tags: d.tags, p_website: val('ls-web'), p_phone: val('ls-phone'),
      p_booking: val('ls-book'), p_instagram: val('ls-ig'), p_price: d.price, p_accent: d.accent || '' })
      .then(function (r) {
        ui.vlist[v.id] = r; ui.ldraft = null;
        toast(r.about_pending != null ? 'Saved. Your new About shows once Cruzy has checked it.' : 'Listing saved.');
        freshVenues(0);
      }, function (x) { ui.lsError = x.message; })
      .then(function () { ui.lsBusy = false; render(); });
  }

  // ---- Venue events (0085): real dated events on everyone's Events tab, checked by Cruzy first.
  function loadVenueEvents(v) {
    ui.vevs = ui.vevs || {}; ui.vevAsk = ui.vevAsk || {};
    if (ui.vevAsk[v.id] && ui.vevs[v.id] === undefined) return ui.vevAsk[v.id];
    return ui.vevAsk[v.id] = rpc('venue_events', { p_venue: v.id }).then(function (l) { ui.vevs[v.id] = l || []; ui.vevAsk[v.id] = null; }, function (x) { ui.vevs[v.id] = { error: x.message }; ui.vevAsk[v.id] = null; });
  }
  function localInput(iso, part) {
    var d = new Date(iso), two = function (n) { return (n < 10 ? '0' : '') + n; };
    return part === 'date' ? d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) : two(d.getHours()) + ':' + two(d.getMinutes());
  }
  function evWhen(e) {
    var s = new Date(e.starts_at), en = new Date(e.ends_at);
    return s.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + s.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) + ' to ' + en.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  }
  function venueEvents() {
    if (!ui.vdata) return '<p class="muted">Loading your venue...</p>';
    var v = myVenue();
    if (!v) return venueHome();
    var head = '<div class="stack" style="gap:6px"><h1>Events</h1><p class="muted small">Gigs, trivia, karaoke and DJ nights at ' + esc(v.name) + '. Once Cruzy has checked them they show on everyone\'s Events tab and on your venue page.</p></div>' + venuePicker();
    var list = ui.vevs && ui.vevs[v.id];
    if (list === undefined) { loadVenueEvents(v).then(render); return head + '<p class="muted">Loading...</p>'; }
    if (!list || list.error) return head + '<div class="card"><h2>Events aren\'t switched on yet</h2><p class="muted small">Cruzy is setting this up. Check back soon.</p></div>';
    if (ui.vevEdit) return head + venueEventForm(v, ui.vevEdit === 'new' ? null : list.filter(function (e) { return e.id === ui.vevEdit; })[0]);
    var h = head + '<button class="btn" data-act="vev-edit" data-v="new">Add an event</button>';
    if (!list.length) return h + '<p class="muted small">Nothing coming up yet.</p>';
    return h + '<div class="stack" style="gap:12px">' + list.map(function (e) {
      var asking = ui.confirm === 'vev-rm:' + e.id;
      return '<div class="card"><div class="row between"><span class="sub">' + esc(e.kind) + (e.series_id ? ' · repeats weekly' : '') + '</span><span class="small muted">' + esc(evWhen(e)) + '</span></div>' +
        '<div class="big">' + esc(e.title) + '</div>' + (e.about ? '<p class="muted small">' + esc(e.about) + '</p>' : '') +
        (e.in_review ? '<p class="small" style="color:var(--thinking)">Waiting for Cruzy to check it. It goes live once approved, usually within a day.</p>' : '') +
        (asking ? '<div class="row" style="flex-wrap:wrap"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="vev-rm" data-v="one:' + esc(e.id) + '">Delete this one</button>' +
            (e.series_id && e.series_left > 1 ? '<button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="vev-rm" data-v="all:' + esc(e.id) + '">Delete all ' + e.series_left + ' repeats</button>' : '') +
            '<button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>'
          : '<div class="row" style="flex-wrap:wrap"><button class="btn small-btn ghost" data-act="vev-edit" data-v="' + esc(e.id) + '">Edit</button><button class="btn small-btn ghost" data-act="ask" data-v="vev-rm:' + esc(e.id) + '">Delete</button>' +
            (e.in_review || asVenue() ? '' : '<button class="btn small-btn ghost" data-act="boost-pick" data-v="' + esc(e.id) + '">Feature it</button>') + '</div>') + '</div>';
    }).join('') + '</div>';
  }
  function venueEventForm(v, e) {
    var start = e ? new Date(e.starts_at) : null, def = new Date(Date.now() + 86400000);
    var date = e ? localInput(e.starts_at, 'date') : localInput(def.toISOString(), 'date');
    var pic = ui.vevPic !== undefined ? ui.vevPic : null;
    return '<form id="vevent-form" class="card wide stack" style="gap:12px" novalidate><h2>' + (e ? 'Change event' : 'Add an event') + '</h2>' +
      '<div class="field"><label for="ve-title">What\'s on</label><input id="ve-title" data-keep type="text" maxlength="80" value="' + esc(e ? e.title : '') + '" placeholder="Thursday trivia"></div>' +
      '<div class="row" style="gap:12px;flex-wrap:wrap"><div class="field grow"><label for="ve-kind">Kind</label><select id="ve-kind" data-keep>' + VEV_KINDS.map(function (k) { return '<option' + (e && e.kind === k ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select></div>' +
      '<div class="field grow"><label for="ve-date">Date</label><input id="ve-date" data-keep type="date" value="' + esc(date) + '"></div>' +
      '<div class="field"><label for="ve-start">Starts</label><input id="ve-start" data-keep type="time" value="' + esc(e ? localInput(e.starts_at, 'time') : '19:00') + '"></div>' +
      '<div class="field"><label for="ve-end">Ends</label><input id="ve-end" data-keep type="time" value="' + esc(e ? localInput(e.ends_at, 'time') : '22:00') + '"></div></div>' +
      '<p class="muted small">An end time earlier than the start means it finishes after midnight.</p>' +
      (e && e.series_id && e.series_left > 1 ? '<label class="row"><input id="ve-series" type="checkbox"> <span>Also change the later repeats (same title, details, picture and times)</span></label>' : '') +
      (e ? '' : '<div class="field"><label for="ve-weeks">Repeats</label><select id="ve-weeks" data-keep><option value="1">Just this once</option>' + [2, 4, 6, 8].map(function (n) { return '<option value="' + n + '">Every week for ' + n + ' weeks</option>'; }).join('') + '</select></div>') +
      '<div class="field"><label for="ve-about">Description (optional)</label><textarea id="ve-about" data-keep maxlength="600" rows="3" placeholder="Teams up to 6, prizes for the top three. Kitchen open till 9.">' + esc(e && e.about || '') + '</textarea></div>' +
      '<div class="field"><label for="ve-link">Tickets or booking link (optional)</label><input id="ve-link" data-keep type="url" maxlength="200" value="' + esc(e && e.link || '') + '" placeholder="yourvenue.com.au/trivia"></div>' +
      '<div class="field"><label>Picture (optional)</label><div class="row" style="gap:10px;align-items:center">' +
      (pic ? '<img src="' + esc(pic) + '" alt="" style="width:120px;height:72px;object-fit:cover;border-radius:10px">' : e && e.has_picture && ui.vevPic === undefined ? '<span class="muted small">Has a picture.</span>' : '') +
      '<label class="btn small-btn ghost"><input type="file" id="vev-file" accept="image/*" hidden>' + (pic || (e && e.has_picture && ui.vevPic === undefined) ? 'Change picture' : 'Add a picture') + '</label>' +
      (pic || (e && e.has_picture && ui.vevPic === undefined) ? '<button type="button" class="btn small-btn ghost" data-act="vev-nopic">Remove</button>' : '') + '</div></div>' +
      '<p class="muted small">Cruzy checks every event before it shows. No cheap or free drink offers (WA liquor rules).</p>' +
      (ui.vevError ? '<p class="error">' + esc(ui.vevError) + '</p>' : '') +
      '<div class="row"><button class="btn small-btn" type="submit"' + (ui.vevBusy ? ' disabled' : '') + '>' + (ui.vevBusy ? 'Saving...' : 'Save') + '</button><button class="btn small-btn ghost" type="button" data-act="vev-edit" data-v="">Cancel</button></div></form>';
  }
  function saveVenueEvent() {
    var v = myVenue(), list = v && ui.vevs && ui.vevs[v.id];
    if (!v || !list || list.error) return;
    var old = ui.vevEdit && ui.vevEdit !== 'new' ? list.filter(function (e) { return e.id === ui.vevEdit; })[0] : null;
    var val = function (id) { return String((document.getElementById(id) || {}).value || '').trim(); };
    var date = val('ve-date'), st = val('ve-start'), en = val('ve-end');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !st || !en) { ui.vevError = 'Pick a date, start and end time.'; render(); return; }
    var s = new Date(date + 'T' + st), f = new Date(date + 'T' + en);
    if (f <= s) f = new Date(f.getTime() + 86400000);
    ui.vevBusy = true; ui.vevError = ''; render();
    rpc('venue_save_event', { p_event: old ? old.id : null, p_venue: v.id, p_title: val('ve-title'), p_kind: val('ve-kind'), p_starts: s.toISOString(), p_ends: f.toISOString(),
      p_about: val('ve-about'), p_link: val('ve-link'), p_picture: ui.vevPic || null, p_keep_picture: ui.vevPic === undefined, p_weeks: old ? 1 : Number(val('ve-weeks') || 1) })
      .then(function (id) {
        var all = document.getElementById('ve-series');
        return old && all && all.checked ? rpc('venue_edit_series', { p_event: old.id }) : id;
      })
      .then(function () {
        ui.vevEdit = null; ui.vevPic = undefined;
        toast(role() === 'venue' ? 'Saved. It shows once Cruzy has checked it.' : 'Event saved.');
        return loadVenueEvents(v);
      }, function (x) { ui.vevError = x.message; })
      .then(function () { ui.vevBusy = false; render(); });
  }
  // Admin: a little row of the three looks, for the staff menu and the venue top bar.
  function lookDots() {
    return '<div class="look-dots" role="group" aria-label="Theme">' + LOOKS.map(function (l) {
      return '<button data-act="desk-look" data-v="' + l[0] + '" title="' + l[1] + '" aria-label="' + l[1] + '" aria-pressed="' + (deskLook() === l[0]) + '"><i style="background:' + l[2] + '"></i></button>';
    }).join('') + '</div>';
  }

  // On a normal account's You page: ask Cruzy to make this account a venue's account.
  function claimCard() {
    if (role() !== 'user' || !ui.role || ui.role === 'off') return '';
    var c = ui.role.claim;
    var h = '<div class="card"><h2>Run a venue?</h2>';
    if (c && c.status === 'pending' && !ui.claimOpen) {
      return h + '<p class="muted small">You asked to run <strong>' + esc(c.venue_name) + '</strong>. The Cruzy team will call to check, then switch this account over.</p>' +
        '<button class="btn small-btn ghost" data-act="claim-cancel">Cancel the request</button></div>';
    }
    if (c && c.status === 'rejected' && !ui.claimOpen) {
      h += '<p class="muted small">Your request for <strong>' + esc(c.venue_name) + '</strong> wasn\'t approved.' + (c.note ? ' ' + esc(c.note) : '') + '</p>';
    }
    if (!ui.claimOpen) {
      return h + '<p class="muted small">Venue accounts list events and deals for their venue. Use a separate account for your venue: once approved, this account loses its friends and can\'t go out on a catch-up.</p>' +
        '<button class="btn small-btn" data-act="claim-open">Set up a venue account</button></div>';
    }
    var picked = ui.claimVenue && venueById(ui.claimVenue);
    h += '<form id="claim-form" class="stack" style="gap:12px" novalidate>' +
      (picked
        ? '<div class="row between"><span>Venue: <strong>' + esc(picked.name) + '</strong></span><button class="btn small-btn ghost" type="button" data-act="claim-pick" data-v="">Change</button></div>'
        : '<div class="field"><label for="claim-search">Which venue?</label><input id="claim-search" data-keep type="text" autocomplete="off" maxlength="60" placeholder="Start typing its name" value="' + esc(ui.claimQuery || '') + '"></div>' +
          '<div id="claim-hits" class="stack" style="gap:6px">' + claimHits() + '</div>') +
      '<div class="field"><label for="claim-contact">Your name</label><input id="claim-contact" data-keep type="text" autocomplete="name" maxlength="60"></div>' +
      '<div class="field"><label for="claim-phone">Phone number</label><input id="claim-phone" data-keep type="tel" autocomplete="tel" maxlength="20"><span class="muted small">Cruzy calls to check you run the venue. Deleted once we decide.</span></div>' +
      '<div class="field"><label for="claim-abn">ABN (optional)</label><input id="claim-abn" data-keep type="text" inputmode="numeric" maxlength="14"></div>' +
      '<div class="field"><label for="claim-message">Anything else (optional)</label><input id="claim-message" data-keep type="text" maxlength="300"></div>' +
      (ui.claimError ? '<p class="error">' + esc(ui.claimError) + '</p>' : '') +
      '<div class="row"><button class="btn small-btn" type="submit">Send request</button><button class="btn small-btn ghost" type="button" data-act="claim-close">Cancel</button></div></form>';
    return h + '</div>';
  }

  function claimHits() {
    var q = String(ui.claimQuery || '').trim().toLowerCase();
    if (q.length < 2) return '';
    var hits = (D.venues || []).filter(function (v) { return String(v.name).toLowerCase().indexOf(q) >= 0; }).slice(0, 6);
    if (!hits.length) return '<p class="muted small">No venue by that name. Contact the Cruzy team to have it added.</p>';
    return hits.map(function (v) { return '<button class="btn small-btn ghost" type="button" data-act="claim-pick" data-v="' + esc(v.id) + '">' + esc(v.name) + (v.kind ? ' <span class="muted small">' + esc(v.kind) + '</span>' : '') + '</button>'; }).join('');
  }

  // Cruzy staff only. The database refuses all of this for anyone else.
  // Admin: create an account with no email (username and password only), or find one to set a new password or delete it.
  function adminAccounts() {
    var h = '<div class="card"><h2>Accounts</h2>';
    if (ui.madeAccount) {
      var m = ui.madeAccount;
      return h + '<p class="small">Made <strong>' + esc(m.name) + '</strong>' + (m.venue_name ? ' as the venue account for <strong>' + esc(m.venue_name) + '</strong>' : '') + '.</p>' +
        '<p class="muted small">Give them their username and the password you set. If they forget it, find them below and set a new one.</p>' +
        '<div class="linkbox">Username: <strong>' + esc(m.username) + '</strong></div>' +
        '<button class="btn small-btn" data-act="made-done">Done</button></div>';
    }
    if (ui.newAccount) {
      var pv = ui.newVenue && venueById(ui.newVenue);
      return h + '<form id="admin-new" class="stack" style="gap:12px" novalidate><p class="muted small">No email needed. They log in with the username and password you set here.</p>' +
        '<div class="field"><label for="an-name">First name</label><input id="an-name" data-keep type="text" maxlength="24" autocomplete="off"></div>' +
        '<div class="field"><label for="an-dob">Date of birth</label><input id="an-dob" data-keep type="date" min="1900-01-01"><span class="muted small">They must be 18 or over.</span></div>' +
        '<div class="field"><label for="an-user">Username</label><input id="an-user" data-keep type="text" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="20"><span class="muted small">3 to 20 letters, numbers or _.</span></div>' +
        '<div class="field"><label for="an-pass">Password</label>' + passwordInput('an-pass', 'new-password', true) + '<span class="muted small">At least 10 characters.</span></div>' +
        (pv ? '<div class="row between"><span>Venue account for <strong>' + esc(pv.name) + '</strong></span><button class="btn small-btn ghost" type="button" data-act="new-venue" data-v="">Make it a normal account</button></div>'
          : '<div class="field"><label for="an-venue">Venue account? (optional)</label><input id="an-venue" data-keep type="text" autocomplete="off" maxlength="60" placeholder="Type a venue name, or leave empty"></div><div id="an-venue-hits" class="stack" style="gap:6px">' + newVenueHits() + '</div>') +
        (ui.newError ? '<p class="error">' + esc(ui.newError) + '</p>' : '') +
        '<div class="row"><button class="btn small-btn" type="submit"' + (ui.newBusy ? ' disabled' : '') + '>Create account</button><button class="btn small-btn ghost" type="button" data-act="new-account" data-v="">Cancel</button></div></form></div>';
    }
    h += '<button class="btn small-btn" data-act="new-account" data-v="1">Create an account</button>' +
      '<div class="field"><label for="find-account">Find an account</label><input id="find-account" data-keep type="text" autocomplete="off" maxlength="40" placeholder="Name or username" value="' + esc(ui.findQuery || '') + '"></div>' +
      '<div id="found-accounts" class="stack" style="gap:8px">' + foundAccounts() + '</div>';
    return h + '</div>';
  }
  function newVenueHits() {
    var q = String(ui.newVenueQuery || '').trim().toLowerCase();
    if (q.length < 2) return '';
    var hits = (D.venues || []).filter(function (v) { return String(v.name).toLowerCase().indexOf(q) >= 0; }).slice(0, 6);
    if (!hits.length) return '<p class="muted small">No venue by that name.</p>';
    return hits.map(function (v) { return '<button class="btn small-btn ghost" type="button" data-act="new-venue" data-v="' + esc(v.id) + '">' + esc(v.name) + '</button>'; }).join('');
  }
  // Every user account, with the same Suspend, Delete and New password buttons as a search result.
  var ACCOUNT_FILTERS = [['active', 'Active this week'], ['all', 'All'], ['suspended', 'Deactivated'], ['venues', 'Venues']];
  function loadAccountList(more) {
    var f = ui.acctFilter || 'active', from = more && ui.accts ? ui.accts.list.length : 0;
    return rpc('admin_list_accounts', { p_filter: f, p_offset: from }).then(function (r) {
      if ((ui.acctFilter || 'active') !== f) return;
      ui.accts = more && ui.accts ? { total: r.total, list: ui.accts.list.concat(r.list) } : r;
    }, function () { ui.accts = null; });
  }
  function accountList() {
    var f = ui.acctFilter || 'active', a = ui.accts;
    var h = '<div class="card wide"><h2>' + (f === 'venues' ? 'Venue accounts' : 'User accounts') + (a ? ' <span class="muted small">' + a.total + '</span>' : '') + '</h2>' +
      '<div class="row" style="flex-wrap:wrap;gap:8px">' + ACCOUNT_FILTERS.map(function (x) { return '<button class="chip" data-act="acct-filter" data-v="' + x[0] + '" aria-pressed="' + (f === x[0]) + '">' + x[1] + '</button>'; }).join('') + '</div>';
    if (!a) return h + '<p class="muted small">Run the 0054 SQL to see the list.</p></div>';
    if (!a.list.length) return h + '<p class="muted small">' + (f === 'suspended' ? 'Nobody is deactivated.' : f === 'active' ? 'Nobody changed their status this week.' : f === 'venues' ? 'No venue accounts yet.' : 'No user accounts yet.') + '</p></div>';
    return h + '<div class="stack" style="gap:8px">' + foundAccounts(a.list) + '</div>' +
      (a.list.length < a.total ? '<button class="btn small-btn ghost" data-act="acct-more">Show more (' + (a.total - a.list.length) + ' left)</button>' : '') + '</div>';
  }
  function foundAccounts(given) {
    var list = given || ui.found;
    if (!list) return '';
    if (!list.length) return '<p class="muted small">No accounts match.</p>';
    var kinds = { user: '', venue: 'Venue account', admin: 'Cruzy staff' };
    return list.map(function (u) {
      var asking = ui.confirm === 'del-account:' + u.id, setting = ui.confirm === 'set-pass:' + u.id, susp = ui.confirm === 'suspend:' + u.id, holding = ui.confirm === 'hold:' + u.id, removing = ui.confirm === 'takedown:' + u.id;
      return '<div class="stack" style="gap:6px;padding-top:8px;border-top:1px solid var(--line)"><div class="row between"><div class="grow">' + esc(u.name) +
        '<div class="muted small">' + esc([u.username ? '@' + u.username : 'No username', u.venue ? 'Venue: ' + u.venue : kinds[u.role] || '', u.last_active ? 'Active ' + new Date(u.last_active).toLocaleDateString('en-AU') : '', u.reports ? u.reports + ' report' + (u.reports === 1 ? '' : 's') : ''].filter(Boolean).join(', ')) + '</div>' +
        (u.suspended ? '<div class="small" style="color:var(--off)">Deactivated: ' + esc(u.suspended.reason) + '</div>' : '') + '</div>' +
        (u.me || u.role === 'admin' || asking || setting || susp ? '' : (u.suspended ? '<button class="btn small-btn ghost" data-act="unsuspend" data-v="' + esc(u.id) + '">Reactivate</button>' : '<button class="btn small-btn ghost" data-act="ask" data-v="suspend:' + esc(u.id) + '">Deactivate</button>') + (u.username ? '<button class="btn small-btn ghost" data-act="ask" data-v="set-pass:' + esc(u.id) + '">New password</button>' : '') +
          '<button class="btn small-btn ghost" data-act="ask" data-v="del-account:' + esc(u.id) + '">Delete account</button>') +
        (u.me || u.role === 'admin' || asking || setting || susp || holding || removing ? '' : (onHold(u.id) ? '<button class="btn small-btn ghost" data-act="asub" data-v="holds">On legal hold</button>' : '<button class="btn small-btn ghost" data-act="ask" data-v="hold:' + esc(u.id) + '">Legal hold</button>') + '<button class="btn small-btn ghost" data-act="ask" data-v="takedown:' + esc(u.id) + '">Remove content</button>') + '</div>' +
        (removing ? '<p class="small">Take down one thing without deleting ' + esc(u.name) + '\'s account. It goes in the Moderation log.</p><div class="field"><label for="td-reason">Why? (kept on record)</label><input id="td-reason" data-keep type="text" maxlength="200" placeholder="eSafety notice, or which rule"></div>' +
          '<div class="row" style="flex-wrap:wrap;gap:6px">' + TAKEDOWNS.map(function (k) { return '<button class="btn small-btn ghost" data-act="takedown" data-v="' + k[0] + ':' + esc(u.id) + '" title="' + esc(k[2]) + '">' + k[1] + '</button>'; }).join('') + '<button class="btn small-btn ghost" data-act="cancel-confirm">Done</button></div>' : '') +
        (holding ? '<p class="small">Use this when police or eSafety ask Cruzy to keep ' + esc(u.name) + '\'s records. Nothing changes for them. Cruzy keeps a copy of their account, catch-up chats and reports that would normally be deleted, until you lift the hold.</p>' +
          '<div class="field"><label for="hold-reason">Who asked, and their reference</label><input id="hold-reason" data-keep type="text" maxlength="300" placeholder="WA Police, ref 12345"></div><div class="row"><button class="btn small-btn" data-act="hold" data-v="' + esc(u.id) + '">Put on hold</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div>' : '') +
        (setting ? '<p class="muted small">For when they\'ve forgotten it. It logs them out everywhere; give them the new one.</p>' +
          '<div class="field"><label for="set-pass">New password for ' + esc(u.name) + '</label>' + passwordInput('set-pass', 'new-password', true) + '<span class="muted small">At least 10 characters.</span></div>' +
          '<div class="row"><button class="btn small-btn" data-act="set-pass" data-v="' + esc(u.id) + '">Set password</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div>' : '') +
        (susp ? '<p class="small">Deactivating stops ' + esc(u.name) + ' signing in and sets them to red. Nothing is deleted, and you can reactivate them any time.</p>' +
          '<div class="field"><label for="susp-reason">Why? (kept on record)</label><input id="susp-reason" data-keep type="text" maxlength="200"></div><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="suspend" data-v="' + esc(u.id) + '">Deactivate</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div>' : '') +
        (asking ? '<p class="error">This deletes ' + esc(u.name) + '\'s account and everything in it, for good. They can\'t sign up again with the same username or email.</p>' +
          '<div class="field"><label for="del-reason">Why? (kept on record)</label><input id="del-reason" data-keep type="text" maxlength="200" placeholder="Which rule they broke"></div><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="del-account" data-v="' + esc(u.id) + '">Delete for good</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>' : '') + '</div>';
    }).join('');
  }
  var findTimer = null;
  function findAccounts() {
    var q = String(ui.findQuery || '').trim();
    if (q.length < 2) { ui.found = null; var el = document.getElementById('found-accounts'); if (el) el.innerHTML = ''; return; }
    rpc('admin_find_accounts', { p_query: q }).then(function (list) {
      if (String(ui.findQuery || '').trim() !== q) return;
      ui.found = list || []; var box = document.getElementById('found-accounts'); if (box) box.innerHTML = foundAccounts();
    }).catch(function (x) { toast(x.message); });
  }

  function removedAccounts() {
    var list = ui.removed;
    if (!list) return '';
    return '<div class="card"><h2>Removed accounts</h2>' + (list.length ? list.map(function (r) {
      return '<div class="stack" style="gap:4px;padding-top:8px;border-top:1px solid var(--line)"><div class="small">' + esc(r.reason) + '</div>' +
        '<div class="row between"><span class="muted small">' + esc(new Date(r.removed_at).toLocaleDateString('en-AU')) + (r.removed_by ? ' by ' + esc(r.removed_by) : '') + (r.blocked ? '' : ', allowed back') + '</span>' +
        (r.blocked ? '<button class="btn small-btn ghost" data-act="allow-back" data-v="' + esc(r.id) + '">Allow back</button>' : '') + '</div></div>';
    }).join('') : '<p class="muted small">Nobody has been removed.</p>') + '</div>';
  }

  // Admin: four simple sections. Dashboard (numbers, trends, issues), Venues (open any venue and manage it),
  // People (accounts, reports, suspend) and Settings (app-wide switches and the log of admin changes).
  var ADMIN_SECTIONS = [['dash', 'Dashboard'], ['growth', 'Growth'], ['safety', 'Safety'], ['reports', 'Reports'], ['review', 'Review queue'], ['feedback', 'Feedback'], ['announce', 'Announce'], ['venues', 'Venues'], ['events', 'Events'], ['invoices', 'Invoices'], ['people', 'People'], ['modlog', 'Moderation log'], ['holds', 'Legal holds'], ['health', 'App health'], ['costs', 'Costs'], ['settings', 'Settings']];
  // Staff accounts must use two-step login (0080): the database refuses every admin power until it's on.
  function staffNeedsTwoStep() { return role() === 'admin' && !!ui.twoStep && ui.twoStep.on === false; }
  function staffTwoStepGate() {
    ui.sets.app = true;
    return '<div class="admin-head"><h1>Turn on two-step login</h1></div><div class="stack" style="gap:16px;max-width:520px">' +
      '<p class="muted">Staff accounts can see everyone\'s data, so they need a second check at every login. Set up an authenticator app (like Google Authenticator or Microsoft Authenticator) to open Admin.</p>' +
      appCard(ui.account && ui.account !== 'off' ? ui.account : {}) + '</div>';
  }
  function adminPage() {
    if (staffNeedsTwoStep()) return staffTwoStepGate();
    var a = ui.adata, sec = ui.asub || 'dash';
    // The sections are in the left menu (adminRail); the page only names the one that's open.
    var title = (ADMIN_SECTIONS.filter(function (t) { return t[0] === sec; })[0] || ADMIN_SECTIONS[0])[1];
    var h = '<div class="admin-head"><h1>' + esc(title) + '</h1><span class="muted small">' + esc(new Date().toLocaleString('en-AU', { weekday: 'long', hour: 'numeric', minute: '2-digit' })) + '</span></div>';
    if (!a) return h + '<p class="muted">Loading...</p>';
    if (sec === 'venues') return h + adminVenues(a);
    if (sec === 'people') return h + adminAccounts() + accountList() + removedAccounts();
    if (sec === 'reports') return h + adminReports(a);
    if (sec === 'invoices') return h + adminInvoices(a);
    if (sec === 'growth') return h + adminGrowth();
    if (sec === 'safety') return h + adminSafety();
    if (sec === 'health') return h + adminHealth();
    if (sec === 'costs') return h + adminCosts();
    if (sec === 'feedback') return h + adminFeedback();
    if (sec === 'modlog') return h + adminModLog();
    if (sec === 'review') return h + adminReview();
    if (sec === 'holds') return h + adminHolds();
    if (sec === 'settings') return h + adminSettings();
    if (sec === 'announce') return h + adminAnnounce();
    if (sec === 'events') return h + adminEvents();
    return h + adminDash();
  }
  var ADMIN_ICONS = { dash: 'adash', growth: 'agrowth', safety: 'asafety', health: 'ahealth', costs: 'acost', feedback: 'afeedback', announce: 'aannounce', venues: 'vhome', events: 'vevents', reports: 'areport', modlog: 'amodlog', review: 'aannounce', holds: 'ahold', invoices: 'ainvoice', people: 'apeople', settings: 'asettings' };
  function adminRail() {
    var sec = ui.tab === 'admin' ? (ui.asub || 'dash') : '', alarms = ui.adash ? (ui.adash.alarms || []).length : 0;
    return '<div class="rail-logo">' + logo(null) + '</div><div class="rail-staff">Cruzy staff</div>' + ADMIN_SECTIONS.map(function (t) {
      return '<button data-act="asub" data-v="' + t[0] + '"' + (sec === t[0] ? ' aria-current="page"' : '') + '>' + svg(ADMIN_ICONS[t[0]], 20) + '<span>' + t[1] + '</span>' +
        (t[0] === 'reports' && ui.areports && ui.areports.length ? '<span class="badge" aria-label="' + ui.areports.length + ' reports">' + ui.areports.length + '</span>' : '') +
        (t[0] === 'review' && reviewCount() ? '<span class="badge" aria-label="' + reviewCount() + ' waiting">' + reviewCount() + '</span>' : '') +
        (t[0] === 'holds' && ui.aholds && ui.aholds.length ? '<span class="badge" aria-label="' + ui.aholds.length + ' on hold">' + ui.aholds.length + '</span>' : '') +
        (t[0] === 'feedback' && ui.ains && ui.ains.feedback_new ? '<span class="badge" aria-label="' + ui.ains.feedback_new + ' new">' + ui.ains.feedback_new + '</span>' : '') +
        (t[0] === 'venues' && ui.ains && ui.ains.claims_waiting ? '<span class="badge" aria-label="' + ui.ains.claims_waiting + ' venue requests">' + ui.ains.claims_waiting + '</span>' : '') +
        (t[0] === 'dash' && alarms ? '<span class="badge" aria-label="' + alarms + ' issues">' + alarms + '</span>' : '') + '</button>';
    }).join('') + lookDots() + '<div class="rail-me"><button data-act="tab" data-v="you"' + (ui.tab === 'you' ? ' aria-current="page"' : '') + '>' + face(D.me.id, D.me.name) + '<span>' + esc(first(D.me.name)) + '</span></button>' +
      '<button class="rail-out" data-act="logout">Log out</button></div>';
  }
  function statTile(label, n, note) {
    return '<div class="card" style="gap:2px"><div class="muted small">' + label + '</div><div class="tile-num">' + Number(n || 0) + '</div>' + (note ? '<div class="muted small">' + note + '</div>' : '') + '</div>';
  }
  function dayBars(days, value, label, note) {
    var top = 1; days.forEach(function (d) { top = Math.max(top, value(d)); });
    return '<div class="vbars">' + days.map(function (d) {
      var n = value(d), day = new Date(d.day + 'T12:00:00');
      return '<div class="vbar" title="' + esc(day.toDateString()) + ': ' + n + ' ' + label + '"><span style="height:' + Math.round(100 * n / top) + '%"></span><em>' + (day.getDay() === 1 ? day.getDate() : '') + '</em></div>';
    }).join('') + '</div><p class="muted small">' + (note || 'Last 14 days.') + ' Dates mark Mondays.</p>';
  }
  function adminDash() {
    var d = ui.adash;
    if (d === undefined) return '<p class="muted">Loading...</p>';
    if (!d) return '<div class="card"><h2>Dashboard isn\'t switched on yet</h2><p class="muted small">Run the latest database update (0053) to see it.</p></div>';
    var c = d.counts || {}, alarms = d.alarms || [];
    var h = '<div class="card wide"><h2>Issues and alarms</h2>' + (alarms.length ? alarms.map(function (x) {
      return '<button class="alarm ' + (x.level === 'red' ? 'red' : 'amber') + '" data-act="asub" data-v="' + esc({ reports: 'reports', accounts: 'people', claims: 'venues', settings: 'settings' }[x.go] || 'dash') + '">' +
        '<span class="dot"></span><span class="grow">' + esc(x.text) + '</span><span class="muted small">Open</span></button>';
    }).join('') : '<p class="small" style="color:var(--on)">All clear. Nothing needs you right now.</p>') + '</div>';
    h += '<h2>People</h2><div class="tiles four">' + statTile('Users', c.people, c.new_7d + ' new this week') + statTile('Active today', c.active_24h, 'Changed their status') +
      statTile('Active this week', c.active_7d) + statTile('Green now', c.green_now, c.live_seshes + ' live catch-up' + (c.live_seshes === 1 ? '' : 's')) + '</div>';
    h += '<h2>Venues</h2><div class="tiles four">' + statTile('Venues', c.venues, c.venue_accounts + ' with an account') + statTile('Promoting deals', c.venues_promoting, 'Venues with something live') +
      statTile('Live deals and events', c.live_deals) + statTile('Deal codes used', c.deal_uses_7d, 'Last 7 nights') + '</div>';
    h += '<div class="card wide"><h2>Sign-ups</h2>' + dayBars(d.signups || [], function (x) { return x.n; }, 'sign-ups') + '</div>';
    h += '<div class="card wide"><h2>Going out</h2><p class="muted small">Venue picks, votes and Catch-up map stops across every venue.</p>' + dayBars(d.venue_days || [], function (x) { return x.picks + x.votes + x.stops; }, 'picks, votes and stops') + '</div>';
    var table = function (title, rows, head, cells, empty) {
      return '<div class="card wide"><h2>' + title + '</h2>' + (rows.length ? '<div class="vheat-wrap"><table class="dealtab"><thead><tr>' + head.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead><tbody>' +
        rows.map(function (r) { return '<tr>' + cells(r).map(function (x) { return '<td>' + x + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>' : '<p class="muted small">' + empty + '</p>') + '</div>';
    };
    h += table('Top venues, last 30 days', d.top_venues || [], ['Venue', 'Picks', 'Votes', 'Map stops', 'Codes used'], function (r) {
      return ['<button class="linkish" data-act="manage-venue" data-v="' + esc(r.id) + '">' + esc(r.name) + '</button>', r.picks, r.votes, r.stops, r.uses];
    }, 'No venue activity yet.');
    h += table('Top deals, last 30 days', d.top_deals || [], ['Deal', 'Venue', 'Codes used'], function (r) { return [esc(r.title), esc(r.venue), r.uses]; }, 'No deal codes used yet.');
    return h;
  }
  // ---- Growth, Safety, App health and Costs (0070). Counts only: never anyone's location or messages.
  function insNeeded() { return '<div class="card wide"><h2>Not switched on yet</h2><p class="muted small">Run database update 0070 to see this.</p></div>'; }
  function insSum(key, n) {   // total of a daily count over the last n days
    var days = (ui.ains && ui.ains.days) || [];
    return days.slice(-n).reduce(function (t, d) { return t + Number(key.charAt(0) === '.' ? d[key.slice(1)] || 0 : (d.c && d.c[key]) || 0); }, 0);
  }
  function insBars(title, sub, value, label) {
    return '<div class="card wide"><h2>' + title + '</h2>' + (sub ? '<p class="muted small">' + sub + '</p>' : '') + dayBars((ui.ains.days || []), value, label, 'Last 30 days.') + '</div>';
  }
  function insStart() {
    var since = ui.ains && ui.ains.active_since;
    return '<p class="muted small">Counting started ' + (since ? esc(new Date(since + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) : 'with update 0070') + ', so earlier days show 0 for some numbers.</p>';
  }
  function adminGrowth() {
    var g = ui.ains;
    if (g === undefined) return '<p class="muted">Loading...</p>';
    if (!g) return insNeeded();
    var change = g.wau - g.wau_before;
    var h = '<div class="tiles four">' + statTile('Users', g.people, insSum('.signups', 7) + ' new this week') +
      statTile('Weekly active', g.wau, (change >= 0 ? '+' : '') + change + ' on last week') + statTile('Monthly active', g.mau, 'Opened the app in 30 days') +
      statTile('Catch-ups made', insSum('sesh_made', 7), 'Last 7 days') + '</div>';
    h += '<div class="tiles four">' + statTile('Invite links made', insSum('invite_made', 30), 'Last 30 days') + statTile('Invites used', insSum('invite_used', 30), 'Friend added from a link or code') +
      statTile('Joined a catch-up', insSum('sesh_joined', 30), 'Last 30 days') + statTile('Catch-ups made', insSum('sesh_made', 30), 'Last 30 days') + '</div>';
    h += insStart();
    h += insBars('Sign-ups', '', function (d) { return d.signups; }, 'sign-ups');
    h += insBars('Active people', 'People who opened the app each day.', function (d) { return d.active; }, 'active');
    h += insBars('Catch-ups made', '', function (d) { return (d.c && d.c.sesh_made) || 0; }, 'seshes');
    h += insBars('Invites used', '', function (d) { return (d.c && d.c.invite_used) || 0; }, 'invites used');
    return h + growthMore();
  }
  // Security alerts (0083): newest first, each with its category, severity and urgency.
  var SEV_COLOUR = { Critical: 'var(--off)', High: 'var(--thinking)', Medium: 'var(--thinking)', Low: 'var(--muted, #999)' };
  function securityAlerts() {
    var list = ui.asec;
    if (!list) return '';
    var open = list.filter(function (a) { return Date.now() - new Date(a.at).getTime() < 7 * 864e5; });
    var crit = open.filter(function (a) { return a.severity === 'Critical' || a.severity === 'High'; }).length;
    return '<div class="card wide"><h2>Security alerts</h2><p class="muted small">' + (list.length ? (crit ? crit + ' critical or high in the last 7 days.' : 'Nothing critical or high in the last 7 days.') + ' Staff phones get each one as it happens.' : 'No alerts yet. Staff phones get each one as it happens.') + '</p>' +
      (list.length ? '<div class="stack" style="gap:10px;margin-top:8px">' + list.slice(0, 30).map(function (a) {
        return '<div style="border-left:4px solid ' + (SEV_COLOUR[a.severity] || 'var(--thinking)') + ';padding-left:10px"><div class="small"><b style="color:' + (SEV_COLOUR[a.severity] || 'inherit') + '">' + esc(a.severity) + '</b> · ' + esc(a.urgency) + ' · ' + esc(a.category) + ' · <span class="muted">' + esc(new Date(a.at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</span></div><div><b>' + esc(a.title) + '</b></div><div class="muted small">' + esc(a.body) + '</div></div>';
      }).join('') + '</div>' : '') + '</div>';
  }
  function adminSafety() {
    return securityAlerts() + adminSafetyStats();
  }
  function adminSafetyStats() {
    var g = ui.ains;
    if (g === undefined) return '<p class="muted">Loading...</p>';
    if (!g) return insNeeded();
    var h = g.age_check_on ? '' : '<div class="card wide"><p class="small" style="color:var(--thinking)">The 18+ age check is switched off, so no new checks are happening. Turn it on in Settings.</p></div>';
    h += '<div class="tiles four">' + statTile('Age checks passed', insSum('.age_passed', 30), 'Last 30 days') + statTile('Age checks failed', insSum('.age_failed', 30), g.age_pending + ' still waiting') +
      statTile('Blocks', insSum('block', 30), g.blocks_total + ' in place now') + statTile('Deactivated accounts', g.suspended) + '</div>';
    h += insBars('Age checks', 'Passed and failed each day.', function (d) { return d.age_passed + d.age_failed; }, 'age checks');
    var rr = g.repeat_reported || [];
    h += '<div class="card wide"><h2>Reported by more than one person</h2><p class="muted small">Last 90 days, even if the reports were closed. Look them up in People to deactivate.</p>' +
      (rr.length ? '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Account</th><th>People who reported</th><th>Reports</th><th>Last report</th><th></th></tr></thead><tbody>' + rr.map(function (r) {
        return '<tr><td>' + esc(r.name) + (r.username ? ' <span class="muted small">@' + esc(r.username) + '</span>' : '') + '</td><td>' + r.people + '</td><td>' + r.reports + '</td><td>' +
          esc(new Date(r.last).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) + '</td><td>' + (r.suspended ? '<span class="small" style="color:var(--off)">Deactivated</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="small" style="color:var(--on)">Nobody has been reported by more than one person.</p>') + '</div>';
    return h + adminLimits();
  }
  // Speed limits (0073): how often accounts went over a limit, and which ones. Hacked phones and bots show up here.
  var LIMIT_NAMES = { message: 'Catch-up chat', friend_message: 'Friend messages', friend_request: 'Friend requests', sesh_invite: 'Catch-up invites', crew_invite: 'Crew invites', report: 'Reports', login: 'Log-in locks' };
  function adminLimits() {
    var l = ui.alimits;
    if (!l) return '<div class="card wide"><h2>Speed limits</h2><p class="muted small">Run database update 0073 to see this.</p></div>';
    var acts = ['message', 'friend_message', 'friend_request', 'sesh_invite', 'crew_invite', 'report'].reduce(function (t, k) { return t + insSum('limit_' + k, 7); }, 0);
    var h = '<div class="tiles four">' + statTile('Actions slowed', acts, 'Last 7 days, over a speed limit') + statTile('Log-in locks', insSum('limit_login', 7), '5 wrong passwords, last 7 days') +
      statTile('Locked right now', l.locked_now, 'Usernames waiting 15 minutes') + statTile('Addresses paused', insSum('limit_login_address', 7), '40 wrong passwords from one place') + '</div>';
    var rows = l.accounts || [];
    h += '<div class="card wide"><h2>Accounts that hit a speed limit</h2><p class="muted small">Last 7 days. Real people almost never do, so lots of hits can mean a hacked phone or a bot. Look them up in People to deactivate.</p>' +
      (rows.length ? '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Account</th><th>Times</th><th>What</th><th>Last</th><th></th></tr></thead><tbody>' + rows.map(function (r) {
        return '<tr><td>' + esc(r.name) + (r.username ? ' <span class="muted small">@' + esc(r.username) + '</span>' : '') + '</td><td>' + r.hits + '</td><td class="small">' +
          esc((r.kinds || []).map(function (k) { return LIMIT_NAMES[k] || k; }).join(', ')) + '</td><td>' + esc(new Date(r.last + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) + '</td><td>' +
          (r.suspended ? '<span class="small" style="color:var(--off)">Deactivated</span>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="small" style="color:var(--on)">No account has hit a speed limit this week.</p>') + '</div>';
    return h;
  }
  function linkCard(title, text, links) {
    return '<div class="card"><h2>' + title + '</h2><p class="muted small">' + text + '</p><div class="row" style="flex-wrap:wrap">' + links.map(function (l) {
      return '<a class="btn small-btn ghost" href="' + esc(l[1]) + '" target="_blank" rel="noopener">' + esc(l[0]) + '</a>';
    }).join('') + '</div></div>';
  }
  function adminHealth() {
    var g = ui.ains;
    if (g === undefined) return '<p class="muted">Loading...</p>';
    if (!g) return insNeeded();
    var h = '<div class="tiles four">' + statTile('App crashes', insSum('problem_crash', 7), 'Last 7 days, phones') + statTile('Failed logins', insSum('problem_login_failed', 7), 'Last 7 days, mostly wrong passwords') +
      statTile('Failed sign-ups', insSum('problem_signup_failed', 7), 'Last 7 days') + statTile('Human check errors', insSum('problem_turnstile', 7), 'Last 7 days (Turnstile)') + '</div>';
    h += '<div class="tiles four">' + statTile('Notifications sent', insSum('push_sent', 7), 'Last 7 days') + statTile('Notifications failed', insSum('push_failed', 7), 'Gave up after 3 tries') +
      statTile('Stuck right now', g.push_stuck, 'Waiting over 10 minutes') + statTile('Phones with notifications', g.push_phones, insSum('push_dead', 7) + ' old phones dropped this week') + '</div>';
    h += insStart();
    h += insBars('Crashes and errors', 'App crashes, failed sign-ups and human check errors each day. Lots of failed logins on one day can mean someone is guessing passwords.', function (d) {
      var c = d.c || {}; return (c.problem_crash || 0) + (c.problem_signup_failed || 0) + (c.problem_turnstile || 0);
    }, 'problems');
    h += '<div class="tiles">' + linkCard('Crash details', 'The phone only tells us a crash happened. For the error itself, ask the person for a screenshot of the "Something went wrong" screen, or look at Expo.', [['Expo', 'https://expo.dev/']]) +
      linkCard('Server logs', 'Database, sign-in and notification logs.', [['Supabase logs', 'https://supabase.com/dashboard/project/xfwrhetohauzhqqhkibm/logs/explorer'], ['Cloudflare Turnstile', 'https://dash.cloudflare.com/']]) + '</div>';
    return h;
  }
  function meter(label, used, limit, unit, note) {
    var pct = limit ? Math.min(100, Math.round(100 * used / limit)) : 0, colour = pct >= 80 ? 'var(--off)' : pct >= 50 ? 'var(--thinking)' : 'var(--on)';
    return '<div class="stack" style="gap:4px"><div class="row between"><span class="small">' + label + '</span><span class="small"><strong>' + used.toLocaleString('en-AU') + '</strong> of ' + limit.toLocaleString('en-AU') + ' ' + unit + '</span></div>' +
      '<div style="height:8px;border-radius:4px;background:var(--line);overflow:hidden"><div style="height:100%;width:' + pct + '%;background:' + colour + '"></div></div>' + (note ? '<span class="muted small">' + note + '</span>' : '') + '</div>';
  }
  function adminCosts() {
    var g = ui.ains;
    if (g === undefined) return '<p class="muted">Loading...</p>';
    if (!g) return insNeeded();
    var mb = function (b) { return Math.round(Number(b || 0) / 1048576); };
    var today = (g.days || []).slice(-1)[0] || {}, emailsToday = (today.c && today.c.email) || 0;
    var h = '<p class="muted small">Free plan limits, so you can see what\'s close before it costs money. Bars go amber at half and red at 80%.</p>';
    h += '<div class="card wide"><h2>Supabase (database and sign-ins)</h2>' + meter('Database size', mb(g.db_bytes), 500, 'MB') + meter('Photos and files', mb(g.storage_bytes), 1024, 'MB') +
      meter('Monthly active people', g.mau, 50000, 'people') + '<div class="row"><a class="btn small-btn ghost" href="https://supabase.com/dashboard/project/xfwrhetohauzhqqhkibm/usage" target="_blank" rel="noopener">Supabase usage</a></div></div>';
    h += '<div class="card wide"><h2>Emails (Resend)</h2>' + meter('Today', emailsToday, 100, 'emails') + meter('Last 30 days', insSum('email', 30), 3000, 'emails', 'Counts login codes and password resets.') +
      '<div class="row"><a class="btn small-btn ghost" href="https://resend.com/emails" target="_blank" rel="noopener">Resend</a></div></div>';
    h += '<div class="card wide"><h2>Google</h2><p class="small">Google ratings and photos were switched off on 14 Dec 2026 to save money. Only the phone map uses Google now, and it is free on Android. Keep a spending cap set in Google Cloud anyway.</p>' +
      '<div class="row"><a class="btn small-btn ghost" href="https://console.cloud.google.com/billing" target="_blank" rel="noopener">Google Cloud billing</a><a class="btn small-btn ghost" href="https://console.cloud.google.com/google/maps-apis/quotas" target="_blank" rel="noopener">Maps quotas</a></div></div>';
    h += linkCard('Expo (app builds and updates)', 'Builds and over-the-air updates count against the Expo plan.', [['Expo billing', 'https://expo.dev/settings/billing']]);
    return h;
  }
  // Feedback inbox (0070): ideas and problems sent from the phone app (You > Send feedback). Separate from Reports.
  function adminFeedback() {
    var list = ui.afeed;
    if (list === undefined) return '<p class="muted">Loading...</p>';
    if (!list) return insNeeded();
    if (!list.length) return '<div class="card wide"><p class="muted small">No feedback yet. People send it from the phone app: You, Send feedback.</p></div>';
    var kinds = { idea: 'Idea', problem: 'Something broke', other: 'Other' };
    return '<p class="muted small">Newest first. Done ones stay at the bottom for 30 days.</p>' + list.map(function (f) {
      return '<div class="card wide" style="gap:6px' + (f.done ? ';opacity:.55' : '') + '"><div class="row between"><strong class="small" style="color:' + (f.kind === 'problem' ? 'var(--off)' : f.kind === 'idea' ? 'var(--on)' : 'var(--muted)') + '">' + kinds[f.kind] + '</strong>' +
        '<span class="muted small">' + esc(new Date(f.at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</span></div>' +
        '<div style="white-space:pre-wrap">' + esc(f.body) + '</div>' +
        '<div class="muted small">' + (f.venue ? '<b>Venue: ' + esc(f.venue) + '</b>, ' : '') + esc(f.name || 'A deleted account') + (f.username ? ' @' + esc(f.username) : '') + (f.version ? ', app ' + esc(f.version) : '') + (f.platform ? ' on ' + esc(f.platform) : '') + '</div>' +
        '<div class="row">' + (f.done ? '' : '<button class="btn small-btn ghost" data-act="fb-done" data-v="' + esc(f.id) + '">Done</button>') + '<button class="btn small-btn ghost" data-act="fb-delete" data-v="' + esc(f.id) + '">Delete</button></div></div>';
    }).join('');
  }
  function adminVenues(a) {
    var d = ui.adash || {};
    var h = '<div class="card wide"><h2>Open a venue</h2><p class="muted small">Find any venue and manage it as if you were that venue: hours, details, deals, events and stats.</p>' +
      '<div class="field"><label for="find-venue">Venue name</label><input id="find-venue" data-keep type="text" autocomplete="off" maxlength="60" placeholder="Start typing, or leave empty for the busiest" value="' + esc(ui.venueQuery || '') + '"></div>' +
      '<div id="found-venues" class="stack" style="gap:8px">' + foundVenues() + '</div></div>';
    if (!ui.foundVenues) findVenues();
    h += '<div class="card wide"><h2>Venues promoting deals</h2>' + ((d.promoting || []).length ? (d.promoting || []).map(function (v) {
      return '<div class="row between"><div class="grow">' + esc(v.name) + '<div class="muted small">' + v.live + ' live, ' + v.uses + ' codes used in 30 days</div></div><button class="btn small-btn ghost" data-act="manage-venue" data-v="' + esc(v.id) + '">Manage</button></div>';
    }).join('') : '<p class="muted small">No venue has anything live.</p>') + '</div>';
    h += '<div class="card"><h2>Venue requests</h2>' + (a.claims.length ? a.claims.map(function (r) {
      var rejecting = ui.confirm === 'reject:' + r.id;
      return '<div class="stack" style="gap:6px;padding-top:10px;border-top:1px solid var(--line)"><div><strong>' + esc(r.venue_name) + '</strong> for ' + esc(r.user_name) + '</div>' +
        '<div class="small">' + esc(r.contact_name) + ', <a href="tel:' + esc(r.phone) + '">' + esc(r.phone) + '</a>' + (r.abn ? ', ABN ' + esc(r.abn) : '') + '</div>' +
        (r.message ? '<div class="small muted">' + esc(r.message) + '</div>' : '') +
        (r.venue_has_account ? '<div class="small" style="color:var(--thinking)">This venue already has a venue account.</div>' : '') +
        (rejecting
          ? '<div class="field"><label for="reject-note">Note for them (optional)</label><input id="reject-note" data-keep type="text" maxlength="200"></div>' +
            '<div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="claim-decide" data-v="no:' + esc(r.id) + '">Turn down</button><button class="btn small-btn ghost" data-act="cancel-confirm">Back</button></div>'
          : '<div class="row"><button class="btn small-btn" data-act="claim-decide" data-v="yes:' + esc(r.id) + '">Approve</button><button class="btn small-btn ghost" data-act="ask" data-v="reject:' + esc(r.id) + '">Turn down</button></div>') + '</div>';
    }).join('') : '<p class="muted small">No requests waiting.</p>') + '<p class="muted small">Call the number and check they run the venue before approving.</p></div>';

    var pv = (ui.ains && ui.ains.plan_venues) || [];
    h += '<div class="card wide"><h2>Most added to plans, last 30 days</h2>' + (pv.length ? '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Venue</th><th>Added to a plan or Catch-up map</th><th>Picked for a catch-up</th><th>Votes</th></tr></thead><tbody>' +
      pv.map(function (r) { return '<tr><td><button class="linkish" data-act="manage-venue" data-v="' + esc(r.id) + '">' + esc(r.name) + '</button></td><td>' + r.stops + '</td><td>' + r.picks + '</td><td>' + r.votes + '</td></tr>'; }).join('') + '</tbody></table></div>'
      : '<p class="muted small">' + (ui.ains ? 'No venue added to a plan yet.' : 'Run database update 0070 to see this.') + '</p>') + '</div>';
    h += '<div class="card"><h2>Venue accounts</h2>' + (a.venue_accounts.length ? a.venue_accounts.map(function (v) {
      var key = 'unlink:' + v.user_id + ':' + v.venue_id, asking = ui.confirm === key;
      return '<div class="row between"><div class="grow">' + esc(v.venue_name) + '<div class="muted small">' + esc(v.user_name) + '</div></div>' +
        (asking ? '<button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="unlink" data-v="' + esc(v.user_id + ':' + v.venue_id) + '">Remove</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button>'
          : '<button class="btn small-btn ghost" data-act="ask" data-v="' + esc(key) + '">Remove</button>') + '</div>';
    }).join('') : '<p class="muted small">None yet.</p>') + '</div>';

    h += '<div class="card"><h2>Live deals and events</h2>' + (a.deals.length ? a.deals.map(function (d) {
      return '<div class="row between"><div class="grow">' + esc(d.title) + '<div class="muted small">' + esc(d.venue_name + ', ' + d.type + ', ' + fmtSpan(d)) + '</div></div>' +
        '<button class="btn small-btn ghost" data-act="admin-pause" data-v="' + esc(d.id) + '">Pause</button></div>';
    }).join('') : '<p class="muted small">Nothing live.</p>') + '</div>';

    return h;
  }
  // The Reports inbox (0067). Urgent ones first (threats, might be under 18, unwanted sexual messages, or 3+ people
  // reporting the same account this week), then oldest first. Each has a 24-hour clock: we promise a person looks
  // at every report within 24 hours (Digital Duty of Care). Dismiss deletes the report; Deactivate suspends the account.
  function reportClock(due) {
    var left = new Date(due).getTime() - Date.now(), hrs = Math.floor(Math.abs(left) / 3600000), mins = Math.floor(Math.abs(left) % 3600000 / 60000);
    var t = hrs ? hrs + 'h ' + mins + 'm' : mins + 'm';
    return left < 0 ? '<span class="small" style="color:var(--off);font-weight:700">Overdue by ' + t + '</span>' : '<span class="small" style="color:' + (left < 6 * 3600000 ? 'var(--thinking)' : 'var(--on)') + '">' + t + ' left to act</span>';
  }
  function adminReports(a) {
    var list = ui.areports;
    if (list === undefined) return '<p class="muted">Loading...</p>';
    if (!list) {
      // Older database: show the old list from the overview.
      return '<div class="card wide"><h2>Reported messages</h2><p class="muted small">Run database update 0067 for the full Reports inbox.</p>' + ((a && a.reports) || []).map(function (r) {
        return '<div class="stack" style="gap:4px;padding-top:10px;border-top:1px solid var(--line)"><div class="small"><strong>' + esc(r.reported_name || 'Deleted account') + '</strong>: ' + esc(r.message_body) + '</div>' +
          (r.reason ? '<div class="small muted">Reason: ' + esc(r.reason) + '</div>' : '') +
          '<div class="row"><button class="btn small-btn ghost" data-act="report-dismiss" data-v="' + esc(r.id) + '">Dismiss</button></div></div>';
      }).join('') + '</div>';
    }
    var late = list.filter(function (r) { return new Date(r.due_at).getTime() < Date.now(); }).length;
    var h = '<div class="card wide"><p class="small">Look at every report within <strong>24 hours</strong>. Urgent ones are at the top. If someone may be in danger, call 000. ' +
      (late ? '<span style="color:var(--off);font-weight:700">' + late + ' overdue.</span>' : '') + '</p></div>';
    if (!list.length) return h + '<div class="card wide"><p class="small" style="color:var(--on)">No reports. All clear.</p></div>';
    return h + list.map(function (r) {
      var susp = ui.confirm === 'rsusp:' + r.id;
      return '<div class="card wide" style="gap:6px' + (r.urgent ? ';border-color:var(--off)' : '') + '">' +
        '<div class="row" style="justify-content:space-between;flex-wrap:wrap">' + (r.urgent ? '<span class="small" style="color:var(--off);font-weight:700">URGENT</span>' : '<span></span>') + reportClock(r.due_at) + '</div>' +
        '<div><strong>' + esc(r.reported_name || 'Deleted account') + '</strong>' + (r.reported_username ? ' <span class="muted small">@' + esc(r.reported_username) + '</span>' : '') +
        (r.suspended ? ' <span class="small" style="color:var(--off)">Deactivated</span>' : '') + '</div>' +
        '<div class="small">' + esc(r.reason || (r.person ? 'No reason given' : 'Reported message')) + (r.others > 1 ? ' &middot; ' + r.others + ' people reported them this week' : '') + '</div>' +
        '<div class="small muted" style="white-space:pre-wrap">' + esc(String(r.body || '').replace(/^\[Reported person\] /, '')) + '</div>' +
        '<div class="small muted">From ' + esc(r.reporter_name || 'a deleted account') + ', ' + esc(new Date(r.created_at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</div>' +
        (susp ? '<div class="field"><label for="rsusp-reason">Why? (kept on record)</label><input id="rsusp-reason" data-keep type="text" maxlength="200" value="' + esc('Report: ' + (r.reason || 'reported')) + '"></div>' +
          '<div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="report-suspend" data-v="' + esc(r.id) + '">Deactivate and close report</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div>'
          : '<div class="row"><button class="btn small-btn ghost" data-act="report-dismiss" data-v="' + esc(r.id) + '">Looked at, no action</button>' +
            (r.reported && !r.suspended ? '<button class="btn small-btn ghost" data-act="ask" data-v="rsusp:' + esc(r.id) + '">Deactivate account</button>' : '') + '</div>') +
        '</div>';
    }).join('');
  }
  // ---- Invoices and payments between Cruzy and venues (0068). Website only. Admin makes a draft, sends it (it gets its
  // number and is locked), records payments and can void it. The venue sees sent invoices, how to pay, and can say it paid.
  // Sent invoices and payments are never deleted: they are tax records, kept at least 5 years.
  function money(c) { return (Number(c || 0) / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' }); }
  function shortDate(d) { return d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function invStatus(i) {
    if (i.status === 'draft') return '<span class="muted small">Draft</span>';
    if (i.status === 'void') return '<span class="muted small">Void</span>';
    if (i.status === 'paid') return '<span class="small" style="color:var(--on);font-weight:700">Paid</span>';
    if (i.overdue) return '<span class="small" style="color:var(--off);font-weight:700">Overdue</span>';
    return '<span class="small" style="color:var(--thinking);font-weight:700">' + (i.paid_cents ? 'Part paid' : 'Waiting') + '</span>';
  }
  // The invoice itself, as the venue and Admin see it, and as it prints.
  function invoiceDoc(i) {
    var s = i.issuer || ui.billing || {}, tax = s.gst_registered;
    return '<div class="card wide invoice-doc"><div class="row between" style="align-items:flex-start;flex-wrap:wrap;gap:12px"><div><h2 style="margin:0">' + (tax ? 'Tax invoice' : 'Invoice') + '</h2>' +
      '<div class="small">' + esc(i.number || 'Draft, not sent yet') + '</div></div>' +
      '<div class="small" style="text-align:right"><strong>' + esc(s.business_name || 'Cruzy') + '</strong>' + (s.abn ? '<br>ABN ' + esc(s.abn) : '<br><span style="color:var(--thinking)">ABN to come</span>') +
      (s.address ? '<br>' + esc(s.address) : '') + (s.email ? '<br>' + esc(s.email) : '') + '</div></div>' +
      '<div class="row" style="gap:24px;flex-wrap:wrap"><div class="small"><span class="muted">Bill to</span><br><strong>' + esc(i.venue_name) + '</strong>' + (i.bill_to ? '<br><span style="white-space:pre-wrap">' + esc(i.bill_to) + '</span>' : '') + '</div>' +
      '<div class="small"><span class="muted">Issued</span><br>' + (shortDate(i.issued_on) || '-') + '</div><div class="small"><span class="muted">Due</span><br>' + (shortDate(i.due_on) || '-') + '</div>' +
      '<div class="small"><span class="muted">Status</span><br>' + invStatus(i) + '</div></div>' +
      '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Description</th><th>Qty</th><th>Price</th><th style="text-align:right">Amount</th></tr></thead><tbody>' +
      (i.items || []).map(function (x) { return '<tr><td>' + esc(x.text) + '</td><td>' + esc(x.qty) + '</td><td>' + money(x.cents) + '</td><td style="text-align:right">' + money(Math.round(x.qty * x.cents)) + '</td></tr>'; }).join('') +
      '</tbody><tfoot><tr><td colspan="3">Subtotal</td><td style="text-align:right">' + money(i.subtotal_cents) + '</td></tr>' +
      (tax ? '<tr><td colspan="3">GST (10%)</td><td style="text-align:right">' + money(i.gst_cents) + '</td></tr>' : '') +
      '<tr><td colspan="3"><strong>Total' + (tax ? ' incl. GST' : '') + '</strong></td><td style="text-align:right"><strong>' + money(i.total_cents) + '</strong></td></tr>' +
      (i.paid_cents ? '<tr><td colspan="3">Paid</td><td style="text-align:right">' + money(i.paid_cents) + '</td></tr><tr><td colspan="3"><strong>Still owing</strong></td><td style="text-align:right"><strong>' + money(i.owing_cents) + '</strong></td></tr>' : '') +
      '</tfoot></table></div>' + (tax ? '' : '<p class="muted small">No GST has been charged.</p>') +
      (i.notes ? '<p class="small" style="white-space:pre-wrap">' + esc(i.notes) + '</p>' : '') +
      (i.status === 'void' ? '<p class="small" style="color:var(--off)">Voided ' + shortDate(i.voided_at) + ': ' + esc(i.void_reason || '') + '. Nothing to pay.</p>' : '') +
      ((i.status === 'sent') ? '<div class="small"><strong>How to pay</strong><br>Bank transfer to ' + esc(s.business_name || 'Cruzy') + (s.bank_name ? ', ' + esc(s.bank_name) : '') +
        '<br>BSB ' + esc(s.bsb || 'to come') + ' &middot; Account ' + esc(s.account_no || 'to come') + '<br>Reference: <strong>' + esc(i.number || '') + '</strong></div>' : '') +
      ((i.payments || []).length ? '<div class="small"><strong>Payments</strong>' + i.payments.map(function (p) { return '<br>' + shortDate(p.paid_on) + ', ' + money(p.cents) + ', ' + esc(p.method) + (p.reference ? ' (' + esc(p.reference) + ')' : ''); }).join('') + '</div>' : '') +
      '</div>';
  }
  function invTable(list, venueSide) {
    if (!list.length) return '<p class="muted small">' + (venueSide ? 'No invoices yet. Listing on Cruzy is free for now.' : 'No invoices yet.') + '</p>';
    return '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Number</th>' + (venueSide ? '' : '<th>Venue</th>') + '<th>Issued</th><th>Due</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>' +
      list.map(function (i) {
        return '<tr><td>' + esc(i.number || 'Draft') + '</td>' + (venueSide ? '' : '<td>' + esc(i.venue_name) + '</td>') + '<td>' + shortDate(i.issued_on) + '</td><td>' + shortDate(i.due_on) + '</td><td>' + money(i.total_cents) + '</td><td>' + invStatus(i) +
          (!venueSide && i.status === 'sent' && i.venue_says_paid_at ? '<div class="small" style="color:var(--on)">Venue says paid</div>' : '') + '</td>' +
          '<td><button class="btn small-btn ghost" data-act="inv-open" data-v="' + esc(i.id) + '">Open</button></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function invById(id) { return (ui.ainvoices || (ui.vbills && ui.vbills.invoices) || []).filter(function (i) { return i.id === id; })[0]; }
  function adminInvoices(a) {
    var list = ui.ainvoices;
    if (list === undefined) return '<p class="muted">Loading...</p>';
    if (!list) return '<div class="card"><h2>Invoices aren\'t switched on yet</h2><p class="muted small">Run database update 0068 to use them.</p></div>';
    if (ui.invOpen && invById(ui.invOpen)) return adminInvoice(invById(ui.invOpen));
    if (ui.invDraft) return invoiceForm(a);
    if (ui.billEdit) return billingForm();
    var b = ui.billing || {}, sum = function (f) { return list.filter(f).reduce(function (n, i) { return n + Number(i.owing_cents || 0); }, 0); };
    var month = new Date().toISOString().slice(0, 7), paidMonth = 0;
    list.forEach(function (i) { (i.payments || []).forEach(function (p) { if (String(p.paid_on).slice(0, 7) === month) paidMonth += Number(p.cents); }); });
    var h = (!b.abn || !b.bsb ? '<div class="card wide" style="border-color:var(--thinking)"><p class="small">Add the company name, ABN and bank details before sending invoices. <button class="linkish" data-act="bill-edit">Business details</button></p></div>' : '') +
      '<div class="tiles four">' + '<div class="card" style="gap:2px"><div class="muted small">Owing to Cruzy</div><div class="tile-num">' + money(sum(function (i) { return i.status === 'sent'; })) + '</div></div>' +
      '<div class="card" style="gap:2px"><div class="muted small">Overdue</div><div class="tile-num">' + money(sum(function (i) { return i.overdue; })) + '</div></div>' +
      '<div class="card" style="gap:2px"><div class="muted small">Paid this month</div><div class="tile-num">' + money(paidMonth) + '</div></div>' +
      statTile('Drafts', list.filter(function (i) { return i.status === 'draft'; }).length) + '</div>' +
      '<div class="row"><button class="btn small-btn" data-act="inv-new">New invoice</button><button class="btn small-btn ghost" data-act="bill-edit">Business details</button></div>' +
      '<div class="card wide"><h2>All invoices</h2>' + invTable(list, false) + '<p class="muted small">Sent invoices and payments can\'t be deleted. They\'re kept at least 5 years for tax.</p></div>';
    return h;
  }
  function billingForm() {
    var b = ui.billing || {}, f = function (id, label, val, ph) { return '<div class="field"><label for="bs-' + id + '">' + label + '</label><input id="bs-' + id + '" data-keep type="text" maxlength="200" placeholder="' + esc(ph || '') + '" value="' + esc(val || '') + '"></div>'; };
    return '<div class="card wide"><h2>Business details</h2><p class="muted small">Printed on every invoice when it\'s sent. Changing them later doesn\'t change invoices already sent.</p>' +
      f('name', 'Company name', b.business_name, 'Cruzy Pty Ltd') + f('abn', 'ABN', b.abn, '12 345 678 901') + f('address', 'Address', b.address) + f('email', 'Email for invoice questions', b.email) + f('accounts', 'Accounts inbox (gets a PDF copy of every invoice)', b.accounts_email, 'accounts@cruzy.au') +
      '<div class="row">' + f('bank', 'Bank', b.bank_name) + f('bsb', 'BSB', b.bsb, '066-000') + f('acct', 'Account number', b.account_no) + '</div>' +
      '<div class="row">' + f('terms', 'Days to pay', String(b.terms_days == null ? 14 : b.terms_days)) +
      '<label class="row small" style="gap:8px"><input id="bs-gst" type="checkbox"' + (b.gst_registered ? ' checked' : '') + '> Registered for GST (adds 10%)</label></div>' +
      '<div class="row"><button class="btn small-btn" data-act="bill-save">Save</button><button class="btn small-btn ghost" data-act="bill-cancel">Cancel</button></div></div>';
  }
  function invoiceForm(a) {
    var d = ui.invDraft, seen = {}, venues = [];
    (a && a.venue_accounts || []).forEach(function (v) { if (!seen[v.venue_id]) { seen[v.venue_id] = 1; venues.push({ id: v.venue_id, name: v.venue_name }); } });
    if (d.venue && !seen[d.venue]) venues.unshift({ id: d.venue, name: d.venue_name || 'This venue' });
    return '<div class="card wide"><h2>' + (d.id ? 'Edit draft' : 'New invoice') + '</h2><p class="muted small">Prices before GST. It stays a draft until you send it.</p>' +
      '<div class="field"><label for="inv-venue">Venue</label><select id="inv-venue"><option value="">Pick a venue with an account</option>' + venues.map(function (v) { return '<option value="' + esc(v.id) + '"' + (d.venue === v.id ? ' selected' : '') + '>' + esc(v.name) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="inv-billto">Bill to (business name, ABN, address)</label><textarea id="inv-billto" data-keep rows="2" maxlength="400">' + esc(d.bill_to || '') + '</textarea></div>' +
      '<div class="field"><label for="inv-mail">Venue\'s email for invoices (optional)</label><input id="inv-mail" data-keep type="email" maxlength="254" placeholder="Leave empty to use the venue account\'s email" value="' + esc(d.email || '') + '"></div>' +
      '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Description</th><th>Qty</th><th>Price each ($)</th></tr></thead><tbody>' +
      d.items.map(function (x, n) {
        return '<tr><td><input id="inv-t' + n + '" data-keep type="text" maxlength="200" placeholder="Venue Plus, January 2027" value="' + esc(x.text) + '"></td>' +
          '<td><input id="inv-q' + n + '" data-keep type="number" min="0" step="1" style="width:70px" value="' + esc(x.qty) + '"></td>' +
          '<td><input id="inv-p' + n + '" data-keep type="number" min="0" step="0.01" style="width:110px" value="' + esc(x.price) + '"></td></tr>';
      }).join('') + '</tbody></table></div><button class="linkish" data-act="inv-line">+ Add a line</button>' +
      '<div class="field"><label for="inv-notes">Note on the invoice (optional)</label><textarea id="inv-notes" data-keep rows="2" maxlength="1000">' + esc(d.notes || '') + '</textarea></div>' +
      '<div class="row"><button class="btn small-btn" data-act="inv-save">Save draft</button><button class="btn small-btn ghost" data-act="inv-close">Cancel</button></div></div>';
  }
  function readInvDraft() {
    var d = ui.invDraft, val = function (id) { var el = document.getElementById(id); return el ? String(el.value) : null; };
    if (!d) return null;
    if (val('inv-venue') !== null) d.venue = val('inv-venue');
    if (val('inv-billto') !== null) d.bill_to = val('inv-billto');
    if (val('inv-notes') !== null) d.notes = val('inv-notes');
    if (val('inv-mail') !== null) d.email = val('inv-mail');
    d.items.forEach(function (x, n) { if (val('inv-t' + n) !== null) { x.text = val('inv-t' + n); x.qty = val('inv-q' + n); x.price = val('inv-p' + n); } });
    return d;
  }
  function adminInvoice(i) {
    var h = '<div class="row no-print"><button class="btn small-btn ghost" data-act="inv-close">Back to invoices</button><button class="btn small-btn ghost" data-act="inv-print">Print or save PDF</button></div>' + invoiceDoc(i);
    if (i.status === 'draft') {
      h += '<div class="card wide no-print"><h2>Ready to send?</h2><p class="muted small">Sending gives it a number, dates it, and shows it on the venue\'s Invoices page. After that it can\'t be changed.</p>' +
        (ui.confirm === 'inv-del:' + i.id ? '<div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="inv-delete" data-v="' + esc(i.id) + '">Delete draft</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>'
          : '<div class="row"><button class="btn small-btn" data-act="inv-send" data-v="' + esc(i.id) + '">Send to venue</button><button class="btn small-btn ghost" data-act="inv-edit" data-v="' + esc(i.id) + '">Edit</button><button class="btn small-btn ghost" data-act="ask" data-v="inv-del:' + esc(i.id) + '">Delete</button></div>') + '</div>';
    }
    if (i.status === 'sent') {
      h += '<div class="card wide no-print"><h2>Record a payment</h2>' + (i.venue_says_paid_at ? '<p class="small" style="color:var(--on)">The venue says they paid on ' + shortDate(i.venue_says_paid_at) + '. Check the bank, then record it.</p>' : '') +
        '<div class="row"><div class="field grow"><label for="pay-amt">Amount ($)</label><input id="pay-amt" data-keep type="number" min="0" step="0.01" value="' + (i.owing_cents / 100).toFixed(2) + '"></div>' +
        '<div class="field grow"><label for="pay-date">Paid on</label><input id="pay-date" data-keep type="date" value="' + new Date().toISOString().slice(0, 10) + '"></div></div>' +
        '<div class="row"><div class="field grow"><label for="pay-method">How</label><select id="pay-method"><option>Bank transfer</option><option>Card</option><option>Cash</option><option>Other</option></select></div>' +
        '<div class="field grow"><label for="pay-ref">Bank reference (optional)</label><input id="pay-ref" data-keep type="text" maxlength="120"></div></div>' +
        '<button class="btn small-btn" data-act="inv-pay" data-v="' + esc(i.id) + '">Record payment</button></div>';
      if (!i.paid_cents) h += '<div class="card wide no-print"><h2>Void</h2>' + (ui.confirm === 'inv-void:' + i.id
        ? '<div class="field"><label for="void-reason">Why? (kept on record)</label><input id="void-reason" data-keep type="text" maxlength="200"></div><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="inv-void" data-v="' + esc(i.id) + '">Void invoice</button><button class="btn small-btn ghost" data-act="cancel-confirm">Cancel</button></div>'
        : '<p class="muted small">Sent by mistake or the amount is wrong? Void it and make a new one. It stays on record.</p><button class="btn small-btn ghost" data-act="ask" data-v="inv-void:' + esc(i.id) + '">Void</button>') + '</div>';
    }
    if (i.status !== 'draft') h += '<div class="card wide no-print"><h2>Email copy</h2><p class="muted small">' + (i.emailed_at ? 'PDF emailed to ' + esc(i.emailed_to || '') + ' on ' + shortDate(i.emailed_at) + '.' : 'Not emailed yet.') + '</p>' +
      '<button class="btn small-btn ghost" data-act="inv-email" data-v="' + esc(i.id) + '">' + (i.emailed_at ? 'Email it again' : 'Email a copy') + '</button></div>';
    return h + '<p class="muted small no-print">Kept on record until at least ' + shortDate(i.keep_until) + '. A PDF copy is also emailed to the venue and the accounts inbox.</p>';
  }
  // Venue side: their invoices, and how to pay.
  function loadVenueBills() {
    var v = myVenue();
    if (!v) return Promise.resolve();
    return rpc('venue_invoices', { p_venue: v.id }).then(function (r) { ui.vbills = r || { invoices: [] }; }, function () { ui.vbills = null; });
  }
  function venueBills() {
    if (!ui.vdata) return '<p class="muted">Loading your venue...</p>';
    var v = myVenue();
    if (!v) return venueHome();
    var head = '<div class="stack no-print" style="gap:6px"><div class="eyebrow">Invoices</div><h1>' + esc(v.name) + '</h1><p class="muted small">Bills from Cruzy and what you\'ve paid. Print or save any of them as a PDF for your records.</p></div>' + venuePicker();
    if (ui.vbills === undefined) { loadVenueBills().then(render); return head + '<p class="muted">Loading...</p>'; }
    if (!ui.vbills) return head + '<div class="card"><h2>Invoices aren\'t switched on yet</h2><p class="muted small">Cruzy is setting this up. Check back soon.</p></div>';
    var list = ui.vbills.invoices || [], open = ui.invOpen && invById(ui.invOpen);
    if (open) {
      return '<div class="row no-print"><button class="btn small-btn ghost" data-act="inv-close">All invoices</button><button class="btn small-btn ghost" data-act="inv-print">Print or save PDF</button></div>' + invoiceDoc(open) +
        (open.status === 'sent' && !asVenue() ? '<div class="card wide no-print">' + (open.venue_says_paid_at ? '<p class="small" style="color:var(--on)">Thanks. You told us you paid on ' + shortDate(open.venue_says_paid_at) + '. We\'ll mark it paid once it reaches our bank, usually in 1 to 2 business days.</p>'
          : '<p class="small">Paid by bank transfer? Let us know so we can look for it. Use <strong>' + esc(open.number) + '</strong> as the reference.</p><button class="btn small-btn" data-act="inv-said-paid" data-v="' + esc(open.id) + '">We\'ve paid this</button>') + '</div>' : '');
    }
    var owing = list.filter(function (i) { return i.status === 'sent'; }).reduce(function (n, i) { return n + Number(i.owing_cents); }, 0);
    return head + '<div class="tiles"><div class="card" style="gap:2px"><div class="muted small">To pay</div><div class="tile-num">' + money(owing) + '</div></div>' +
      '<div class="card" style="gap:2px"><div class="muted small">Overdue</div><div class="tile-num">' + list.filter(function (i) { return i.overdue; }).length + '</div></div></div>' +
      '<div class="card wide"><h2>Your invoices</h2>' + invTable(list, true) + '<p class="muted small">Questions about a bill? Email ' + esc('support@cruzy.au') + '.</p></div>';
  }
  var venueTimer = null;
  function foundVenues() {
    var list = ui.foundVenues;
    if (!list) return '<p class="muted small">Loading...</p>';
    if (!list.length) return '<p class="muted small">No venue by that name.</p>';
    return list.map(function (v) {
      return '<div class="row between" style="padding-top:8px;border-top:1px solid var(--line)"><div class="grow">' + esc(v.name) + '<div class="muted small">' +
        esc([v.kind, v.has_account ? 'Has a venue account' : 'No venue account', v.live ? v.live + ' live' : ''].filter(Boolean).join(', ')) + '</div></div>' +
        '<button class="btn small-btn" data-act="manage-venue" data-v="' + esc(v.id) + '">Manage</button></div>';
    }).join('');
  }
  function findVenues() {
    var q = String(ui.venueQuery || '').trim();
    rpc('admin_find_venues', { p_q: q }).then(function (list) {
      if (String(ui.venueQuery || '').trim() !== q) return;
      ui.foundVenues = list || []; var box = document.getElementById('found-venues'); if (box) box.innerHTML = foundVenues();
    }).catch(function (x) { ui.foundVenues = []; toast(x.message); });
  }
  // Admin: festivals, gigs and other events not tied to a venue (0055). Add, edit, hide or show, delete.
  var EVENT_KINDS = ['Concert', 'Festival', 'Gig', 'Club night', 'Market', 'Holiday', 'Light show', 'Art', 'Museum', 'Theatre', 'Ballet', 'Comedy', 'Food and drink', 'Other'];
  function adminEvents() {
    var list = ui.aevents, ed = ui.editEvent;
    if (list === undefined) return '<p class="muted">Loading...</p>';
    if (!list) return '<div class="card"><h2>Events aren\'t switched on yet</h2><p class="muted small">Run the latest database update (0055) to manage them here.</p></div>';
    var e = ed && ed !== 'new' ? list.filter(function (x) { return x.id === ed; })[0] : null;
    var start = e ? new Date(e.starts_at).getTime() : Date.now() + 86400000, end = e ? new Date(e.ends_at).getTime() : start + 3 * 3600000;
    var h = '<div class="card wide"><h2>' + (e ? 'Edit event' : 'Add an event') + '</h2><p class="muted small">Festivals, gigs, club nights, markets, holiday events, light shows, art, museums, comedy and food events that aren\'t at a venue on Cruzy. They show on everyone\'s Events tab.</p>' +
      '<div class="field"><label for="ae-title">Name</label><input id="ae-title" data-keep type="text" maxlength="120" value="' + esc(e ? e.title : '') + '"></div>' +
      '<div class="row"><div class="field grow"><label for="ae-kind">Kind</label><select id="ae-kind">' + EVENT_KINDS.map(function (k) { return '<option' + ((e ? e.kind : 'Gig') === k ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select></div>' +
      '<div class="field grow"><label for="ae-place">Where</label><input id="ae-place" data-keep type="text" maxlength="120" placeholder="Freo.Social, Fremantle" value="' + esc(e ? e.place : '') + '"></div></div>' +
      '<div class="row"><div class="field grow"><label for="ae-start">Starts</label><input id="ae-start" data-keep type="datetime-local" step="900" value="' + esc(localInput(start)) + '"></div>' +
      '<div class="field grow"><label for="ae-end">Ends</label><input id="ae-end" data-keep type="datetime-local" step="900" value="' + esc(localInput(end)) + '"></div></div>' +
      '<div class="field"><label for="ae-url">Link to tickets or info</label><input id="ae-url" data-keep type="url" placeholder="https://" value="' + esc(e && e.source_url ? e.source_url : '') + '"></div>' +
      '<div class="field"><label for="ae-about">About (shown on the event page)</label><textarea id="ae-about" data-keep rows="4" maxlength="1200" placeholder="Who\'s playing and what to expect, from the event\'s own listing.">' + esc(e && e.about ? e.about : '') + '</textarea></div>' +
      '<div class="row"><button class="btn small-btn" data-act="ae-save" data-v="' + esc(e ? e.id : '') + '">' + (e ? 'Save' : 'Add event') + '</button>' + (e ? '<button class="btn small-btn ghost" data-act="ae-cancel">Cancel</button>' : '') + '</div></div>';
    h += '<div class="card wide"><h2>Coming up</h2>' + (list.length ? '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Event</th><th>Kind</th><th>When</th><th>Where</th><th></th></tr></thead><tbody>' + list.map(function (x) {
      return '<tr' + (x.active ? '' : ' class="muted"') + '><td>' + esc(x.title) + (x.active ? '' : ' (hidden)') + '</td><td>' + esc(x.kind) + '</td><td>' + esc(new Date(x.starts_at).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</td><td>' + esc(x.place) + '</td>' +
        '<td><div class="row"><button class="btn small-btn ghost" data-act="ae-edit" data-v="' + esc(x.id) + '">Edit</button><button class="btn small-btn ghost" data-act="ae-show" data-v="' + esc(x.id) + '">' + (x.active ? 'Hide' : 'Show') + '</button>' +
        (ui.confirm === 'ae-del:' + x.id ? '<button class="btn small-btn" data-act="ae-delete" data-v="' + esc(x.id) + '">Delete for good</button>' : '<button class="btn small-btn ghost" data-act="ae-ask-delete" data-v="' + esc(x.id) + '">Delete</button>') + '</div></td></tr>';
    }).join('') + '</tbody></table></div>' : '<p class="muted small">No events coming up.</p>') + '</div>';
    return h;
  }
  function adminAnnounce() {
    var d = ui.anns, dr = ui.annDraft;
    if (d === undefined) return '<p class="muted">Loading...</p>';
    if (!d) return '<div class="card"><h2>Announcements aren\'t switched on yet</h2><p class="muted small">Run the latest database update (0053) to use them.</p></div>';
    var h = '<div class="card wide"><h2>Send an announcement</h2><p class="muted small">Goes to every user. ' + Number(d.phones || 0) + ' people have phone notifications set up; anyone who switched off "Cruzy news" won\'t get the notification.</p>';
    if (dr && ui.confirm === 'announce') {
      h += '<div class="annprev"><div class="muted small">Preview</div><div class="banner"><strong>' + esc(dr.title) + '</strong><div class="small">' + esc(dr.body) + '</div></div>' +
        '<p class="small">' + [dr.push ? 'Phone notification to everyone' : '', dr.banner ? 'Listed in Notifications (Chats tab) for ' + dr.days + ' day' + (dr.days === 1 ? '' : 's') : ''].filter(Boolean).join(', and ') + '.</p></div>' +
        '<div class="row"><button class="btn small-btn" data-act="announce-send"' + (ui.annBusy ? ' disabled' : '') + '>Send to everyone</button><button class="btn small-btn ghost" data-act="cancel-confirm">Edit</button></div></div>';
    } else {
      h += '<div class="field"><label for="ann-title">Title</label><input id="ann-title" data-keep type="text" maxlength="60" placeholder="New: bump phones to add friends" value="' + esc(dr ? dr.title : '') + '"></div>' +
        '<div class="field"><label for="ann-body">Message</label><textarea id="ann-body" data-keep maxlength="200" rows="3" placeholder="Up to 200 characters">' + esc(dr ? dr.body : '') + '</textarea></div>' +
        '<label class="row"><input id="ann-push" type="checkbox"' + (!dr || dr.push ? ' checked' : '') + '> Phone notification</label>' +
        '<label class="row"><input id="ann-banner" type="checkbox"' + (!dr || dr.banner ? ' checked' : '') + '> Show in Notifications for <select id="ann-days">' + [1, 3, 7, 14].map(function (n) { return '<option value="' + n + '"' + ((dr ? dr.days : 3) === n ? ' selected' : '') + '>' + n + ' day' + (n === 1 ? '' : 's') + '</option>'; }).join('') + '</select></label>' +
        '<button class="btn small-btn" data-act="announce-preview">Preview</button></div>';
    }
    h += '<div class="card wide"><h2>Sent</h2>' + ((d.list || []).length ? d.list.map(function (a) {
      return '<div class="stack" style="gap:4px;padding-top:8px;border-top:1px solid var(--line)"><div class="row between"><div class="grow"><strong>' + esc(a.title) + '</strong><div class="small">' + esc(a.body) + '</div>' +
        '<div class="muted small">' + esc(new Date(a.at).toLocaleString('en-AU')) + ' by ' + esc(a.who) + (a.push ? ', ' + a.pushed + ' phone' + (a.pushed === 1 ? '' : 's') : '') + (a.live ? ', in Notifications' : '') + '</div></div>' +
        (a.live ? '<button class="btn small-btn ghost" data-act="announce-end" data-v="' + esc(a.id) + '">Take down</button>' : '') + '</div></div>';
    }).join('') : '<p class="muted small">Nothing sent yet.</p>') + '</div>';
    return h;
  }
  // The desktop look for venue and staff accounts, kept in this browser.
  var LOOK_KEY = 'crewzy-desk-look', LOOKS = [['neon', 'Neon Night', '#050506'], ['day', 'Daylight', '#F4F2EE'], ['pop', 'Midnight Pop', 'linear-gradient(135deg,#130A26,#FF4FA0)']];
  function deskLook() { var l = store(LOOK_KEY); return l === 'day' || l === 'pop' ? l : 'neon'; }
  function lookPicker() {
    return '<div class="card wide"><h2>Theme</h2><p class="muted small">The same themes as the phone app. This only changes how the website looks on this computer.</p><div class="looks">' +
      LOOKS.map(function (l) { return '<button class="look" data-act="desk-look" data-v="' + l[0] + '" aria-pressed="' + (deskLook() === l[0]) + '"><i style="background:' + l[2] + '"></i>' + l[1] + '</button>'; }).join('') + '</div></div>';
  }
  var SETTING_NAMES = { age_check_required: ['18+ age check', 'The last step of sign-up: no account is made until the age check is passed. 3 tries, then that phone is blocked from signing up. Older accounts that never passed stay hidden (red) until they do.'], age_check_provider: ['Age check provider', 'Which service runs the age check.'] };
  // ---- Retention and event popularity (0071), at the bottom of Growth. Counts only.
  function growthMore() {
    var g = ui.agrow;
    if (!g) return '';
    var h = '<div class="card wide"><h2>Do new people come back?</h2><p class="muted small">Of the people who signed up' + (g.since ? ' since ' + esc(new Date(g.since + 'T12:00:00').toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) : '') +
      ', how many opened the app again at least 1, 7 and 30 days later. Only counts people who joined long enough ago.</p><div class="tiles">' + (g.retention || []).map(function (r) {
        var pct = r.joined ? Math.round(100 * r.back / r.joined) + '%' : '-';
        return '<div class="card" style="gap:2px"><div class="muted small">After ' + r.days + ' day' + (r.days === 1 ? '' : 's') + '</div><div class="tile-num">' + pct + '</div><div class="muted small">' + r.back + ' of ' + r.joined + ' people</div></div>';
      }).join('') + '</div></div>';
    var ev = g.events || [], n = function (r, k) { return Number((r.counts || {})[k] || 0); };
    h += '<div class="card wide"><h2>Popular events</h2><p class="muted small">What people do with each event in the app. Events from the last 30 days and coming up.</p>' +
      (ev.length ? '<div class="vheat-wrap"><table class="dealtab"><thead><tr><th>Event</th><th>Opened</th><th>Added to a catch-up</th><th>Cruzy calendar</th><th>Phone calendar</th><th>Suggested</th><th>Get tickets</th></tr></thead><tbody>' + ev.map(function (r) {
        return '<tr><td>' + esc(r.title) + ' <span class="muted small">' + esc(new Date(r.starts_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) + '</span></td><td>' + n(r, 'opened') + '</td><td>' + n(r, 'sesh') + '</td><td>' + n(r, 'calendar') + '</td><td>' + n(r, 'phone_calendar') + '</td><td>' + n(r, 'suggest') + '</td><td>' + n(r, 'tickets') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="muted small">Nobody has used an event yet. Counting starts once the phone update is out.</p>') + '</div>';
    return h;
  }
  // ---- Moderation log (0071): every admin action, who did it and when. "Supabase" = changed in the SQL Editor.
  var MOD_KINDS = [['all', 'Everything'], ['accounts', 'Accounts'], ['reports', 'Reports'], ['content', 'Removed content'], ['roles', 'Roles'], ['holds', 'Legal holds'], ['announce', 'Announcements'], ['venues', 'Venues and events'], ['settings', 'Settings']];
  function modKind(a) {
    if (/^(account_|suspend|unsuspend|allowed_back|new_password)/.test(a)) return 'accounts';
    if (/^report/.test(a)) return 'reports';
    if (/^removed_/.test(a) && a !== 'removed_venue') return 'content';
    if (a === 'role_change') return 'roles';
    if (/^hold_/.test(a)) return 'holds';
    if (/announce/.test(a)) return 'announce';
    if (a === 'app_setting') return 'settings';
    return 'venues';
  }
  function modSays(l) {
    var x = l.detail || {}, who = (x.name || 'an account') + (x.username ? ' (@' + x.username + ')' : ''), why = x.reason ? ': ' + x.reason : '';
    var role = function (r) { return r === 'admin' ? 'Cruzy staff' : r === 'venue' ? 'a venue account' : 'a normal account'; };
    switch (l.action) {
      case 'account_created': return 'made an account for ' + who;
      case 'account_deleted': return 'deleted ' + who + why;
      case 'allowed_back': return 'let a removed person sign up again' + why;
      case 'new_password': return 'set a new password for ' + who;
      case 'suspend': return 'deactivated ' + who + why;
      case 'unsuspend': return 'reactivated ' + who;
      case 'report_closed': return 'closed a report about ' + who + why;
      case 'role_change': return 'changed ' + who + ' from ' + role(x.old) + ' to ' + role(x['new']);
      case 'hold_placed': return 'put ' + who + ' on legal hold' + why;
      case 'hold_lifted': return 'lifted the legal hold on ' + who;
      case 'hold_downloaded': return 'downloaded the held records of ' + who;
      case 'venue_request_approved': return 'approved ' + who + ' as ' + (x.venue_name || 'a venue');
      case 'venue_request_declined': return 'declined ' + who + '\'s request for ' + (x.venue_name || 'a venue') + why;
      case 'venue_removed': return 'took ' + (x.venue_name || 'a venue') + ' away from ' + who;
      case 'deal_approved': return 'approved "' + (x.title || 'a deal') + '" at ' + (x.venue_name || 'a venue');
      case 'deal_declined': return 'declined "' + (x.title || 'a deal') + '" at ' + (x.venue_name || 'a venue') + why;
      case 'removed_photo': return 'removed the profile photo of ' + who + why;
      case 'removed_cover': return 'removed the cover photo of ' + who + why;
      case 'removed_name': return 'reset the name of ' + who + why;
      case 'removed_bio': return 'removed the bio of ' + who + why;
      case 'removed_username': return 'changed the username @' + (x.old_username || '?') + ' to @' + (x.new_username || '?') + why;
      case 'removed_nicknames': return 'removed nicknames by or about ' + who + why;
      case 'removed_messages': return 'removed the catch-up chat messages of ' + who + why;
      case 'removed_seshes': return 'removed the catch-up names of ' + who + why;
      case 'removed_crews': return 'renamed the crews of ' + who + why;
      case 'removed_venue': return 'removed the venue listing ' + (x.venue_name || '') + why;
      case 'deal_paused': return 'paused "' + (x.title || 'a deal') + '" at ' + (x.venue_name || 'a venue');
      case 'app_setting': return 'changed ' + (SETTING_NAMES[x.key] ? SETTING_NAMES[x.key][0] : x.key) + ' to ' + JSON.stringify(x['new']);
      case 'venue_hours': return 'changed the hours of ' + (x.venue_name || 'a venue');
      case 'venue_details': return 'changed the details of ' + (x.venue_name || 'a venue');
      case 'venue_change': return 'changed a deal or event at ' + (x.venue_name || 'a venue');
    }
    return l.action.replace(/_/g, ' ') + (x.title ? ': ' + x.title : '');
  }
  function adminModLog() {
    var log = ui.amodlog, f = ui.modKind || 'all';
    if (log === undefined) return '<p class="muted">Loading...</p>';
    if (!log) return '<div class="card wide"><h2>Not switched on yet</h2><p class="muted small">Run database update 0071 to see this.</p></div>';
    var rows = log.filter(function (l) { return f === 'all' || modKind(l.action) === f; });
    return '<div class="card wide"><p class="muted small">Every action by Cruzy staff, newest first. "Supabase" means it was done in the Supabase SQL Editor. Times are on this computer\'s clock.</p>' +
      '<div class="chips">' + MOD_KINDS.map(function (k) { return '<button class="chip" data-act="mod-kind" data-v="' + k[0] + '" aria-pressed="' + (f === k[0]) + '">' + k[1] + '</button>'; }).join('') + '</div>' +
      (rows.length ? rows.map(function (l) {
        return '<div class="small" style="padding-top:8px;border-top:1px solid var(--line)"><strong>' + esc(l.who) + '</strong> ' + esc(modSays(l)) + '<div class="muted small">' + esc(new Date(l.at).toLocaleString('en-AU')) + '</div></div>';
      }).join('') : '<p class="muted small">Nothing here yet.</p>') +
      (ui.amodMore ? '<button class="btn small-btn ghost" data-act="mod-more">Show older</button>' : '') + '</div>';
  }
  // ---- Legal holds (0071): keep an account's records when police or eSafety ask.
  function onHold(id) { return (ui.aholds || []).some(function (h) { return h.user === id; }); }
  function adminHolds() {
    var list = ui.aholds;
    if (list === undefined) return '<p class="muted">Loading...</p>';
    if (!list) return '<div class="card wide"><h2>Not switched on yet</h2><p class="muted small">Run database update 0071 to see this.</p></div>';
    var h = '<div class="card wide"><h2>How it works</h2><p class="muted small">When police or eSafety ask Cruzy to keep someone\'s records, find the account in People and tap Legal hold. ' +
      'Nothing changes for them. Cruzy keeps a copy of their account details, catch-up chats, friends, blocks and reports that would normally be deleted (chats after 8 hours, reports after 90 days, or the whole account if deleted), until you lift the hold. ' +
      'Friend messages are scrambled on the phones, so Cruzy can\'t read or keep them. Download gives you a file to hand over. Every hold, download and lift goes in the Moderation log.</p></div>';
    h += '<div class="card wide"><h2>On hold now</h2>' + (list.length ? list.map(function (x) {
      var lifting = ui.confirm === 'lift:' + x.user;
      return '<div class="stack" style="gap:6px;padding-top:8px;border-top:1px solid var(--line)"><div class="row between"><div class="grow"><strong>' + esc(x.name || 'Unknown') + '</strong>' + (x.username ? ' <span class="muted small">@' + esc(x.username) + '</span>' : '') +
        (x.gone ? ' <span class="small" style="color:var(--off)">Account deleted</span>' : '') + '<div class="small">' + esc(x.reason) + '</div><div class="muted small">Since ' + esc(new Date(x.at).toLocaleDateString('en-AU')) + (x.by ? ' by ' + esc(x.by) : '') + ', ' + x.records + ' records kept</div></div>' +
        (lifting ? '' : '<button class="btn small-btn ghost" data-act="hold-download" data-v="' + esc(x.user) + '">Download</button><button class="btn small-btn ghost" data-act="ask" data-v="lift:' + esc(x.user) + '">Lift hold</button>') + '</div>' +
        (lifting ? '<p class="error">Lifting the hold deletes the kept copies for good. Only do this once whoever asked says they no longer need them.</p><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="lift-hold" data-v="' + esc(x.user) + '">Lift hold</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>' : '') + '</div>';
    }).join('') : '<p class="muted small">No accounts are on hold.</p>') + '</div>';
    return h;
  }
  // ---- Review queue (0071): deals and events venues add or change wait here, hidden, until approved.
  function inReview(id) { return (ui.vreview || []).indexOf(id) >= 0; }
  function reviewCount() { var q = ui.areview; return q ? q.items.length + (q.listings || []).length + (q.events || []).length + (q.boosts || []).length : 0; }
  function boostReview(q) {
    var pr = q.boost_prices; if (!pr) return '';
    var d = function (t) { return new Date(t).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }); };
    var h = '<div class="card wide"><h2>Featured requests</h2><p class="muted small">Venues paying to be featured. Approving makes it live from its start date and adds a draft invoice under Invoices for you to check and send.</p>';
    h += (q.boosts || []).length ? q.boosts.map(function (b) {
      var declining = ui.confirm === 'decline-boost:' + b.id, full = b.taken >= pr.max;
      return '<div class="stack" style="gap:6px;padding-top:8px;border-top:1px solid var(--line)"><div class="row between"><div class="grow"><strong>' + esc(b.title) + '</strong><div class="muted small">' +
        esc(b.venue + ', ' + d(b.starts_at) + ' to ' + d(b.ends_at) + ', ' + money(b.price_cents)) + '</div>' + (full ? '<div class="small" style="color:var(--off)">All ' + pr.max + ' featured spots are taken on some of those days.</div>' : '<div class="muted small">' + b.taken + ' of ' + pr.max + ' spots taken then.</div>') + '</div>' +
        (declining ? '' : '<button class="btn small-btn" data-act="review-boost" data-v="ok:' + esc(b.id) + '"' + (full ? ' disabled' : '') + '>Approve</button><button class="btn small-btn ghost" data-act="ask" data-v="decline-boost:' + esc(b.id) + '">Decline</button>') + '</div>' +
        (declining ? '<div class="field"><label for="decline-note">Why? (the venue sees this)</label><input id="decline-note" data-keep type="text" maxlength="200"></div><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="review-boost" data-v="no:' + esc(b.id) + '">Decline</button><button class="btn small-btn ghost" data-act="cancel-confirm">Keep</button></div>' : '') + '</div>';
    }).join('') : '<p class="small" style="color:var(--on)">Nothing waiting.</p>';
    return h + '<form id="boost-prices" class="row" style="gap:8px;flex-wrap:wrap;align-items:end;padding-top:8px;border-top:1px solid var(--line)" novalidate>' +
      '<div class="field"><label for="bp-3">3 days ($)</label><input id="bp-3" type="number" min="0" max="1000" step="1" value="' + (pr.three_day / 100) + '" style="width:90px"></div>' +
      '<div class="field"><label for="bp-7">A week ($)</label><input id="bp-7" type="number" min="0" max="1000" step="1" value="' + (pr.week / 100) + '" style="width:90px"></div>' +
      '<div class="field"><label for="bp-max">Spots at once</label><input id="bp-max" type="number" min="1" max="10" value="' + pr.max + '" style="width:80px"></div>' +
      '<button class="btn small-btn ghost" type="submit">Save prices</button></form></div>';
  }
  function adminReview() {
    var q = ui.areview;
    if (q === undefined) return '<p class="muted">Loading...</p>';
    if (!q) return '<div class="card wide"><h2>Not switched on yet</h2><p class="muted small">Run database update 0071 to see this.</p></div>';
    var h = q.claims ? '<div class="card wide"><div class="row between"><span>' + q.claims + ' venue sign-up' + (q.claims === 1 ? '' : 's') + ' waiting</span><button class="btn small-btn ghost" data-act="asub" data-v="venues">Open Venues</button></div></div>' : '';
    h += boostReview(q);
    h += '<div class="card wide"><h2>Deals to check</h2><p class="muted small">New or changed by a venue. Customers can\'t see them until you approve. Check the words, the times, and that drink deals follow the rules.</p>' +
      (q.items.length ? q.items.map(function (d) {
        var declining = ui.confirm === 'decline-deal:' + d.id;
        return '<div class="stack" style="gap:6px;padding-top:8px;border-top:1px solid var(--line)"><div class="row between"><div class="grow"><strong>' + esc(d.title) + '</strong><div class="muted small">' +
          esc([d.venue, d.type === 'Events' ? 'Event' : d.type + ' deal', d.start_time + ' to ' + d.end_time, d.is_alcohol ? 'Alcohol' : '', d.discount_pct != null ? d.discount_pct + '% off' : '', d.show ? '' : 'Will stay paused'].filter(Boolean).join(', ')) + '</div></div>' +
          (declining ? '' : '<button class="btn small-btn" data-act="review-deal" data-v="ok:' + esc(d.id) + '">Approve</button><button class="btn small-btn ghost" data-act="ask" data-v="decline-deal:' + esc(d.id) + '">Decline</button>') + '</div>' +
          (declining ? '<div class="field"><label for="decline-note">Why? (kept on record)</label><input id="decline-note" data-keep type="text" maxlength="200"></div><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="review-deal" data-v="no:' + esc(d.id) + '">Decline and remove</button><button class="btn small-btn ghost" data-act="cancel-confirm">Back</button></div>' : '') + '</div>';
      }).join('') : '<p class="small" style="color:var(--on)">Nothing waiting.</p>') + '</div>';
    var decl = function (key, act, id) {
      return ui.confirm === key ? '<div class="field"><label for="decline-note">Why? (kept on record)</label><input id="decline-note" data-keep type="text" maxlength="200"></div><div class="row"><button class="btn small-btn" style="--c:var(--off);--cf:var(--ink)" data-act="' + act + '" data-v="no:' + esc(id) + '">Decline and remove</button><button class="btn small-btn ghost" data-act="cancel-confirm">Back</button></div>'
        : '<div class="row"><button class="btn small-btn" data-act="' + act + '" data-v="ok:' + esc(id) + '">Approve</button><button class="btn small-btn ghost" data-act="ask" data-v="' + key + '">Decline</button></div>';
    };
    h += '<div class="card wide"><h2>Venue listings to check</h2><p class="muted small">New About text and pictures from venues. Check they show the venue, are tasteful and follow the rules.</p>' +
      ((q.listings || []).length ? q.listings.map(function (l) {
        return '<div class="stack" style="gap:8px;padding-top:8px;border-top:1px solid var(--line)"><strong>' + esc(l.venue) + '</strong>' +
          (l.about != null ? '<div class="small"><span class="muted">New About:</span> ' + esc(l.about) + (l.old_about ? '<div class="muted small">Was: ' + esc(l.old_about) + '</div>' : '') + '</div>' : '') +
          (l.pictures.length ? '<div class="vpics">' + l.pictures.map(function (p) { return '<div class="vpic' + (p.cover ? ' cover' : '') + '"><img src="' + esc(p.picture) + '" alt="">' + (p.cover ? '<div class="vpic-tags"><span>Cover</span></div>' : '') + '</div>'; }).join('') + '</div>' : '') +
          decl('decline-listing:' + l.venue_id, 'review-listing', l.venue_id) + '</div>';
      }).join('') : '<p class="small" style="color:var(--on)">Nothing waiting.</p>') + '</div>';
    h += '<div class="card wide"><h2>Venue events to check</h2><p class="muted small">Events venues added. Check the words, date and link. Approving a weekly event approves all its repeats.</p>' +
      ((q.events || []).length ? q.events.map(function (e) {
        return '<div class="stack" style="gap:6px;padding-top:8px;border-top:1px solid var(--line)"><div class="row" style="gap:12px;align-items:flex-start">' +
          (e.picture ? '<img src="' + esc(e.picture) + '" alt="" style="width:120px;height:72px;object-fit:cover;border-radius:10px">' : '') +
          '<div class="grow"><strong>' + esc(e.title) + '</strong><div class="muted small">' + esc([e.venue, e.kind, evWhen(e), e.repeats > 1 ? 'weekly, ' + e.repeats + ' times' : ''].filter(Boolean).join(', ')) + '</div>' +
          (e.about ? '<div class="small">' + esc(e.about) + '</div>' : '') + (e.link ? '<div class="small"><a href="' + esc(e.link) + '" target="_blank" rel="noopener">' + esc(e.link) + '</a></div>' : '') + '</div></div>' +
          decl('decline-event:' + e.id, 'review-event', e.id) + '</div>';
      }).join('') : '<p class="small" style="color:var(--on)">Nothing waiting.</p>') + '</div>';
    return h;
  }
  var TAKEDOWNS = [['photo', 'Profile photo', 'Deletes their profile photo'], ['cover', 'Cover photo', 'Deletes their cover photo'], ['name', 'Name', 'Changes their name to Cruzy member'], ['bio', 'Bio', 'Blanks their bio'],
    ['username', 'Username', 'Gives them a new username like member123456. Tell them, as they log in with it'], ['nicknames', 'Nicknames', 'Deletes nicknames they gave or were given'],
    ['messages', 'Catch-up chat messages', 'Deletes their messages still in catch-up chats'], ['seshes', 'Catch-up names', 'Blanks the names, descriptions and covers of catch-ups they made'], ['crews', 'Crew names', 'Renames crews they made to Crew']];
  function adminSettings() {
    var d = ui.asettings;
    if (d === undefined) return '<p class="muted">Loading...</p>';
    if (!d) return '<div class="card"><h2>Settings aren\'t switched on yet</h2><p class="muted small">Run the latest database update (0053) to see them.</p></div>';
    var st = d.settings || {};
    var h = (window.SESHHON_ADMIN ? '' : lookPicker()) + '<div class="card wide"><h2>App settings</h2><p class="muted small">These apply to everyone, straight away. Each change is logged below.</p>' + Object.keys(st).sort().map(function (k) {
      var nm = SETTING_NAMES[k] || [k.replace(/_/g, ' '), ''], val = st[k];
      var ctl = typeof val === 'boolean'
        ? '<button class="btn small-btn' + (val ? '' : ' ghost') + '" data-act="app-setting" data-v="' + esc(k) + ':' + (!val) + '" aria-pressed="' + val + '">' + (val ? 'On' : 'Off') + '</button>'
        : k === 'age_check_provider'
          ? ['didit', 'yoti'].map(function (o) { return '<button class="chip" data-act="app-setting" data-v="' + esc(k + ':' + JSON.stringify(o)) + '" aria-pressed="' + (val === o) + '">' + o + '</button>'; }).join(' ')
          : '<input id="set-' + esc(k) + '" data-keep type="text" value="' + esc(val == null ? '' : String(val)) + '"><button class="btn small-btn ghost" data-act="app-setting-text" data-v="' + esc(k) + '">Save</button>';
      return '<div class="row between" style="padding-top:10px;border-top:1px solid var(--line)"><div class="grow"><strong>' + esc(nm[0]) + '</strong>' + (nm[1] ? '<div class="muted small">' + esc(nm[1]) + '</div>' : '') + '</div><div class="row">' + ctl + '</div></div>';
    }).join('') + '</div>';
    var log = d.log || [];
    var says = function (l) {
      var x = l.detail || {};
      if (l.action === 'app_setting') return 'changed ' + (SETTING_NAMES[x.key] ? SETTING_NAMES[x.key][0] : x.key) + ' to ' + JSON.stringify(x['new']);
      if (l.action === 'suspend') return 'suspended ' + (x.name || 'an account') + ': ' + (x.reason || '');
      if (l.action === 'unsuspend') return 'reactivated ' + (x.name || 'an account');
      if (l.action === 'venue_hours') return 'changed the hours of ' + (x.venue_name || 'a venue');
      if (l.action === 'venue_details') return 'changed the details of ' + (x.venue_name || 'a venue');
      if (l.action === 'venue_change') return 'changed a deal or event at ' + (x.venue_name || 'a venue');
      return l.action.replace(/_/g, ' ');
    };
    h += '<div class="card wide"><h2>Admin changes</h2>' + (log.length ? log.map(function (l) {
      return '<div class="small" style="padding-top:8px;border-top:1px solid var(--line)"><strong>' + esc(l.who) + '</strong> ' + esc(says(l)) + '<div class="muted small">' + esc(new Date(l.at).toLocaleString('en-AU')) + '</div></div>';
    }).join('') : '<p class="muted small">No changes yet.</p>') + '</div>';
    return h + '<p class="muted small">Admin access is given only by Cruzy, in the Supabase SQL Editor. It can\'t be switched on from the app.</p>';
  }

  /* ---------- render ---------- */
  // The whole screen glows in your status colour: green, amber or red.
  function glow(v) { document.body.setAttribute('data-status', v || ''); }
  function render() {
    if (drag) return; // never rebuild the screen under a finger that is sliding the status switch
    glow(D && D.me && session ? D.me.colour : '');
    var keep = document.getElementById('staff-code'), keepValue = keep ? keep.value : null, keepFocus = keep && document.activeElement === keep;
    var chatIn = document.getElementById('chat-input'), chatValue = chatIn ? chatIn.value : null, chatFocus = chatIn && document.activeElement === chatIn;
    var chatScroll = document.getElementById('chat-list'), chatTop = chatScroll ? chatScroll.scrollTop : null;
    var typing = document.activeElement && document.activeElement.id === 'name';
    var kept = {}, keptFocus = document.activeElement && document.activeElement.hasAttribute && document.activeElement.hasAttribute('data-keep') ? document.activeElement.id : null;
    Array.prototype.forEach.call(view.querySelectorAll('[data-keep]'), function (el) { kept[el.id] = el.value; });
    if (typing && !D) return; // do not wipe the sign-up form while someone is typing in it
    var appBox = document.getElementById('app'); appBox.classList.remove('desk');

    if (!API_URL || !API_KEY) { tabs.hidden = true; view.innerHTML = notConnected(); return; }
    if (!ui.booted) { tabs.hidden = true; view.innerHTML = starting(); return; }
    if (session && ui.loadError && !D) {
      tabs.hidden = true; view.innerHTML = '<div class="stack"><h1>Could not load Cruzy</h1><p class="error">' + esc(ui.loadError) + '</p><button class="btn" data-act="retry-load">Try again</button></div>'; return;
    }
    if (session && ui.twoStep && ui.twoStep.needed) {
      tabs.hidden = true;
      if (!document.getElementById('two-step-screen')) view.innerHTML = twoStepScreen();
      return;
    }
    if (needsAgeCheck() && ui.age.blocked && !(D && D.me)) ageBlocked();
    if (needsAgeCheck() && (D && D.me || waiting())) {
      tabs.hidden = true;
      view.innerHTML = ageCheck();
      return;
    }
    if (session && D && !D.me && isGoogle() && !store(UNDERAGE_KEY)) {
      tabs.hidden = true;
      if (!document.getElementById('google-finish')) view.innerHTML = googleFinish();
      return;
    }
    if (!session || !D || !D.me) {
      tabs.hidden = true;
      var want = ui.auth || (store(INVITE_KEY) || store(UNDERAGE_KEY) || store(AGE_BLOCKED_KEY) ? 'join' : 'login');   // the site opens on Log in; an invite link or under-18 opens sign up
      if (!document.getElementById(want)) {
        view.innerHTML = want === 'login' ? loginScreen() : want === 'reset' ? resetScreen() : welcome();
        mountCaptcha();
      }
      return;
    }
    if (ui.emailStep && ui.emailStep.signUp) {   // straight after sign-up: confirm the email ("Later" skips it)
      tabs.hidden = true;
      if (!document.getElementById('email-confirm')) view.innerHTML = '<div class="stack" style="margin-block:auto">' + heroLogo() + emailCard() + '</div>';
      return;
    }
    if (toWebApp()) { tabs.hidden = true; view.innerHTML = starting(); location.replace('/app/'); return; }
    if (role() === 'user' && store(VENUE_SIGNUP_KEY) && !ui.venueSignupShown) { ui.venueSignupShown = true; ui.tab = 'you'; ui.screen = null; ui.claimOpen = !(ui.role && ui.role.claim && ui.role.claim.status === 'pending'); }
    if (role() !== 'user' && store(VENUE_SIGNUP_KEY)) store(VENUE_SIGNUP_KEY, null);
    var html;
    if (ui.screen && ui.screen.type === 'venue') html = venue(ui.screen.id);
    else if (ui.screen && ui.screen.type === 'redeem') html = redeem(ui.screen.id);
    else html = topBar() + asVenueBar() + ({ home: home, sesh: sesh, map: mapTab, venues: venues, events: events, you: you, admin: adminPage,
      vhome: venueHome, vstats: venueStats, vevents: venueEvents, vdeals: function () { return venueItems(false); }, vbills: venueBills }[ui.tab] || home)();
    var desk = role() !== 'user' && !window.ReactNativeWebView;
    appBox.classList.toggle('desk', desk);
    // The phone app's Admin portal follows the look picked in the app.
    var appLook = window.SESHHON_ADMIN && ['day', 'pop'].indexOf(window.SESHHON_LOOK) >= 0 ? window.SESHHON_LOOK : 'neon';
    document.documentElement.setAttribute('data-look', desk ? deskLook() : appLook);
    appBox.classList.toggle('inapp', !!window.SESHHON_ADMIN);
    view.innerHTML = html;
    mountMap();
    mountMini();
    mountCrawl();
    tabs.hidden = false;
    tellNative();
    var requests = D.requests_in.length;
    appBox.classList.toggle('staff', role() === 'admin');
    if (role() === 'admin' && !asVenue()) { tabs.style.gridTemplateColumns = ''; tabs.innerHTML = adminRail(); }
    else {
    var tabList = venueMode() ? VENUE_TABS : [['home', 'Home'], ['sesh', 'Catch-ups'], ['map', 'Map'], ['venues', 'Venues'], ['events', 'Events']];
    if (role() === 'admin') tabList = tabList.concat([['admin', 'Admin']]);
    tabs.style.gridTemplateColumns = 'repeat(' + tabList.length + ', minmax(0, 1fr))';
    tabs.innerHTML = tabList.map(function (t) {
      return '<button data-act="tab" data-v="' + t[0] + '"' + (ui.tab === t[0] && !ui.screen ? ' aria-current="page"' : '') + '>' + svg(t[0], 22) + '<span>' + t[1] + '</span>' +
        (t[0] === 'home' && requests ? '<span class="badge" aria-label="' + requests + ' friend requests">' + requests + '</span>' : '') + '</button>';
    }).join('');
    }

    Object.keys(kept).forEach(function (id) { var el = document.getElementById(id); if (el) el.value = kept[id]; });
    if (keptFocus && document.getElementById(keptFocus)) document.getElementById(keptFocus).focus();
    var again = document.getElementById('staff-code');
    if (again && keepValue !== null) { again.value = keepValue; if (keepFocus) again.focus(); }
    var chatAgain = document.getElementById('chat-input');
    if (chatAgain && chatValue !== null) { chatAgain.value = chatValue; if (chatFocus) chatAgain.focus(); }
    var listAgain = document.getElementById('chat-list');
    if (listAgain) { listAgain.scrollTop = chatTop !== null ? chatTop : listAgain.scrollHeight; refreshChat(false); }
    else { ui.messages = []; chatKey = ''; }
  }
  function go(top) { render(); if (top) view.scrollTop = 0; }

  // Fetched when the You page opens, so sharing stays one tap (a browser only shares straight after the tap).
  function loadQuickInvite() { if (ui.quickCode || ui.quickAsked) return; ui.quickAsked = true; rpc('quick_invite').then(function (c) { if (c) { ui.quickCode = c; render(); } }, function () {}); }
  function shareInvite() {
    var link = inviteLink();
    ui.linkShown = true;
    if (navigator.share) {
      navigator.share({ title: 'Cruzy', text: 'Join me on Cruzy so we can see when we\'re both up for a catch-up.', url: link }).catch(function () {});
      render();
      return;
    }
    var done = function () { toast('Invite link copied.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { toast('Copy the link shown below.'); });
    else toast('Copy the link shown below.');
    render();
  }

  // The walkthrough after sign-up (tour.js). It shows over the app until it is finished or skipped.
  function showTour(fromSignUp) {
    if (fromSignUp) store(TOUR_KEY, true);
    if (!store(TOUR_KEY) || (ui.emailStep && ui.emailStep.signUp) || !window.FrendzyTour || !D || !D.me || window.FrendzyTour.isOpen()) return;   // after the email step, not over it
    window.FrendzyTour.open({ name: first(D.me.name), onClose: function () { store(TOUR_KEY, null); } });
  }

  var ACT = {
    'retry-load': function () { ui.loadError = null; load(false); },
    tab: function (v) {
      if (v === 'sesh' && ui.tab === 'sesh' && !ui.screen) ui.seshId = null;   // tapping Sesh again goes back from a planned sesh
      ui.tab = v; ui.screen = null; ui.confirm = null; ui.staffError = ''; ui.picker = null; ui.plan = null; go(true);
      if (v === 'map' || v === 'venues') freshVenues(5 * 60000);
      if (v === 'vhome' || v === 'vevents' || v === 'vdeals') { ui.editDeal = null; if (v === 'vhome') ui.vx = null; loadVenueData().then(render); }
      if (v === 'vstats') loadVenueData().then(loadVenueStats).then(render);
      if (v === 'vbills') { ui.invOpen = null; ui.vbills = undefined; loadVenueData().then(loadVenueBills).then(render); }
      if (v === 'admin') { if (ui.asVenue) { ui.asVenue = null; ui.vdata = null; ui.vpick = null; render(); } loadAdminData().then(render); }
      if (v === 'you' && role() === 'user') { loadRole().then(render); loadQuickInvite(); }
      if (v === 'map' && Date.now() - buzzAt > 60000) loadBuzz();
      if (v === 'map' || v === 'sesh' || v === 'events') loadPins().then(function () { if (ui.tab === v && !ui.screen) { if (M.map) M.fit = true; render(); } });
    },
    locate: function () {
      if (!navigator.geolocation) { toast('This phone cannot share its location. Tap the map instead.'); return; }
      geo.busy = true; render();
      navigator.geolocation.getCurrentPosition(function (pos) {
        geo.busy = false; geo.mine = true; geo.chosen = true;
        geo.centre = [pos.coords.latitude, pos.coords.longitude];   // kept in memory only, never sent anywhere
        M.fit = true; render();
      }, function () {
        geo.busy = false; render();
        toast('Could not get your location. Tap the map to pick a spot instead.');
      }, { enableHighAccuracy: false, maximumAge: 300000, timeout: 10000 });
    },
    status: function (v) {
      moveKnob(v); glow(v);
      act('set_status', { new_colour: v }, v === 'on' ? 'You\'re green. Friends who are around can see it.' : null).then(function () {
        ui.tab = 'home'; ui.screen = null; go(false);
      });
    },
    'status-here': function (v) {   // the traffic light in the header: change status and stay on this screen
      if (!D || !D.me || v === D.me.colour) return;
      glow(v);
      act('set_status', { new_colour: v }, { on: 'You\'re green. Friends who are around can see it.', thinking: 'You\'re amber.', off: 'You\'re red. You\'re hidden.' }[v]);
    },
    'go-sesh': function () {
      ui.seshId = null;
      if (liveSesh()) { ui.tab = 'sesh'; go(true); return; }
      ACT['start-sesh']();
    },
    'private-sesh': function () { ui.picker = { mode: 'start', picked: {} }; go(true); },
    'invite-more': function () { ui.picker = { mode: 'invite', picked: {} }; go(true); },
    pick: function (id) {
      var p = ui.picker || ui.plan;
      if (!p) return;
      if (p.picked[id]) delete p.picked[id]; else p.picked[id] = true;
      go(false);
    },
    'go-plan': function () { ui.tab = 'sesh'; ui.screen = null; ui.seshId = null; ACT['plan-sesh'](); },
    'plan-sesh': function () {   // starts at the next half hour, at least an hour from now
      var t = new Date(now() + 3600000); t.setMinutes(t.getMinutes() < 30 ? 30 : 60, 0, 0);
      ui.plan = { at: localInput(t.getTime()), pick: false, picked: {} }; go(true);
    },
    'plan-who': function (v) { if (ui.plan) { ui.plan.pick = v === 'pick'; go(false); } },
    'plan-cancel': function () { ui.plan = null; go(true); },
    'plan-go': function () {
      var p = ui.plan, el = document.getElementById('plan-at'), ids = p ? Object.keys(p.picked) : [];
      if (!p || !el) return;
      var at = new Date(el.value);
      if (!el.value || isNaN(at)) { toast('Pick a date and time.'); return; }
      if (p.pick && !ids.length) return;
      act('plan_sesh', { p_at: at.toISOString(), p_friends: p.pick ? ids : null },
        p.pick ? 'Planned. Only the friends you picked can see it.' : 'Planned. Your friends can see it and say they\'re in.').then(function (r) {
        if (r) { ui.plan = null; ui.seshId = r.id; ui.tab = 'sesh'; go(true); }
      });
    },
    'pres-edit': function () { var s = mySesh(); if (s) { ui.presEdit = s.id; go(false); } },
    'pres-cancel': function () { ui.presEdit = null; go(false); },
    'pres-remove': function () {
      var s = mySesh(); if (!s) return;
      act('set_sesh_pres', { p_sesh: s.id, p_address: '', p_at: null }, 'Pres address removed.').then(function (r) { if (r) { ui.presEdit = null; go(false); } });
    },
    'pres-save': function () {
      var s = mySesh(), a = document.getElementById('pres-address'), t = document.getElementById('pres-time');
      if (!s || !a) return;
      if (!a.value.trim()) { toast('Type the address first.'); return; }
      var at = null;
      if (t && t.value) {   // that time on the day of the sesh, or the evening before for a sesh after midnight
        var start = new Date(s.starts_at), d = new Date(start), hm = t.value.split(':');
        d.setHours(Number(hm[0]), Number(hm[1]), 0, 0);
        if (d > start) d.setDate(d.getDate() - 1);
        at = d.toISOString();
      }
      act('set_sesh_pres', { p_sesh: s.id, p_address: a.value.trim(), p_at: at }, 'Pres address saved. Only the people in the catch-up can see it.').then(function (r) { if (r) { ui.presEdit = null; go(false); } });
    },
    'open-sesh': function (v) { ui.seshId = v; go(true); },
    'sesh-back': function () { ui.seshId = null; go(true); },
    'join-planned': function (v) { act('join_sesh', { p_sesh: v }, 'You\'re in. It goes live at the planned time.'); },
    'start-planned': function () {
      var s = mySesh(); if (!s) return;
      var start = function () { return act('start_planned_sesh', { p_sesh: s.id }, 'Catch-up started. It\'s live now.'); };
      // Starting a sesh now needs green, so tapping this switches you to green first.
      (D.me.colour === 'on' ? start() : act('set_status', { new_colour: 'on' }, 'You\'re green.').then(start)).then(function (r) { if (r) { ui.seshId = null; go(true); } });
    },
    'picker-cancel': function () { ui.picker = null; go(true); },
    'picker-go': function () {
      var p = ui.picker, ids = p ? Object.keys(p.picked) : [], s = mySesh();
      if (!ids.length) return;
      var done = function (r) { if (r) { ui.picker = null; ui.tab = 'sesh'; go(true); } };
      if (p.mode === 'invite' && s) act('invite_to_sesh', { p_sesh: s.id, p_friends: ids }, 'Invited. They can see the catch-up now.').then(done);
      else act('start_private_sesh', { p_friends: ids }, 'Private catch-up started. Only the friends you picked can see it.').then(done);
    },
    'start-sesh': function () { act('start_sesh', {}, 'Catch-up started. Friends who are around can join.').then(function () { ui.tab = 'sesh'; go(true); }); },
    join: function (v) { act('join_sesh', { p_sesh: v }, 'You\'re in.'); },
    'leave-sesh': function () { var s = mySesh(); if (s) { ui.seshId = null; act('leave_sesh', { p_sesh: s.id }); } },
    'end-sesh': function () { var s = mySesh(); if (s) { ui.seshId = null; act('end_sesh', { p_sesh: s.id }, isPlanned(s) ? 'Planned catch-up cancelled.' : 'Catch-up ended.'); } },
    vote: function (v) {
      var s = mySesh(); if (!s) return;
      var mine = (s.votes.filter(function (x) { return x.user_id === D.me.id; })[0] || {}).venue_id;
      act('cast_vote', { p_sesh: s.id, p_venue: mine === v ? null : v });
    },
    lock: function () { var s = mySesh(); if (s) act('lock_sesh', { p_sesh: s.id }, 'Locked in.').then(function () { view.scrollTop = 0; }); },
    suggest: function (v) {
      var s = mySesh(); if (!s) return;
      act('cast_vote', { p_sesh: s.id, p_venue: v }).then(function () { ui.screen = null; ui.tab = 'sesh'; go(true); });
    },
    'crawl-add': function (v) { crawlRun('crawl_add', v, {}, 'Added to the Catch-up map.'); },
    'crawl-remove': function (v) { crawlRun('crawl_remove', v, {}, 'Stop removed.'); },
    'crawl-up': function (v) { crawlRun('crawl_move', v, { p_step: -1 }); },
    'crawl-down': function (v) { crawlRun('crawl_move', v, { p_step: 1 }); },
    'crawl-done': function (v) { var c = crawlStopOf(v); if (c) crawlRun('crawl_done', v, { p_done: !c.done }); },
    'map-pick': function (v) {
      ui.mapPick = v || null; render();
      if (v && M.map && pins && pins[v] && !M.map.getBounds().pad(-0.1).contains(pins[v])) M.map.setView(pins[v], Math.max(M.map.getZoom(), 15), { animate: false });
      var card = document.getElementById('map-pick');
      if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
    'map-filter': function (v) {
      ui.mapFilter = ui.mapFilter === v ? '' : v; M.fitHits = !geo.chosen; render();
    },
    'clear-search': function () {
      ui.venueQuery = ''; render();
      var box = document.getElementById('venue-search'); if (box) box.focus();
    },
    venue: function (v) {
      ui.screen = { type: 'venue', id: v }; go(true);
      if (!pins) loadPins().then(function () { if (ui.screen && ui.screen.id === v) render(); });
    },
    close: function () {
      if (ui.screen && ui.screen.type === 'redeem') { var d = dealById(ui.screen.id); ui.screen = d ? { type: 'venue', id: d.venue_id } : null; }
      else ui.screen = null;
      go(true);
    },
    redeem: function (v) {
      var d = dealById(v);
      if (d && d.code) { ui.screen = { type: 'redeem', id: v }; go(true); return; }
      act('request_deal_code', { p_deal: v }).then(function (r) { if (r) { ui.screen = { type: 'redeem', id: v }; go(true); } });
    },
    'quick-star': function (v) {
      var parts = String(v).split(':'), ven = venueById(parts[0]);
      if (!ven) return;
      act('rate_venue', { p_venue: ven.id, p_stars: Number(parts[1]), p_tags: ven.my_tags }, 'Thanks, rating saved.').then(function () { return freshVenues(0); });
    },
    star: function (v) {
      var ven = venueById(ui.screen.id);
      act('rate_venue', { p_venue: ven.id, p_stars: Number(v), p_tags: ven.my_tags }, 'Rating saved.').then(function () { return freshVenues(0); });
    },
    tag: function (v) {
      var ven = venueById(ui.screen.id);
      if (!ven.my_stars) { toast('Pick your stars first.'); return; }
      var tags = ven.my_tags.indexOf(v) >= 0 ? ven.my_tags.filter(function (t) { return t !== v; }) : ven.my_tags.concat(v);
      act('rate_venue', { p_venue: ven.id, p_stars: ven.my_stars, p_tags: tags }).then(function () { return freshVenues(0); });
    },
    share: shareInvite,
    tour: function () { if (window.FrendzyTour) window.FrendzyTour.open({ name: first(D.me.name) }); },
    'pick-photo': function () { var f = document.getElementById('photo-file'); if (f) f.click(); },
    'remove-photo': function () { savePhoto(null); },
    'age-start': function () {
      ui.ageBusy = true; ui.ageNote = ''; render();
      ageCheckCall('start', { return_to: location.origin + location.pathname, device: ageDevice() }).then(function (r) {
        if (!/^https?:\/\//.test(String(r && r.url))) throw new Error('The age check is not working right now. Try again soon.');
        location.href = r.url;   // the provider's page sends the person back here with ?age_check=done
      }).catch(function (x) {
        ui.ageBusy = false;
        if (/all 3 age check tries/.test(x.message)) { ageBlocked(); view.innerHTML = ''; render(); return; }
        ui.ageNote = x.message; render();
      });
    },
    'age-finish': function () { finishAgeCheck(); },
    'report-msg': function (v) {
      ui.confirm = null;
      rpc('report_message', { p_message: v, p_reason: '' }).then(function () { toast('Reported. Thanks for telling us.'); paintChat(false); }).catch(function (e) { toast(e.message); });
    },
    'hide-status': function (v) { act('set_status_hidden', { p_friend: v, p_hidden: true }, 'Hidden. They\'ll see you as Red, and they won\'t be told.').then(function (r) { if (r) { ui.hides = r; render(); } }); },
    'show-status': function (v) { act('set_status_hidden', { p_friend: v, p_hidden: false }, 'They can see your status again.').then(function (r) { if (r) { ui.hides = r; render(); } }); },
    'block-user': function (v) { ui.confirm = null; act('block_user', { p_user: v }, 'Blocked.'); },
    'block-request': function (v) { ui.confirm = null; act('block_request', { p_friendship: v }, 'Blocked.'); },
    gender: function (v) {
      act('set_safety', { p_gender: v || null, p_women_only: (v === 'woman' || v === 'nonbinary') && !!ui.safety.women_only }).then(function (r) { if (r) { ui.safety = r; render(); } });
    },
    'women-only': function (v) {
      act('set_safety', { p_gender: ui.safety.gender, p_women_only: v === 'on' }, v === 'on' ? 'Women and non-binary only is on.' : 'Women and non-binary only is off.').then(function (r) { if (r) { ui.safety = r; render(); } });
    },
    unblock: function (v) { act('unblock_user', { p_user: v }, 'Unblocked. You can add each other again.'); },
    accept: function (v) { act('answer_friend', { p_friendship: v, p_accept: true }, 'You\'re now friends.'); },
    unfriend: function (v) { ui.confirm = null; act('answer_friend', { p_friendship: v, p_accept: false }); },
    ask: function (v) { ui.confirm = v; go(false); },
    'desk-look': function (v) { store(LOOK_KEY, v); render(); },
    'venue-join': function () { store(VENUE_SIGNUP_KEY, 1); ui.loginAs = null; ACT.auth('join'); },
    'login-as': function (v) {
      // The login screen is only drawn once (so the human check isn't reset), so redraw it here, keeping what was typed.
      ui.loginAs = v;
      var u = document.getElementById('login-user'), pw = document.getElementById('login-pass'), uv = u ? u.value : null, pv = pw ? pw.value : null;
      view.innerHTML = loginScreen(); mountCaptcha();
      if (uv !== null) document.getElementById('login-user').value = uv;
      if (pv !== null) document.getElementById('login-pass').value = pv;
    },
    'cancel-confirm': function () { ui.confirm = null; go(false); },
    vpick: function (v) { ui.vpick = v; ui.editDeal = null; ui.invOpen = null; if (ui.tab === 'vbills') { ui.vbills = undefined; } go(false); },
    'ls-tag': function (v) { var l = ui.vlist && myVenue() && ui.vlist[myVenue().id]; if (!l) return; var d = listingDraft(l), i = d.tags.indexOf(v); if (i >= 0) d.tags.splice(i, 1); else if (d.tags.length < 8) d.tags.push(v); else toast('Pick up to 8 tags.'); render(); },
    'ls-price': function (v) { var l = ui.vlist && myVenue() && ui.vlist[myVenue().id]; if (!l) return; var d = listingDraft(l), n = Number(v); d.price = d.price === n ? null : n; render(); },
    'ls-accent': function (v) { var l = ui.vlist && myVenue() && ui.vlist[myVenue().id]; if (!l) return; listingDraft(l).accent = v || null; render(); },
    'vpic-cover': function (v) { var ven = myVenue(); rpc('venue_set_cover', { p_picture: v }).then(function (r) { ui.vlist[ven.id] = r; ui.ldraft = null; toast('Cover changed.'); render(); }, function (x) { toast(x.message); }); },
    'vpic-rm': function (v) { var ven = myVenue(); ui.confirm = null; rpc('venue_remove_picture', { p_picture: v }).then(function (r) { ui.vlist[ven.id] = r; ui.ldraft = null; toast('Picture removed.'); render(); }, function (x) { toast(x.message); }); },
    'vev-edit': function (v) { ui.vevEdit = v || null; ui.vevError = ''; ui.vevPic = undefined; ui.confirm = null; go(!!v); },
    'vev-nopic': function () { ui.vevPic = null; render(); },
    'vev-rm': function (v) {
      var ven = myVenue(), i = v.indexOf(':');
      ui.confirm = null;
      rpc('venue_delete_event', { p_event: v.slice(i + 1), p_whole_series: v.slice(0, i) === 'all' }).then(function () { toast('Deleted.'); return loadVenueEvents(ven); }).then(render, function (x) { toast(x.message); });
    },
    'review-listing': function (v) {
      var ok = v.slice(0, 3) === 'ok:', id = v.slice(3), note = (document.getElementById('decline-note') || {}).value;
      rpc('admin_review_listing', { p_venue: id, p_ok: ok, p_note: note || null }).then(function () { ui.confirm = null; toast(ok ? 'Approved. It is live.' : 'Declined and removed.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'review-boost': function (v) {
      var ok = v.slice(0, 3) === 'ok:', id = v.slice(3), note = (document.getElementById('decline-note') || {}).value;
      rpc('admin_review_boost', { p_boost: id, p_ok: ok, p_note: note || null }).then(function () { ui.confirm = null; toast(ok ? 'Approved. A draft invoice is waiting under Invoices.' : 'Declined.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'boost-days': function (v) { ui.boostDays = Number(v); render(); },
    'boost-pick': function (v) { ui.boostWhat = v; ACT.tab('vhome'); setTimeout(function () { var c = document.getElementById('boost-card'); if (c) c.scrollIntoView({ behavior: 'smooth' }); }, 300); },
    'boost-ask': function () {
      var v = myVenue(); if (!v) return;
      var what = (document.getElementById('boost-what') || {}).value || null, start = (document.getElementById('boost-start') || {}).value || null;
      ui.boostWhat = what || ''; ui.boostStart = start; ui.boostError = '';
      rpc('venue_request_boost', { p_venue: v.id, p_event: what, p_days: ui.boostDays || 7, p_start: start }).then(function (r) { vx(v).boosts = r; ui.boostWhat = ''; toast('Sent. Cruzy will check it and send an invoice.'); render(); },
        function (x) { ui.boostError = x.message; render(); });
    },
    'boost-cancel': function (id) { var v = myVenue(); rpc('venue_cancel_boost', { p_boost: id }).then(function (r) { vx(v).boosts = r; toast('Cancelled.'); render(); }, function (x) { toast(x.message); }); },
    'staff-rm': function (id) {
      var v = myVenue(); ui.confirm = null;
      rpc('venue_remove_staff', { p_venue: v.id, p_user: id }).then(function () { toast('Login removed.'); return loadVenueExtras(v); }).then(render, function (x) { toast(x.message); render(); });
    },
    'staff-made-ok': function () { ui.staffMade = null; render(); },
    'vfeed-kind': function (v) { ui.vfeedKind = v; render(); },
    'review-event': function (v) {
      var ok = v.slice(0, 3) === 'ok:', id = v.slice(3), note = (document.getElementById('decline-note') || {}).value;
      rpc('admin_review_event', { p_event: id, p_ok: ok, p_note: note || null }).then(function () { ui.confirm = null; toast(ok ? 'Approved. It is live.' : 'Declined and removed.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'deal-edit': function (v) { ui.editDeal = v || null; ui.dealError = ''; ui.dealAlc = null; ui.confirm = null; go(!!v); },
    'deal-toggle': function (v) {
      var ven = myVenue(), d = ven && ven.deals.filter(function (x) { return x.id === v; })[0];
      if (!d) return;
      act('venue_save_deal', { p_deal: d.id, p_venue: ven.id, p_type: d.type, p_title: d.title, p_start: d.start_time, p_end: d.end_time, p_is_alcohol: d.is_alcohol, p_discount: d.discount_pct, p_active: !d.active },
        d.active ? 'Paused.' : 'Showing again.').then(loadVenueData).then(render);
    },
    'deal-delete': function (v) { ui.confirm = null; act('venue_delete_deal', { p_deal: v }, 'Deleted.').then(loadVenueData).then(render); },
    'claim-open': function () { ui.claimOpen = true; ui.claimError = ''; ui.claimVenue = null; ui.claimQuery = ''; freshVenues(5 * 60000); go(false); },
    'claim-close': function () { ui.claimOpen = false; go(false); },
    'claim-pick': function (v) { ui.claimVenue = v || null; if (!v) ui.claimQuery = ''; go(false); },
    'claim-cancel': function () { act('cancel_venue_claim', {}, 'Request cancelled.').then(function (r) { if (r) { ui.role = r; render(); } }); },
    'claim-decide': function (v) {
      var parts = v.split(':'), note = document.getElementById('reject-note');
      ui.confirm = null;
      act('admin_decide_claim', { p_claim: parts[1], p_approve: parts[0] === 'yes', p_note: note ? note.value : null }, parts[0] === 'yes' ? 'Approved. It\'s now a venue account.' : 'Turned down.')
        .then(function (r) { if (r) { ui.adata = r; render(); } });
    },
    unlink: function (v) {
      var parts = v.split(':'); ui.confirm = null;
      act('admin_remove_venue_account', { p_user: parts[0], p_venue: parts[1] }, 'Removed.').then(function (r) { if (r) { ui.adata = r; render(); } });
    },
    'admin-pause': function (v) { act('admin_pause_deal', { p_deal: v }, 'Paused.').then(function (r) { if (r) { ui.adata = r; render(); } }); },
    'new-account': function (v) { ui.newAccount = !!v; ui.newError = ''; ui.newVenue = null; ui.newVenueQuery = ''; go(false); },
    'new-venue': function (v) { ui.newVenue = v || null; if (!v) ui.newVenueQuery = ''; go(false); },
    'made-done': function () { ui.madeAccount = null; go(false); },
    'set-pass': function (v) {
      var input = document.getElementById('set-pass'), pw = input ? input.value : '';
      if (pw.length < 10) { toast('Use a password of at least 10 characters.'); return; }
      rpc('admin_set_password', { p_user: v, p_password: pw }).then(function (r) {
        ui.confirm = null; go(false); toast('New password set for @' + r.username + '. Give it to them.');
      }).catch(function (x) { toast(x.message); });
    },
    'del-account': function (v) {
      var why = String((document.getElementById('del-reason') || {}).value || '').trim();
      if (why.length < 3) { toast('Say why this account is being removed.'); return; }
      ui.confirm = null;
      act('admin_delete_account', { p_user: v, p_reason: why }, 'Account deleted.').then(function (r) {
        if (!r) return;
        ui.found = (ui.found || []).filter(function (u) { return u.id !== v; });
        return loadAdminData().then(render);
      });
    },
    'acct-filter': function (v) { ui.acctFilter = v; ui.accts = null; render(); loadAccountList().then(render); },
    'acct-more': function () { loadAccountList(true).then(render); },
    asub: function (v) { ui.invOpen = null; ui.invDraft = null; ui.billEdit = false; ui.asub = v; ui.tab = 'admin'; ui.screen = null; ui.confirm = null; if (ui.asVenue) { ui.asVenue = null; ui.vdata = null; ui.vpick = null; } if (v === 'venues') ui.foundVenues = null; go(true); loadAdminData().then(render); },
    'manage-venue': function (v) { ui.vbills = undefined; ui.invOpen = null; ui.asVenue = v; ui.vpick = v; ui.vdata = null; ui.vstats = {}; ui.editDeal = null; ui.tab = 'vhome'; ui.screen = null; ui.confirm = null; go(true); loadVenueData().then(render); },
    'leave-venue': function () { ui.asVenue = null; ui.vpick = null; ui.vdata = null; ui.vstats = {}; ui.tab = 'admin'; ui.asub = 'venues'; ui.screen = null; go(true); loadAdminData().then(render); },
    'save-venue': function (v) {
      var val = function (id) { return String((document.getElementById(id) || {}).value || '').trim(); };
      rpc('admin_save_venue', { p_venue: v, p_name: val('av-name'), p_kind: val('av-kind') }).then(function () { toast('Saved.'); return loadVenueData(); }).then(render, function (x) { toast(x.message); });
    },
    'app-setting': function (v) {
      var i = v.indexOf(':'), key = v.slice(0, i), value = JSON.parse(v.slice(i + 1));
      rpc('admin_set_app_setting', { p_key: key, p_value: value }).then(function (r) { ui.asettings = r; toast('Saved.'); render(); }, function (x) { toast(x.message); });
    },
    'app-setting-text': function (v) {
      var el = document.getElementById('set-' + v);
      rpc('admin_set_app_setting', { p_key: v, p_value: el ? el.value : '' }).then(function (r) { ui.asettings = r; toast('Saved.'); render(); }, function (x) { toast(x.message); });
    },
    suspend: function (v) {
      var why = String((document.getElementById('susp-reason') || {}).value || '').trim();
      if (why.length < 3) { toast('Say why this account is being suspended.'); return; }
      rpc('admin_suspend', { p_user: v, p_reason: why }).then(function () { ui.confirm = null; toast('Deactivated.'); findAccounts(); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    unsuspend: function (v) { rpc('admin_unsuspend', { p_user: v }).then(function () { toast('Reactivated.'); findAccounts(); return loadAdminData(); }).then(render, function (x) { toast(x.message); }); },
    'announce-preview': function () {
      var g = function (id) { return document.getElementById(id); };
      var dr = { title: String(g('ann-title').value || '').trim(), body: String(g('ann-body').value || '').trim(), push: g('ann-push').checked, banner: g('ann-banner').checked, days: Number(g('ann-days').value) || 3 };
      ui.annDraft = dr;
      if (dr.title.length < 3 || dr.body.length < 3) { toast('Add a title and a message.'); return; }
      if (!dr.push && !dr.banner) { toast('Pick a phone notification, Notifications, or both.'); return; }
      ui.confirm = 'announce'; go(false);
    },
    'announce-send': function () {
      var dr = ui.annDraft; if (!dr || ui.annBusy) return;
      ui.annBusy = true; render();
      rpc('admin_announce', { p_title: dr.title, p_body: dr.body, p_push: dr.push, p_banner: dr.banner, p_days: dr.days }).then(function (r) {
        ui.annBusy = false; ui.annDraft = null; ui.confirm = null; ui.ann = undefined; ui.annAsked = false;
        toast('Sent.' + (dr.push ? ' Notification queued for ' + r.pushed + ' phone' + (r.pushed === 1 ? '' : 's') + '.' : ''));
        return loadAdminData();
      }).then(render, function (x) { ui.annBusy = false; toast(x.message); render(); });
    },
    // Invoices (0068)
    'inv-open': function (v) { ui.invOpen = v; ui.confirm = null; go(true); },
    'inv-close': function () { ui.invOpen = null; ui.invDraft = null; ui.confirm = null; go(true); },
    'inv-print': function () { window.print(); },
    'inv-new': function () { ui.invOpen = null; ui.invDraft = { venue: '', bill_to: '', email: '', notes: '', items: [{ text: '', qty: 1, price: '' }] }; go(true); },
    'inv-edit': function (v) {
      var i = invById(v); if (!i) return;
      ui.invOpen = null; ui.invDraft = { id: i.id, venue: i.venue_id, venue_name: i.venue_name, bill_to: i.bill_to, email: i.billing_email || '', notes: i.notes, items: (i.items || []).map(function (x) { return { text: x.text, qty: x.qty, price: (x.cents / 100).toFixed(2) }; }) }; go(true);
    },
    'inv-line': function () { var d = readInvDraft(); if (d) { d.items.push({ text: '', qty: 1, price: '' }); render(); } },
    'inv-save': function () {
      var d = readInvDraft(); if (!d) return;
      if (!d.venue) { toast('Pick a venue.'); return; }
      var items = d.items.filter(function (x) { return String(x.text).trim(); }).map(function (x) { return { text: String(x.text).trim(), qty: Number(x.qty) || 0, cents: Math.round((Number(x.price) || 0) * 100) }; });
      rpc('admin_save_invoice', { p_id: d.id || null, p_venue: d.venue, p_bill_to: d.bill_to, p_items: items, p_notes: d.notes, p_email: String(d.email || '').trim() })
        .then(function (r) { ui.invDraft = null; ui.invOpen = r && r.id; toast('Draft saved. Check it, then send.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'inv-send': function (v) {
      rpc('admin_send_invoice', { p_id: v }).then(function (r) {
        toast('Sent. ' + r.number + ' is on the venue\'s Invoices page. Emailing a copy...');
        return invoiceEmail(v).then(function (m) { toast(r.number + ' sent and emailed to ' + m.to.join(', ') + '.'); }, function (x) { toast(r.number + ' is sent, but the email failed: ' + x.message); });
      }).then(loadAdminData).then(render, function (x) { toast(x.message); });
    },
    'inv-email': function (v) { toast('Emailing...'); invoiceEmail(v).then(function (m) { toast('Emailed to ' + m.to.join(', ') + '.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); }); },
    'inv-delete': function (v) { rpc('admin_delete_invoice', { p_id: v }).then(function () { ui.invOpen = null; ui.confirm = null; toast('Draft deleted.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); }); },
    'inv-pay': function (v) {
      var val = function (id) { return String((document.getElementById(id) || {}).value || '').trim(); };
      var cents = Math.round(Number(val('pay-amt')) * 100);
      if (!(cents > 0)) { toast('Type the amount paid.'); return; }
      rpc('admin_record_payment', { p_id: v, p_cents: cents, p_method: val('pay-method'), p_reference: val('pay-ref'), p_paid_on: val('pay-date') || null })
        .then(function (r) { toast(r && r.status === 'paid' ? 'Paid in full.' : 'Payment recorded.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'inv-void': function (v) {
      var why = String((document.getElementById('void-reason') || {}).value || '').trim();
      rpc('admin_void_invoice', { p_id: v, p_reason: why }).then(function () { ui.confirm = null; toast('Voided. It stays on record.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'inv-said-paid': function (v) { rpc('venue_says_paid', { p_id: v }).then(function (r) { ui.vbills = r; toast('Thanks, we\'ll look for it.'); render(); }, function (x) { toast(x.message); }); },
    'bill-edit': function () { ui.billEdit = true; go(true); },
    'bill-cancel': function () { ui.billEdit = false; go(true); },
    'bill-save': function () {
      var val = function (id) { return String((document.getElementById('bs-' + id) || {}).value || '').trim(); };
      rpc('admin_save_billing_settings', { p: { business_name: val('name'), abn: val('abn'), address: val('address'), email: val('email'), accounts_email: val('accounts'), bank_name: val('bank'), bsb: val('bsb'), account_no: val('acct'),
        terms_days: Number(val('terms')) || 0, gst_registered: !!(document.getElementById('bs-gst') || {}).checked } })
        .then(function (b) { ui.billing = b; ui.billEdit = false; toast('Saved.'); render(); }, function (x) { toast(x.message); });
    },
    'ae-edit': function (v) { ui.editEvent = v; render(); window.scrollTo(0, 0); },
    'ae-cancel': function () { ui.editEvent = null; render(); },
    'ae-save': function (v) {
      var val = function (id) { return String((document.getElementById(id) || {}).value || '').trim(); };
      var old = v ? (ui.aevents || []).filter(function (x) { return x.id === v; })[0] : null;
      var s = new Date(val('ae-start')), e = new Date(val('ae-end'));
      if (isNaN(s.getTime()) || isNaN(e.getTime())) { toast('Pick when it starts and ends.'); return; }
      rpc('admin_save_event', { p_id: v || null, p_title: val('ae-title'), p_kind: val('ae-kind'), p_place: val('ae-place'), p_starts: s.toISOString(), p_ends: e.toISOString(), p_url: val('ae-url'), p_active: old ? old.active : true })
        .then(function (r) {
          // The About text is saved by its own call (migration 0063), only when it changed.
          var about = val('ae-about'), t = s.getTime();
          var row = (r || []).filter(function (x) { return v ? x.id === v : x.title === val('ae-title') && new Date(x.starts_at).getTime() === t; })[0];
          if (!row || about === (row.about || '')) return r;
          return rpc('admin_event_about', { p_id: row.id, p_about: about });
        })
        .then(function (r) { ui.aevents = r || []; ui.editEvent = null; toast(v ? 'Saved.' : 'Added. It\'s on the Events tab now.'); render(); }, function (x) { toast(x.message); });
    },
    'ae-show': function (v) {
      var x = (ui.aevents || []).filter(function (y) { return y.id === v; })[0]; if (!x) return;
      rpc('admin_save_event', { p_id: x.id, p_title: x.title, p_kind: x.kind, p_place: x.place, p_starts: x.starts_at, p_ends: x.ends_at, p_url: x.source_url, p_active: !x.active })
        .then(function (r) { ui.aevents = r || []; toast(x.active ? 'Hidden from the app.' : 'Showing in the app.'); render(); }, function (y) { toast(y.message); });
    },
    'ae-ask-delete': function (v) { ui.confirm = 'ae-del:' + v; render(); },
    'ae-delete': function (v) { rpc('admin_delete_event', { p_id: v }).then(function (r) { ui.aevents = r || []; ui.confirm = null; toast('Deleted.'); render(); }, function (x) { toast(x.message); }); },
    'announce-end': function (v) { rpc('admin_end_announcement', { p_id: v }).then(function () { toast('Taken down.'); ui.ann = undefined; ui.annAsked = false; return loadAdminData(); }).then(render, function (x) { toast(x.message); }); },
    takedown: function (v) {
      var i = v.indexOf(':'), kind = v.slice(0, i), id = v.slice(i + 1);
      var why = String((document.getElementById('td-reason') || {}).value || '').trim();
      if (why.length < 3) { toast('Say why it is being removed.'); return; }
      rpc('admin_remove_content', { p_kind: kind, p_id: id, p_reason: why }).then(function (r) {
        toast(r && r.username ? 'Done. Their new username is ' + r.username + '.' : 'Removed.'); findAccounts(); return loadAdminData();
      }).then(render, function (x) { toast(x.message); });
    },
    'rm-venue': function (v) {
      var why = String((document.getElementById('rmv-reason') || {}).value || '').trim();
      if (why.length < 3) { toast('Say why it is being removed.'); return; }
      rpc('admin_remove_content', { p_kind: 'venue', p_id: v, p_reason: why }).then(function () {
        ui.confirm = null; toast('Venue removed.'); ui.asVenue = null; ui.vpick = null; ui.vdata = null; ui.tab = 'admin'; ui.asub = 'venues'; ui.screen = null; go(true); return loadAdminData();
      }).then(render, function (x) { toast(x.message); });
    },
    'review-deal': function (v) {
      var ok = v.slice(0, 3) === 'ok:', id = v.slice(3);
      var note = String((document.getElementById('decline-note') || {}).value || '').trim();
      if (!ok && note.length < 3) { toast('Say why, so it is on record.'); return; }
      rpc('admin_review_deal', { p_deal: id, p_ok: ok, p_note: note || null }).then(function () { ui.confirm = null; toast(ok ? 'Approved. It is live.' : 'Declined and removed.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'mod-kind': function (v) { ui.modKind = v; go(false); },
    'mod-more': function () {
      var log = ui.amodlog || []; if (!log.length) return;
      rpc('admin_moderation_log', { p_before: log[log.length - 1].at }).then(function (d) { ui.amodlog = log.concat(d || []); ui.amodMore = (d || []).length === 100; render(); }, function (x) { toast(x.message); });
    },
    hold: function (v) {
      var why = String((document.getElementById('hold-reason') || {}).value || '').trim();
      if (why.length < 3) { toast('Say who asked and their reference.'); return; }
      rpc('admin_hold', { p_user: v, p_reason: why }).then(function () { ui.confirm = null; toast('On legal hold. Their records are being kept.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    'lift-hold': function (v) { rpc('admin_lift_hold', { p_user: v }).then(function () { ui.confirm = null; toast('Hold lifted.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); }); },
    'hold-download': function (v) {
      rpc('admin_hold_records', { p_user: v }).then(function (d) {
        var name = String((d && d.account && (d.account.username || d.account.name)) || 'account').replace(/[^a-z0-9_-]/gi, '');
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
        a.download = 'cruzy-held-records-' + name + '-' + new Date().toISOString().slice(0, 10) + '.json';
        document.body.appendChild(a); a.click(); a.remove();
        return loadAdminData();
      }).then(render, function (x) { toast(x.message); });
    },
    'allow-back': function (v) { act('admin_allow_back', { p_id: v }, 'They can sign up again.').then(function (r) { if (r) loadAdminData().then(render); }); },
    'fb-done': function (v) { act('admin_feedback_done', { p_id: v }, 'Marked done.').then(function () { return loadAdminData().then(render); }); },
    'fb-delete': function (v) { act('admin_feedback_done', { p_id: v, p_delete: true }, 'Deleted.').then(function () { return loadAdminData().then(render); }); },
    'report-dismiss': function (v) { act('admin_dismiss_report', { p_report: v }, 'Closed.').then(function (r) { if (r) { ui.adata = r; return loadAdminData().then(render); } }); },
    'report-suspend': function (v) {
      var r = (ui.areports || []).filter(function (x) { return x.id === v; })[0]; if (!r) return;
      var why = String((document.getElementById('rsusp-reason') || {}).value || '').trim();
      if (why.length < 3) { toast('Say why this account is being deactivated.'); return; }
      rpc('admin_suspend', { p_user: r.reported, p_reason: why }).then(function () { return rpc('admin_dismiss_report', { p_report: v }); })
        .then(function () { ui.confirm = null; toast('Deactivated and closed.'); return loadAdminData(); }).then(render, function (x) { toast(x.message); });
    },
    auth: function (v) { ui.auth = v || null; ui.loginNote = null; if (v !== 'reset') ui.resetEmail = null; view.innerHTML = ''; render(); },
    'reset-again': function () { ui.resetEmail = null; view.innerHTML = ''; render(); },
    'edit-account': function () { ui.editAccount = !ui.editAccount; go(false); },
    'ts-resend': function () { sendLoginCode(); },
    peek: function (id) {
      var input = document.getElementById(id), btn = input && input.parentNode.querySelector('.peek');
      if (!input) return;
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(show)); btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      input.focus();
    },
    'ts-email': function () { ui.twoStep.mode = 'email'; view.innerHTML = ''; render(); sendLoginCode(); },
    'ts-app': function () { ui.twoStep.mode = 'app'; view.innerHTML = ''; render(); },
    'email-resend': function () {
      if (!ui.emailStep) return;
      emailCode('setup', { email: ui.emailStep.email }).then(function () { toast('Code sent again.'); }, function (x) { toast(x.message); });
    },
    'email-skip': function () {
      var signUp = ui.emailStep && ui.emailStep.signUp;
      ui.emailStep = null;
      if (signUp) { ui.tab = 'home'; view.innerHTML = ''; render(); showTour(false); } else go(false);
    },
    'app-start': function () {
      rpc('totp_start', {}).then(function (r) { ui.totpSetup = r; go(false); }).catch(function (x) { toast(x.message); });
    },
    'app-cancel': function () { ui.totpSetup = null; go(false); },
    'app-off': function () {
      ui.confirm = null;
      rpc('totp_off', {}).then(function () { if (ui.account && ui.account !== 'off') ui.account.app = false; go(false); toast('Authenticator app turned off.'); })
        .catch(function (x) { toast(x.message); });
    },
    'change-email': function () { ui.changeEmail = !ui.changeEmail; go(false); },
    google: function () {
      location.href = API_URL + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(location.origin + location.pathname);
    },
    logout: function () {
      session = null; store(SESSION_KEY, null); store(TOUR_KEY, null); store(VENUE_SIGNUP_KEY, null); D = null; VENUES = null; venuesAsked = false; seen = null; lastKey = '';
      ui.account = undefined; ui.role = undefined; ui.vdata = null; ui.adata = null; ui.removed = null; ui.madeAccount = null; ui.found = null; ui.findQuery = ''; ui.safety = undefined; ui.hides = undefined; ui.age = null; ui.auth = null; ui.editAccount = false; ui.tab = 'home'; ui.screen = null; ui.confirm = null; ui.twoStep = undefined; ui.emailStep = null; ui.changeEmail = false; ui.totpSetup = null;
      ui.asVenue = null; ui.vpick = null; ui.adash = undefined; ui.asettings = undefined; ui.anns = undefined; ui.asub = null; ui.ann = undefined; ui.annAsked = false;
      view.innerHTML = ''; render(); toast('Logged out. Log in again with your username and password.');
    },
    'deactivate-account': function () {
      act('deactivate_account', {}).then(function () {
        ui.confirm = null; ACT.logout();
        toast('Your account is deactivated. Log in any time to bring it back.');
      });
    },
    'delete-account': function () {
      var goneId = session && session.user_id;
      act('delete_account', {}).then(function () {
        if (goneId) forgetPhone(goneId);
        store(LAST_USER_KEY, null);
        session = null; store(SESSION_KEY, null); store(TOUR_KEY, null); D = null; VENUES = null; venuesAsked = false; seen = null; ui.confirm = null; ui.tab = 'home'; ui.screen = null; ui.account = undefined; ui.role = undefined; ui.vdata = null; ui.adata = null; ui.removed = null; ui.madeAccount = null; ui.found = null; ui.findQuery = ''; ui.safety = undefined; ui.hides = undefined; ui.age = null; ui.twoStep = undefined; ui.emailStep = null; ui.changeEmail = false; ui.totpSetup = null;
        view.innerHTML = ''; render(); toast('Your account will be deleted for good in 24 hours. Changed your mind? Log in before then.');
      });
    }
  };

  /* ---------- status switch: drag or flick the knob ---------- */
  var drag = null, swallowClick = false;
  function moveKnob(v) {
    var el = document.getElementById('status-slide');
    if (!el || SWITCH.indexOf(v) < 0) return;
    el.style.setProperty('--i', SWITCH.indexOf(v));
    el.style.setProperty('--c', COLORS[v]);
    [].forEach.call(el.querySelectorAll('.stop'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === v)); });
  }
  document.addEventListener('pointerdown', function (e) {
    var el = e.target.closest('#status-slide');
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
    var start = SWITCH.indexOf(D && D.me ? D.me.colour : 'off');
    drag = { el: el, knob: el.querySelector('.knob'), id: e.pointerId, x0: e.clientX, t0: Date.now(), start: start, at: start,
      step: (el.getBoundingClientRect().width - 10) / 3, moved: false };
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.x0;
    if (!drag.moved) {
      if (Math.abs(dx) < 6) return;
      drag.moved = true;
      drag.el.classList.add('dragging');
      try { drag.el.setPointerCapture(e.pointerId); } catch (err) {}
    }
    var pos = Math.max(0, Math.min(2 * drag.step, drag.start * drag.step + dx));
    drag.knob.style.transform = 'translateX(' + pos + 'px)';
    var at = Math.round(pos / drag.step);
    if (at !== drag.at) { drag.at = at; drag.el.style.setProperty('--c', COLORS[SWITCH[at]]); if (navigator.vibrate) navigator.vibrate(8); }
  });
  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null;
    if (!d.moved) return;
    swallowClick = true; setTimeout(function () { swallowClick = false; }, 0);
    d.el.classList.remove('dragging');
    d.knob.style.transform = '';
    var at = d.at, dx = e.clientX - d.x0;
    // A quick flick moves at least one stop in the direction of the flick.
    if (!cancelled && at === d.start && Math.abs(dx) > 20 && Date.now() - d.t0 < 300) at = Math.max(0, Math.min(2, d.start + (dx > 0 ? 1 : -1)));
    var v = SWITCH[cancelled ? d.start : at];
    if (D && D.me && v !== D.me.colour) ACT.status(v);
    else { moveKnob(SWITCH[d.start]); render(); }
  }
  document.addEventListener('pointerup', function (e) { endDrag(e, false); });
  document.addEventListener('pointercancel', function (e) { endDrag(e, true); });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'radius') setRadius(e.target.value);
    if (e.target.id === 'venue-search') setSearch(e.target.value);
    if (e.target.id === 'find-venue') { ui.venueQuery = e.target.value; clearTimeout(venueTimer); venueTimer = setTimeout(findVenues, 250); }
    if (e.target.id === 'find-account') { ui.findQuery = e.target.value; clearTimeout(findTimer); findTimer = setTimeout(findAccounts, 250); }
    if (e.target.id === 'an-venue') { ui.newVenueQuery = e.target.value; var vh = document.getElementById('an-venue-hits'); if (vh) vh.innerHTML = newVenueHits(); }
    if (e.target.id === 'ls-about') { var lc = document.getElementById('ls-count'); if (lc) lc.textContent = e.target.value.length + ' / 200. Changes to About are checked by Cruzy before they show.'; }
    if (e.target.id === 'claim-search') { ui.claimQuery = e.target.value; var ch = document.getElementById('claim-hits'); if (ch) ch.innerHTML = claimHits(); }
  });
  document.addEventListener('change', function (e) {
    if (e.target.id !== 'photo-file' || !e.target.files || !e.target.files[0]) return;
    var file = e.target.files[0];
    if (!/^image\//.test(file.type)) { toast('Pick a photo.'); return; }
    shrinkPhoto(file).then(savePhoto, function () { toast('That photo could not be opened. Try a different one.'); });
  });
  document.addEventListener('change', function (e) {
    var id = e.target.id;
    if ((id !== 'vpic-file' && id !== 'vev-file') || !e.target.files || !e.target.files[0]) return;
    var file = e.target.files[0], ven = myVenue();
    if (!/^image\//.test(file.type)) { toast('Pick a picture.'); return; }
    shrinkWide(file).then(function (url) {
      if (id === 'vev-file') { ui.vevPic = url; render(); return; }
      var l = ui.vlist && ven && ui.vlist[ven.id];
      ui.vpicBusy = true; render();
      return rpc('venue_add_picture', { p_venue: ven.id, p_picture: url, p_cover: !(l && l.pictures && l.pictures.length) })
        .then(function (r) { ui.vlist[ven.id] = r; ui.ldraft = null; toast(role() === 'venue' ? 'Added. It shows once Cruzy has checked it.' : 'Picture added.'); }, function (x) { toast(x.message); })
        .then(function () { ui.vpicBusy = false; render(); });
    }, function () { toast('That picture could not be used. Try a different one.'); });
  });
  document.addEventListener('change', function (e) { if (e.target.id === 'radius' && M.map) { M.fit = true; drawMap(); } });   // zoom to the circle once the slider is let go
  document.addEventListener('toggle', function (e) {   // remember which settings sections are open
    var d = e.target;
    if (d && d.classList && d.classList.contains('set')) ui.sets[d.getAttribute('data-set')] = d.open;
  }, true);
  document.addEventListener('click', function (e) {
    if (swallowClick) return;
    var b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    var fn = ACT[b.getAttribute('data-act')];
    if (fn) fn(b.getAttribute('data-v'));
  });

  // Crops the middle square of a photo and shrinks it to 160 x 160 on this phone before it is sent.
  function shrinkPhoto(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function () {
        var img = new Image();
        img.onerror = reject;
        img.onload = function () {
          var side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas');
          if (!side) return reject(new Error('empty'));
          c.width = c.height = 160;
          c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 160, 160);
          var out = c.toDataURL('image/jpeg', 0.82);
          if (out.length > 60000) out = c.toDataURL('image/jpeg', 0.6);
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  function savePhoto(dataUrl) {
    ui.photoBusy = true; render();
    rpc('set_photo', { p_photo: dataUrl }).then(loadPhotos).then(function () { toast(dataUrl ? 'Photo saved.' : 'Photo removed.'); })
      .catch(function (e) { toast(e.message); })
      .then(function () { ui.photoBusy = false; render(); });
  }

  function sendPendingInvite() {
    var code = store(INVITE_KEY);
    if (!code) return Promise.resolve();
    store(INVITE_KEY, null);
    return rpc('request_friend', { p_code: code }).then(function (r) {
      if (r && r.state === 'accepted') toast('You and ' + first(r.name) + ' are now friends.');
      else if (r) toast('Friend request sent to ' + first(r.name) + '.');
    }).catch(function (e) { toast(e.message); });
  }

  // The username and password picked on the sign-up screen. Kept in memory only, never in storage,
  // so they are lost if the age check leaves the page; then the You page asks for them again.
  var newLogin = null, newGoogleName = null;
  function saveNewLogin() {
    var g = newGoogleName;
    newGoogleName = null;
    if (g) return rpc('save_google_username', { p_username: g }).then(function (r) { store(LAST_USER_KEY, r.username); }, function (e) { toast(e.message); });
    var l = newLogin;
    newLogin = null;
    if (!l) return Promise.resolve();
    return rpc('save_account', { p_username: l.username, p_password: l.password }).then(function (r) {
      store(LAST_USER_KEY, r.username);   // load() then reads the account
      // Then a code to confirm the email. The account is saved either way; the email can be added later on the You page.
      if (l.email) return emailCode('setup', { email: l.email }).then(function (sent) { ui.emailStep = { email: l.email, hint: sent.hint, signUp: true }; }, function (x) { toast(x.message); });
    }, function (e) { ui.tab = 'you'; toast(e.message + ' Pick another username below.'); });
  }
  function finishSignUp(name, dob) {
    return (store(VENUE_SIGNUP_KEY) ? rpc('mark_venue_signup').catch(function () {}) : Promise.resolve())
      .then(function () { return rpc('api_sign_up', { p_name: name, p_birth_date: dob }); })
      .then(function () { waiting(null); })
      .then(saveNewLogin)
      .then(sendPendingInvite)
      .then(function () { document.activeElement && document.activeElement.blur(); view.innerHTML = ''; return load(); })
      .then(function () { showTour(true); });
  }
  // After the provider's page sends the person back (or they tap "check again").
  function finishAgeCheck() {
    if (!session) return Promise.resolve();
    ui.ageBusy = true; ui.ageNote = ''; render();
    return ageCheckCall('finish').then(function (r) {
      var result = r && r.result;
      if (r && r.blocked) { ageBlocked(); view.innerHTML = ''; return; }
      return loadAge().then(function () {
        if (result === 'passed') {
          var w = waiting();
          if (w && !(D && D.me)) return finishSignUp(w.name, w.dob);
          toast('Thanks, you\'re verified.');
          return load();
        }
        if (result === 'pending') ui.ageNote = 'Your check is still being looked at. This can take a few minutes.';
        else if (result === 'failed') {
          var left = typeof r.tries_left === 'number' ? r.tries_left : ui.age && ui.age.tries_left;
          ui.ageNote = 'We couldn\'t confirm you\'re 18 or over.' + (typeof left === 'number' ? ' You have ' + left + (left === 1 ? ' try' : ' tries') + ' left.' : '') + ' You can try again, for example with ID.';
        }
      });
    }).catch(function (x) { ui.ageNote = x.message; })
      .then(function () { ui.ageBusy = false; render(); });
  }

  document.addEventListener('submit', function (e) {
    e.preventDefault();
    if (e.target.id === 'hours-form') {
      var ven = ui.screen && venueById(ui.screen.id), val = document.getElementById('hours-input').value.trim();
      if (!ven) return;
      if (val && !(window.SeshHours && window.SeshHours.parse(val))) { ui.hoursError = 'Those hours could not be read. Try a format like: Mo-Fr 16:00-24:00; Sa,Su 12:00-02:00'; render(); return; }
      ui.hoursError = '';
      act('set_venue_hours', { p_venue: ven.id, p_hours: val }, 'Hours saved.').then(function () { return freshVenues(0); });
      return;
    }
    if (e.target.id === 'listing-form') { saveListing(); return; }
    if (e.target.id === 'staff-form') {
      var sv = myVenue(), sval = function (id) { return String((document.getElementById(id) || {}).value || '').trim(); };
      ui.staffError2 = '';
      rpc('venue_add_staff', { p_venue: sv.id, p_name: sval('st-name'), p_username: sval('st-user'), p_password: (document.getElementById('st-pass') || {}).value || '' })
        .then(function (r) { ui.staffMade = r; ['st-name', 'st-user', 'st-pass'].forEach(function (id) { var el = document.getElementById(id); if (el) el.value = ''; }); return loadVenueExtras(sv); }, function (x) { ui.staffError2 = x.message; })
        .then(render);
      return;
    }
    if (e.target.id === 'weekly-form') {
      var wv = myVenue(), on = (document.getElementById('wk-on') || {}).checked;
      rpc('venue_set_weekly', { p_venue: wv.id, p_email: (document.getElementById('wk-email') || {}).value || '', p_on: !!on }).then(function () { toast(on ? 'Saved. The first email comes next Monday.' : 'Saved. No weekly email.'); return loadVenueExtras(wv); }, function (x) { toast(x.message); }).then(render);
      return;
    }
    if (e.target.id === 'vfeed-form') {
      var fb = document.getElementById('vfeed-body');
      rpc('send_feedback', { p_kind: ui.vfeedKind || 'idea', p_body: fb ? fb.value : '', p_version: 'venue website', p_platform: 'web' }).then(function () { if (fb) fb.value = ''; toast('Thanks! The Cruzy team will read it.'); }, function (x) { toast(x.message); });
      return;
    }
    if (e.target.id === 'boost-prices') {
      var n = function (id) { return Number((document.getElementById(id) || {}).value || 0); };
      rpc('admin_set_boost_prices', { p_three_day: Math.round(n('bp-3') * 100), p_week: Math.round(n('bp-7') * 100), p_max: n('bp-max') }).then(function () { toast('Prices saved.'); return loadAdminData(); }, function (x) { toast(x.message); }).then(render);
      return;
    }
    if (e.target.id === 'vevent-form') { saveVenueEvent(); return; }
    if (e.target.id === 'deal-form') {
      var dv = myVenue(), isEv = ui.tab === 'vevents', val2 = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
      if (!dv) return;
      var alc = document.getElementById('deal-alcohol'), disc = val2('deal-discount').trim();
      var old = ui.editDeal && ui.editDeal !== 'new' ? dv.deals.filter(function (x) { return x.id === ui.editDeal; })[0] : null;
      rpc('venue_save_deal', {
        p_deal: old ? old.id : null, p_venue: dv.id, p_type: isEv ? 'Events' : val2('deal-type'), p_title: val2('deal-title').trim(),
        p_start: val2('deal-start'), p_end: val2('deal-end'), p_is_alcohol: !!(alc && alc.checked), p_discount: disc === '' ? null : Number(disc), p_active: old ? old.active : true
      }).then(function () {
        ui.editDeal = null; ui.dealError = ''; ui.dealAlc = null; toast(isEv ? 'Event saved.' : 'Deal saved.');
        return loadVenueData().then(function () { go(true); });
      }).catch(function (x) { ui.dealError = x.message; ui.dealAlc = !!(alc && alc.checked); render(); });
      return;
    }
    if (e.target.id === 'admin-new') {
      var nv = function (id) { return document.getElementById(id).value; };
      var nuser = nv('an-user').trim().toLowerCase(), npass = nv('an-pass'), ndob = nv('an-dob');
      if (!nv('an-name').trim()) { ui.newError = 'Enter their first name.'; render(); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(ndob)) { ui.newError = 'Enter their date of birth.'; render(); return; }
      if (ndob > eighteenYearsAgo()) { ui.newError = 'Cruzy is for people aged 18 and over.'; render(); return; }
      if (!/^[a-z0-9_]{3,20}$/.test(nuser)) { ui.newError = 'Pick a username of 3 to 20 letters, numbers or _.'; render(); return; }
      if (npass.length < 10) { ui.newError = 'Use a password of at least 10 characters.'; render(); return; }
      ui.newBusy = true; ui.newError = ''; render();
      rpc('admin_create_account', { p_name: nv('an-name'), p_birth_date: ndob, p_username: nuser, p_password: npass, p_venue: ui.newVenue || null }).then(function (r) {
        ui.newBusy = false; ui.newAccount = false; ui.newVenue = null; ui.madeAccount = r;
        Array.prototype.forEach.call(view.querySelectorAll('#admin-new [data-keep]'), function (el) { el.value = ''; });
        return loadAdminData().then(function () { go(false); });
      }).catch(function (x) { ui.newBusy = false; ui.newError = x.message; render(); });
      return;
    }
    if (e.target.id === 'claim-form') {
      if (!ui.claimVenue) { ui.claimError = 'Pick your venue from the list.'; render(); return; }
      var cv = function (id) { return document.getElementById(id).value; };
      rpc('claim_venue', { p_venue: ui.claimVenue, p_contact: cv('claim-contact'), p_phone: cv('claim-phone'), p_abn: cv('claim-abn'), p_message: cv('claim-message') }).then(function (r) {
        ui.role = r; ui.claimOpen = false; ui.claimError = ''; toast('Request sent. The Cruzy team will be in touch.'); render();
      }).catch(function (x) { ui.claimError = x.message; render(); });
      return;
    }
    if (e.target.id === 'google-finish') {
      var gname = document.getElementById('g-name').value.trim(), gdob = document.getElementById('g-dob').value, gu = document.getElementById('g-user').value.trim().toLowerCase();
      var gerr = document.getElementById('g-error'), gbtn = document.getElementById('g-btn');
      var gfail = function (msg) { gerr.textContent = msg; gerr.hidden = false; gbtn.disabled = false; };
      if (!gname) return gfail('Enter your first name to continue.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(gdob) || gdob < '1900-01-01' || gdob > todayPerth()) return gfail('Enter your date of birth.');
      if (gdob > eighteenYearsAgo()) { store(UNDERAGE_KEY, true); view.innerHTML = tooYoung(); return; }
      if (!/^[a-z0-9_]{3,20}$/.test(gu)) return gfail('Pick a username of 3 to 20 letters, numbers or _.');
      gbtn.disabled = true; gerr.hidden = true;
      rpc('username_free', { p_username: gu }).catch(function (x) { if (x.missing) return true; throw x; })
        .then(function (free) { if (free === false) throw new Error('That username is taken. Try another.'); newGoogleName = gu; })
        .then(loadAge)
        .then(function () {
          if (needsAgeCheck()) { waiting({ name: gname, dob: gdob }); ui.ageNote = ''; document.activeElement && document.activeElement.blur(); render(); return; }
          return finishSignUp(gname, gdob);
        })
        .catch(function (x) { gfail(x.message); });
      return;
    }
    if (e.target.id === 'join') {
      var name = document.getElementById('name').value.trim(), dob = document.getElementById('dob').value;
      var ju = document.getElementById('join-user').value.trim().toLowerCase(), jp = document.getElementById('join-pass').value;
      var err = document.getElementById('join-error'), btn = document.getElementById('join-btn');
      var fail = function (msg) { err.textContent = msg; err.hidden = false; btn.disabled = false; };
      if (!name) return fail('Enter your first name to continue.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob < '1900-01-01' || dob > todayPerth()) return fail('Enter your date of birth.');
      if (dob > eighteenYearsAgo()) { store(UNDERAGE_KEY, true); view.innerHTML = tooYoung(); return; }
      if (!/^[a-z0-9_]{3,20}$/.test(ju)) return fail('Pick a username of 3 to 20 letters, numbers or _.');
      if (jp.length < 10) return fail('Use a password of at least 10 characters.');
      var je = document.getElementById('join-email').value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(je)) return fail('Enter your email address. Login codes go there.');
      btn.disabled = true; err.hidden = true;
      (session ? Promise.resolve() : captchaReady(btn).then(signInAnonymously))
        // An older database without username_free() just skips this early check; save_account still refuses a taken name.
        .then(function () { return rpc('username_free', { p_username: ju }).catch(function (x) { if (x.missing) return true; throw x; }); })
        .then(function (free) {
          if (free === false) throw new Error('That username is taken. Try another.');
          newLogin = { username: ju, password: jp, email: je };
        })
        .then(loadAge)
        .then(function () {
          if (needsAgeCheck()) { waiting({ name: name, dob: dob }); ui.ageNote = ''; document.activeElement && document.activeElement.blur(); render(); return; }
          return finishSignUp(name, dob);
        })
        .catch(function (x) { fail(x.message); });
    }
    if (e.target.id === 'login') {
      var lu = document.getElementById('login-user').value.trim(), lp = document.getElementById('login-pass').value;
      var lerr = document.getElementById('login-error'), lbtn = document.getElementById('login-btn');
      var lfail = function (msg) { lerr.textContent = msg; lerr.hidden = false; lbtn.disabled = false; };
      if (!lu || !lp) return lfail('Enter your username or email, and your password.');
      lbtn.disabled = true; lerr.hidden = true;
      captchaReady(lbtn).then(function (t) {
        return (lu.indexOf('@') > 0 ? emailLoginName(lu, lp) : Promise.resolve(lu)).then(function (name) { return signInWithPassword(name, lp, t); });
      }).then(function () {
        store(LAST_USER_KEY, lu.toLowerCase());
        // Straight after an emailed password reset, this login doesn't need another code.
        var ticket = ui.ticket; ui.ticket = null;
        return ticket ? rpc('two_step_use_ticket', { p_ticket: ticket }).then(function (ok) { if (ok) return refreshSession(); }, function () {}) : null;
      }).then(function () {
        D = null; VENUES = null; venuesAsked = false; lastKey = ''; ui.auth = null; ui.loginName = ''; ui.loginNote = null; ui.account = undefined; ui.role = undefined; ui.vdata = null; ui.adata = null; ui.removed = null; ui.madeAccount = null; ui.found = null; ui.findQuery = ''; ui.safety = undefined; ui.hides = undefined; ui.age = null; ui.twoStep = undefined; ui.emailStep = null; ui.changeEmail = false; ui.totpSetup = null;
        document.activeElement && document.activeElement.blur(); view.innerHTML = '';
        return load().then(function () { if (D && D.me) return sendPendingInvite(); });
      }).catch(function (x) { lfail(x.message); });
      return;
    }
    if (e.target.id === 'reset-send') {
      var se = document.getElementById('rs-email').value.trim().toLowerCase();
      var serr = document.getElementById('rs-error'), sbtn = document.getElementById('rs-btn');
      var sfail = function (msg) { serr.textContent = msg; serr.hidden = false; sbtn.disabled = false; };
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(se)) return sfail('Enter the email you confirmed for Cruzy.');
      sbtn.disabled = true; serr.hidden = true;
      (session ? Promise.resolve() : captchaReady(sbtn).then(signInAnonymously))
        .then(function () { return emailCode('reset', { email: se }); })
        .then(function () { ui.resetEmail = se; document.activeElement && document.activeElement.blur(); view.innerHTML = ''; render(); })
        .catch(function (x) { sfail(x.message); });
      return;
    }
    if (e.target.id === 'reset-new') {
      var nc = document.getElementById('rn-code').value.replace(/\D/g, ''), np = document.getElementById('rn-pass').value;
      var nerr = document.getElementById('rn-error'), nbtn = document.getElementById('rn-btn');
      var nfail = function (msg) { nerr.textContent = msg; nerr.hidden = false; nbtn.disabled = false; };
      if (nc.length !== 6) return nfail('Enter the 6-digit code from the email.');
      if (np.length < 10) return nfail('Use a password of at least 10 characters.');
      if (!session) { ui.resetEmail = null; view.innerHTML = ''; render(); return; }
      nbtn.disabled = true; nerr.hidden = true;
      rpc('reset_password', { p_email: ui.resetEmail, p_code: nc, p_password: np })
        .then(function (r) {
          if (!r || !r.ok) return nfail((r && r.message) || 'That didn\'t work. Try again.');
          // This phone's temporary sign-in was only for the reset; log in with the new password next.
          session = null; store(SESSION_KEY, null); ui.twoStep = undefined; ui.ticket = r.ticket || null;
          ui.resetEmail = null; ui.loginName = r.username; ui.auth = 'login';
          ui.loginNote = 'Your password is changed. Log in with your username ' + r.username + ' and your new password.';
          document.activeElement && document.activeElement.blur(); view.innerHTML = ''; render();
        })
        .catch(function (x) { nfail(x.message); });
      return;
    }
    if (e.target.id === 'two-step') {
      var tc = document.getElementById('ts-code').value.replace(/\D/g, '');
      var terr = document.getElementById('ts-error'), tbtn = document.getElementById('ts-btn');
      var tfail = function (msg) { terr.textContent = msg; terr.hidden = false; tbtn.disabled = false; };
      var byApp = twoStepMode() === 'app';
      if (tc.length !== 6) return tfail(byApp ? 'Enter the 6-digit code from your authenticator app.' : 'Enter the 6-digit code from the email.');
      var keepPhone = document.getElementById('ts-remember').checked;
      tbtn.disabled = true; terr.hidden = true;
      rpc(byApp ? 'totp_check' : 'two_step_check', { p_code: tc }).then(function (r) {
        if (!r || !r.ok) return tfail((r && r.message) || 'That didn\'t work. Try again.');
        // A fresh sign-in token, now with full access.
        return refreshSession().then(function () {
          if (keepPhone) return rememberPhone();
          if (session && session.user_id) forgetPhone(session.user_id);
        }).then(function () {
          ui.twoStep = { needed: false }; document.activeElement && document.activeElement.blur(); view.innerHTML = '';
          return load().then(function () { if (D && D.me) return sendPendingInvite(); });
        });
      }).catch(function (x) { tfail(x.message); });
      return;
    }
    if (e.target.id === 'email-confirm') {
      var ec = document.getElementById('ec-code').value.replace(/\D/g, '');
      var eerr = document.getElementById('ec-error'), ebtn = document.getElementById('ec-btn');
      var efail = function (msg) { eerr.textContent = msg; eerr.hidden = false; ebtn.disabled = false; };
      if (ec.length !== 6) return efail('Enter the 6-digit code from the email.');
      ebtn.disabled = true; eerr.hidden = true;
      rpc('two_step_check', { p_code: ec }).then(function (r) {
        if (!r || !r.ok) return efail((r && r.message) || 'That didn\'t work. Try again.');
        var changed = ui.account && ui.account !== 'off' && ui.account.email;
        if (ui.account && ui.account !== 'off') ui.account.email = r.email;
        var signUp = ui.emailStep.signUp;
        ui.emailStep = null; ui.changeEmail = false;
        toast(changed ? 'Email changed. Login codes now go to ' + r.email + '.' : 'Email confirmed. New logins will ask for a code from it.');
        rememberPhone();   // the phone that confirmed the email doesn't need a code at its next login
        document.activeElement && document.activeElement.blur();
        if (signUp) { ui.tab = 'home'; view.innerHTML = ''; render(); showTour(false); } else render();
      }).catch(function (x) { efail(x.message); });
      return;
    }
    if (e.target.id === 'app-confirm') {
      var ac = document.getElementById('app-code').value.replace(/\D/g, '');
      var aerr = document.getElementById('app-error'), abtn = document.getElementById('app-btn');
      var afail = function (msg) { aerr.textContent = msg; aerr.hidden = false; abtn.disabled = false; };
      if (ac.length !== 6) return afail('Enter the 6-digit code the app shows for Cruzy.');
      abtn.disabled = true; aerr.hidden = true;
      rpc('totp_confirm', { p_code: ac }).then(function (r) {
        if (!r || !r.ok) return afail((r && r.message) || 'That didn\'t work. Try again.');
        ui.totpSetup = null;
        if (ui.account && ui.account !== 'off') ui.account.app = true;
        if (ui.twoStep) { ui.twoStep.on = true; ui.twoStep.app = true; ui.twoStep.needed = false; }
        if (role() === 'admin') loadAdminData().then(render);
        rememberPhone();   // this phone doesn't need a code at its next login
        document.activeElement && document.activeElement.blur(); render();
        toast('Authenticator app is on. New logins will ask for its code.');
      }).catch(function (x) { afail(x.message); });
      return;
    }
    if (e.target.id === 'save-account' || e.target.id === 'add-email') {
      var adding = e.target.id === 'add-email';
      var su = adding ? '' : document.getElementById('save-user').value.trim().toLowerCase(), sp = adding ? '' : document.getElementById('save-pass').value;
      var emailIn = document.getElementById('save-email'), em = emailIn ? emailIn.value.trim() : '';
      var serr = document.getElementById('save-error'), sbtn = document.getElementById('save-btn');
      var sfail = function (msg) { serr.textContent = msg; serr.hidden = false; sbtn.disabled = false; };
      if (!adding && !/^[a-z0-9_]{3,20}$/.test(su)) return sfail('Pick a username of 3 to 20 letters, numbers or _.');
      if (!adding && sp.length < 10) return sfail('Use a password of at least 10 characters.');
      if (emailIn && !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(em)) return sfail('Enter your email address. Login codes go there.');
      sbtn.disabled = true; serr.hidden = true;
      (adding ? Promise.resolve(null) : rpc('save_account', { p_username: su, p_password: sp })).then(function (r) {
        if (r) {
          ui.account = { username: r.username, email: ui.account && ui.account !== 'off' ? ui.account.email : null, app: ui.account && ui.account !== 'off' ? ui.account.app : false };
          ui.editAccount = false; store(LAST_USER_KEY, r.username); toast('Saved. Use your new password next time you log in.');
        }
        if (!em) return;
        // The account is saved either way; if the email can't be sent, it can be added again from here.
        return emailCode('setup', { email: em }).then(function (s) {
          ui.emailStep = { email: em, hint: s.hint };
        }, function (x) { if (adding) throw x; toast(x.message); });
      }).then(function () {
        document.activeElement && document.activeElement.blur(); render();
      }).catch(function (x) { sfail(x.message); });
      return;
    }
    if (e.target.id === 'add-friend') {
      var fu = document.getElementById('friend-user'), fname = fu.value.trim(), fbtn = document.getElementById('friend-btn');
      if (!fname) { ui.addFriendError = 'Type your friend\'s username.'; go(false); return; }
      fbtn.disabled = true;
      rpc('request_friend_by_username', { p_username: fname }).then(function (r) {
        if (!r || !r.ok) { ui.addFriendError = (r && r.message) || 'That didn\'t work. Try again.'; return; }
        ui.addFriendError = ''; fu.value = ''; ui.sets.friends = true;   // open Your friends so the new request shows
        toast(r.state === 'accepted' ? 'You and ' + first(r.name) + ' are now friends.'
          : r.state === 'requested' ? 'Friend request sent to ' + first(r.name) + '.' : 'You and ' + first(r.name) + ' are already friends.');
        return load();
      }).catch(function (x) {
        ui.addFriendError = x.missing ? 'Adding by username needs a database update. Send your invite link for now.' : x.message;
      }).then(function () { var b = document.getElementById('friend-btn'); if (b) b.disabled = false; go(false); });
      return;
    }
    if (e.target.id === 'chat-form') {
      var ci = document.getElementById('chat-input'), text = ci.value.trim(), sNow = mySesh();
      if (!text || !sNow) return;
      var sendBtn = document.getElementById('chat-send'); sendBtn.disabled = true;
      rpc('send_message', { p_sesh: sNow.id, p_body: text }).then(function () {
        ci.value = ''; return refreshChat(true);
      }).catch(function (x) { toast(x.message); }).then(function () { var b = document.getElementById('chat-send'); if (b) b.disabled = false; });
      return;
    }
    if (e.target.id === 'staff') {
      var input = document.getElementById('staff-code'), code = input.value.trim().toUpperCase();
      if (!code) { ui.staffError = 'Type the code from the customer\'s phone.'; render(); return; }
      rpc('confirm_deal_code', { p_code: code }).then(function () {
        ui.staffError = ''; input.value = ''; toast('Code confirmed. Give them the deal.'); render();
        var fresh = document.getElementById('staff-code'); if (fresh) fresh.value = '';
      }).catch(function (x) { ui.staffError = x.message; render(); });
    }
  });

  /* ---------- clocks ---------- */
  setInterval(function () {
    if (!D || !D.me) return;
    var t = now(), els = view.querySelectorAll('[data-until]');
    for (var i = 0; i < els.length; i++) {
      var until = Number(els[i].getAttribute('data-until'));
      if (t >= until) { load(); return; }
      els[i].textContent = fmtLeft(until - t);
    }
  }, 1000);
  setInterval(function () {
    if (document.hidden || !session || !D || !D.me || acting) return;
    if (window.SESHHON_ADMIN) return;   // the phone app's Admin portal: the app itself keeps the normal screens fresh; Admin refreshes each time it is opened
    load(true);
  }, POLL_MS);
  setInterval(function () { if (!document.hidden && D && D.me && !acting) refreshChat(false); }, CHAT_POLL_MS);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && session && D && D.me) load(true);
  });

  /* ---------- start ---------- */
  // The phone app has its own Home screen and opens this page for the other tabs: it says which tab to start
  // on, and asks for another one when a tab is tapped. Nothing of this happens on the website.
  if (window.ReactNativeWebView) {
    if (window.SESHHON_TAB) ui.tab = String(window.SESHHON_TAB);
    toldTab = ui.tab;
    // Opened on one venue's page (from the app's own Sesh tab): its back button returns to the Sesh tab.
    if (window.SESHHON_VENUE) {
      ui.screen = { type: 'venue', id: String(window.SESHHON_VENUE) };
      toldTab = null;   // so closing the venue tells the app, which then shows its own Sesh tab again
      loadPins().then(function () { render(); });
    }
    window.FrendzyNative = { go: function (tab) { ACT.tab(String(tab)); },
      // The app's Admin portal stays ready in the background; each time it is opened the numbers are read again.
      adminShown: function () { if (role() === 'admin' && !staffNeedsTwoStep() && D && D.me) loadAdminData().then(render); } };
    // The app keeps a copy of what this page has stored for it, so it starts from the page's own values.
    try { [DEVICE_KEY, LAST_USER_KEY, TOUR_KEY].forEach(tellStored); } catch (e) {}
  }
  try {
    var params = new URLSearchParams(location.search), invite = params.get('invite'), backFromCheck = params.has('age_check');
    if (invite) store(INVITE_KEY, invite.slice(0, 16));
    // From the staff address (admin/): the login says "Staff log in". The database still decides who is staff.
    if (params.has('staff')) { ui.loginAs = 'admin'; history.replaceState(null, '', location.pathname); }
    if (params.has('venue')) { ui.loginAs = 'venue'; history.replaceState(null, '', location.pathname); }
    if (invite || backFromCheck) history.replaceState(null, '', location.pathname);
  } catch (e) {}

  render();
  // Said by the app when it opens this page after its own You page logged out or deleted the account.
  if (window.ReactNativeWebView && window.SESHHON_TOAST) toast(String(window.SESHHON_TOAST));
  if (API_URL && API_KEY) {
    if (session) load().then(function () {
      if (needsAgeCheck() && (backFromCheck || (ui.age.pending && (D && D.me || waiting())))) return finishAgeCheck();
      if (D && D.me) { showTour(false); return sendPendingInvite().then(function () { return load(true); }); }
    });
    else { ui.booted = true; render(); }
  }
})();
