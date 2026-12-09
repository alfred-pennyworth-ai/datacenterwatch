import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { confidence, computeStatuses, request } from '../scripts/lib.mjs';
import { stateCode, decodeCache } from '../assets/core.js';
import { unzipEntry } from '../scripts/fetch-epoch.mjs';

function zip(name, text, method = 8) {
  const filename = Buffer.from(name), raw = Buffer.from(text);
  const content = method === 8 ? deflateRawSync(raw) : raw;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(method, 10);
  central.writeUInt32LE(content.length, 20); central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(local.length + filename.length + content.length, 16);
  return Buffer.concat([local, filename, content, central, filename, end]);
}
test('ZIP reads stored/deflated entries and nested names; rejects missing or malformed entries', () => {
  for (const method of [0, 8])
    assert.equal(unzipEntry(zip('folder/data.csv', 'a,b\n1,2', method), 'data.csv'), 'a,b\n1,2');
  assert.throws(() => unzipEntry(zip('other', 'x'), 'data.csv'), /missing/);
  assert.throws(() => unzipEntry(Buffer.from('bad'), 'data.csv'), /Invalid ZIP/);
  assert.throws(() => unzipEntry(zip('data.csv', 'x', 12), 'data.csv'), /Unsupported/);
  const broken = zip('data.csv', 'x'); broken.writeUInt32LE(0xffffffff, broken.length - 6);
  assert.throws(() => unzipEntry(broken, 'data.csv'), /Invalid ZIP/);
});
test('confidence preserves numbered units and embedded hashes; state/cache tolerate missing input', () => {
  assert.deepEqual(confidence('123 Main St #200 #likely'), { value: '123 Main St #200', confidence: ['likely'] });
  assert.equal(confidence('Campus #2').value, 'Campus #2');
  assert.equal(confidence('abc#def').value, 'abc#def');
  assert.equal(stateCode('tx'), 'TX'); assert.equal(stateCode(' TX '), 'TX');
  assert.equal(stateCode(null), ''); assert.deepEqual(decodeCache(null), {});
});
test('unknown extension retains known active Vanderburgh pause', () => {
  const base = { state: 'Indiana', jurisdiction: 'Vanderburgh County', summary: '', action: 'adopted' };
  const rows = [{ ...base, id: 'a', date: '2026-08-25', length: 'until Dec 31, 2026' },
    { ...base, id: 'b', action: 'extended', date: '2026-11-30', length: 'to April 2027 until Apr 2027' }];
  assert.deepEqual(computeStatuses(rows, '2026-12-08').map(r => r.status), ['in_force', 'unknown']);
  rows[1].length = 'six months';
  assert.deepEqual(computeStatuses(rows, '2026-12-08').map(r => r.status), ['expired', 'in_force']);
});
test('request backs off for numeric, HTTP-date and invalid Retry-After; rejects over budget', async (t) => {
  const originalFetch = globalThis.fetch, originalTimeout = globalThis.setTimeout, originalNow = Date.now;
  t.after(() => { globalThis.fetch = originalFetch; globalThis.setTimeout = originalTimeout; Date.now = originalNow; });
  Date.now = () => Date.parse('2026-12-08T00:00:00Z');
  for (const [header, expected] of [[' 2 ', 2000], ['Tue, 08 Dec 2026 00:00:05 GMT', 5000], ['invalid', 3000], [null, 3000]]) {
    const waits = []; let calls = 0;
    globalThis.setTimeout = (callback, ms) => { waits.push(ms); callback(); };
    globalThis.fetch = async () => ++calls === 1
      ? new Response('', { status: 429, headers: header == null ? {} : { 'Retry-After': header } })
      : new Response('ok');
    assert.equal((await request('https://example.org')).text, 'ok');
    assert.equal(calls, 2); assert.deepEqual(waits, [expected]);
  }
  globalThis.fetch = async () => new Response('', { status: 503, headers: { 'Retry-After': '61' } });
  await assert.rejects(request('https://example.org'), /exceeds run budget/);
  globalThis.fetch = async () => { throw Error('network'); };
  await assert.rejects(request('https://example.org'), /network/);
});
test('dates import completes while data downloads remain pending and shares loads', async (t) => {
  const original = globalThis.fetch; t.after(() => { globalThis.fetch = original; delete globalThis.document; });
  globalThis.document = { getElementById: () => null };
  let calls = 0;
  globalThis.fetch = () => { calls++; return new Promise(() => {}); };
  const { load } = await import('../assets/dates.js');
  assert.equal(load('epoch'), load('epoch')); assert.equal(calls, 5);
});
test('Epoch normalization and geocoder recovery retain only verified metadata', async (t) => {
  const { mkdtemp, cp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const directory = await mkdtemp(join(tmpdir(), 'dw-normalize-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json'])
    await cp(file, join(directory, file), { recursive: true });
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { deflateRawSync } from 'node:zlib';
    import { fetchEpoch } from './scripts/fetch-epoch.mjs';
    import { geocode } from './scripts/geocode.mjs';
    import { read, write } from './scripts/lib.mjs';
    import { decodeCache } from './assets/core.js';
    ${zip.toString()}
    const csv = 'Name,Country,Address,Selected Sources,Calculations sheet\\nCampus #2 #confident,United States,123 Main St TX #likely,https://example.org/source,https://example.org/calc #likely';
    let timeline = 'Data center,Date,Construction status,Buildings operational,Power (MW)\\nCampus #2 #likely,2020-01-01,operating,1,1';
    globalThis.fetch = async url => String(url).includes('.zip')
      ? new Response(zip('folder/data_center_timelines.csv', timeline)) : new Response(csv);
    await fetchEpoch();
    let project = (await read('epoch')).projects[0];
    assert.equal(project.state, 'TX'); assert.equal(project.category, 'operating');
    assert.equal(project.id, 'Campus #2'); assert.equal(project.calculations, 'https://example.org/calc');
    assert.deepEqual(project.sources, ['https://example.org/source']);
    timeline = timeline.replace('Campus #2 #likely', 'Other');
    await fetchEpoch(); project = (await read('epoch')).projects[0];
    assert.equal(project.status, 'unavailable'); assert.equal(project.category, 'unknown');
    await write('geocode-cache', {});
    await write('epoch', { projects: [{ name: 'A', address: 'Example', state: '' }] });
    globalThis.setTimeout = callback => callback();
    globalThis.fetch = async url => String(url).includes('census.gov')
      ? new Response(JSON.stringify({ result: { addressMatches: [] } }))
      : new Response(JSON.stringify([{ lat: '30', lon: '-97', address: { state: 'Texas', county: 'Example County' } }]));
    await geocode();
    assert.equal(decodeCache(await read('geocode-cache')).Example.state, 'TX');
    await write('geocode-cache', {});
    let calls = 0;
    globalThis.fetch = async () => { calls++; throw Error('temporary network failure'); };
    await geocode(); assert.equal(calls, 4);
    assert.deepEqual(decodeCache(await read('geocode-cache')), {});
  `], { cwd: directory });
});
test('refresh keeps healthy updates when OSM fails with or without a prior snapshot', async (t) => {
  const { mkdtemp, cp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const directory = await mkdtemp(join(tmpdir(), 'dw-refresh-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json', 'index.html', 'about.html', 'changes.html', '404.html', '.nojekyll'])
    await cp(file, join(directory, file), { recursive: true });
  for (const prior of [true, false]) execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { readFile, rm } from 'node:fs/promises';
    import { deflateRawSync } from 'node:zlib';
    import { read, write, config } from './scripts/lib.mjs';
    ${zip.toString()}
    const csv = 'Name,Country,Address,Selected Sources\\nFresh Campus,United States,,https://example.org/source';
    const timeline = 'Data center,Date\\nFresh Campus,2026-01-01';
    globalThis.fetch = async url => {
      if (String(url) === config.overpass) return new Response(JSON.stringify({ remark: 'timeout' }));
      if (String(url) === config.epochCsv) return new Response(csv);
      if (String(url).includes('.zip')) return new Response(zip('data_center_timelines.csv', timeline));
      return new Response('');
    };
    await write('moratoriums', []);
    {
      const prior = process.env.PRIOR === "true";
      if (prior) await write('osm', { fetched_at: '2026-01-01', centers: [{ id: 'node/1', lat: 30, lon: -97 }] });
      else await rm('data/osm.json');
      await import('./scripts/refresh.mjs?prior=' + prior);
      assert.equal(process.exitCode || 0, 0);
      assert.equal((await read('epoch')).projects[0].name, 'Fresh Campus');
      const status = await read('refresh-status');
      assert.equal(status.epoch.ok, true);
      assert.equal(status.osm.ok, false);
      assert.deepEqual(JSON.parse(await readFile('_site/data/refresh-status.json')), status);
      assert.deepEqual(JSON.parse(await readFile('_site/data/epoch.json')), await read('epoch'));
      if (prior) assert.equal((await read('osm')).fetched_at, '2026-01-01');
      else await assert.rejects(readFile('_site/data/osm.json'), { code: 'ENOENT' });
    }
  `], { cwd: directory, env: { ...process.env, GITHUB_EVENT_NAME: 'schedule', PRIOR: String(prior) } });
});

