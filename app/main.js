/* 班主任工作台 · 桌面版 —— Electron 主进程
   原则：本地内容、无远程加载、contextIsolation 开、nodeIntegration 关、禁 ServiceWorker。 */
const { app, BrowserWindow, shell, ipcMain, session, net, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

app.setName('班主任工作台');

/* ---------- GPU 启动支持 ----------
   部分环境里 Electron 的独立 GPU 子进程会被沙箱掐死（GPU process isn't usable, exit_code=5）。
   实测 --disable-gpu 无效且会丢掉硬件加速；改用 --in-process-gpu 让 GPU 随主进程启动。
   必须在 app.ready 之前设置；冒烟与视觉探针也统一走这条，不再传 --disable-gpu。 */
app.commandLine.appendSwitch('in-process-gpu');

/* ---------- 更新源智能择优（v1.0.8） ----------
   实测（2026-10-07 本机）：github.com 直连 TCP 超时（ERR_CONNECTION_TIMED_OUT 根因），
   而 electron-updater 的 GitHub 源把检查+下载全绑死在 github.com 域；api.github.com
   虽直连通但用不上。解法：改 generic 源 + releases/latest/download 固定路径，
   检查前并发探测候选源（镜像直连可达优先，官方兜底），选首个返回合法 latest.yml 的。
   注意：newUrlFromBase 用 new URL(path, base) 相对解析，base 必须以 / 结尾。 */
const FEEDS = [
  // 国内 COS 直链：实测直连 12MB/s 级，远快于镜像；不稳定时自动降级到下面几条
  { name: '腾讯云 COS',    url: 'https://6261-banjiguanlizhushou-d8crnfc3ab97e-1466839507.cos.ap-shanghai.myqcloud.com/dl/' },
  { name: 'gh-proxy 镜像', url: 'https://gh-proxy.com/https://github.com/cheeeom/class-manager-desktop/releases/latest/download/' },
  { name: 'ghfast 镜像',   url: 'https://ghfast.top/https://github.com/cheeeom/class-manager-desktop/releases/latest/download/' },
  { name: 'GitHub 官方',   url: 'https://github.com/cheeeom/class-manager-desktop/releases/latest/download/' }
];
function probeFeed(f) {
  return new Promise(function (resolve) {
    // 注意：Electron net.request 没有 Node 式 req.setTimeout（会同步抛错），用 JS 定时器兜底
    let done = false;
    const finish = function (r) { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(function () { try { req.abort(); } catch (e) {} finish(null); }, 6000);
    let req = null;
    try {
      req = net.request(f.url + 'latest.yml');
      let buf = '';
      req.on('response', function (res) {
        if (res.statusCode !== 200) { if (process.env.CM_SMOKE) console.log('[CM_SMOKE] probe ' + f.name + ' http ' + res.statusCode); res.resume(); finish(null); return; }
        res.on('data', function (c) { buf += c; });
        res.on('end', function () { if (process.env.CM_SMOKE) console.log('[CM_SMOKE] probe ' + f.name + ' end len=' + buf.length + ' head=' + JSON.stringify(buf.slice(0, 24))); finish(/^version:\s*\d/m.test(buf) ? f : null); });
      });
      req.on('error', function (e) { if (process.env.CM_SMOKE) console.log('[CM_SMOKE] probe ' + f.name + ' error: ' + e.message); finish(null); });
      req.end();
    } catch (e) { if (process.env.CM_SMOKE) console.log('[CM_SMOKE] probe ' + f.name + ' sync-throw: ' + e.message); finish(null); }
  });
}
/* 选源：按声明顺序取第一个「latest.yml 合法」的源。
   exclude 用于下载失败后的换源重试——跳过刚刚失败那条，别让用户在同一条死路上重试。 */
async function pickFeed(exclude) {
  const skip = exclude || [];
  const cands = FEEDS.filter(function (f) { return skip.indexOf(f.url) < 0; });
  const probed = await Promise.all(cands.map(probeFeed));
  for (const f of cands) { if (probed.indexOf(f) >= 0) return f; }
  return null; // 全部超时/不可达
}

let win = null;

/* 冒烟模式：隔离 userData（临时目录）——既保证向导断言确定性，也绝不碰真实数据 */
if (process.env.CM_SMOKE) {
  const os = require('os');
  app.setPath('userData', path.join(os.tmpdir(), 'cm_smoke_' + Date.now()));
}

/* ---------- Microsoft Store 版检测（v1.4.2）----------
   MSIX 容器内运行的 exe 位于 WindowsApps 目录。商店版：更新由商店接管（禁用 electron-updater，
   容器内 NSIS 更新链也不可用）；本地调试可用 CM_FORCE_STORE=1 强制走商店分支。 */
const isStoreBuild = (app.isPackaged && /WindowsApps/i.test(process.execPath)) || process.env.CM_FORCE_STORE === '1';
global.__cmStoreBuild = isStoreBuild;

/* ---------- 应用内更新（electron-updater，GitHub Releases 作源） ----------
   开发模式（electron .）无 app-update.yml，自动跳过；仅打包运行时生效。
   策略：启动静默检查 → 发现新版自动后台下载 → 下载完提示（重启即装 / 退出时自动装）。
   Microsoft Store 版：整段跳过（见 isStoreBuild），检查更新 IPC 由商店口径 stub 应答。 */
let autoUpdater = null;
let lastFeedUrl = '';   // 当前生效的源；下载失败后换源重试要靠它跳过死路
function fmtSpeed(bps) {
  const n = Number(bps) || 0;
  if (n <= 0) return '';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB/s';
  return Math.max(1, Math.round(n / 1024)) + ' KB/s';
}
function setupUpdater() {
  if (isStoreBuild) return null; // 商店版：更新由商店自动管理
  if (!app.isPackaged && !process.env.CM_UPDTEST) return null; // dev 跳过；CM_UPDTEST=1 强制启用（择源端到端验证用）
  try {
    const { autoUpdater: au } = require('electron-updater');
    au.autoDownload = false;              // 发现新版先问用户（左下角弹窗），选「立即更新」才下载
    au.autoInstallOnAppQuit = true;      // 下载完成后用户正常退出应用时自动安装
    if (process.env.CM_UPDTEST) au.forceDevUpdateConfig = true; // dev 端到端验证：绕过 isPackaged 门
    au.logger = null;                     // 不往 console 刷 error（冒烟计零原则）
    autoUpdater = au;

    const send = (channel, payload) => {
      try { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); } catch (e) {}
    };
    au.on('checking-for-update', () => send('cm-upd-event', { state: 'checking' }));
    au.on('update-available', (info) => {
      // 体积从更新元数据取，别再硬编码（v1.7.16：此前写死「约 78MB」，包长大后会骗用户）
      let mb = 0;
      try {
        const files = (info && info.files) || [];
        if (files.length && files[0].size) mb = Math.round(files[0].size / 1048576);
      } catch (e) {}
      send('cm-upd-event', { state: 'available', version: info.version, mb: mb });
    });
    au.on('update-not-available', () => send('cm-upd-event', { state: 'none' }));
    au.on('download-progress', (p) => send('cm-upd-event', {
      state: 'downloading',
      percent: Math.round(p.percent || 0),
      mb: ((p.transferred || 0) / 1048576).toFixed(1) + '/' + ((p.total || 0) / 1048576).toFixed(1),
      speed: fmtSpeed(p.bytesPerSecond)
    }));
    au.on('update-downloaded', (info) => send('cm-upd-event', { state: 'ready', version: info.version }));
    au.on('error', (err) => send('cm-upd-event', {
      state: 'error',
      message: String(err && err.message || err).slice(0, 140),
      canRetry: !!lastFeedUrl   // 有源可用才给「换条线路重试」，否则按钮点了也没意义
    }));

    async function cmCheck() {
      try {
        const feed = await pickFeed();
        if (!feed) return { ok: false, message: '镜像与官方源均不可达（网络受限，稍后再试）' };
        au.setFeedURL({ provider: 'generic', url: feed.url });
        lastFeedUrl = feed.url;
        console.log('[updater] feed = ' + feed.name);
        const r = await au.checkForUpdates();
        const ver = r && r.updateInfo ? r.updateInfo.version : null;
        return { ok: true, version: ver, feed: feed.name };
      }
      catch (e) { return { ok: false, message: String(e && e.message || e).slice(0, 140) }; }
    }
    ipcMain.handle('cm-upd-check', function () { return cmCheck(); });
    global.__cmUpdCheck = cmCheck;
    ipcMain.handle('cm-upd-download', async () => {
      try { await au.downloadUpdate(); return { ok: true }; }
      catch (e) { return { ok: false, message: String(e && e.message || e).slice(0, 140) }; }
    });
    /* 下载失败了换一条源再来（用户点「换条线路重试」触发）。
       为什么要它：下载中途失败时 electron-updater 仍绑在原来那条源上，用户点重试只会
       在同一条死路上再撞一次。跳过刚失败的源重新选，才叫真的「重试」。 */
    ipcMain.handle('cm-upd-retry', async () => {
      try {
        const feed = await pickFeed(lastFeedUrl ? [lastFeedUrl] : []);   // 跳过刚失败的那条
        if (!feed) return { ok: false, message: '其他线路也连不上，请稍后或在浏览器里手动下载' };
        au.setFeedURL({ provider: 'generic', url: feed.url });
        lastFeedUrl = feed.url;
        console.log('[updater] retry feed = ' + feed.name);
        await au.checkForUpdates();
        await au.downloadUpdate();
        return { ok: true, feed: feed.name };
      } catch (e) {
        return { ok: false, message: String(e && e.message || e).slice(0, 140) };
      }
    });
    // ① 静默安装（isSilent=true：沿用原安装目录自动覆盖，不弹 NSIS 向导页）
    // ② isForceRunAfter=true：装完自动重启，用户点一次「立即重启」后全程无需再操作
    ipcMain.handle('cm-upd-install', () => { try { au.quitAndInstall(true, true); } catch (e) {} });
    return au;
  } catch (e) {
    console.log('[updater] init skipped: ' + e.message);
    return null;
  }
}

/* ---------- 反馈邮件（v1.0.11）：设置页反馈卡 → 唤起系统邮件客户端 ----------
   收件人/主题在主进程拼死，页面侧传不进任意 URL（受控桥原则）。 */
const FEEDBACK_MAIL = 'chee777e@qq.com';
ipcMain.handle('cm-feedback-mail', function () {
  const subject = encodeURIComponent('班主任工作台 · 桌面版反馈（v' + app.getVersion() + '）');
  const body = encodeURIComponent('作者您好：\n\n\n\n—— 来自班主任工作台桌面版 v' + app.getVersion() + ' / ' + process.platform);
  return shell.openExternal('mailto:' + FEEDBACK_MAIL + '?subject=' + subject + '&body=' + body)
    .then(function () { return { ok: true }; })
    .catch(function (e) { return { ok: false, message: String(e && e.message || e).slice(0, 140) }; });
});

/* ---------- 标题栏配色（v1.7.21） ----------
   系统标题栏隐藏后，右上角按钮区的底色由 titleBarOverlay 决定，它不会自己跟随 CSS 变量，
   所以页面侧把「当前主题算出来的 --bg / --text-secondary」推进来。只收 #RRGGBB，
   别的一律拒绝——这条 IPC 不接受任意字符串，避免被页面塞进奇怪的值。 */
ipcMain.handle('cm-titlebar-set', function (e, msg) {
  if (!win || win.isDestroyed()) return { ok: false, why: 'no-window' };
  const hex6 = function (v) {
    const s = String(v || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
    return null;
  };
  const color = hex6(msg && msg.color);
  const symbol = hex6(msg && msg.symbol);
  if (!color || !symbol) return { ok: false, why: 'bad-color' };
  try {
    win.setTitleBarOverlay({ color: color, symbolColor: symbol, height: 64 });
    return { ok: true };
  } catch (err) {
    return { ok: false, why: String(err && err.message || err).slice(0, 140) };
  }
});

/* ---------- Pro 授权（v1.1.0）：离线 Ed25519 验签 + 设备绑定 + 双存储 ----------
   验签/激活/取码实现全部在 src/pro.core.cjs（探针共用同一实现，测的是真代码）。
   CM_PRO_PUB 上线前用 KeyGen 生成的真公钥替换；测试可用 CM_PRO_PUB_DEV 覆盖（仅非打包环境生效）。 */
const proCore = require('./src/pro.core.cjs');
const CM_PRO_PUB = '3714294d85fa0648489eb1ada65b9c0669c088487f11584a33cb0a7d0b228aa8';   // KeyGen 现行密钥对（2026-10-10 换钥：旧钥 4e4f3a71 的私钥在 KeyGen 页被覆盖丢失，与云函数 PRO_PRIV=3938d60b 配对的本钥为准）
const CM_PRO_CLAIM_API = 'https://1466839507-gqk4mefrq0.ap-shanghai.tencentscf.com/?req=';   // 腾讯云函数 cm-pro-shipper（2026-10-09 上线，NOT_FOUND=正常）
let proPubCache = '';
function proPub() {
  if (!proPubCache) proPubCache = (!app.isPackaged && process.env.CM_PRO_PUB_DEV) ? process.env.CM_PRO_PUB_DEV : CM_PRO_PUB;
  return proPubCache;
}
proCore.register({ ipcMain, app, fs, path, net, pub: proPub, claimApi: CM_PRO_CLAIM_API });

/* 开发者密钥门槛（v1.2.5）：明文只存作者桌面备份，代码里只留 SHA-256；关闭开发者模式不走此校验 */
const CM_DEV_KEY_HASH = '5a751dcd6ba32957381c49c3d81052ba9a82285c017d9bb1d11fcb874f8f1dd7';
ipcMain.handle('cm-dev-checkkey', function (e, k) {
  try { return crypto.createHash('sha256').update(String(k || '').trim(), 'utf8').digest('hex') === CM_DEV_KEY_HASH; }
  catch (e2) { return false; }
});
/* Pro handlers（含 M3 学期报告 PDF 导出）全部在 pro.core.cjs —— main 与探针同源测真代码。 */

/* ---------- v1.7.9 启动画面（splash）----------
   为什么用独立窗口而不是主窗口内遮罩：主窗口加载的是 850KB+ 的 dist/index.html，
   解析 + 首屏渲染本身就要时间，窗口内遮罩跟着一起慢，等于没有。
   独立窗口是纯主进程改动 + 一个新文件，完全不碰主应用 ——
   「线上零改动」的构建期保证仍然成立。

   三条硬规矩（改这里之前先读）：
   1. 事件驱动，不是定时器驱动：ready-to-show 一到就收，快机 300ms 就结束，
      不能傻等动画播完 1.1s。
   2. 4s 强制兜底：加载卡死时不能让人盯着 logo 一辈子。
   3. 热启动压缩：见 splash.html 的 html.fast（天天开的软件，开场不该每次都 1.1s）。 */
var splashWin = null;
function splashSeenPath() { return path.join(app.getPath('userData'), 'splash-seen'); }
function splashFast() { try { return fs.existsSync(splashSeenPath()); } catch (e) { return false; } }
function markSplashSeen() { try { fs.writeFileSync(splashSeenPath(), '1'); } catch (e) {} }

function createSplash() {
  try {
    splashWin = new BrowserWindow({
      width: 400,
      height: 240,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      /* 透明窗口首次合成时 alpha 还没就绪，会闪一块白底方块 —— 必须显式给全透明底色 */
      backgroundColor: '#00000000',
      title: '班主任工作台',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    splashWin.setMenu(null);
    splashWin.loadFile(path.join(__dirname, 'splash.html'), {
      query: { v: app.getVersion(), fast: splashFast() ? '1' : '0' }
    });
    splashWin.once('ready-to-show', function () {
      if (splashWin && !splashWin.isDestroyed()) splashWin.show();
    });
  } catch (e) {
    splashWin = null;
    console.log('[splash] 创建失败，跳过启动画面: ' + e.message);
  }
}

function closeSplash() {
  if (!splashWin || splashWin.isDestroyed()) { splashWin = null; return; }
  var s = splashWin;
  splashWin = null;
  try {
    s.webContents.executeJavaScript("document.documentElement.classList.add('closing')").catch(function () {});
  } catch (e) {}
  setTimeout(function () {
    if (!s.isDestroyed()) s.destroy();
    markSplashSeen();
  }, 260);
}

/* ---------- 自动备份（v1.7.26）----------
   备份固定落在「软件自身目录/data」；该目录不可写时（典型：Microsoft Store 的
   WindowsApps 只读容器）退到 userData/data。渲染进程只提交文本，目录解析、文件名、
   原子写与滚动清理全在主进程，页面侧拿不到任意路径的写权限。 */
function cmBkDir() {
  var roots = [];
  if (process.env.CM_BK_DIR) roots.push(process.env.CM_BK_DIR);   // 冒烟/探针隔离目录
  if (!process.env.CM_SMOKE && app.isPackaged) roots.push(path.dirname(process.execPath));
  roots.push(app.getPath('userData'));
  var lastErr = null;
  for (var i = 0; i < roots.length; i++) {
    var dir = path.join(roots[i], 'data');
    try {
      fs.mkdirSync(dir, { recursive: true });
      var probe = path.join(dir, '.cm-write-test');
      fs.writeFileSync(probe, '1'); fs.unlinkSync(probe);
      return { ok: true, dir: dir, fallback: i > 0 };
    } catch (e) { lastErr = e; }
  }
  return { ok: false, dir: path.join(app.getPath('userData'), 'data'), fallback: true,
           error: lastErr ? lastErr.message : '目录不可写' };
}
function cmBkStamp() {
  var d = new Date();
  function p(n, w) { return String(n).padStart(w || 2, '0'); }
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
         p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + p(d.getMilliseconds(), 3);
}
function cmBkList(dir, prefix) {
  try {
    return fs.readdirSync(dir).filter(function (n) {
      return n.indexOf(prefix) === 0 && /\.json$/i.test(n);
    }).sort();
  } catch (e) { return []; }
}
function cmBkInfo() {
  var r = cmBkDir();
  if (!r.ok) return Object.assign({ count: 0, latest: null }, r);
  var files = cmBkList(r.dir, '');
  var latest = null, latestMs = 0;
  files.forEach(function (n) {
    try {
      var ms = fs.statSync(path.join(r.dir, n)).mtimeMs;
      if (ms > latestMs) { latestMs = ms; latest = n; }
    } catch (e) {}
  });
  return Object.assign({ count: files.length, latest: latest, latestAt: latestMs || null }, r);
}
function cmBkWrite(payload) {
  var p = payload || {};
  var content = typeof p.content === 'string' ? p.content : String(p.content == null ? '' : p.content);
  if (!content || content.length > 25 * 1024 * 1024) return { ok: false, error: '备份数据为空或超过 25MB' };
  var keep = Math.max(1, Math.min(20, parseInt(p.keep, 10) || 10));
  var prefix = String(p.prefix || 'class').replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 40);
  var r = cmBkDir();
  if (!r.ok) return { ok: false, error: r.error };
  var name = prefix + cmBkStamp() + '-' + Math.random().toString(36).slice(2, 6) + '.json';
  var target = path.join(r.dir, name), tmp = target + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, content, 'utf8');       // 先写临时文件再改名：中途掉电不留半截 JSON
    fs.renameSync(tmp, target);
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (e2) {}
    return { ok: false, error: e.message };
  }
  /* 滚动清理按「所有备份文件」算，不按当前班级前缀 —— 班级改名后旧前缀的备份
     也必须纳入上限，否则每次改名都留下一组永远清不掉的旧文件（探针实测踩到）。 */
  /* 按修改时间排，不按文件名：班级改名后前缀不同，按名字排会把「新文件」当最旧删掉（探针实踩） */
  var olds = cmBkList(r.dir, '').filter(function (n) { return n.indexOf('-backup-') > 0; })
    .map(function (n) {
      var ms = 0;
      try { ms = fs.statSync(path.join(r.dir, n)).mtimeMs; } catch (e) {}
      return { name: n, ms: ms };
    }).sort(function (a, b) { return a.ms - b.ms; }).map(function (x) { return x.name; });
  var removed = 0;
  for (var i = 0; i < olds.length - keep; i++) {
    try { fs.unlinkSync(path.join(r.dir, olds[i])); removed++; } catch (e) {}
  }
  return { ok: true, name: name, dir: r.dir, fallback: r.fallback, removed: removed };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1024,
    minHeight: 660,
    title: '班主任工作台 · 桌面版',
    icon: path.join(__dirname, 'icon', 'icon.png'),
    backgroundColor: '#F6F2E9',
    show: false,
    /* v1.7.21 标题栏融合：隐藏系统那条白底标题栏，改由页面顶栏自己当标题栏。
       右上角的系统按钮（最小化/最大化/关闭）由 titleBarOverlay 绘制，它的底色在
       渲染进程按当前主题/皮肤算出来再回传（ipc 'cm-titlebar-set'），这里只给浅色兜底，
       免得启动瞬间闪一条深色。 */
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F6F2E9', symbolColor: '#5C574F', height: 64 },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  win.setMenu(null);
  win.removeMenu();

  // 本地应用不允许导航到外部地址；外链交给系统浏览器
  win.webContents.on('will-navigate', function (e, url) {
    if (!url.startsWith('file://')) { e.preventDefault(); }
  });
  win.webContents.setWindowOpenHandler(function (details) {
    if (/^https:/.test(details.url)) shell.openExternal(details.url);
    /* v1.7.5 放行本地页内弹窗：学生查询端「📱 实机预览」走 window.open(file://…?preview=1)，
       之前一刀切 deny 导致桌面端点预览没反应。本地 file:// 开独立窗口（无菜单），外域仍拒。 */
    if (/^file:/.test(details.url)) return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } };
    return { action: 'deny' };
  });

  createSplash();                              // v1.7.9 启动画面：盖住主窗口加载期
  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  win.once('ready-to-show', function () {
    win.show();
    closeSplash();                             // 主窗口一亮，splash 淡出 240ms 后销毁
  });
  /* 超时兜底：4s 后无论如何把 splash 收掉、把主窗口亮出来。
     加载失败卡住时，用户至少能看到一个可以操作的窗口，而不是一个永远的 logo。 */
  setTimeout(function () {
    if (!win || win.isDestroyed()) return;
    try { closeSplash(); } catch (e) {}
    if (!win.isVisible()) win.show();
  }, 4000);
}

