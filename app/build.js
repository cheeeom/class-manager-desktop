/* 班主任工作台 · 桌面版构建脚本
   流程：读取仓库根 index.html（线上同源文件，禁止任何构建期修改根文件）
        → 应用桌面补丁表（每条 (old,new,期望次数)，失配即失败）
        → 写 desktop/dist/ + 复制运行资产
        → 断言：root 未被改、补丁标记齐全。
   用法：node build.js   （先 npm install） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = process.env.CM_WEB_ROOT || path.join(__dirname, '..', '..', 'class-manager'); // 线上网页版仓库（本地 clone 路径，可用 CM_WEB_ROOT 覆盖）
const HERE = __dirname;
const deskVer = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version; // 桌面版版本号：三处版本位 + 关于卡均以此为准
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function die(msg) { console.error('✗ ' + msg); process.exit(1); }
function log(s) { console.log(s); }

/* ---------- 0. root 完整性：构建不得在 root 被改动的状态下进行 ---------- */
const rootPath = path.join(ROOT, 'index.html');
const rootBuf = fs.readFileSync(rootPath);
let headContent = null;
try {
  if (process.env.CM_HEAD_FILE) {
    // 逃生舱口：沙箱等 Node 无法 spawn 子进程的环境，用 CM_HEAD_FILE 指向 bash 预取的 HEAD 内容
    //   git -C <网页版仓> show HEAD:index.html > <文件>
    headContent = fs.readFileSync(process.env.CM_HEAD_FILE, 'utf8');
    log('· HEAD 内容来自 CM_HEAD_FILE（跳过 git spawn）');
  } else {
    headContent = require('child_process').execFileSync('git', ['show', 'HEAD:index.html'], { cwd: ROOT, maxBuffer: 32 * 1024 * 1024 }).toString();
  }
} catch (e) { die('取 git HEAD:index.html 失败：' + e.message); }
if (sha256(rootBuf) !== sha256(Buffer.from(headContent, 'utf8'))) {
  die('根 index.html 与 git HEAD 不一致（线上文件被改动？）——先提交或还原，再构建桌面版');
}
log('✓ root index.html 与 git HEAD 一致（线上零改动保证）');

/* ---------- 1. 读取 + 补丁表 ---------- */
let html = rootBuf.toString('utf8').replace(/\r\n/g, '\n');
const rootVersion = (html.match(/<div class="login-version">([^<]+)<\/div>/) || [])[1];
if (!rootVersion) die('root 版本串解析失败');
log('✓ 线上基线版本: ' + rootVersion);

/* v3.9.8 起网页版给 cmgx.js 的 <script src> 加了 ?v= 版本串（修 SW 缓存优先导致的错位）。
   下面补丁表「摘cmgx标签」钉的是裸引用 —— 桌面版必须摘掉它（用自带 app.patch.js，防双挂载）。
   先按「带不带版本串都认」归一化成裸引用，补丁表 9 条保持原样，以后再跟版也不用回来校准。 */
const cmgxTag = (html.match(/<script src="\.\/cmgx\.js(?:\?v=[^"]*)"><\/script>/) || [])[0];
if (!cmgxTag) die('找不到 cmgx.js 的 <script> 引用（网页版又换了引用形态？）');
html = html.split(cmgxTag).join('<script src="./cmgx.js"></script>');
log('✓ cmgx 引用归一化: ' + cmgxTag);
/* v1.7.5 跟版：v3.9.10 图标统一给 apple-touch-icon 加了 ?v= 版本串（会随版本漂），
   同 cmgx 归一化成裸引用再交给补丁表，以后不用回来校准。 */
const atiTag = (html.match(/<link rel="apple-touch-icon"[^>]*>/) || [])[0];
if (atiTag && !/apple-touch-icon" href="\.\/icon_192\.png">/.test(atiTag)) {
  html = html.split(atiTag).join('<link rel="apple-touch-icon" href="./icon_192.png">');
  log('✓ apple-touch-icon 引用归一化: ' + atiTag);
}

