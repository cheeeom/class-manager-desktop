/* 一次性视觉探针：班委页「默认岗也能删 + 删了能恢复」（网页版）
   运行：env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu --in-process-gpu _probe_committee_del.js
   作用：真浏览器加载网页版 index.html（源文件，非 dist），注入假学生 → 进班委页 →
        走一遍「默认 8 岗都有删除按钮 → 删体育委员 → 卡片消失+恢复条出现 →
        点恢复条 → 面板 → 恢复 → 卡片回来 → 再删在任的班长（任命与标签要一起清）」，
        逐帧截图 + 回读数据。
   绝不写真实数据（userData 指向系统临时目录）。用完可删。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

const WEB = 'C:/Users/84669/.zcode/workspace/default/class-manager/index.html';
const OUT = path.join(__dirname, 'out');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });

app.setPath('userData', path.join(os.tmpdir(), 'cm_probe_commdel_' + Date.now()));
app.disableHardwareAcceleration();

app.whenReady().then(function () {
  const win = new BrowserWindow({
    width: 1280, height: 900, show: false,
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
      win.webContents.invalidate();
      await wait(600);
      const img = await win.webContents.capturePage();
      const p = path.join(OUT, '_probe_commdel_' + name + '.png');
      fs.writeFileSync(p, img.toPNG());
      console.log('[PROBE] shot=' + p);
    };
    const js = code => win.webContents.executeJavaScript(code, true);
    const rec = (ok, name, extra) => console.log((ok ? 'PASS' : 'FAIL') + ' | ' + name + (extra ? ' | ' + extra : ''));

    try {
      win.show();
      await wait(500);
      await js('localStorage.setItem("cm_onboarded","1");localStorage.setItem("cm_nopwd","1");1');
      win.webContents.reload();
      await new Promise(r => win.webContents.once('did-finish-load', r));
      await wait(900);
      await js('(function(){ sessionStorage.setItem("cm_session_ok","1"); var o=document.getElementById("loginOverlay"); if(o) o.classList.add("hidden"); var a=document.querySelector(".app"); if(a) a.style.display=""; document.querySelectorAll(".particle").forEach(function(p){p.style.display="none";}); return 1; })()');
      await wait(300);

      // confirm 一律放行（探针里不弹原生框）
      await js('window.confirm = function(){ return true; }; window.__cfm = []; window.confirm = function(m){ window.__cfm.push(m); return true; }; 1');

      const seed = await js(`(function(){
        state.students = [
          {id:1,name:'张三',sid:1,credit:10,tags:[]},
          {id:2,name:'李四',sid:2,credit:10,tags:[]},
          {id:3,name:'王五',sid:3,credit:10,tags:[]}
        ];
        state.nextId = 100;
        state.committee = {banzhang:1, fubanzhang:null, jilv:null, xuexi:null, tiyu:null, shenghuo:null, wenyi:null, xinli:null};
        state.committeePos = [];
        saveData();
        navigateTo('committee');
        return state.committee.banzhang;
      })()`);
      console.log('[PROBE] seeded banzhang=' + seed);
      await wait(700);

      const cards0 = await js(`(function(){
        var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
        var dels=[].slice.call(cs).map(function(c){
          var btns=[].slice.call(c.querySelectorAll('button'));
          return {title:(c.querySelector('.cc-title')||{}).textContent, del: btns.some(function(b){return b.textContent.indexOf('删除')>=0;})};
        });
        return JSON.stringify({n:cs.length, rows:dels, bar:!!document.querySelector('.cc-restore-bar')});
      })()`);
      console.log('[PROBE] cards0=' + cards0);
      const c0 = JSON.parse(cards0);
      rec(c0.n === 8, '默认 8 岗全部渲染', 'n=' + c0.n);
      rec(c0.rows.every(r => r.del), '每张默认卡都有删除按钮', c0.rows.filter(r => !r.del).map(r => r.title).join(',') || 'all');
      rec(!c0.bar, '没删过时不显示恢复条');
      await shot('1_before');

      // 删体育委员（默认岗）
      const del1 = await js(`(function(){
        var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
        for(var i=0;i<cs.length;i++){
          var t=(cs[i].querySelector('.cc-title')||{}).textContent||'';
          if(t.indexOf('体育委员')>=0){
            var btns=[].slice.call(cs[i].querySelectorAll('button'));
            var d=btns.filter(function(b){return b.textContent.indexOf('删除')>=0;})[0];
            d.click(); return 'clicked';
          }
        }
        return 'not-found';
      })()`);
      rec(del1 === 'clicked', '点体育委员的删除按钮', del1);
      await wait(600);

      const after1 = await js(`(function(){
        var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
        var bar=document.querySelector('.cc-restore-bar');
        return JSON.stringify({n:cs.length, bar: bar?bar.textContent.replace(/\\s+/g,' ').trim():null,
          hidden:(state.committeePos||[]).filter(function(c){return c.hidden;}).map(function(c){return c.key;}),
          constCount: committeeConfig.length});
      })()`);
      console.log('[PROBE] after1=' + after1);
      const a1 = JSON.parse(after1);
      rec(a1.n === 7, '体育委员卡片消失', 'n=' + a1.n);
      rec(!!a1.bar && a1.bar.indexOf('已删除 1 个岗位') >= 0, '出现恢复条', a1.bar);
      rec(a1.hidden.join(',') === 'tiyu', '墓碑写进了 state.committeePos', a1.hidden.join(','));
      rec(a1.constCount === 8, 'committeeConfig 常量仍是 8 条', 'n=' + a1.constCount);
      await js('(function(){ var b=document.querySelector(".cc-restore-bar"); if(b) b.scrollIntoView({block:"center"}); return 1; })()');
      await wait(500);
      await shot('2_after_delete');

      // 点恢复条 → 面板
      await js('(function(){ document.querySelector(".cc-restore-bar").click(); return 1; })()');
      await wait(500);
      const panel = await js(`(function(){
        var m=document.getElementById('cmRestorePanel');
        return JSON.stringify({open:!!m, rows:m?[].slice.call(m.querySelectorAll('.cc-restore-row')).map(function(r){return r.textContent.replace(/\\s+/g,' ').trim();}):[]});
      })()`);
      console.log('[PROBE] panel=' + panel);
      const pn = JSON.parse(panel);
      rec(pn.open && pn.rows.length === 1, '恢复面板列出被删岗位', JSON.stringify(pn.rows));
      await shot('3_restore_panel');

      // 点恢复
      await js(`(function(){
        var m=document.getElementById('cmRestorePanel');
        var b=[].slice.call(m.querySelectorAll('button')).filter(function(x){return x.textContent.indexOf('恢复')>=0;})[0];
        b.click(); return 1;
      })()`);
      await wait(700);
      const after2 = await js(`(function(){
        var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
        return JSON.stringify({n:cs.length, bar:!!document.querySelector('.cc-restore-bar'),
          titles:[].slice.call(cs).map(function(c){return (c.querySelector('.cc-title')||{}).textContent;}),
          hidden:(state.committeePos||[]).filter(function(c){return c.hidden;}).length});
      })()`);
      console.log('[PROBE] after2=' + after2);
      const a2 = JSON.parse(after2);
      rec(a2.n === 8, '恢复后回到 8 张卡', 'n=' + a2.n);
      rec(!a2.bar, '恢复条自动消失');
      rec(a2.hidden === 0, '墓碑已翻成 hidden:false');
      // 面板此时应已空 → 自动关闭
      const panelGone = await js('!!document.getElementById("cmRestorePanel")');
      rec(!panelGone, '恢复完面板自动收起');
      await shot('4_restored');

      // 删在任的班长：任命与标签要一起清
      const del2 = await js(`(function(){
        var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
        for(var i=0;i<cs.length;i++){
          var t=(cs[i].querySelector('.cc-title')||{}).textContent||'';
          if(t.indexOf('班长')>=0 && t.indexOf('副班长')<0){
            var btns=[].slice.call(cs[i].querySelectorAll('button'));
            var d=btns.filter(function(b){return b.textContent.indexOf('删除')>=0;})[0];
            d.click(); return 'clicked';
          }
        }
        return 'not-found';
      })()`);
      rec(del2 === 'clicked', '删除在任的班长', del2);
      await wait(700);
      const after3 = await js(`(function(){
        var s=state.students.filter(function(x){return x.id===1;})[0];
        return JSON.stringify({banzhang:state.committee.banzhang, tags:(s.tags||[]), cfm:(window.__cfm||[]).slice(-1)[0]||''});
      })()`);
      console.log('[PROBE] after3=' + after3);
      const a3 = JSON.parse(after3);
      rec(a3.banzhang === null, '在任记录已解除', String(a3.banzhang));
      rec((a3.tags || []).indexOf('班长') < 0, '学生身上的「班长」标签已摘', JSON.stringify(a3.tags));
      rec(String(a3.cfm).indexOf('班委协作') >= 0, 'confirm 里提醒了班委协作会受影响', String(a3.cfm).slice(0, 40));
      await shot('5_deleted_banzhang');

      // 刷新后墓碑是否还在（持久化）
      win.webContents.reload();
      await new Promise(r => win.webContents.once('did-finish-load', r));
      await wait(1200);
      await js('(function(){ sessionStorage.setItem("cm_session_ok","1"); var o=document.getElementById("loginOverlay"); if(o) o.classList.add("hidden"); var a=document.querySelector(".app"); if(a) a.style.display=""; window.confirm=function(){return false;}; navigateTo("committee"); return 1; })()');
      await wait(700);
      const afterReload = await js(`(function(){
        var cs=document.querySelectorAll('#committeeGrid .committee-card:not(.committee-add)');
        var bar=document.querySelector('.cc-restore-bar');
        return JSON.stringify({n:cs.length, bar:bar?bar.textContent.replace(/\\s+/g,' ').trim():null});
      })()`);
      console.log('[PROBE] reload=' + afterReload);
      const rl = JSON.parse(afterReload);
      rec(rl.n === 7 && !!rl.bar, '刷新后墓碑仍在（删掉的岗没偷偷回来）', rl.n + ' / ' + rl.bar);
      await shot('6_after_reload');

      console.log('[PROBE] errs=' + JSON.stringify(errs.slice(0, 5)));
    } catch (e) {
      rec(false, '探针异常', e.message.slice(0, 160));
    }
    win.destroy();
    app.quit();
  });
});
