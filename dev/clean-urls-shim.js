/* Clean addresses (/us-en/about instead of /#/us-en/about).
   - Old #/ links (bookmarks, emails, campaigns) are turned into the clean address before the site starts.
   - __vh() gives the rest of the site the route in the form it was written for ("#/us-en/about?x=1#section"),
     built from the real path, query and section anchor.
   - __go() changes the address without reloading and tells the router (the same "hashchange" signal as before).
   - Clicks on site links are handled in the page; back/forward work through popstate.
   - After each change of page the title, description and canonical are refreshed from /api/seo. */
(function () {
  var L = window.location, H = window.history;
  var ROUTE = /^\/[a-z]{2,6}-[a-z]{2}(\/|$|\?|#)/;
  function legacy(hash) {
    // "#/us-en/about?type=x#coe" -> "/us-en/about?type=x#coe", merged with any real ?query (e.g. ?preview=1)
    var rest = hash.slice(1), cut = rest.indexOf('#'), section = cut >= 0 ? rest.slice(cut) : '';
    var pq = cut >= 0 ? rest.slice(0, cut) : rest, q = pq.indexOf('?'), path = q >= 0 ? pq.slice(0, q) : pq;
    var params = new URLSearchParams(L.search);
    if (q >= 0) new URLSearchParams(pq.slice(q + 1)).forEach(function (v, k) { params.set(k, v); });
    var qs = params.toString();
    if (!path || path === '/') path = '/';
    return path + (qs ? '?' + qs : '') + section;
  }
  var atRoot = L.pathname === '/' || L.pathname === '' || L.pathname === '/index.html';
  if (atRoot && /^#\//.test(L.hash)) H.replaceState(H.state, '', legacy(L.hash));

  window.__vh = function () {
    var p = L.pathname;
    if (/^\/solutions\//.test(p)) return L.hash;
    if (p === '/' || p === '' || p === '/index.html') return /^#\//.test(L.hash) ? L.hash : '';
    return '#' + p + L.search + (L.hash.length > 1 ? L.hash : '');
  };
  function changed() { setTimeout(function () { window.dispatchEvent(new Event('hashchange')); refreshHead(); }, 0); }
  window.__go = function (url, replace) {
    H[replace ? 'replaceState' : 'pushState'](null, '', url);
    changed();
  };
  window.addEventListener('popstate', changed);

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    var href = a.getAttribute('href') || '';
    if (/^#\//.test(href)) href = legacy(href);
    else if (!ROUTE.test(href)) return;
    e.preventDefault();
    var here = L.pathname + L.search;
    var next = href.split('#')[0];
    if (next === here && href.indexOf('#') >= 0) { H.pushState(null, '', href); changed(); return; }
    window.__go(href);
  });

  var lastHead = '';
  function setMeta(sel, attr, value) {
    var el = document.head.querySelector(sel);
    if (!el && value) {
      el = document.createElement(sel.indexOf('link') === 0 ? 'link' : 'meta');
      var m = /\[(\w+(?::\w+)?)="([^"]+)"\]/.exec(sel);
      if (m) el.setAttribute(m[1], m[2]);
      document.head.appendChild(el);
    }
    if (el && value) el.setAttribute(attr, value);
  }
  function refreshHead() {
    var p = L.pathname;
    if (p === lastHead || /^\/(solutions|admin)\//.test(p)) return;
    lastHead = p;
    fetch('/api/seo?path=' + encodeURIComponent(p)).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.title || L.pathname !== p) return;
      document.title = d.title;
      setMeta('meta[name="description"]', 'content', d.description);
      setMeta('link[rel="canonical"]', 'href', d.canonical);
      setMeta('meta[property="og:url"]', 'content', d.canonical);
      setMeta('meta[property="og:title"]', 'content', d.title);
      setMeta('meta[property="og:description"]', 'content', d.description);
    }).catch(function () {});
  }
  lastHead = L.pathname;
})();
