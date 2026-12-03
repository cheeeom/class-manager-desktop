/* 一次性探针：验证 v1.7.21 桌面补丁的两处修复（清空入口拆分后的桌面口径）
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu --in-process-gpu _probe_clear_split.js
   验证点：
     ① 「💣 清空并同步所有设备」按钮存在但被隐藏（桌面无云端）
     ② 危险区说明已换成桌面口径（不含"连云端一起清空"这类假描述）
     ③ window.clearDataAllDevices 被管理员闸包住（调用它弹的是加密弹窗，不是原生 prompt）
   绝不碰真实数据（userData 指向系统临时目录）。用完可删。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_clear_' + Date.now()));
app.disableHardwareAcceleration();

app.whenReady().then(function () {
  const win = new BrowserWindow({
    width: 1280, height: 900, show: false,
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  const errs = [];
  win.webContents.on('console-message', function (e, level, message) {
    if (level >= 3) errs.push(String(message).slice(0, 160));
  });

  win.loadFile(path.join(__dirname, 'dist', 'index.html'));

  win.webContents.once('did-finish-load', function () {
    setTimeout(function () {
      win.webContents.executeJavaScript(`(function(){
        var out = {};
        out.isDesktop = !!window.__CM_DESKTOP;
        var btn = document.querySelector('button[onclick*="clearDataAllDevices"]');
        out.btnExists = !!btn;
        out.btnDisplay = btn ? getComputedStyle(btn).display : null;
        var secs = Array.prototype.slice.call(document.querySelectorAll('.settings-section'));
        var danger = secs.filter(function(s){
          var h = s.querySelector('h3'); return h && h.textContent.indexOf('危险操作') >= 0;
        })[0];
        var txt = danger ? danger.textContent.replace(/\\s+/g, ' ') : '';
        out.hasDesktopWording = txt.indexOf('没有云端副本') >= 0;
        out.leaksCloudWording = /连云端一起清空|同步清空所有设备|会连云端/.test(txt);
        out.descSample = txt.slice(txt.indexOf('清空本机数据'), txt.indexOf('清空本机数据') + 120);
        out.gateMain = !!(window.clearData && window.clearData.__cmDeskGate);
        out.gateAll = !!(window.clearDataAllDevices && window.clearDataAllDevices.__cmDeskGate);
        return out;
      })()`).then(function (r) {
        console.log('[PROBE] ' + JSON.stringify(r, null, 2));
        // ③ 真调一次：应当是管理员闸弹窗（.cmDesk-mask），不是原生 confirm
        return win.webContents.executeJavaScript(`(function(){
          var before = document.querySelectorAll('.cmDesk-mask').length;
          try { window.clearDataAllDevices(); } catch(e) { return {err: String(e).slice(0,80)}; }
          var after = document.querySelectorAll('.cmDesk-mask').length;
          var box = document.querySelector('.cmDesk-modal');
          return { maskBefore: before, maskAfter: after,
                   title: box ? (box.querySelector('.cmDesk-title') || {}).textContent : null };
        })()`);
      }).then(function (r) {
        console.log('[PROBE][CALL] ' + JSON.stringify(r));
        console.log('[PROBE][ERRS] ' + JSON.stringify(errs.slice(0, 4)));
        app.quit();
      }).catch(function (e) {
        console.log('[PROBE][FAIL] ' + e.message);
        app.quit();
      });
    }, 1800);
  });
});
