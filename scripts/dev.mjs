import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { onRequest as homepage } from '../edge-functions/index.js';
import { onRequest as proxy } from '../edge-functions/[[default]].js';

const robots = await readFile(new URL('../public/robots.txt', import.meta.url));
const port = Number(process.env.PORT ?? 8788);
const origin = 'http://127.0.0.1:' + port;

createServer(async (req, res) => {
  try {
    const url = new URL(origin + req.url);
    if (url.pathname === '/robots.txt' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : robots);
      return;
    }

    const request = new Request(url, { method: req.method, headers: req.headers });
    const handle = url.pathname === '/' ? homepage : proxy;
    const response = await handle({ request });
    const headers = Object.fromEntries(response.headers);
    // Node fetch decodes compressed response bodies before exposing the stream.
    if (response.body && headers['content-encoding']) {
      delete headers['content-encoding'];
      delete headers['content-length'];
    }

    res.writeHead(response.status, headers);
    if (response.body) await pipeline(Readable.fromWeb(response.body), res);
    else res.end();
  } catch {
    if (!res.headersSent && !res.destroyed) {
      res.writeHead(500).end('Local proxy failed\n');
    } else {
      res.destroy();
    }
  }
}).listen(port, '127.0.0.1', () => console.log(origin));
