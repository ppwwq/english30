import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2);
const files = (await readdir(path.join(repo, 'tests')))
  .filter((f) => f.endsWith('.browser.mjs'))
  .filter((f) => !only.length || only.some((o) => f.includes(o)))
  .sort();

if (!files.length) {
  console.error('No matching browser test suites found.');
  process.exit(1);
}

const accountDir = await mkdtemp(path.join(os.tmpdir(), 'english30-browser-accounts-'));
const env = { ...process.env, PORT: '0', ENGLISH30_ACCOUNT_DIR: accountDir };
const server = spawn(process.execPath, ['server.mjs'], { cwd: repo, env, stdio: 'pipe' });

let url;
try {
  url = await new Promise((resolve, reject) => {
    let err = '';
    server.stdout.on('data', (d) => {
      const m = /English30:\s*(http:\/\/\S+)/.exec(String(d));
      if (m) resolve(m[1]);
    });
    server.stderr.on('data', (d) => (err += String(d)));
    server.on('exit', (c) => reject(new Error(`server exited ${c}: ${err}`)));
  });

  console.log(
    `Server up at ${url} (${files.length} suites${process.env.TEST_ENGINE ? ', engine=' + process.env.TEST_ENGINE : ''})`,
  );
  const results = [];
  for (const file of files) {
    const started = Date.now();
    const out = [];
    const code = await new Promise((ok) => {
      const child = spawn(process.execPath, [path.join('tests', file)], {
        cwd: repo,
        env: { ...env, TEST_URL: url },
        stdio: 'pipe',
      });
      child.stdout.on('data', (d) => out.push(String(d)));
      child.stderr.on('data', (d) => out.push(String(d)));
      const timer = setTimeout(() => child.kill(), 240000);
      child.on('exit', (c) => {
        clearTimeout(timer);
        ok(c ?? 1);
      });
    });
    const secs = ((Date.now() - started) / 1000).toFixed(0);
    results.push({ file, code, secs });
    console.log(`${code === 0 ? 'PASS' : 'FAIL'} ${file} ${secs}s`);
    if (code !== 0) {
      const tail = out.join('').split('\n').filter(Boolean).slice(-14).join('\n');
      console.log(tail + '\n---');
    }
  }
  const passed = results.filter((r) => r.code === 0).length;
  console.log(`\n${passed}/${results.length} passed`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  server.kill();
  await rm(accountDir, { recursive: true, force: true }).catch(() => {});
}
