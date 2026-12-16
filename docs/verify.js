// The "Verify me" page for the link in Cruzy's confirm-email and login-code emails (migration 0092).
// The link carries a one-time token after the #, so it never reaches a server log. Nothing happens until the
// button is tapped, so mail scanners that open links can't verify anyone. The app is watching and moves on by itself.
(function () {
  var cfg = window.SESHHON_CONFIG || {};
  var box = document.getElementById('box');
  var token = (location.hash || '').slice(1).toLowerCase();
  history.replaceState(null, '', location.pathname);   // keep the token out of history and shared links
  function el(tag, text, cls) { var e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; }
  function show(parts) { box.textContent = ''; parts.forEach(function (p) { box.appendChild(p); }); }
  function call(go) {
    return fetch(cfg.url + '/rest/v1/rpc/two_step_link', {
      method: 'POST', headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_token: token, p_go: go })
    }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error((d && d.message) || 'Something went wrong.'); return d; }); });
  }
  function fail(msg) { show([el('h1', 'That didn\'t work'), el('p', msg), el('p', 'You can still type the 6-digit code from the email in the app.', 'muted')]); }
  call(false).then(function (d) {
    if (!d.ok) return fail(d.message);
    var login = d.purpose === 'login';
    var who = d.username ? ' for ' + d.username : '';
    var btn = el('button', login ? 'Yes, it\'s me logging in' : 'Confirm my email');
    show([el('h1', login ? 'Finish logging in' : 'Confirm your email'),
      el('p', login ? 'Someone is logging in to Cruzy' + who + '. Only tap if it\'s you.' : 'Link ' + (d.email || 'this email') + ' to your Cruzy account' + who + '.'),
      btn, el('p', 'Wasn\'t you? Close this page and nothing happens.', 'muted')]);
    btn.addEventListener('click', function () {
      btn.disabled = true;
      call(true).then(function (r) {
        if (!r.ok) return fail(r.message);
        show([el('div', '✓', 'ok'), el('h1', login ? 'You\'re in' : 'Email confirmed'),
          el('p', 'Go back to Cruzy. It will carry on by itself in a few seconds.'), el('p', 'You can close this page.', 'muted')]);
      }, function (x) { fail(x.message); });
    });
  }, function (x) { fail(x.message); });
})();
