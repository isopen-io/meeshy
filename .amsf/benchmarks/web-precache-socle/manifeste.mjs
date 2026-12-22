#!/usr/bin/env node
/* Le manifeste de précache d'un `dist` construit : entrées, Ko bruts et gzip -9, chunks `admin-*`.
   Usage : node manifeste.mjs <chemin/vers/dist> */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dist = process.argv[2];
const urls = [...readFileSync(join(dist, 'sw.js'), 'utf8').matchAll(/url:"([^"]+)"/g)].map((m) => m[1]);
const files = urls.map((url) => ({ url, bytes: readFileSync(join(dist, url)) }));
const kb = (n) => +(n / 1024).toFixed(1);
const admin = files.filter(({ url }) => /^assets\/admin/.test(url));
console.log(
  JSON.stringify({
    entries: files.length,
    scripts: files.filter(({ url }) => url.endsWith('.js')).length,
    rawKB: kb(files.reduce((s, f) => s + f.bytes.length, 0)),
    gzipKB: kb(files.reduce((s, f) => s + gzipSync(f.bytes, { level: 9 }).length, 0)),
    adminChunks: admin.length,
    adminRawKB: kb(admin.reduce((s, f) => s + f.bytes.length, 0)),
  }),
);