app.whenReady().then(function () {
  // 代理策略（v1.0.8）：不再强制直连，默认会话跟随系统代理（镜像源直连可达为主源，
  //   系统代理存在时官方源也能通）。保留 v1.0.5 代理残留清理——死代理曾是
  //   net::ERR_CONNECTION_TIMED_OUT 的另一根因。
  try {
    const leftoverProxy = path.join(app.getPath('userData'), 'updater-proxy.json');
    if (fs.existsSync(leftoverProxy)) {
      fs.unlinkSync(leftoverProxy);
      console.log('[updater] 已清理 v1.0.5 代理残留 updater-proxy.json');
    }
  } catch (e) { console.log('[updater] leftover cleanup skipped: ' + e.message); }
  setupUpdater();

  /* v1.7.26：自动备份受控桥。只在主进程解析/写入 data 目录，页面无法传路径。 */
  ipcMain.handle('cm-backup-info', function () { return cmBkInfo(); });
  ipcMain.handle('cm-backup-write', function (e, payload) { return cmBkWrite(payload); });
  ipcMain.handle('cm-backup-open', function () {
    var r = cmBkDir();
    if (!r.ok) return r;
    try { shell.openPath(r.dir); } catch (e) { return { ok: false, error: e.message }; }
    return { ok: true, dir: r.dir };
  });

  /* v1.7.24：页面侧 blob 下载补一次「另存为」
     —— 档案导出（PNG / 批量 zip / Excel）走 URL.createObjectURL + a[download]，
        Electron 默认会静默落到系统「下载」文件夹、不弹任何窗。老师点完导出以为没反应，
        文件也不知道去哪找。这里只拦 blob: 起的下载，更新包等 http 下载完全不受影响。 */
  try {
    session.defaultSession.on('will-download', function (ev, item, wc) {
      try {
        if (String(item.getURL() || '').indexOf('blob:') !== 0) return;
        const name = item.getFilename() || '班主任工作台-导出';
        const ext = (name.split('.').pop() || 'dat').toLowerCase();
        const opts = {
          title: '保存导出文件',
          buttonLabel: '保存',
          defaultPath: path.join(app.getPath('downloads'), name),
          filters: [{ name: '导出文件', extensions: [ext] }],
        };
        const parent = wc ? BrowserWindow.fromWebContents(wc) : win;
        const target = parent ? dialog.showSaveDialogSync(parent, opts) : dialog.showSaveDialogSync(opts);
        if (!target) { item.cancel(); return; }   // 用户取消 = 不落盘，不留垃圾文件
        item.setSavePath(target);
      } catch (e) { console.log('[CM_DL] ' + e.message); }
    });
  } catch (e) { console.log('[CM_DL] 绑定 will-download 失败: ' + e.message); }

  if (isStoreBuild) {
    /* 商店版 stub：关于卡「检查更新」得到商店口径应答（不再命中 electron-updater 的 IPC） */
    ipcMain.handle('cm-upd-check', function () { return { ok: false, message: 'Microsoft Store 版：更新由商店自动管理，无需手动检查' }; });
    ipcMain.handle('cm-upd-download', function () { return { ok: false, message: 'Microsoft Store 版：更新由商店自动管理' }; });
    ipcMain.handle('cm-upd-install', function () {});
  }
  createWindow();

  // CM_UPDTEST=1：择源 + setFeedURL + checkForUpdates 端到端验证（dev，独立于冒烟）
  if (process.env.CM_UPDTEST) {
    setTimeout(function () {
      global.__cmUpdCheck().then(function (r) {
        console.log('[CM_UPDTEST] result=' + JSON.stringify(r));
        app.exit(0);
      }).catch(function (e) { console.log('[CM_UPDTEST] err=' + e.message); app.exit(1); });
    }, 1500);
    return;
  }

  // 冒烟模式：CM_SMOKE=1 时启动后自检并退出（本机验证用）
  // 探针含交互验证：模拟点击「开始配置」必须能翻到第 2 步（v1.0.1 起，防"按钮死"回归）；
  // console-error 级消息视为失败（捕获向导/应用启动异常）。
  if (process.env.CM_SMOKE) {
    const consoleErrors = [];
    win.webContents.on('console-message', function (e, level, message) {
      if (level >= 3) consoleErrors.push(String(message).slice(0, 200));
    });
    setTimeout(function () {
      const ok = win && !win.isDestroyed();
      console.log('[CM_SMOKE] window=' + (ok ? 'ok' : 'missing'));
      console.log('[CM_SMOKE] userData=' + app.getPath('userData'));
      console.log('[CM_SMOKE] version=' + app.getVersion());
      session.defaultSession.resolveProxy('https://api.github.com/').then(function (via) {
        console.log('[CM_SMOKE] updaterRoute=' + via.trim());
      });
      const feedP = pickFeed();
      if (ok) {
        win.webContents.executeJavaScript(
          '(async function(){' +
          '  const r = {};' +
          '  r.ready = document.readyState;' +
          '  r.title = document.title;' +
          '  r.desktopFlag = !!window.__CM_DESKTOP;' +
          '  r.loginOverlay = !!document.getElementById("loginOverlay");' +
          '  r.appShell = !!document.querySelector(".app");' +
          '  r.versionTag = (document.querySelector(".login-version")||{}).textContent;' +
          '  const wiz = document.querySelector(".cmDesk-wizard");' +
          '  r.wizardShown = !!wiz;' +
          '  const next = document.getElementById("cmWizNext");' +
          '  r.nextBtn = !!next;' +
          '  if (next) {' +
          '    next.click();' +
          '    await new Promise(function(res){ setTimeout(res, 400); });' +
          '    const step = document.querySelector(".cmDesk-wstep");' +
          '    r.stepAfterClick = step ? step.textContent : null;' +
          '    r.stepAdvanced = !!(step && step.textContent.indexOf("第 2 步") >= 0);' +
          '  }' +
          /* v1.7.9 按压反馈三连断言（事件委托是否真的命中真实 DOM）：
             ① 侧栏项按下要加 .cm-press；② 抬手要撤；③ 向导内按钮必须被豁免（不能缩）。 */
          '  var _nav = document.querySelector(".nav-item");' +
          '  if (_nav) {' +
          '    _nav.dispatchEvent(new PointerEvent("pointerdown", {bubbles:true,clientX:10,clientY:10,pointerType:"mouse",button:0}));' +
          '    r.pressAdded = _nav.classList.contains("cm-press");' +
          '    document.dispatchEvent(new PointerEvent("pointerup", {bubbles:true,pointerType:"mouse"}));' +
          '    r.pressCleared = !_nav.classList.contains("cm-press");' +
          '  }' +
          '  var _wb = document.getElementById("cmWizNext");' +
          '  if (_wb) {' +
          '    _wb.dispatchEvent(new PointerEvent("pointerdown", {bubbles:true,clientX:10,clientY:10,pointerType:"mouse",button:0}));' +
          '    r.wizardSkipped = !_wb.classList.contains("cm-press");' +
          '  }' +
          '  return JSON.stringify(r);' +
          '})()'
        ).then(function (s) {
          console.log('[CM_SMOKE] page=' + s);
          const r = JSON.parse(s);
          const wantTag = 'v' + app.getVersion() + ' 桌面版';
          const baseOk = r.ready === 'complete' && r.desktopFlag === true && r.loginOverlay && r.appShell && r.versionTag === wantTag;
          const wizardOk = r.wizardShown === true && r.nextBtn === true && r.stepAdvanced === true;
          /* v1.7.9：按压反馈必须「加得上、撤得掉、该豁免的没被加」三件齐 */
          const pressOk = r.pressAdded === true && r.pressCleared === true && r.wizardSkipped === true;
          const pass = baseOk && wizardOk && pressOk && consoleErrors.length === 0;
          console.log('[CM_SMOKE] pressFeedback=' + pressOk +
            ' (added=' + r.pressAdded + ' cleared=' + r.pressCleared + ' wizardSkipped=' + r.wizardSkipped + ')');
          console.log('[CM_SMOKE] wizardInteractive=' + wizardOk);
          console.log('[CM_SMOKE] consoleErrors=' + JSON.stringify(consoleErrors));
          console.log('[CM_SMOKE] verdict=' + (pass ? 'PASS' : 'FAIL'));
          // 截图存档（按钮排版人工复核用）；先等择源定论再退出
          feedP.then(function (f) {
            console.log('[CM_SMOKE] feed=' + (f ? f.name : 'none-reachable'));
            return win.webContents.capturePage();
          }).then(function (img) {
            const out = process.env.CM_SMOKE_SHOT || path.join(__dirname, 'out', '_smoke.png');
            try { require('fs').mkdirSync(path.dirname(out), { recursive: true }); } catch (e) {}
            require('fs').writeFileSync(out, img.toPNG());
            console.log('[CM_SMOKE] shot=' + out);
            app.exit(pass ? 0 : 1);
          }).catch(function () { app.exit(pass ? 0 : 1); });
        }).catch(function (e) {
          console.log('[CM_SMOKE] page-probe-error=' + e.message);
          app.exit(1);
        });
      } else {
        app.exit(1);
      }
    }, 5000);
  }
});

app.on('window-all-closed', function () { app.quit(); });
app.on('web-contents-created', function (e, contents) {
  // 双保险：禁 ServiceWorker 注册（构建期已桩掉页面侧注册）
  contents.session.setPermissionRequestHandler(function (wc, permission, cb) {
    cb(permission === 'clipboard-read');
  });
});