const patches = [
  ['navigator.serviceWorker.register(\'./sw.js\').catch(function () {});',
   '/* desktop: ServiceWorker 已禁用（桌面版自带完整资源，无需缓存层） */', 1, '禁SW'],
  ['<link rel="manifest" href="./manifest.json">', '', 1, '去manifest'],
  ['<link rel="apple-touch-icon" href="./icon_192.png">', '', 1, '去apple-icon'],
  ['<div class="login-version">' + rootVersion + '</div>', '<div class="login-version">v' + deskVer + ' 桌面版</div>', 1, '登录版本标'],
  ['<div class="sidebar-footer">' + rootVersion + ' · 班主任工作台</div>', '<div class="sidebar-footer">v' + deskVer + ' 桌面版 · 班主任工作台</div>', 1, '侧栏版本标'],
  /* v3.15.1 起关于卡徽标从 emoji 换成 SVG（<use href="#i-tag"/>），锚点跟着换；
     旧锚点保留为可选补丁（cnt=0），万一以后基线回退也不会构建失败。 */
  ['🏷️ ' + rootVersion + '</span>', '🏷️ 桌面版 v' + deskVer + '</span>', 0, '设置徽标(旧)'],
  ['<use href="#i-tag"/></svg> ' + rootVersion + '</span>', '<use href="#i-tag"/></svg> 桌面版 v' + deskVer + '</span>', 1, '设置徽标'],
  /* v3.15.1 速览标题也从 📝 换成 i-pen 图标；旧锚点留作可选，新锚点必中 */
  ['📝 近版更新速览（' + rootVersion + '）', '📝 网页版近版更新速览（' + rootVersion + '）', 0, '速览标网页版(旧)'],
  ['<use href="#i-pen"/></svg> 近版更新速览（' + rootVersion + '）', '<use href="#i-pen"/></svg> 网页版近版更新速览（' + rootVersion + '）', 1, '速览标网页版'],
  ['placeholder="如：2026级幼儿保育2班"', 'placeholder="如：高2026级一班"', 1, '班级全称提示'],
  ['例：2026级幼儿保育2班', '例：高2026级一班', 1, '班级全称toast例'],
  ['如「2026级幼儿保育2班」', '如「高2026级一班」', 1, '班级全称同步toast例'],
  /* v3.4.1 上游「网页版停更横幅」整块摘除（CSS 44px 让位 + 横幅标记 + 运行时摘除脚本）——
     桌面端横幅无意义且 44px 位移会让登录层下移、顶部漏出抽屉（老板实机：左上角乱码+横幅） */
  ['/* ==================== v3.4.1 网页版停更横幅 ==================== */\n#eolBanner{position:fixed;top:0;left:0;right:0;z-index:900;min-height:44px;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:2px 10px;padding:6px 16px;background:var(--primary);color:#fff;font-size:13px;letter-spacing:0.5px;text-align:center;box-sizing:border-box}\n#eolBanner a{color:#fff;font-weight:700;text-decoration:underline;text-underline-offset:3px;white-space:nowrap}\n@media (max-width:768px){#eolBanner{font-size:12px;padding:6px 10px}.eol-long{display:none}}\n.app{margin-top:44px;height:calc(100vh - 44px);height:calc(100dvh - 44px)}\n.login-overlay{top:44px}\n.side-panel{top:44px;height:calc(100vh - 44px)}\n', '', 0, '摘停更横幅CSS'],
  ['<div id="eolBanner" role="note" aria-label="网页版停止更新公告"><span>📢 网页版已停止更新</span><span class="eol-long">，新功能与维护请改用桌面版（数据完全兼容）</span><a href="https://github.com/cheeeom/class-manager-desktop/releases/latest/download/ClassManager-Setup.exe" target="_blank" rel="noopener">⬇️ 免费下载桌面版</a></div>\n<script data-eol>if(window.__CM_DESKTOP){var __eolB=document.getElementById(\'eolBanner\');if(__eolB&&__eolB.parentNode)__eolB.parentNode.removeChild(__eolB);}</script>\n', '', 0, '摘停更横幅标记'],
  /* v3.15.x 把「班长/副班长/纪律委员」改成可自定义的「班委成员」，旧锚点留作可选 */
  ['仅<b>班长、副班长、纪律委员</b>三人可进入班委协作（v3.0.0）。<b>首页</b>只看课表、班级人数与今日实到（v3.2.0）；请假页只读（看人数与姓名，不可登记）；<b>学分页</b>只能加分扣分（留痕署名），只能看见并撤销<b>本次自己的操作记录</b>，月度加分/按寝室加减分不可用；<b>荣誉墙</b>只可查看；<b>公示页</b>不显示最低分；无待办模块。关闭扣分后班委只能加分，减分统一由你操作。',
   '仅<b>班长、副班长、纪律委员</b>三名学生可进入班委协作（在「📱 班委协作」里给学生打上对应职位标签即可）。<b>首页</b>只展示课表、班级人数与今日实到；请假页只读（可看人数与姓名，登记 / 续假 / 销假 / 删除均不可用）；<b>学分页</b>可加分扣分并留痕署名，只能看见并撤销<b>本次自己会话里的操作</b>，月度加分与按寝室加减分不可用；<b>荣誉墙</b>只可查看；<b>公示页</b>不显示最低分；无待办模块。关闭上方「允许班委扣分」后，班委只能加分，减分统一由班主任操作。', 0, '班委协作说明(旧)'],
  ['仅<b>班委成员</b>可进入班委协作，具体职位在上方「班委协作设置」中自定义。<b>首页</b>只看课表、班级人数与今日实到；请假页只读（看人数与姓名，不可登记）；<b>学分页</b>只能加分扣分（留痕署名），只能看见并撤销<b>本次自己的操作记录</b>，月度加分/按寝室加减分不可用；<b>荣誉墙</b>只可查看；<b>公示页</b>不显示最低分；无待办模块。关闭扣分后班委只能加分，减分统一由你操作。',
   '仅<b>班委成员</b>可进入班委协作，职位在上方「班委协作设置」里自定义。<b>首页</b>只展示课表、班级人数与今日实到；请假页只读（可看人数与姓名，登记 / 续假 / 销假 / 删除均不可用）；<b>学分页</b>可加分扣分并留痕署名，只能看见并撤销<b>本次自己会话里的操作</b>，月度加分与按寝室加减分不可用；<b>荣誉墙</b>只可查看；<b>公示页</b>不显示最低分；无待办模块。关闭上方「允许班委扣分」后，班委只能加分，减分统一由班主任操作。', 1, '班委协作说明'],
  /* v1.7.23 跟老板「学生查询端整体下线」：入口全藏了，这三句仍然指着「去学生查询端发布」的旧文案
     就成了死引用（点了没入口、照着找找不到）。桌面版改口径为「开发中」，不改功能码。 */
  /* v3.15.x 把 🔑 换成 i-key 图标；旧锚点留作可选 */
  ['改完请到「🔑 学生查询端」重新发布（发布包按学号索引）；学生查询码不变。',
   '学号改完即时生效；学生查询端还在开发中（暂未上线），上线后会按新学号自动更新。', 0, '学号提示去学生端(旧)'],
  ['改完请到「<svg class="ic"><use href="#i-key"/></svg> 学生查询端」重新发布（发布包按学号索引）；学生查询码不变。',
   '学号改完即时生效；学生查询端还在开发中（暂未上线），上线后会按新学号自动更新。', 1, '学号提示去学生端'],
  ['（码值不变）\\n· 改完需到「学生查询端」重新发布', '（码值不变）', 1, '批量配学号确认去学生端'],
  ['。请重新发布学生查询端', '。', 1, '学号更新toast去学生端'],
  ['孤儿引用、请假超时、查询码冲突（只读不改）', '孤儿引用、请假超时（只读不改）', 1, '数据体检说明去查询码'],
  ['<script src="./cmgx.js"></script>', '', 1, '摘cmgx标签（桌面用自带引擎，防双挂载）'],  ['\n</body>', '\n<link rel="stylesheet" href="./wizard.css">\n<script src="./gx-icons.js"></script>\n<script src="./app.patch.js"></script>\n</body>', 1, '注入桌面层（摘 cmgx 后唯一）']
];
for (const [oldS, newS, cnt, tag] of patches) {
  const n = html.split(oldS).length - 1;
  if (n === 0 && cnt === 0) { log('· 补丁 [' + tag + '] 基线已无此内容，跳过'); continue; }   // v1.6.0 可选补丁：基线演进后锚点自然消失
  if (n !== cnt) die('补丁 [' + tag + '] 期望 ' + cnt + ' 处，实际 ' + n + ' 处');
  html = html.split(oldS).join(newS);
  log('✓ 补丁 [' + tag + ']');
}

