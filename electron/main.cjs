const { app, BrowserWindow, ipcMain, shell, dialog, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('../server/index.cjs');

let win, localServer, currentUrl='';
const configFile=()=>path.join(app.getPath('userData'),'settings.json');
const local=()=>!fs.existsSync(configFile()) ? '' : (()=>{try{return JSON.parse(fs.readFileSync(configFile(),'utf8')).server||'';}catch{return '';}})();
function safeRemote(value) {
  if(value==='local') return 'local';
  try {const u=new URL(value);if(u.username||u.password||u.search||u.hash) return null;
    if(u.protocol==='https:' || (u.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname))) return u.origin;
  } catch {} return null;
}
async function showServer(value) {
  if(value==='local') {
    if(!localServer) localServer=await startServer({port:4177,dataDir:path.join(app.getPath('userData'),'server-data')});
    currentUrl=`http://127.0.0.1:${localServer.port}`;
  } else currentUrl=value;
  await win.loadURL(currentUrl);
}
app.whenReady().then(async()=>{
  win=new BrowserWindow({ width:1320,height:850,minWidth:780,minHeight:560,backgroundColor:'#0b0a19',
    autoHideMenuBar:true,
    webPreferences: { preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true }
  });
  win.webContents.setWindowOpenHandler(({url})=>{ if(/^https:\/\//.test(url)) shell.openExternal(url);return {action:'deny'}; });
  win.webContents.on('will-navigate',(event,url)=>{ if(new URL(url).origin!==new URL(currentUrl).origin) event.preventDefault(); });
  const remote=safeRemote(local());
  try { await showServer(remote && remote!=='local' ? remote : 'local'); }
  catch(e) {dialog.showErrorBox('MarsikGram',`Не удалось открыть сервер: ${e.message}`); if(remote) await showServer('local');}
});
ipcMain.handle('server:mode',()=>({url:currentUrl,isLocal:currentUrl.startsWith('http://127.0.0.1:')}));
ipcMain.handle('server:connect',async(_ev,url)=>{
  const valid=safeRemote(typeof url==='string'?url.trim():'');
  if(!valid) return {ok:false,error:'Нужен HTTPS-адрес либо локальный http://localhost:порт'};
  try {
    await showServer(valid);
    fs.writeFileSync(configFile(),JSON.stringify({server:valid}));
    return {ok:true};
  } catch(e) { return {ok:false,error:e.message}; }
});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
app.on('before-quit',()=>{if(localServer){localServer.server.close();localServer=null;}});
