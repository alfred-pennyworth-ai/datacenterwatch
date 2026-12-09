import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, cp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const pages = ['404.html', 'about.html', 'changes.html', 'index.html'];
test('all expected pages use ordered styles, deferred design JS and relative assets', async () => {
  assert.deepEqual((await readdir('.')).filter(name => name.endsWith('.html')).sort(), pages);
  for (const page of pages) {
    const html = await readFile(page, 'utf8');
    assert.ok(html.indexOf('href="assets/ds.css"') < html.indexOf('href="assets/style.css"'), page);
    assert.match(html, /<script\b(?=[^>]*\bsrc="assets\/ds\.js")(?=[^>]*\bdefer)[^>]*>/, page);
    for (const [, attribute, url] of html.matchAll(/\b(src|href)="([^"]+)"/g)) {
      // External source citations are links, not assets. The 404 base is a build placeholder.
      if (attribute === 'src' || /^(?:assets|data)\//.test(url) || /\.(?:css|js|woff2)(?:\?|$)/.test(url))
        assert.doesNotMatch(url, /^(?:[a-z]+:|\/)/i, `${page}: ${url}`);
    }
    assert.match(html, /<main id="main">\s*<div class="ds-hero">/, page);
    assert.match(html, /<div class="ds-container">\s*<nav aria-label="Main">/, page);
    assert.match(html, /<a class="ds-brand" href="index.html">datacenter<span>watch<\/span><\/a/, page);
    assert.match(html, /<footer class="ds-footer"><div class="ds-container">/, page);
  }
});
test('site styles use defined shared tokens and filled marker series', async () => {
  const shared = await readFile('assets/ds.css', 'utf8');
  const css = await readFile('assets/style.css', 'utf8');
  const defined = new Set([...shared.matchAll(/(--ds-[\w-]+)\s*:/g)].map(match => match[1]));
  for (const [, token] of css.matchAll(/var\(\s*(--ds-[\w-]+)/g))
    assert.ok(defined.has(token), `Undefined site token: ${token}`);
  for (const n of [1, 5, 6, 7])
    assert.ok(css.includes(`.leaflet-interactive.ds-series-${n} { stroke: var(--ds-chart-${n}); fill: var(--ds-chart-${n}); }`));
  const app = await readFile('assets/app.js', 'utf8');
  assert.doesNotMatch(app, /#[\da-f]{6}\b/i);
  assert.match(app, /getPropertyValue\(`--ds-chart-\$\{number\}`\)/);
});

test('built page module entrypoints populate freshness and every count from fixtures', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dw-design-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json', ...pages, '.nojekyll'])
    await cp(file, join(directory, file), { recursive: true });
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: directory });
  // Each child gets a fresh module graph, just as a page navigation would.
  for (const page of ['index.html', 'changes.html']) {
    for (const count of [1234, 0, null]) {
      execFileSync(process.execPath, ['--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        import { readFile } from 'node:fs/promises';
        import { pathToFileURL } from 'node:url';
        const html = await readFile('_site/${page}', 'utf8');
        const elements = new Map();
        const element = () => ({ textContent: 'Unavailable', value: '', checked: false,
          innerHTML: '', add() {}, append() {}, addEventListener() {} });
        for (const [, id] of html.matchAll(/\\bid="([^"]+)"/g)) elements.set(id, element());
        for (const id of ['projects', 'moratoriums']) if (elements.has(id)) elements.get(id).tbody = element();
        const counts = [...html.matchAll(/<[^>]+data-project-count[^>]*>/g)].map(element);
        assert.ok(counts.length > 0);
        ${page === 'index.html' ? "assert.match(html, /class=\"ds-mega\" data-project-count/);" : ''}
        globalThis.document = {
          documentElement: {}, getElementById: id => elements.get(id) || null,
          querySelector: selector => selector.endsWith(' tbody') ? elements.get(selector.split(' ')[0].slice(1)).tbody : elements.get(selector.slice(1)),
          querySelectorAll: selector => selector === '[data-project-count]' ? counts : [],
          createElement: element,
        };
        globalThis.window = {};
        globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#17b8a6' });
        globalThis.Option = function () {};
        globalThis.location = { search: '', href: 'https://example.org/datacenterwatch/${page}' };
        globalThis.history = { replaceState() {} };
        const count = ${count};
        const fixtures = {
          epoch: count === null ? null : { fetched_at: '2026-12-01T00:00:00Z', projects:
            Array.from({ length: count }, (_, id) => ({ id, name: 'Fixture', state: 'TX' })) },
          osm: { fetched_at: '2026-12-02T00:00:00Z', centers: [] },
          changes: { tracking_since: '2026-12-01', entries: [] },
          'geocode-cache': {}, moratoriums: [], 'moratorium-status': { rows: [] },
        };
        const requests = [];
        globalThis.fetch = async url => {
          requests.push(url);
          assert.match(url, /^data\\/[\\w-]+\\.json$/);
          const value = fixtures[url.slice(5, -5)];
          return { ok: value != null, json: async () => value };
        };
        for (const [, src] of html.matchAll(/<script type="module" src="([^"]+)"><\\/script>/g))
          await import(pathToFileURL(process.cwd() + '/_site/' + src));
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(requests.includes('data/epoch.json'), 'entrypoint must run dates.js');
        assert.equal(requests.filter(url => url === 'data/epoch.json').length, 1, 'shared cached request');
        const expected = count === null ? 'Unavailable' : count.toLocaleString();
        for (const node of counts) assert.equal(node.textContent, expected);
        assert.equal(elements.get('freshness').textContent,
          'Epoch: ' + (count === null ? 'Unavailable' : '2026-12-01') + ' · OSM: 2026-12-02');
        assert.ok(elements.get('fetch-dates').textContent.includes('2026-12-02'));
      `], { cwd: directory });
    }
  }
});

test('vendored Leaflet assets match the page integrity hashes', async () => {
  const { createHash } = await import('node:crypto');
  const html = await readFile('index.html', 'utf8');
  for (const file of ['leaflet.js', 'leaflet.css']) {
    const digest = createHash('sha256').update(await readFile(`assets/leaflet/${file}`)).digest('base64');
    assert.ok(html.includes(`integrity="sha256-${digest}"`), file);
  }
});
