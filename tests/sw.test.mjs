// The service worker (app/sw.js) run in a fake service-worker scope: install, then open pages from its cache.
// The host is faked like Cloudflare's: it answers privacy.html with a redirect to /privacy, so the cached copy
// is a "redirected" response. A browser won't open a page from one (ERR_FAILED), which broke the Privacy and
// Terms links for everyone with the app installed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ORIGIN = 'https://checkmateprep.com';
const SOURCE = readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');
const SHELL = new Function(`${SOURCE.match(/const SHELL = \[.*?\];/s)[0]} return SHELL;`)();
const PAGES = SHELL.filter((p) => p.endsWith('.html'));

/** Mark a response as having followed a redirect, as fetch does, and keep the mark on its clones (the cache keeps it too). */
function redirected(r) {
  const clone = r.clone.bind(r);
  return Object.defineProperties(r, { redirected: { value: true }, clone: { value: () => redirected(clone()) } });
}

/** Cloudflare's static assets: foo.html redirects (307) to foo, index.html to /. fetch follows, so the result is marked. */
function host(log = []) {
  return async (req) => {
    const url = new URL(typeof req === 'string' ? req : req.url, `${ORIGIN}/sw.js`);
    log.push(url.pathname);
    const r = new Response(`page ${url.pathname}`, { status: 200, headers: { 'content-type': 'text/html' } });
    return url.pathname.endsWith('.html') ? redirected(r) : r;
  };
}

function fakeCaches() {
  const stores = new Map();
  const key = (req) => new URL(typeof req === 'string' ? req : req.url, `${ORIGIN}/sw.js`).href;
  const open = async (name) => {
    if (!stores.has(name)) {
      const m = new Map();
      stores.set(name, {
        m,
        async addAll(reqs) {
          for (const req of reqs) {
            const r = await scope.fetch(req);
            if (!r.ok) throw new TypeError(`addAll: ${req} answered ${r.status}`);
            m.set(key(req), r);
          }
        },
        async put(req, r) { m.set(key(req), r); },
        async match(req) { return m.get(key(req))?.clone(); },
      });
    }
    return stores.get(name);
  };
  return {
    stores,
    open,
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
    async match(req) { for (const c of stores.values()) { const hit = await c.match(req); if (hit) return hit; } },
  };
}

let scope;
/** Load sw.js into a fresh scope on checkmateprep.com and return its event dispatcher. */
function load(fetchImpl = host()) {
  const listeners = {};
  scope = {
    location: new URL(`${ORIGIN}/sw.js`),
    caches: fakeCaches(),
    fetch: fetchImpl,
    Response,
    URL,
    Promise,
    registration: { unregister: async () => true },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
  };
  scope.self = scope;
  vm.runInNewContext(SOURCE, scope);
  return {
    async install() {
      const waits = [];
      for (const fn of listeners.install || []) fn({ waitUntil: (p) => waits.push(p) });
      await Promise.all(waits);
    },
    /** A page load: the browser turns a redirected answer into a network error, as Chrome and Safari do. */
    async navigate(path) {
      const request = { url: new URL(path, `${ORIGIN}/`).href, method: 'GET', mode: 'navigate', redirect: 'manual' };
      let answer = null;
      for (const fn of listeners.fetch || []) fn({ request, respondWith: (p) => { answer = p; } });
      if (!answer) return scope.fetch(request); // not handled: straight to the network
      const r = await answer;
      if (r.redirected) throw new TypeError(`ERR_FAILED: a redirected response was used to open ${path}`);
      return r;
    },
  };
}

describe('pages open from the offline cache', () => {
  test('the shell lists the legal pages, so this test covers them', () => {
    for (const p of ['privacy.html', 'terms.html', 'delete-account.html', 'index.html']) assert.ok(PAGES.includes(p), p);
  });

  for (const page of PAGES) {
    test(`${page} opens after install, though the host redirects it`, async () => {
      const sw = load();
      await sw.install();
      const r = await sw.navigate(`/${page}`);
      assert.equal(r.status, 200);
      assert.equal(await r.text(), `page /${page}`);
    });
  }

  test('a page fetched at runtime (not yet cached) opens, and opens again from the cache', async () => {
    const log = [];
    const sw = load(host(log));
    const r = await sw.navigate('/privacy.html');
    assert.equal(await r.text(), 'page /privacy.html');
    await new Promise((done) => setTimeout(done, 0)); // let the cache write land
    const again = await sw.navigate('/privacy.html');
    assert.equal(await again.text(), 'page /privacy.html');
    assert.deepEqual(log, ['/privacy.html'], 'second load came from the cache');
  });

  test('a page that was not redirected is served as it came', async () => {
    const sw = load();
    await sw.install();
    const r = await sw.navigate('/');
    assert.equal(r.redirected, false);
    assert.equal(r.headers.get('content-type'), 'text/html');
    assert.equal(await r.text(), 'page /');
  });
});
