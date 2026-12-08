import { createServer } from 'node:http';
import { readFileSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';

const root = resolve(import.meta.dirname, '../dist');
const types = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.json': 'application/json', '.md': 'text/plain', '.csv': 'text/csv', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost'), path = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (path !== root && !path.startsWith(root + sep)) { res.writeHead(403); res.end(); return; }
    const file = statSync(path).isDirectory() ? resolve(path, 'index.html') : path;
    res.writeHead(200, { 'content-type': `${types[extname(file)] || 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-cache' });
    res.end(readFileSync(file));
  } catch { res.writeHead(404); res.end('Файл не найден'); }
});
server.listen(Number(process.env.PORT || 4183), '127.0.0.1', () => console.log(`Дашборд: http://127.0.0.1:${server.address().port}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