/* ---------- 2. 写 dist ---------- */
const dist = path.join(HERE, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'index.html'), html);
for (const f of ['src/app.patch.js', 'src/wizard.css', 'src/ed25519.cjs', 'src/pro.core.cjs', 'src/echarts.min.js', 'src/gx-icons.js']) {
  fs.copyFileSync(path.join(HERE, f), path.join(dist, path.basename(f)));
}
// 登录页背景海报（AI 生成，已裁水印）
const bgAsset = path.join(HERE, 'src', 'img', 'login-bg-a.jpg');
if (fs.existsSync(bgAsset)) fs.copyFileSync(bgAsset, path.join(dist, 'login-bg.jpg'));
// 赞赏收款码（微信 + 支付宝，可选资产：存在才带上）
for (const donateAsset of ['donate-wechat.png', 'donate-alipay.png']) {
  const p = path.join(HERE, 'src', 'img', donateAsset);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dist, donateAsset));
}
// 学生查询端（v1.6.0 随网页版 v3.8.1 基线进入桌面）：portal 页与 QR 组件保持子目录结构，解码器平铺
fs.mkdirSync(path.join(dist, 'portal'), { recursive: true });
for (const f of ['portal/index.html', 'portal/qrcode.js', 'portal/qrcode_utf8.js']) {
  fs.copyFileSync(path.join(ROOT, f), path.join(dist, f));
}
for (const f of ['jsqr.min.js']) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dist, f));
}
// 本地运行资产：pdf 库（成绩/课表导入用；存在则带）
for (const f of ['pdf.min.js', 'pdf.worker.min.js']) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(dist, f));
}
/* 三份文档（v1.7.23）：使用手册 / 隐私说明 / 版权声明 —— 独立 HTML 随包分发到 dist/docs/，
   应用内由「设置 → 关于本系统」三个按钮以 iframe 全屏面板打开。
   用独立文件而不内嵌字符串，是为了让文档自带 CSS 与暗色适配、且与主界面样式互不污染。 */
