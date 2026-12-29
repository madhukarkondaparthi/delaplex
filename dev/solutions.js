/* Solutions pages (MDM, DiAMS, WMS Lite) — added by the server only on the preview host (SOLUTIONS_HOSTS).
   On /{region}/solutions[/{slug}] the site app shows its "Page not found" <main>; this script hides it and shows the
   solution page in its place, between the normal Delaplex header and footer. The page bodies (server/solutions/*.html,
   built by dev/build_solutions.py) use the site's own classes, so they look like the service pages.
   Source: dev/solutions.js → dist/assets/solutions-<hash>.js */
(function () {
  var RE = /^\/([a-z]+-[a-z]{2})\/solutions(?:\/([a-z0-9-]+))?\/?$/;
  var COUNTRY = { 'ae-en': 'United Arab Emirates', 'us-en': 'United States', 'ca-en': 'Canada', 'ca-fr': 'Canada', 'mx-es': 'México', 'uk-en': 'United Kingdom',
    'de-de': 'Deutschland', 'fr-fr': 'France', 'es-es': 'España', 'in-en': 'India', 'au-en': 'Australia', 'jp-ja': 'Japan', 'sg-en': 'Singapore', 'global-en': 'Other' };
  var NAMES = { '': 'Solutions', mdm: 'MDM', diams: 'DiAMS', 'wms-lite': 'WMS Lite' };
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
      if (!host) { host = document.createElement('main'); host.setAttribute('data-sol', ''); }
      // Links in the page bodies have no region: add the visitor's ("/solutions/mdm" -> "/us-en/solutions/mdm").
      host.innerHTML = html.replace(/href="\/(?!\/)/g, 'href="/' + c.locale + '/');
      host.setAttribute('data-screen-label', 'Solutions ' + (NAMES[c.slug] || c.slug));
      shown = key;
      (appMain() || main).after(host);
      wire(host, c);
      if (!location.hash) window.scrollTo(0, 0);
      else setTimeout(function () { jump(location.hash.slice(1), false); }, 50);
    });
  }

  function jump(id, smooth) {
    var el = id && host && host.querySelector('#' + CSS.escape(decodeURIComponent(id)));
    if (!el) return false;
    var hdr = document.querySelector('.hdr'), bar = host.querySelector('.subnav');
    var off = (hdr ? hdr.offsetHeight : 0) + (bar && el.id !== 'enquire' ? bar.offsetHeight : 0) + 16;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - off, behavior: smooth === false ? 'auto' : 'smooth' });
    return true;
  }

  function wire(root, c) {
    // "#section" links (section bar, buttons) scroll within the page; a button with data-interest also picks it in the form.
    root.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      var interest = a.getAttribute('data-interest'), sel = root.querySelector('select[name=interest]');
      if (interest && sel) sel.value = interest;
      jump(a.getAttribute('href').slice(1));
    });
    // The section bar highlights the section in view.
    var links = [].slice.call(root.querySelectorAll('.subnav a'));
    if (links.length && 'IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (x) { if (x.isIntersecting) links.forEach(function (l) { l.classList.toggle('on', l.getAttribute('href') === '#' + x.target.id); }); });
      }, { rootMargin: '-45% 0px -50% 0px' });
      links.forEach(function (l) { var s = root.querySelector(l.getAttribute('href')); if (s) io.observe(s); });
    }
    // The country of the visitor's region is selected in the form.
    root.querySelectorAll('select[name=country]').forEach(function (s) { if (COUNTRY[c.locale]) s.value = COUNTRY[c.locale]; });
    // Enquiry forms → the site's lead endpoint (stored in the CMS under Leads and emailed like the contact form).
    var started = Date.now();
    root.querySelectorAll('form').forEach(function (f) {
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var msg = f.querySelector('.sol-msg'), btn = f.querySelector('button');
        var v = function (n) { return f.elements[n] ? String(f.elements[n].value || '').trim() : ''; };
        var countLabel = f.elements.count ? (f.querySelector('label[for="' + f.elements.count.id + '"]') || {}).textContent : '';
        var product = NAMES[c.slug] || c.slug;
        var lines = [v('interest') && 'Interested in: ' + v('interest'), v('count') && countLabel + ': ' + v('count'), v('timeline') && 'Timeline: ' + v('timeline')].filter(Boolean);
        var payload = {
          kind: 'contact', region: c.locale, source: location.pathname, elapsed: Date.now() - started,
          firstName: v('firstName'), lastName: v('lastName'), email: v('email'), phone: v('phone'), company: v('company'),
          jobTitle: v('jobTitle'), country: v('country'),
          topic: product + ' — ' + (v('interest') || 'Demo request'),
          message: lines.concat(v('message') ? ['', v('message')] : []).join('\n'),
          consent: !!(f.elements.consent && f.elements.consent.checked), website: v('website'),
          context: { cta: (btn && btn.textContent || '').replace('→', '').trim(), page: location.pathname, pageTitle: document.title, referrer: document.referrer }
        };
        if (btn) btn.disabled = true;
        if (msg) msg.textContent = 'Sending…';
        fetch('/api/leads', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(d.error || ''); }); })
          .then(function () { f.reset(); root.querySelectorAll('select[name=country]').forEach(function (s) { if (COUNTRY[c.locale]) s.value = COUNTRY[c.locale]; });
                              if (msg) msg.textContent = 'Thank you. Your enquiry has been sent. Our team will be in touch within one business day.'; },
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
