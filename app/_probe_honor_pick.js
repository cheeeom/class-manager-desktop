/* 一次性视觉探针：荣誉墙「个人获奖」点选多选
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe _probe_honor_pick.js
   作用：真浏览器加载网页版 index.html（源文件，非 dist），注入假学生 → 打开荣誉弹窗 →
        走一遍「点开→筛选→点选→再点取消→手动添加→保存」→ 逐帧截图 + 回读数据。
   绝不写真实数据（userData 指向系统临时目录）。用完可删。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const WEB = 'C:/Users/84669/.zcode/workspace/default/class-manager/index.html';
const OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_honor_' + Date.now()));
app.commandLine.appendSwitch('in-process-gpu');

app.whenReady().then(function () {
  const win = new BrowserWindow({
    width: 1280, height: 860, show: false,
    webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const errs = [];
  win.webContents.on('console-message', function (e, level, message) {
    if (level >= 3) errs.push(String(message).slice(0, 200));
  });
  win.webContents.on('render-process-gone', function (e, d) { console.log('[PROBE][GONE] ' + JSON.stringify(d)); });

  win.loadFile(WEB);

  win.webContents.once('did-finish-load', async function () {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const shot = async name => {
      const img = await win.webContents.capturePage();
      const p = path.join(OUT, '_probe_' + name + '.png');
      fs.writeFileSync(p, img.toPNG());
      console.log('[PROBE] shot=' + p);
    };
    const js = code => win.webContents.executeJavaScript(code, true);

    try {
      win.show();
      await wait(500);

      // 1. 跳过引导与密码闸
      await js('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");1');
      win.webContents.reload();
      await new Promise(r => win.webContents.once('did-finish-load', r));
      await wait(900);
      // 锁屏在 HTML 里默认可见，解锁判据依赖 sessionStorage；探针直接放行（只影响这个临时 profile）
      await js('(function(){ sessionStorage.setItem("cm_session_ok","1"); var o=document.getElementById("loginOverlay"); if(o) o.classList.add("hidden"); var a=document.querySelector(".app"); if(a) a.style.display=""; document.querySelectorAll(".particle").forEach(function(p){p.style.display="none";}); return 1; })()');
      await wait(300);

      const gate = await js('JSON.stringify({nopwd:localStorage.getItem("cm_nopwd"),login:!!document.querySelector(".login-screen,#loginScreen"),hasState:typeof state!=="undefined",stu:(typeof state!=="undefined"&&state.students)?state.students.length:-1})');
      console.log('[PROBE] gate=' + gate);

      // 2. 注入假学生（只进内存 + saveData，探测完随 userData 一起销毁）
      const seed = await js(`(function(){
        var names=[['张三',1],['李四',2],['王五',3],['张伟',4],['张敏',5],['赵六',6],['钱七',7],['孙八',8]];
        state.students = names.map(function(x,i){ return {id:i+1,name:x[0],sid:x[1],credit:10}; });
        state.nextId = 100;
        saveData();
        return state.students.length;
      })()`);
      console.log('[PROBE] seeded-students=' + seed);

      // 3. 打开荣誉弹窗（个人）
      await js('(function(){ try{ openHonorAdd(); }catch(e){ return "openHonorAdd err: "+e.message; } var s=document.getElementById("honorScope"); if(s){ s.value="个人"; } toggleHonorPersons(); return 1; })()');
      await wait(400);
      const openState = await js('JSON.stringify({modal:!!document.querySelector("#honorModal.show,#honorModal.show-modal")||(document.getElementById("honorModal")||{}).className,wrap:(document.getElementById("honorPersonsWrap")||{}).style&&document.getElementById("honorPersonsWrap").style.display,inp:!!document.getElementById("honorPersonInput"),chips:(document.getElementById("honorPersonChips")||{}).innerHTML})');
      console.log('[PROBE] open=' + openState);
      await shot('honor_1_empty');

      // 4. 点输入框 → 应列出全班
      await js('(function(){ var i=document.getElementById("honorPersonInput"); i.focus(); return 1; })()');
      await wait(350);
      const listAll = await js('(function(){ var dd=document.getElementById("honorPersonDropdown"); return JSON.stringify({show:dd.style.display!=="none",rows:dd.querySelectorAll("[data-sid]").length,first:(dd.querySelector("[data-sid]")||{}).textContent}); })()');
      console.log('[PROBE] focus-list=' + listAll);
      await shot('honor_2_list');

      // 5. 输入「张」筛选
      await js('(function(){ var i=document.getElementById("honorPersonInput"); i.value="张"; i.dispatchEvent(new Event("input",{bubbles:true})); return 1; })()');
      await wait(300);
      const filtered = await js('(function(){ var dd=document.getElementById("honorPersonDropdown"); return JSON.stringify({rows:dd.querySelectorAll("[data-sid]").length,text:dd.textContent.replace(/\\s+/g," ").slice(0,80)}); })()');
      console.log('[PROBE] filter=' + filtered);
      await shot('honor_3_filter');

      // 6. 点第一行（走真实 mousedown，组件就绑的这个事件）
      await js('(function(){ var dd=document.getElementById("honorPersonDropdown"); var r=dd.querySelector("[data-sid]"); r.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true})); return r.dataset.name; })()');
      await wait(300);
      const picked = await js('JSON.stringify({names:(typeof _honorPersonNames!=="undefined")?_honorPersonNames:null,chips:document.getElementById("honorPersonChips").innerHTML.replace(/\\s+/g," ").slice(0,160),ddShow:document.getElementById("honorPersonDropdown").style.display,inpVal:document.getElementById("honorPersonInput").value})');
      console.log('[PROBE] picked=' + picked);
      await shot('honor_4_picked');

      // 7. 再点一次同一人 → 应取消（toggle）
      await js('(function(){ var i=document.getElementById("honorPersonInput"); i.value="张"; i.dispatchEvent(new Event("input",{bubbles:true})); var dd=document.getElementById("honorPersonDropdown"); var r=dd.querySelector("[data-sid]"); r.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true})); return 1; })()');
      await wait(250);
      console.log('[PROBE] toggle-off=' + await js('JSON.stringify(_honorPersonNames)'));

      // 8. 再点回选中 + 多选两人
      await js('(function(){ var i=document.getElementById("honorPersonInput"); i.value="张"; i.dispatchEvent(new Event("input",{bubbles:true})); var dd=document.getElementById("honorPersonDropdown"); var rs=dd.querySelectorAll("[data-sid]"); rs[0].dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true})); rs[1].dispatchEvent(new MouseEvent("mousedown",{bubbles:true,cancelable:true})); return 1; })()');
      await wait(250);
      // 再加一个搜不到的外班同学
      await js('(function(){ var i=document.getElementById("honorPersonInput"); i.value="外班·陈同学"; i.dispatchEvent(new Event("input",{bubbles:true})); return 1; })()');
      await wait(300);
      const emptyState = await js('JSON.stringify({text:document.getElementById("honorPersonDropdown").textContent.replace(/\\s+/g," ").slice(0,90),hasAdd:!!document.querySelector("#honorPersonDropdown [onclick*=addHonorPersonManual]")})');
      console.log('[PROBE] no-match=' + emptyState);
      await shot('honor_5_nomatch');

      await js('(function(){ addHonorPersonManual(); return 1; })()');
      await wait(300);
      console.log('[PROBE] after-manual=' + await js('JSON.stringify(_honorPersonNames)'));
      await shot('honor_6_three');

      // 9. 填标题并保存
      await js('(function(){ document.getElementById("honorTitle").value="数学竞赛一等奖"; document.getElementById("honorLevel").value="市级"; saveHonor(); return 1; })()');
      await wait(500);
      const saved = await js('JSON.stringify({honors:state.honors.map(function(h){return {id:h.id,title:h.title,scope:h.scope,persons:h.persons};}),modalShown:document.getElementById("honorModal").className})');
      console.log('[PROBE] saved=' + saved);
      await shot('honor_7_saved');

      // 10. 编辑回来，验证回填成标签
      await js('(function(){ var h=state.honors[state.honors.length-1]; openHonorEdit(h.id); return 1; })()');
      await wait(400);
      const reopened = await js('JSON.stringify({names:_honorPersonNames,chips:document.getElementById("honorPersonChips").innerHTML.replace(/\\s+/g," ").slice(0,200)})');
      console.log('[PROBE] reopened=' + reopened);
      await shot('honor_8_reopen');

      // 11. 空选保存应被拦
      await js('(function(){ resetHonorPersons([]); saveHonor(); return 1; })()');
      await wait(300);
      const blocked = await js('JSON.stringify({stillThere:state.honors.length,persons:state.honors[state.honors.length-1].persons})');
      console.log('[PROBE] empty-save-bound=' + blocked);

      console.log('[PROBE][console-err] ' + (errs.length ? errs.join(' | ') : 'none'));
      console.log('[PROBE] DONE');
    } catch (e) {
      console.log('[PROBE][ERROR] ' + (e && e.stack || e));
    } finally {
      setTimeout(() => { try { app.exit(0); } catch (e) {} }, 400);
    }
  });
});
