// 不用装 git，直接把项目传到 GitHub（走 REST API）
// 用法：
//   node scripts/push-github.mjs --repo 你的用户名/steam-lows --token ghp_xxx
//   加 --dry-run 只看会传哪些文件
// 需要 token：GitHub → Settings → Developer settings → Personal access tokens (classic) → 勾 repo（+ workflow）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const getArg = (k, d) => {
  const i = args.indexOf('--' + k);
  return i >= 0 ? args[i + 1] : d;
};
const repo = getArg('repo');
const token = getArg('token') || process.env.GITHUB_TOKEN;
const branch = getArg('branch', 'main');
const message = getArg('message', 'Steam 史低雷达');
const dryRun = args.includes('--dry-run');

const SKIP_DIRS = new Set([
  'data', 'dist', 'node_modules', '.git', 'shots', '.tmp', 'tools', '.cache',
  'build',      // APK/密钥库
  'www',        // Capacitor 的网页产物（构建时生成）
  'android',    // Capacitor 生成的原生工程（CI 里现生成，仓库里不要）
  '.pnpm-store',
  'secrets',    // 固定签名的 keystore + 口令（只在本机）
]);
// 这些是私人文件，永远不进公开仓库：
//   交接说明.md   —— 里面写着 keystore 口令等内部信息
const SKIP_FILES = new Set(['SteamLows.exe', 'Steam 史低雷达.lnk', 'Thumbs.db', '.DS_Store', '交接说明.md', 'pnpm-lock.yaml']);
// 签名产物和密钥库一律不传（宁可多拦，不能漏传）
const SKIP_EXT = new Set([
  '.log', '.tmp', '.exe', '.dll', '.zip',
  '.keystore', '.jks', '.p12', '.pfx', '.apk', '.aab', '.idsig',
]);
const MAX_BYTES = 8 * 1024 * 1024; // 单个文件超过 8MB 不传（仓库里不该有大文件）

