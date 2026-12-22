/* 一次性视觉探针：今日请假名单弹窗的「请假类别」彩色标签（v3.10.3）
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe _probe_leave_badge.js
   作用：真浏览器加载网页版 index.html（源文件，非 dist），注入假学生 + 五种请假记录
        （病假/事假/公假/无 type 的老记录/已超时）→ 打开弹窗 → 浅色 / 暗色 / 窄屏各截一帧
        → 回读每个 badge 的文本、class、实际渲染色，确认三色确实不同且暗色有换。
   绝不写真实数据（userData 指向系统临时目录）。用完可删。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const WEB = 'C:/Users/84669/.zcode/workspace/default/class-manager/index.html';
const OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_lvbadge_' + Date.now()));
app.commandLine.appendSwitch('in-process-gpu');

app.whenReady().then(function () {
  const win = new BrowserWindow({
    width: 900, height: 980, show: false,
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
      const p = path.join(OUT, '_probe_lvbadge_' + name + '.png');
      fs.writeFileSync(p, img.toPNG());
      console.log('[PROBE] shot=' + p);
    };
    const js = code => win.webContents.executeJavaScript(code, true);

    try {
      win.show();
      await wait(500);

      await js('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");1');
      win.webContents.reload();
      await new Promise(r => win.webContents.once('did-finish-load', r));
      await wait(900);
      await js('(function(){ sessionStorage.setItem("cm_session_ok","1"); var o=document.getElementById("loginOverlay"); if(o) o.classList.add("hidden"); var a=document.querySelector(".app"); if(a) a.style.display=""; document.querySelectorAll(".particle").forEach(function(p){p.style.display="none";}); return 1; })()');
      await wait(300);

      console.log('[PROBE] gate=' + await js('JSON.stringify({hasState:typeof state!=="undefined",stu:state.students.length,lv:typeof LEAVE_TYPES!=="undefined"})'));

      // 注入：3 名学生 + 4 条记录（含一条无 type 的老数据、一条 endDate 昨天=已超时）
      const seeded = await js(`(function(){
        function d(off){ var t=new Date(); t.setDate(t.getDate()+off); return t.toISOString().slice(0,10); }
        state.students = [
          {id:1,name:'黄丽萍',sid:1,credit:10},
          {id:2,name:'张紫涵',sid:2,credit:10},
          {id:3,name:'万昕语',sid:3,credit:10},
          {id:4,name:'侯利萍',sid:4,credit:10},
          {id:5,name:'徐海迪',sid:5,credit:10}
        ];
        state.nextId = 100;
        state.leaves = [
          {id:1,studentId:1,type:'sick',    startDate:d(-2),startPeriod:'am',endDate:d(2), endPeriod:'pm',duration:5,reason:'发烧就医',status:'pending'},
          {id:2,studentId:2,type:'personal',startDate:d(-1),startPeriod:'am',endDate:d(1), endPeriod:'pm',duration:3,reason:'家里有事',status:'pending'},
          {id:3,studentId:3,type:'official',startDate:d(-1),startPeriod:'day',endDate:d(1),endPeriod:'day',duration:3,reason:'参加市级篮球赛',status:'pending'},
          {id:4,studentId:4,startDate:d(0),startPeriod:'pm',endDate:d(0),endPeriod:'pm',duration:1,reason:'',status:'pending'},
          {id:5,studentId:5,type:'sick',    startDate:d(-5),startPeriod:'am',endDate:d(-1),endPeriod:'pn',duration:5,reason:'术后休养',status:'pending'}
        ];
        state.nextLeaveId = 20;
        saveData();
        renderDashboard();
        return state.leaves.length;
      })()`);
      console.log('[PROBE] seeded=' + seeded);
      await wait(400);

      // 打开弹窗
      await js('(function(){ try{ showTodayLeaveList(); return 1; }catch(e){ return "err:"+e.message; } })()');
      await wait(400);

      const light = await js(`(function(){
        var m=document.getElementById('leaveListModal'); if(!m) return 'NO_MODAL';
        var rows=[].slice.call(m.querySelectorAll('.lv-badge')).map(function(b){
          var cs=getComputedStyle(b);
          return {t:b.textContent,c:b.className,fg:cs.color,bg:cs.backgroundColor,row:b.parentNode.textContent.replace(/\\s+/g,' ').trim()};
        });
        return JSON.stringify({n:rows.length,rows:rows});
      })()`);
      console.log('[PROBE] light=' + light);
      await shot('1_light');

      // 暗色
      await js('(function(){ document.documentElement.classList.add("dark"); return 1; })()');
      await wait(350);
      const dark = await js(`(function(){
        return JSON.stringify([].slice.call(document.querySelectorAll('#leaveListModal .lv-badge')).map(function(b){
          var cs=getComputedStyle(b); return {t:b.textContent,fg:cs.color,bg:cs.backgroundColor};
        }));
      })()`);
      console.log('[PROBE] dark=' + dark);
      await shot('2_dark');
      await js('(function(){ document.documentElement.classList.remove("dark"); return 1; })()');
      await wait(200);

      // 窄屏（手机 390 宽）
      win.setContentSize(390, 780);
      await wait(400);
      const narrow = await js(`(function(){
        var m=document.getElementById('leaveListModal'); var b=m.querySelector('.lv-badge');
        var card=m.firstElementChild;
        return JSON.stringify({cardW:card.getBoundingClientRect().width,badgeW:b.getBoundingClientRect().width,
          overflowX:card.scrollWidth>card.clientWidth+1,
          lastRowRight:Math.round(b.getBoundingClientRect().right-card.getBoundingClientRect().right)});
      })()`);
      console.log('[PROBE] narrow=' + narrow);
      await shot('3_narrow');

      // 无 type 的老数据是否落成「未分类」
      const noneTxt = await js(`(function(){ var bs=document.querySelectorAll('#leaveListModal .lv-badge.none'); return bs.length?bs[0].textContent:'(no none)'; })()`);
      console.log('[PROBE] none=' + noneTxt);

      console.log('[PROBE] errs=' + JSON.stringify(errs.slice(0, 5)));
    } catch (e) {
      console.log('[PROBE][FATAL] ' + e.message);
    }
    win.destroy();
    app.quit();
  });
});
