// node tests/browser/lh.js [siteDir] [label] [runs] [path]: Lighthouse medians (needs `npm i --no-save lighthouse chrome-launcher`).
const L = require('./lib'); const { serve } = require('./server');
(async () => {
  const { default: lighthouse } = await import('lighthouse');
  const chromeLauncher = await import('chrome-launcher');
  const [dir = L.ROOT, label = 'current', runs = '3', p = '/play/redacted/'] = process.argv.slice(2);
  const port = 8310 + Math.floor(Math.random() * 500);
  const server = await serve(dir, port);
  const out = [];
  for (let i = 0; i < Number(runs); i++) {
    const chrome = await chromeLauncher.launch({ chromePath: require('./chrome'), chromeFlags: ['--headless=new', '--no-sandbox'] });
    const r = await lighthouse(`http://127.0.0.1:${port}${p}`, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] });
    const l = r.lhr, c = l.categories, a = l.audits;
    const row = { perf: Math.round(c.performance.score * 100), a11y: Math.round(c.accessibility.score * 100), bp: Math.round(c['best-practices'].score * 100), seo: Math.round(c.seo.score * 100),
      lcp: Math.round(a['largest-contentful-paint'].numericValue), cls: +a['cumulative-layout-shift'].numericValue.toFixed(4), fcp: Math.round(a['first-contentful-paint'].numericValue), tbt: Math.round(a['total-blocking-time'].numericValue), bytes: Math.round(a['total-byte-weight'].numericValue / 1024) };
    row.failed = Object.values(l.categories).flatMap((cat) => cat.id === 'performance' ? [] : cat.auditRefs.filter((x) => x.weight > 0 && a[x.id].score !== null && a[x.id].score < 1).map((x) => x.id));
    out.push(row);
    require('fs').writeFileSync(`${L.OUT}/lh-${label}-${i}.json`, r.report);
    await chrome.kill();
  }
  const med = (k) => out.map((r) => r[k]).sort((x, y) => x - y)[Math.floor(out.length / 2)];
  console.log(label, JSON.stringify(out));
  console.log(label, 'MEDIAN', JSON.stringify(Object.fromEntries(['perf', 'a11y', 'bp', 'seo', 'lcp', 'cls', 'fcp', 'tbt', 'bytes'].map((k) => [k, med(k)]))));
  server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
