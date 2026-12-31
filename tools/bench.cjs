// node tools/bench.cjs [轮数] [另一个已构建的项目目录] [--scroll]
const path = require('node:path');
const fs = require('node:fs');

if (process.versions.electron) {
  const { app } = require('electron');
  const { START, SAMPLE, RESULT } = process.env;
  app.once('browser-window-created', (_, win) => {
    win.once('show', async () => {
      const evaluate = code => win.webContents.executeJavaScript(code);
      await evaluate(`new Promise(resolve => {
        function check() {
          const ready = document.querySelector('.cm-content:focus') &&
            document.getElementById('doc-title').textContent === ${JSON.stringify(SAMPLE)};
          if (ready) resolve(true);
          else requestAnimationFrame(check);
        }
        check();
      })`);
      const editMs = Date.now() - START;
      await evaluate(`new Promise(resolve => {
        function check() {
          const count = document.getElementById('word-count').textContent;
          if (/^[0-9,]+ 字$/.test(count) && (count === '0 字') === ${SAMPLE === '未命名'}) resolve(true);
          else requestAnimationFrame(check);
        }
        check();
      })`);
      const statsMs = Date.now() - START;
      setTimeout(async () => {
        const metrics = app.getAppMetrics();
        const mib = key => +(metrics.reduce((sum, p) => sum + p.memory[key], 0) / 1024).toFixed(2);
        const sample = { editMs, statsMs, privateMiB: mib('privateBytes'),
          workingMiB: mib('workingSetSize'), processes: metrics.length };
        if (SAMPLE === '滚动.md') {
          Object.assign(sample, await evaluate(`(${scrollTest})()`));
          sample.cpu = +app.getAppMetrics().reduce((sum, p) => sum + p.cpu.percentCPUUsage, 0).toFixed(2);
        }
        fs.writeFileSync(RESULT, JSON.stringify(sample));
        app.exit();
      }, 2000);
    });
  });
  require(path.resolve('desktop/main.cjs'));
} else {
  const { spawnSync } = require('node:child_process');
  const electron = require('electron');
  const rounds = Number(process.argv[2] || 5);
  const roots = [path.resolve('.'), ...process.argv.slice(3).filter(arg => arg !== '--scroll').map(dir => path.resolve(dir))];
  const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'willow-bench-'));
  try {
    const scroll = process.argv.includes('--scroll');
    if (scroll) fs.writeFileSync(path.join(temp, '滚动.md'),
      '## 标题\n\n这是**一段**测试正文。WillowMark 长文滚动测试。\n\n- 项目一\n- 项目二\n\n'.repeat(500));
    for (const sample of scroll ? ['滚动.md'] : ['', '快速上手.md']) {
      for (let i = 0; i <= rounds; i++) {
        for (const root of i % 2 ? [...roots].reverse() : roots) {
          const profile = fs.mkdtempSync(path.join(temp, 'profile-'));
          const result = path.join(profile, 'sample.json');
          const args = [__filename, '--user-data-dir=' + profile];
          if (sample) args.push(path.resolve(scroll ? temp : '.', sample));
          const launch = () => spawnSync(electron, args, { cwd: root, timeout: 20000, encoding: 'utf8',
            env: { ...process.env, SAMPLE: sample || '未命名', RESULT: result, START: Date.now() } });
          let run = launch();
          const retried = run.status === 0 && !fs.existsSync(result);
          if (retried) {
            // 正常退出却没有采样点，等前一实例释放资源后只重试一次。
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
            run = launch();
          }
          if (run.status !== 0 || !fs.existsSync(result)) throw run.error || new Error(
            JSON.stringify({ root, sample, round: i, status: run.status, signal: run.signal, stderr: run.stderr }));
          console.log(JSON.stringify({ build: path.basename(root), sample: sample || 'blank',
            round: i, retried, ...JSON.parse(fs.readFileSync(result, 'utf8')) }));
        }
      }
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
}

async function scrollTest() {
  const workspace = document.getElementById('workspace');
  const frames = [];
  const start = await new Promise(requestAnimationFrame);
  let last = start;
  while (last - start < 3000) {
    const now = await new Promise(requestAnimationFrame);
    frames.push(now - last);
    workspace.scrollTop = (now - start) * 6;
    last = now;
  }
  frames.sort((a, b) => a - b);
  return { frames: frames.length, p95: +frames[Math.floor(frames.length * .95)].toFixed(2) };
}
