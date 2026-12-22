/* 窄屏（手机）视觉探针：评语助手工作台
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe _probe_cmt_mobile.js */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const WEB = process.env.PROBE_WEB || 'C:/Users/84669/.zcode/workspace/default/class-manager/index.html';
const OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_cmtm_' + Date.now()));
app.commandLine.appendSwitch('in-process-gpu');

app.whenReady().then(function () {
  const win = new BrowserWindow({
    width: 400, height: 860, show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: false }
  });
  const errs = [];
  win.webContents.on('console-message', function (e, level, m) { if (level >= 3) errs.push(String(m).slice(0, 200)); });
  win.loadFile(WEB);

  win.webContents.once('did-finish-load', async function () {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const js = c => win.webContents.executeJavaScript(c, true);
    const shot = async n => {
      const img = await win.webContents.capturePage();
      const p = path.join(OUT, '_probe_cmtm_' + n + '.png');
      fs.writeFileSync(p, img.toPNG());
      console.log('[PROBE] shot=' + p);
    };
    try {
      win.show();
      await wait(500);
      await js('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");1');
      win.webContents.reload();
      await new Promise(r => win.webContents.once('did-finish-load', r));
      await wait(900);
      await js('(function(){sessionStorage.setItem("cm_session_ok","1");var o=document.getElementById("loginOverlay");if(o)o.classList.add("hidden");var a=document.querySelector(".app");if(a)a.style.display="";return 1;})()');
      await wait(300);
      await js(`(function(){
        var names=[['张三','01'],['李四','02'],['王五','03'],['张伟','04'],['张敏','05'],['赵六','06']];
        state.students=names.map(function(x,i){return {id:i+1,name:x[0],sid:x[1],credit:10+(i*9),tags:[]};});
        state.nextId=100; state.comments={}; state.commentSnippets=null;
        state.comments[2]={text:'李四踏实认真，作业从不拖欠，希望下学期更主动一些',semester:'2026秋',updatedAt:Date.now()};
        saveData(); return 1;
      })()`);
      await js('navigateTo("comments")');
      await wait(700);
      await shot('1_idle');
      await js(`(function(){ var r=document.querySelectorAll('#cmtList .cmt-row'); if(r[1]) r[1].click(); })()`);
      await wait(500);
      await shot('2_picked');
      await js(`(function(){ var it=document.querySelector('.cmt-item'); if(it) it.click(); })()`);
      await wait(400);
      await shot('3_inserted');
      const m = await js('JSON.stringify({w:window.innerWidth,sideW:(document.querySelector(".cmt-side")||{}).offsetWidth||0,mainW:(document.querySelector(".cmt-main")||{}).offsetWidth||0,dot:(document.querySelector("#cmtList .cmt-row .cmt-dot")||{}).offsetWidth||0,overflow:document.documentElement.scrollWidth>window.innerWidth})');
      console.log('[PROBE] metrics=' + m);
      console.log('[PROBE] console-errors=' + (errs.length ? JSON.stringify(errs.slice(0, 4)) : 'none'));
    } catch (e) { console.log('[PROBE][FATAL] ' + (e && e.stack || e)); }
    finally { await wait(300); app.quit(); }
  });
});
