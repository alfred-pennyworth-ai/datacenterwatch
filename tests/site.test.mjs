import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, readdir, mkdtemp, cp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCSV } from '../scripts/lib.mjs';

async function files(dir) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) result.push(...await files(path));
    else result.push(path);
  }
  return result;
}
test('builds at both bases, with portable links, valid RSS and nested 404 analytics', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dw-site-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json', 'index.html', 'about.html', 'changes.html', '404.html', '.nojekyll'])
    await cp(file, join(directory, file), { recursive: true });
  await writeFile(join(directory, 'data/changes.json'), JSON.stringify({
    tracking_since: '2026-01-01',
    entries: [{ id: 'fixture&<id>', date: '2026-01-01', changes: [
      { source: 'epoch', kind: 'added', name: 'Campus & <example>' },
    ] }],
  }));
  for (const site of [undefined, 'https://example.org/', 'https://example.org/datacenterwatch/']) {
    const env = { ...process.env };
    env.PROD_URL = site || 'https://example.org/production/';
    if (site) env.SITE_URL = site;
    else delete env.SITE_URL;
    execFileSync(process.execPath, ['scripts/build.mjs'], { env, cwd: directory });
    for (const file of await files(join(directory, '_site'))) {
      if (!/\.(html|js|css|json|xml)$/.test(file)) continue;
      const text = await readFile(file, 'utf8');
      assert.doesNotMatch(text, /%%SITE_URL%%/);
      assert.doesNotMatch(text, /(?:href|src)\s*=\s*["']\//);
      if (site) assert.ok(!text.includes('alfred-pennyworth-ai.github.io'), file);
      if (file.endsWith('.html')) {
        assert.match(text, /<head>[\s\S]*<script src="assets\/analytics.js"><\/script>[\s\S]*<\/head>/);
        assert.ok(text.indexOf('<meta charset=') < text.indexOf('assets/analytics.js'));
        for (const [, link] of text.matchAll(/(?:src|href)="([^"]+)"/g)) {
          if (/^(https?:|#)/.test(link)) continue;
          const resolved = new URL(link, site || 'https://example.org/datacenterwatch/');
          assert.equal(resolved.origin, 'https://example.org');
          assert.ok(resolved.pathname.startsWith(site === 'https://example.org/' ? '/' : '/datacenterwatch/'), link);
        }
      }
    }
    for (const asset of ['ds.css', 'ds.js', 'fonts/manrope-latin-wght-normal.woff2', 'fonts/OFL-Manrope.txt'])
      assert.ok((await readFile(join(directory, '_site/assets', asset))).length > 0, asset);
    const html = await readFile(join(directory, '_site/404.html'), 'utf8');
    const expectedRoot = site || 'https://alfred-pennyworth-ai.github.io/datacenterwatch/';
    assert.ok(html.includes(`<head><base href="${expectedRoot}"`));
    assert.ok(html.indexOf('<base ') < html.indexOf('assets/analytics.js'));
    execFileSync('python3', ['-c', 'import xml.etree.ElementTree as E; r=E.parse("_site/data/changes.xml").getroot(); assert r.tag == "rss"; items=r.findall("channel/item"); assert any(i.findtext("guid")=="fixture&<id>" and i.findtext("title")=="epoch: added Campus & <example>" for i in items)'], { cwd: directory });
    const rss = await readFile(join(directory, '_site/data/changes.xml'), 'utf8');
    assert.ok(rss.includes(`<link>${expectedRoot}changes.html</link>`));
  }
});
test('analytics survives blocked loading and queues the requested configuration', async () => {
  const source = await readFile('assets/analytics.js', 'utf8');
  const context = { window: {}, document: { createElement: () => ({}), getElementsByTagName: () => [{ parentNode: { insertBefore() {} } }] } };
  context.window = context;
  vm.runInNewContext(source, context);
  assert.equal(context.posthog._i[0][1].api_host, 'https://us.i.posthog.com');
  assert.equal(context.posthog._i[0][1].person_profiles, 'identified_only');
  assert.equal(context.posthog[0][0], 'register');
  assert.doesNotThrow(() => vm.runInNewContext(source, { window: {}, document: { createElement() { throw Error('blocked'); } } }));
});
test('malformed CSV cannot replace a good snapshot', () => {
  assert.throws(() => parseCSV('Name,Country\nA,United States,extra'), /row width/);
});
test('failed Epoch and Overpass responses preserve last good snapshots and record attempts', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dw-failures-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json'])
    await cp(file, join(directory, file), { recursive: true });
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { writeFile, readFile } from 'node:fs/promises';
    import { fetchOSM } from './scripts/fetch-osm.mjs';
    import { fetchEpoch } from './scripts/fetch-epoch.mjs';
    import { request } from './scripts/lib.mjs';
    const before = '{"fetched_at":"2026-01-01","projects":[],"centers":[]}';
    for (const source of ['osm','epoch']) await writeFile('data/'+source+'.json', before);
    globalThis.fetch = async () => new Response(JSON.stringify({ remark: 'runtime timeout', elements: [{id:1}] }));
    await fetchOSM();
    globalThis.fetch = async () => new Response('Name,Country\\n"broken');
    await fetchEpoch();
    for (const source of ['osm','epoch']) assert.equal(await readFile('data/'+source+'.json','utf8'), before);
    const status = JSON.parse(await readFile('data/refresh-status.json'));
    assert.equal(status.osm.ok, false);
    assert.equal(status.epoch.ok, false);
    globalThis.fetch = async () => new Response('', { status: 429, headers: { 'Retry-After': '999999' } });
    await assert.rejects(request('https://example.org/'), /Retry-After exceeds/);
  `], { cwd: directory });
});
test('build establishes baselines, preserves missing sources and appends history without duplicates', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dw-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json', 'index.html', 'about.html', 'changes.html', '404.html', '.nojekyll'])
    await cp(file, join(directory, file), { recursive: true });
  const { writeFile, mkdir } = await import('node:fs/promises');
  const write = (name, value) => writeFile(join(directory, `data/${name}.json`), JSON.stringify(value));
  const read = async (name) => JSON.parse(await readFile(join(directory, `data/${name}.json`), 'utf8'));
  const build = () => execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: directory });
  await write('state', {}); await write('changes', { tracking_since: '2026-01-01', entries: [] });
  await write('epoch', { projects: [{ id: 'a', name: 'A', power: 1 }] });
  await rm(join(directory, 'data/osm.json'), { force: true });
  build();
  const first = await read('changes');
  assert.equal(first.entries.filter(e => e.changes[0].source === 'epoch')[0].changes[0].kind, 'baseline');
  assert.ok(!first.entries.some(e => e.changes[0].source === 'osm'));
  const state = await read('state');
  await rm(join(directory, 'data/epoch.json'));
  await mkdir(join(directory, '_site/stale'), { recursive: true });
  build();
  assert.deepEqual(await read('changes'), first);
  assert.deepEqual((await read('state')).epoch, state.epoch);
  await assert.rejects(readFile(join(directory, '_site/data/state.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(join(directory, '_site/stale')), { code: 'ENOENT' });
  await write('epoch', { projects: [{ id: 'a', name: 'A', power: 2 }] });
  await write('osm', { centers: [{ id: 'node/1', name: 'OSM' }] });
  build();
  const updated = await read('changes');
  assert.deepEqual(updated.entries.slice(-first.entries.length), first.entries);
  assert.ok(updated.entries.some(e => e.changes.some(c => c.field === 'power' && c.before === 1 && c.after === 2)));
  assert.ok(updated.entries.some(e => e.changes.some(c => c.source === 'osm' && c.kind === 'baseline')));
  build(); assert.deepEqual(await read('changes'), updated);
});

test('shared design assets are local, licensed and linked on every page', async () => {
  const root = new URL('../', import.meta.url);
  const pages = (await readdir(root, { recursive: true })).filter(name => name.endsWith('.html') && !name.startsWith('_site/') && !name.startsWith('node_modules/') && !name.startsWith('.'));
  assert.ok(pages.length > 0);
  for (const name of pages) {
    const html = await readFile(new URL(name, root), 'utf8');
    assert.match(html, /href\s*=\s*["']assets\/ds\.css["']/);
    assert.match(html, /src\s*=\s*["']assets\/ds\.js["']/);
    assert.match(html, /<link\s+rel="preload"\s+href="assets\/fonts\/manrope-latin-wght-normal\.woff2"\s+as="font"\s+type="font\/woff2"\s+crossorigin/);
    assert.match(html, /assets\/analytics\.js/);
    assert.match(html, /class="ds-skip"/);
  }
  assert.ok((await readFile(new URL('assets/fonts/manrope-latin-wght-normal.woff2', root))).length > 1000);
  assert.match(await readFile(new URL('assets/fonts/OFL-Manrope.txt', root), 'utf8'), /SIL OPEN FONT LICENSE/);
  const css = await readFile(new URL('assets/ds.css', root), 'utf8');
  assert.match(css, /prefers-reduced-motion\s*:\s*reduce/);
  assert.match(css, /@font-face\s*\{[^}]*src\s*:\s*url\(\s*['"]?fonts\/manrope-latin-wght-normal\.woff2['"]?\s*\)/s);
  assert.ok(Buffer.byteLength(css) < 14000);
  assert.ok((await readFile(new URL('assets/ds.js', root))).length < 3000);
  async function inspect(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || ['node_modules', '_site'].includes(entry.name)) continue;
      const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) { await inspect(file); continue; }
      if (!/\.(html|css|js|mjs|json|md|txt)$/.test(entry.name)) continue;
      const source = await readFile(file, 'utf8');
      for (const forbidden of ['ap' + 'yx', 'gp' + 'usd']) assert.ok(!source.toLowerCase().includes(forbidden), `${file}: reference branding`);

    }
  }
  await inspect(root);
});
