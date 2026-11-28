/* global process, console */
import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path, { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(currentDir, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function resolveSafePublicPath(requestUrl) {
  const cleanUrl = (requestUrl || '/').split('?')[0];
  const relativePath = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
  const fullPath = resolve(publicDir, relativePath);
  if (!fullPath.startsWith(publicDir + path.sep) && fullPath !== publicDir) {
    return null;
  }
  return fullPath;
}

export async function startQaLabServer(options = {}) {
  const host = '127.0.0.1';
  const requestedPort =
    options.port ?? Number.parseInt(process.env.QA_LAB_PORT || process.env.PORT || '4173', 10);

  const server = http.createServer((req, res) => {
    const filePath = resolveSafePublicPath(req.url);
    if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const stat = statSync(filePath);
    const total = stat.size;
    const rangeHeader = req.headers.range;

    if (rangeHeader && (ext === '.webm' || ext === '.mp4')) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
      if (match) {
        const start = Number.parseInt(match[1], 10);
        const end = match[2] ? Math.min(Number.parseInt(match[2], 10), total - 1) : total - 1;
        if (start <= end && start < total) {
          res.writeHead(206, {
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(end - start + 1),
            'Cache-Control': 'no-cache',
          });
          createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(total),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    });
    createReadStream(filePath).pipe(res);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(requestedPort, host, resolveListen);
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : requestedPort;
  const url = `http://${host}:${port}/`;

  return {
    server,
    host,
    port,
    url,
    close: () =>
      new Promise((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

const isDirectRun =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  startQaLabServer()
    .then(({ url }) => {
      console.log(`SubtitleMe Local QA Lab running at ${url}`);
      console.log('Press Ctrl+C to stop.');
    })
    .catch((err) => {
      console.error('Failed to start SubtitleMe Local QA Lab:', err);
      process.exitCode = 1;
    });
}