// 文本文件里出现这些 = 把密码传到公开仓库了，直接拦下不再上传
const SECRET_RULES = [
  { name: '私钥', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /gh[pousr]_[A-Za-z0-9]{20,}/ },
  { name: 'AWS key', re: /AKIA[0-9A-Z]{16}/ },
  // 认死的口令才算；写成 $VAR 或 ${{ secrets.X }} 的引用一律放行
  { name: '明文口令（storepass / password / token = "…"）', re: /(?:-storepass\s+(?!["']?\$)\S+|(?:storepass|keypass|password|passwd|apikey|api_key|itadKey)\s*[:=]\s*["'](?!\$)[^"'\s]{6,}["'])/i },
];
const BINARY_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.woff', '.woff2', '.ttf', '.otf', '.mp3', '.mp4']);

function scanSecrets(list) {
  const hits = [];
  for (const rel of list) {
    if (BINARY_EXT.has(path.extname(rel).toLowerCase())) continue;
    const buf = fs.readFileSync(path.join(ROOT, rel));
    if (buf.subarray(0, 8192).includes(0)) continue; // 二进制，跳过
    const txt = buf.toString('utf8');
    for (const rule of SECRET_RULES) {
      if (rule.re.test(txt)) hits.push({ rel, rule: rule.name });
    }
  }
  return hits;
}

function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) {
      // 只忽略「根目录下」的这些目录：assets/android 这种子目录要正常上传
      if (!base && SKIP_DIRS.has(e.name)) continue;
      out.push(...walk(path.join(dir, e.name), rel));
    } else {
      if (SKIP_FILES.has(e.name)) continue;
      if (SKIP_EXT.has(path.extname(e.name).toLowerCase())) continue;
      try {
        if (fs.statSync(path.join(dir, e.name)).size > MAX_BYTES) continue;
      } catch {}
      out.push(rel);
    }
  }
  return out;
}

const files = walk(ROOT);

// 上传前扫一遍：宁可不传，也不能把口令/私钥推到公开仓库
if (!args.includes('--allow-secrets')) {
  const hits = scanSecrets(files);
  if (hits.length) {
    console.error('\n[x] 发现疑似敏感信息，已停止上传：\n');
    for (const h of hits) console.error(`    ${h.rel}  ←  ${h.rule}`);
    console.error('\n把上面的内容改成占位符（例如 ${{ secrets.XXX }}），或者把文件加进 .gitignore，再重跑。');
    console.error('确认无风险、非要强传的话加 --allow-secrets（不建议）。');
    process.exit(1);
  }
}

if (!repo) {
  console.log('文件清单（' + files.length + ' 个）：');
  files.forEach((f) => console.log('  ' + f));
  console.log('\n缺参数。示例：\n  node scripts/push-github.mjs --repo 你的名字/steam-lows --token ghp_xxx');
  process.exit(0);
}
if (!token) {
  console.error('缺 --token（或环境变量 GITHUB_TOKEN）');
  process.exit(1);
}

const [owner, name] = repo.split('/');
if (!owner || !name) {
  console.error('--repo 要写成 用户名/仓库名');
  process.exit(1);
}

const API = 'https://api.github.com';

async function gh(method, p, body) {
  const r = await fetch(API + p, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'steam-lows',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  if (!r.ok) {
    let msg = txt.slice(0, 300);
    try {
      const j = JSON.parse(txt);
      msg = j.message || msg;
    } catch {}
    throw new Error(`HTTP ${r.status} ${p} → ${msg}`);
  }
  return txt ? JSON.parse(txt) : {};
}

async function getSha(p) {
  try {
    const j = await gh('GET', `/repos/${owner}/${name}/contents/${encPath(p)}?ref=${branch}`);
    return j.sha;
  } catch {
    return null;
  }
}

/** 路径里的中文/空格要转义，否则 Contents API 会 404 */
function encPath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

/** 失败重试（网络抖动、5xx 都能救回来） */
async function withRetry(fn, tries = 3, label = '') {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const msg = String(e.message || '');
      // 401/403/422 重试没意义，直接抛
      if (/HTTP (401|403|404|422)/.test(msg)) throw e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
  }
  throw new Error((label ? label + ' ' : '') + last.message);
}

/** 删除仓库里某个目录（Git Data API 一次性删） */
async function pruneDir(dirName) {
  let head;
  try {
    head = await gh('GET', `/repos/${owner}/${name}/git/ref/heads/${branch}`);
  } catch {
    console.log('仓库还没有分支，跳过清理');
    return 0;
  }
  const commit = await gh('GET', `/repos/${owner}/${name}/git/commits/${head.object.sha}`);
  const tree = await gh('GET', `/repos/${owner}/${name}/git/trees/${commit.tree.sha}?recursive=1`);
  const victims = (tree.tree || []).filter(
    (x) => x.type === 'blob' && (x.path === dirName || x.path.startsWith(dirName + '/'))
  );
  if (!victims.length) {
    console.log(`仓库里没有 ${dirName}/ ，不用清理`);
    return 0;
  }
  const del = await gh('POST', `/repos/${owner}/${name}/git/trees`, {
    base_tree: commit.tree.sha,
    tree: victims.map((v) => ({ path: v.path, mode: '100644', type: 'blob', sha: null })),
  });
  const nc = await gh('POST', `/repos/${owner}/${name}/git/commits`, {
    message: `删除 ${dirName}/（本地工具目录，不该上传）`,
    tree: del.sha,
    parents: [head.object.sha],
  });
  await gh('PATCH', `/repos/${owner}/${name}/git/refs/heads/${branch}`, { sha: nc.sha, force: true });
  console.log(`已删除 ${victims.length} 个文件（${dirName}/）`);
  return victims.length;
}

/** 删除仓库里指定的若干文件（本地已删的，远端也要删） */
async function prunePaths(paths) {
  let head;
  try {
    head = await gh('GET', `/repos/${owner}/${name}/git/ref/heads/${branch}`);
  } catch {
    console.log('仓库还没有分支，跳过删除');
    return 0;
  }
  const commit = await gh('GET', `/repos/${owner}/${name}/git/commits/${head.object.sha}`);
  const tree = await gh('POST', `/repos/${owner}/${name}/git/trees`, {
    base_tree: commit.tree.sha,
    tree: paths.map((p) => ({ path: p, mode: '100644', type: 'blob', sha: null })),
  });
  const nc = await gh('POST', `/repos/${owner}/${name}/git/commits`, {
    message: `删除 ${paths.length} 个文件（本地已移除）`,
    tree: tree.sha,
    parents: [head.object.sha],
  });
  await gh('PATCH', `/repos/${owner}/${name}/git/refs/heads/${branch}`, { sha: nc.sha, force: true });
  console.log(`已删除 ${paths.length} 个文件`);
  return paths.length;
}

/** 手动触发一个 workflow（API 强推有时不产生 push 事件，跑一次更稳） */
async function dispatchWorkflow(suffix) {
  try {
    const list = await gh('GET', `/repos/${owner}/${name}/actions/workflows`);
    const wf = (list.workflows || []).find((x) => x.path.endsWith(suffix));
    if (!wf) {
      console.log(`没找到 ${suffix} 对应的 workflow`);
      return;
    }
    await gh('POST', `/repos/${owner}/${name}/actions/workflows/${wf.id}/dispatches`, { ref: branch });
    console.log(`已触发 ${wf.name}`);
  } catch (e) {
    console.log('触发 workflow 失败：' + e.message);
  }
}

/** 并发池：同时最多 n 个任务 */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * 快路径：Git Data API
 * 所有文件并行上传 blob（内容寻址，不碰分支，不会冲突）→ 一棵树 → 一个 commit → 移动分支
 */
async function pushViaGitData() {
  // 1. 现有分支头（空仓库没有）
  let headSha = null;
  let baseTree = null;
  try {
    const ref = await gh('GET', `/repos/${owner}/${name}/git/ref/heads/${branch}`);
    headSha = ref.object.sha;
    const commit = await gh('GET', `/repos/${owner}/${name}/git/commits/${headSha}`);
    baseTree = commit.tree.sha;
  } catch {}

  // 2. 并行上传 blob
  let done = 0;
  const blobs = await pool(files, 6, async (f) => {
    const content = fs.readFileSync(path.join(ROOT, f)).toString('base64');
    const r = await withRetry(
      () => gh('POST', `/repos/${owner}/${name}/git/blobs`, { content, encoding: 'base64' }),
      3,
      'blob ' + f + '→'
    );
    done++;
    if (done % 5 === 0 || done === files.length) process.stdout.write(`  已上传 ${done}/${files.length}\r`);
    return { path: f, mode: '100644', type: 'blob', sha: r.sha };
  });
  console.log(`  已上传 ${files.length}/${files.length} 个文件`);

  // 3. 建树（带上 base_tree，保留仓库里已有文件）
  const tree = await gh('POST', `/repos/${owner}/${name}/git/trees`, {
    tree: blobs,
    ...(baseTree ? { base_tree: baseTree } : {}),
  });

  // 4. 建 commit
  const commit = await gh('POST', `/repos/${owner}/${name}/git/commits`, {
    message,
    tree: tree.sha,
    ...(headSha ? { parents: [headSha] } : { parents: [] }),
  });

  // 5. 移动 / 创建分支
  if (headSha) {
    await gh('PATCH', `/repos/${owner}/${name}/git/refs/heads/${branch}`, { sha: commit.sha, force: true });
  } else {
    await gh('POST', `/repos/${owner}/${name}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
  }
  return commit.sha;
}

(async () => {
  // 当前 token 是谁（网络抖动时多试几次，别一失败就退出）
  let me = null;
  try {
    me = await withRetry(() => gh('GET', '/user'), 4, 'token');
    console.log('token 属于：' + me.login);
  } catch (e) {
    console.error('token 无效：' + e.message);
    process.exit(1);
  }

  // 仓库存在吗；不存在就自动建（绕过网页那个"查重"接口连不上的问题）
  let exists = true;
  try {
    await gh('GET', `/repos/${owner}/${name}`);
  } catch (e) {
    exists = false;
    if (dryRun) {
      console.log(`[dry] 仓库 ${owner}/${name} 不存在，正式运行时会自动创建`);
    } else if (me && owner.toLowerCase() === me.login.toLowerCase()) {
      console.log('仓库不存在，正在自动创建…');
      try {
        await gh('POST', '/user/repos', {
          name,
          private: false,
          auto_init: false,
          description: 'Steam 史低雷达 · 每周新史低 / 史低 / 平史低',
        });
        console.log('仓库已创建：https://github.com/' + owner + '/' + name);
        await new Promise((r) => setTimeout(r, 1500));
      } catch (e2) {
        console.error('自动创建失败：' + e2.message);
        console.error('请手动在网页上建一个空仓库，再重跑本脚本');
        process.exit(1);
      }
    } else {
      console.error('仓库访问不了：' + e.message);
      console.error('仓库不存在，且 token 不是 ' + owner + ' 本人的 → 只能先去网页建好');
      process.exit(1);
    }
  }
  if (exists) console.log('仓库已存在：' + owner + '/' + name);

  const prune = getArg('prune', '');
  if (prune) {
    console.log(`\n清理 ${prune}/ …`);
    await pruneDir(prune);
    if (process.argv.includes('--prune-only')) {
      console.log('只清理，不上传。完成');
      return;
    }
  }

  // 本地删掉的文件，远端也要删（否则会一直留着、甚至编译到旧代码）
  const del = getArg('delete', '');
  if (del) {
    const paths = del.split(',').map((s) => s.trim()).filter(Boolean);
    if (paths.length) {
      console.log(`\n删除远端 ${paths.length} 个文件 …`);
      await prunePaths(paths);
    }
  }

  // 空仓库（还没有任何提交）时不能带 branch 参数，否则 404
  let branchExists = true;
  try {
    const brs = await gh('GET', `/repos/${owner}/${name}/branches`);
    branchExists = Array.isArray(brs) && brs.length > 0;
  } catch {}
  console.log(branchExists ? `仓库已有分支，提交到 ${branch}` : '空仓库，第一次提交会创建 main 分支');

  if (dryRun) {
    for (const f of files) console.log(`[dry] ${f}`);
    console.log(`\n[dry] 共 ${files.length} 个文件，正式运行会用 Git Data API 一次提交`);
    return;
  }

  const t0 = Date.now();
  try {
    console.log(`\n开始上传（${files.length} 个文件，6 路并行）…`);
    const sha = await pushViaGitData();
    console.log(`\n完成：1 个 commit ${sha.slice(0, 7)}，用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒`);
    if (args.includes('--dispatch')) {
      await dispatchWorkflow('apk.yml');
    }
    return;
  } catch (e) {
    console.error(`\n快路径失败（${e.message}），改用逐个上传（慢但兼容）…\n`);
  }

  // 慢路径兜底：老版本逐个文件 PUT
  let ok = 0;
  const failed = [];
  for (const f of files) {
    const content = fs.readFileSync(path.join(ROOT, f)).toString('base64');
    const sha = await getSha(f);
    try {
      await withRetry(
        () =>
          gh('PUT', `/repos/${owner}/${name}/contents/${encPath(f)}`, {
            message: `${message} · ${f}`,
            content,
            ...(branchExists ? { branch } : {}),
            ...(sha ? { sha } : {}),
          }),
        3,
        f + '→'
      );
      ok++;
      console.log(`✓ ${f}`);
    } catch (e) {
      failed.push({ f, msg: e.message });
      console.error(`✗ ${f} → ${e.message}`);
    }
  }
  console.log(`\n完成：成功 ${ok}，失败 ${failed.length}`);
  if (failed.length) {
    console.log('\n失败清单：');
    for (const x of failed) console.log(`  ${x.f}  ←  ${x.msg}`);
    if (failed.some((x) => /403/.test(x.msg)))
      console.log('\n→ 出现 403：token 少了 workflow 权限（.github/workflows 需要），重新生成并勾上');
    console.log('→ 其它情况直接再跑一次，脚本会只补缺的文件');
  }
})().catch((e) => {
  console.error('出错：' + e.message);
  process.exit(1);
});