test('OSM drops invalid elements and retains snapshot if none remain', async (t) => {
  const { mkdtemp, cp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const directory = await mkdtemp(join(tmpdir(), 'dw-osm-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const file of ['scripts', 'assets', 'data', 'package.json'])
    await cp(file, join(directory, file), { recursive: true });
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { fetchOSM } from './scripts/fetch-osm.mjs';
    import { read } from './scripts/lib.mjs';
    let elements = [
      { type: 'node', id: 1, lat: 30, lon: -97 },
      { type: 'way', id: 2, center: { lat: 40, lon: -100 } },
      { type: 'relation', id: 3 },
      { type: 'node', id: 4, lat: 91, lon: 0 },
      { type: 'node', id: 5, lat: 0, lon: 181 },
      { type: 'node', id: 6, lat: '30', lon: null },
    ];
    globalThis.fetch = async () => new Response(JSON.stringify({ elements }));
    await fetchOSM();
    const good = await read('osm');
    assert.deepEqual(good.centers.map(p => p.id), ['node/1', 'way/2']);
    assert.equal((await read('refresh-status')).osm.ok, true);
    elements = [{ type: 'relation', id: 3 }];
    await fetchOSM();
    assert.deepEqual(await read('osm'), good);
    assert.equal((await read('refresh-status')).osm.ok, false);
  `], { cwd: directory });
});

test('dates handle missing attempt timestamps and only claim retention for existing data', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; delete globalThis.document; });
  for (const retained of [true, false]) {
    const node = {};
    globalThis.document = { getElementById: id => id === 'osm-date' ? node : null, querySelectorAll: () => [] };
    globalThis.fetch = async url => new Response(JSON.stringify(
      url.includes('refresh-status') ? { osm: { ok: false } } :
      url.includes('osm') && retained ? { fetched_at: '2026-01-01' } : null));
    await import(`../assets/dates.js?retained=${retained}`);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(node.textContent, /last attempt unknown/);
    assert.equal(node.textContent.includes('Previous successful data retained'), retained);
    assert.equal(node.textContent.includes('no successful retrieval'), !retained);
  }
});

test('deployment tests run after refresh or fallback and failures stop deployment', async () => {
  const { readFile } = await import('node:fs/promises');
  const { execFileSync } = await import('node:child_process');
  const workflow = await readFile('.github/workflows/deploy.yml', 'utf8');
  const script = workflow.split('        run: |\n')[1].split('      - name: Persist')[0]
    .split('\n').map(line => line.slice(10)).join('\n');
  for (const refresh of [0, 1]) for (const tests of [0, 1]) {
    const command = `
      node() {
        case "$1" in
          scripts/refresh.mjs) echo refresh; return ${refresh} ;;
          scripts/build.mjs) echo build; return 0 ;;
          --test) echo tests; return ${tests} ;;
          *) return 99 ;;
        esac
      }
      git() { return 0; }
      ${script}
    `;
    let output;
    try {
      output = execFileSync('bash', ['-e', '-c', command], { encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '/dev/null' } });
      assert.equal(tests, 0, 'failed tests must fail the job');
    } catch (error) {
      assert.equal(tests, 1);
      assert.equal(error.status, 1);
      output = error.stdout;
    }
    assert.equal(output, refresh ? 'refresh\nbuild\ntests\n' : 'refresh\ntests\n');
  }
});
