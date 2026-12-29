/* Solutions pages (MDM, DiAMS, WMS Lite) — added by the server only on the preview host (SOLUTIONS_HOSTS).
   On /{region}/solutions[/{slug}] the site app shows its "Page not found" <main>; this script hides it and shows the
   solution page in its place, between the normal Delaplex header and footer. The page is in a shadow root, so its
   styles and the site's styles do not affect each other. Source: dev/solutions.js → dist/assets/solutions-<hash>.js */
(function () {
  var RE = /^\/([a-z]+-[a-z]{2})\/solutions(?:\/([a-z0-9-]+))?\/?$/;
  var bodies = {};          // slug -> html (or null when not available)
  var host = null, hidden = null, shown = '';

  function cur() { var m = RE.exec(location.pathname); return m ? { locale: m[1], slug: m[2] || '' } : null; }
  function appMain() {
    var all = document.querySelectorAll('#root main');
    for (var i = 0; i < all.length; i++) if (!all[i].hasAttribute('data-sol')) return all[i];
    return null;
  }
  function unmount() {
    if (host) { host.remove(); host = null; }
    if (hidden) { hidden.style.display = ''; hidden = null; }
    shown = '';
  }
  function load(slug) {
    if (slug in bodies) return Promise.resolve(bodies[slug]);
    return fetch('/api/solutions/' + (slug || 'index'), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { bodies[slug] = d && d.html || null; return bodies[slug]; }, function () { return null; });
  }

  var busy = false;
  function check() {
    var c = cur();
    if (!c) { if (host || hidden) unmount(); return; }
    var main = appMain();
    if (!main) return;                                   // the app has not rendered yet: the observer calls again
    if (hidden !== main) { if (hidden) hidden.style.display = ''; hidden = main; }
    if (main.style.display !== 'none') main.style.display = 'none';
    if (host && host.previousElementSibling !== main) main.after(host);
    var key = c.locale + '/' + c.slug;
    if (shown === key || busy) return;
    busy = true;
    load(c.slug).then(function (html) {
      busy = false;
      var now = cur();
      if (!now || now.locale + '/' + now.slug !== key) return check();
      if (html == null) { unmount(); return; }           // not available here: leave the app's own page
      if (!host) {
        host = document.createElement('main');
        host.setAttribute('data-sol', '');
        host.attachShadow({ mode: 'open' });
      }
      host.shadowRoot.innerHTML = html;
      (appMain() || main).after(host);
      shown = key;
      wire(host.shadowRoot, c);
      if (!location.hash) window.scrollTo(0, 0);
      else jump(host.shadowRoot, location.hash.slice(1));
    });
  }

  function jump(root, id) {
    var el = id && root.getElementById(decodeURIComponent(id));
    if (!el) return false;
    var top = el.getBoundingClientRect().top + window.scrollY - (document.querySelector('.hdr') || { offsetHeight: 0 }).offsetHeight;
    window.scrollTo({ top: top, behavior: 'smooth' });
    return true;
  }

  function wire(root, c) {
    // Links: "#section" scrolls inside the page; "/path" goes through the site's router with the region in front.
    root.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var href = a.getAttribute('href');
      if (href.charAt(0) === '#') {
        e.preventDefault();
        var interest = a.getAttribute('data-interest'), f = root.querySelector('form');
        if (interest && f && f.interest) f.interest.value = interest;
        jump(root, href.slice(1));
      } else if (href.charAt(0) === '/' && href.charAt(1) !== '/') {
        e.preventDefault();
        var to = /^\/[a-z]+-[a-z]{2}(\/|$)/.test(href) ? href : '/' + c.locale + href;
        if (window.__go) window.__go(to); else location.href = to;
      }
    });
    // DiAMS product preview tabs
    var tabs = root.querySelectorAll('[role=tab]'), kpis = root.querySelector('.kpis');
    if (tabs.length && kpis) {
      var D = [[['128', 'Total assets'], ['119', 'Online now'], ['6', 'Active alerts']], [['14', 'Open tickets'], ['32', 'Scheduled maintenance'], ['5', 'Retrofit queue']], [['2,450', 'Units sold'], ['86', 'Active stores'], ['4', 'Low stock alerts']]];
      var show = function (i) {
        tabs.forEach(function (b, j) { b.setAttribute('aria-selected', String(i === j)); });
        kpis.innerHTML = '';
        D[i].forEach(function (x) { var d = document.createElement('div'), b = document.createElement('b'); b.textContent = x[0]; d.append(b, x[1]); kpis.append(d); });
      };
      tabs.forEach(function (b, i) { b.type = 'button'; b.addEventListener('click', function () { show(i); }); });
      show(0);
    }
    // Enquiry forms → the site's lead endpoint (stored in the CMS under Leads and emailed like the contact form).
    var started = Date.now();
    root.querySelectorAll('form').forEach(function (f) {
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var msg = f.querySelector('.sol-msg'), btn = f.querySelector('button'), v = function (n) { return f.elements[n] ? String(f.elements[n].value || '').trim() : ''; };
        var name = v('name').split(/\s+/), product = ({ '': 'Solutions', mdm: 'MDM', diams: 'DiAMS', 'wms-lite': 'WMS Lite' })[c.slug] || c.slug;
        var extra = [v('interest') && 'Interested in: ' + v('interest'), v('warehouses') && 'Number of warehouses: ' + v('warehouses'), v('assets') && 'Number of assets: ' + v('assets')].filter(Boolean);
        var payload = {
          kind: 'contact', region: c.locale, source: location.pathname, elapsed: Date.now() - started,
          firstName: name[0] || '', lastName: name.slice(1).join(' '), email: v('email'), company: v('company'),
          topic: product + (v('interest') ? ' — ' + v('interest') : ' — Demo request'),
          message: extra.concat(v('message') ? [v('message')] : []).join('\n'),
          consent: !!(f.elements.consent && f.elements.consent.checked), website: v('website'),
          context: { cta: (btn && btn.textContent || '').trim(), page: location.pathname, pageTitle: document.title, referrer: document.referrer }
        };
        if (btn) btn.disabled = true;
        if (msg) msg.textContent = 'Sending…';
        fetch('/api/leads', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ''); }); })
          .then(function () { f.reset(); if (msg) msg.textContent = 'Thank you. Your enquiry has been sent. Our team will be in touch.'; },
                function (err) { if (msg) msg.textContent = err.message || 'Your enquiry could not be sent. Please try again.'; })
          .then(function () { if (btn) btn.disabled = false; });
      });
    });
  }

  var t = 0;
  function soon() { clearTimeout(t); t = setTimeout(check, 30); }
  window.addEventListener('popstate', soon);
  window.addEventListener('hashchange', soon);
  function start() {
    var root = document.getElementById('root');
    if (root) new MutationObserver(soon).observe(root, { childList: true, subtree: true });
    check();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
