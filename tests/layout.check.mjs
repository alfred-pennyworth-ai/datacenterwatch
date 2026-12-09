// Optional browser check: npm install --no-save --package-lock=false playwright
// Then: npm run build && node tests/layout.check.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const root = process.cwd();
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), headless: true, args: ['--no-sandbox'] });
try {
 const page = await browser.newPage();
 const errors = [];
 page.on('pageerror', e => errors.push(e.message));
 await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.hostname !== 'example.org') return route.abort();
  const path = url.pathname.replace('/datacenterwatch/', '');
  const fixture = {
   'data/epoch.json': { fetched_at: '2026-12-01', projects: [{id:'fixture', name:'Fixture', category:'operating', address:'Fixture address', power:1}] },
   'data/osm.json': { fetched_at: '2026-12-02', centers: [] },
   'data/geocode-cache.json': { 'Fixture address': {lat:39,lon:-98} },
   'data/changes.json': {tracking_since:'2026-12-01', entries:[]},
  }[path];
  if (fixture) return route.fulfill({json:fixture});
  try { await route.fulfill({body:path.endsWith('.html') ? (await readFile(root+'/_site/'+path, 'utf8')).replace(/<base href="[^"]*"/, '<base href="https://example.org/datacenterwatch/"') : await readFile(root+'/_site/'+path), contentType: path.endsWith('.html')?'text/html':path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':path.endsWith('.json')?'application/json':'application/octet-stream'}); }
  catch { await route.fulfill({status:404,body:''}); }
 });
 for (const width of [360,390,414]) {
  await page.setViewportSize({width,height:844});
  for (const file of ['index.html','changes.html','about.html','404.html']) {
   await page.goto('https://example.org/datacenterwatch/'+file);
   await page.waitForFunction(()=>document.querySelector('[data-project-count]')?.textContent==='1');
   const result = await page.evaluate(()=>({ viewport:innerWidth, width:document.documentElement.scrollWidth, overflow:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect(); return r.width && (r.right>innerWidth+1 || r.left < -1) && getComputedStyle(el).position!=='absolute';}).map(el=>el.tagName+'.'+el.className) }));
   console.log(width,file,JSON.stringify(result));
   assert.equal(result.width,width,`${file} overflow at ${width}`);
   assert.match(await page.locator('#freshness').textContent(),/2026-12-01.*2026-12-02/);
   if(file==='index.html') {
    assert.equal(await page.locator('.ds-mega').textContent(),'1');
    const color=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--ds-chart-1').trim());
    // Canvas is the normal renderer. Force SVG for the same series styling check.
    const marker=await page.evaluate(()=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');const circle=document.createElementNS(svg.namespaceURI,'circle');circle.setAttribute('class','leaflet-interactive ds-series-1');circle.setAttribute('fill','none');svg.append(circle);document.body.append(svg);const style=getComputedStyle(circle);const result={fill:style.fill,stroke:style.stroke};svg.remove();return result;});
    assert.equal(marker.fill,marker.stroke);assert.notEqual(marker.fill,'none');
    assert.equal(color,'#17b8a6');
   }
  }
 }
 assert.deepEqual(errors,[]);
} finally { await browser.close(); }
