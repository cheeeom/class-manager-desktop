/* v1.7.26 背面探针：真跑 Electron，验自动备份落盘/滚动清理 + 换机中心去同步词汇。
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe _probe_backup.js
   备份目录与 userData 都隔离到系统临时目录，绝不碰真实安装目录。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const BK = path.join(os.tmpdir(), 'cm_bk_probe_' + Date.now());
process.env.CM_BK_DIR = BK;                        // 备份目录隔离
app.setPath('userData', path.join(os.tmpdir(), 'cm_bk_probe_ud_' + Date.now()));
/* 直接加载真实主进程：IPC 桥、目录解析、清理逻辑全走产品代码，探针只驱动页面。
   GPU 启动支持由主进程的 in-process-gpu 统一处理，不再传 --disable-gpu。
   不能用 CM_SMOKE=1 —— 主进程那套 5 秒自动退出探针会抢在备份用例跑完前 app.exit。 */
require('./main.js');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async function () {
  await sleep(900);
  const win = BrowserWindow.getAllWindows().find(function (w) {
    return /dist[\\/]index\.html/.test(w.webContents.getURL());
  });
  if (!win) { console.log('[BK] FATAL 找不到主窗口'); app.quit(); return; }
  const errs = [];
  win.webContents.on('console-message', function (e, level, message) {
    if (level >= 3) errs.push(String(message).slice(0, 180));
  });
  async function run(label, js) {
    try {
      const out = await win.webContents.executeJavaScript(js);
      console.log('[BK] ' + label + ' = ' + String(out).slice(0, 500));
      return out;
    } catch (e) {
      console.log('[BK] ' + label + ' FAIL: ' + String(e && (e.message || e)).slice(0, 220));
      return null;
    }
  }
  function files() {
    try { return fs.readdirSync(path.join(BK, 'data')).filter(n => /\.json$/.test(n)).sort(); } catch (e) { return []; }
  }

  await sleep(1200);
  await run('prep', 'localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");location.reload();1');
  await sleep(1600);
  await run('enter', 'var b=document.getElementById("cmDeskEnter");b?b.click():0;1');
  await sleep(900);
  await run('nav', 'navigateTo("settings");1');
  await sleep(600);
  await run('inspect', `(function(){
    var hub=document.getElementById('syncHubCard');
    var h=hub?hub.querySelector('h3'):null;
    var sm=hub?hub.querySelector('.sd-summary'):null;
    return JSON.stringify({
      bridge:!!window.__CM_BACKUP,
      saveWrapped:!!(window.saveData&&window.saveData.__cmBkAuto),
      cfg:localStorage.getItem('classManagerBackupCfg'),
      block:!!document.querySelector('.bk-block'),
      blockText:(document.querySelector('.bk-block')||{}).textContent.replace(/\\s+/g,' ').slice(0,150),
      hubTitle:h?h.textContent.trim():null,
      hubSummary:sm?sm.textContent.trim():null,
      hubSyncWord:/同步|云端|Token|网页版/.test(hub?hub.textContent:''),
      summariesWithSync:Array.prototype.filter.call(document.querySelectorAll('.sd-summary'),function(e){return /同步|云端|网页版/.test(e.textContent);}).map(function(e){return e.textContent.trim();}).join(' | '),
      hubBodyId:(document.getElementById('syncHubCardCardBody')||{}).id||null,
      securityCard:!!document.getElementById('cmDeskSecurity'),
      securityBtns:['gxSecLoginEdit','gxSecAdminEdit','gxSecLoginOff','gxSecAdminOff'].filter(function(id){return !!document.getElementById(id);}).join(','),
      aboutCard:!!document.getElementById('settingsAbout'),
      keys:Object.keys(window._sdCards||{}).join(',')
    });
  })()`);

  const cardKey = await run('findKey', `(function(){
    var k=Object.keys(window._sdCards||{}).filter(function(x){return window._sdCards[x].sec.querySelector('.bk-block');});
    return k[0]||'';
  })()`);
  await run('openDataCard', "openSettingsDialog('" + cardKey + "');1");
  await sleep(400);
  await run('dialogUI', `(function(){
    var b=document.querySelector('.bk-block');
    return JSON.stringify({
      inDialog:!!document.querySelector('#sdContent .bk-block'),
      freq:(document.getElementById('bkFreqSel')||{}).value,
      keep:(document.getElementById('bkKeepSel')||{}).value,
      status:(document.getElementById('bkStatusText')||{}).textContent.replace(/\\s+/g,' ').slice(0,220),
      nowBtn:!!document.getElementById('bkNowBtn'),
      bindBtn:!!document.getElementById('bkBindBtn'),
      path:!!document.querySelector('.bk-status .cmBkPath')
    });
  })()`);

  await run('setKeep', 'setBackupKeep(3);1');
  for (let i = 0; i < 4; i++) {
    await run('backup#' + (i + 1), 'backupNow(true);1');
    await sleep(350);
  }
  console.log('[BK] files-after-manual = ' + files().length + ' :: ' + files().join(' | '));

  // saveData 钩子：改一次数据 → 10 秒节流后应自动多出一份
  const beforeAuto = files().length;
  await run('touchData', "state.className='探针班级';saveData();1");
  await sleep(11500);
  const afterAuto = files().length;
  console.log('[BK] files-after-autosave = ' + afterAuto + ' (before ' + beforeAuto + ')');

  await run('openHub', 'closeSettingsDialog();openSettingsDialog("syncHubCard");1');
  await sleep(350);
  await run('hubDialog', `(function(){
    return JSON.stringify({
      title:(document.getElementById('sdTitle')||{}).textContent.trim(),
      summary:(document.querySelector('#syncHubCard .sd-summary')||{}).textContent.trim(),
      text:(document.getElementById('sdContent')||{}).textContent.replace(/\\s+/g,' ').slice(0,260),
      syncWord:/同步|云端|Token|网页版/.test((document.getElementById('sdContent')||{}).textContent||''),
      dirShown:!!document.getElementById('cmMigBkDir')
    });
  })()`);

  console.log('[BK] RESULT ' + JSON.stringify({
    backupDir: BK,
    manualFiles: files().length,
    afterAutoFiles: files().join(' | '),
    autoAdded: afterAuto - beforeAuto,
    consoleErrors: errs.length,
    errors: errs.slice(0, 3)
  }));
  app.quit();
}).catch(function (e) { console.log('[BK] FATAL ' + (e && e.message)); app.quit(); });
