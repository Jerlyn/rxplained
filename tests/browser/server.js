// Ephemeral static server for tests (gzip, directory index, 404.html), used only inside test scripts.
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain', '.svg': 'image/svg+xml' };
exports.serve = function (getRoot, port, opts = {}) {
  const root = typeof getRoot === 'function' ? getRoot : () => getRoot;
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    let file = path.join(root(), p);
    try { if (fs.statSync(file).isDirectory()) { if (!p.endsWith('/')) { res.writeHead(301, { Location: p + '/' }); return res.end(); } file = path.join(file, 'index.html'); } } catch (e) {}
    let status = 200;
    if (!fs.existsSync(file)) { status = 404; file = path.join(root(), '404.html'); if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); } }
    let body = fs.readFileSync(file);
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    const h = { 'Content-Type': type, 'Cache-Control': opts.cacheControl || 'max-age=600' };
    if (/text|javascript|json|xml/.test(type) && /gzip/.test(req.headers['accept-encoding'] || '')) { body = zlib.gzipSync(body); h['Content-Encoding'] = 'gzip'; }
    h['Content-Length'] = body.length;
    const hold = opts.hook ? opts.hook(p) : null;       // tests: delay or break one file
    if (hold && hold.status) { res.writeHead(hold.status); return res.end('broken'); }
    if (hold && hold.delay) return setTimeout(() => { res.writeHead(status, h); res.end(body); }, hold.delay);
    res.writeHead(status, h); res.end(body);
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r(server)));
};