fs.mkdirSync(path.join(dist, 'docs'), { recursive: true });
for (const f of ['manual.html', 'privacy.html', 'copyright.html']) {
  const p = path.join(HERE, '..', '_DOC', f);
  if (!fs.existsSync(p)) die('缺 _DOC/' + f + ' —— 三份文档是发版必需项，先补文档再构建');
  fs.copyFileSync(p, path.join(dist, 'docs', f));
}
log('✓ dist 就绪: ' + dist);

/* ---------- 3. dist 标记断言 ---------- */
const distHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const must = [
  ['wizard.css', 1], ['app.patch.js', 1], ['ServiceWorker 已禁用', 1], ['桌面版', 3],
  ['login-version">v' + deskVer + ' 桌面版', 1],
  ['sidebar-footer">v' + deskVer + ' 桌面版', 1],
  ['<use href="#i-tag"/></svg> 桌面版 v' + deskVer + '</span>', 1]
];
for (const [needle, minCnt] of must) {
  const n = distHtml.split(needle).length - 1;
  if (n < minCnt) die('dist 标记断言失败: ' + needle + ' 出现 ' + n + ' 次（期望 ≥' + minCnt + '）');
}
if (/serviceWorker\.register/.test(distHtml)) die('dist 仍含 serviceWorker.register');
if (/eolBanner/.test(distHtml)) die('dist 仍含网页版停更横幅（v3.4.1 摘除补丁失配？）');
if (!fs.existsSync(path.join(dist, 'echarts.min.js'))) die('dist 缺 echarts.min.js（数据分析图表引擎依赖）');
if (!fs.existsSync(path.join(dist, 'portal', 'index.html'))) die('dist 缺 portal/index.html（学生查询端）');
if (!fs.existsSync(path.join(dist, 'portal', 'qrcode.js'))) die('dist 缺 portal/qrcode.js（二维码卡）');
if (!fs.existsSync(path.join(dist, 'jsqr.min.js'))) die('dist 缺 jsqr.min.js（核销扫码）');
/* v1.7.23：三份文档必须在包里（关于卡三个按钮点开即用，缺了就是死按钮） */
for (const f of ['manual.html', 'privacy.html', 'copyright.html']) {
  const p = path.join(dist, 'docs', f);
  if (!fs.existsSync(p)) die('dist/docs 缺 ' + f + '（关于卡文档按钮会点空）');
  if (fs.statSync(p).size < 3000) die('dist/docs/' + f + ' 只有 ' + fs.statSync(p).size + ' 字节，疑似空文档');
}
log('✓ dist/docs 三份文档就位');
/* 只禁「真实脚本引用」：v3.9.7 起基线注释里有「分析面板（cmgx.js 的…）」这类口径说明，
   全文 /cmgx\.js/ 会把注释也判成引用，构建假失败。断言改成精确匹配 <script src>，强度不降。 */
if (/<script[^>]+src=["'][^"']*cmgx\.js/.test(distHtml)) die('dist 仍引用 cmgx.js（桌面用自带引擎，须摘除防双挂载）');
log('✓ dist 标记断言通过');

/* ---------- 4. package.json.baseWeb 跟版 ---------- */
const pkgPath = path.join(HERE, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
if (pkg.baseWeb !== rootVersion) {
  pkg.baseWeb = rootVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  log('✓ package.json.baseWeb → ' + rootVersion);
}

log('\n🎉 构建完成。下一步：npm run dist 出安装包（或 npm start 直接跑）。');
