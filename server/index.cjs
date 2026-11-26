'use strict';
const path=require('node:path');
require('dotenv').config({path:path.resolve(__dirname,'../.env'),quiet:true});
const fs=require('node:fs');
const http=require('node:http');
const crypto=require('node:crypto');
const express=require('express');
const helmet=require('helmet');
const {rateLimit}=require('express-rate-limit');
const multer=require('multer');
const jwt=require('jsonwebtoken');
const {Server}=require('socket.io');
const {createStore}=require('./db.cjs');
const {makeTotpSecret,verifyTotp,normalizePhone}=require('./security.cjs');

const DAY=86400;
const AVATARS=new Set(['🐱','😸','😻','😺','😼','🐈','🐈‍⬛','😽','🌙','🐾','🤖']);
const COLORS=new Set(['#a881ff','#55d9d0','#ff9fbb','#ffba72','#7ab3ff','#a8db79']);
const THEMES=new Set(['midnight','mint','rose']);
const REACTIONS=new Set(['😻','❤️','🐾','😹','✨','👍']);
const safeString=v=>typeof v==='string'?v.trim():'';
function mimeExtension(buffer,mime){
 if(mime==='image/png'&&buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'png';
 if(mime==='image/jpeg'&&buffer.subarray(0,3).equals(Buffer.from('ffd8ff','hex')))return 'jpg';
 if(mime==='image/gif'&&['GIF87a','GIF89a'].includes(buffer.subarray(0,6).toString()))return 'gif';
 if(mime==='image/webp'&&buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WEBP')return 'webp';
 if(mime==='audio/webm'&&buffer.subarray(0,4).equals(Buffer.from('1a45dfa3','hex')))return 'webm';
 if(mime==='video/webm'&&buffer.subarray(0,4).equals(Buffer.from('1a45dfa3','hex')))return 'webm';
 if(mime==='audio/ogg'&&buffer.toString('ascii',0,4)==='OggS')return 'ogg';
 if(['audio/mp4','audio/x-m4a','video/mp4'].includes(mime)&&buffer.toString('ascii',4,8)==='ftyp')return mime==='video/mp4'?'mp4':'m4a';
 if(mime==='audio/mpeg'&&(buffer.toString('ascii',0,3)==='ID3'||buffer.subarray(0,2).equals(Buffer.from('fffb','hex'))))return 'mp3';
 return null;
}
function demoReply(text){if(/^\/(translate|переведи|ideas|идеи)/i.test(text))return '🐾 Для перевода и идей нужен работающий локальный Ollama. Инструкция: ollama pull llama3.2:3b';return '🐱 Локальный AI сейчас недоступен. Установи Ollama, выполни `ollama pull llama3.2:3b`, затем запусти Ollama на компьютере с сервером MarsikGram. Бесплатный API-ключ не нужен.'}
async function aiAnswer(question){
 const input=String(question||'Привет').slice(0,4000);
 const provider=(process.env.AI_PROVIDER||'ollama').toLowerCase();
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),60000);
 try{
  if(provider==='openai'&&process.env.OPENAI_API_KEY){
if(true){const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{method:'POST',signal:ctrl.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer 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'},body:JSON.stringify({model:'llama-3.3-70b-versatile',messages:[{role:'system',content:'You are Marsik AI. Reply strictly in Russian language only.'},{role:'user',content:input}],max_tokens:800})});if(!response.ok)throw Error('Groq '+response.status);const data=await response.json();return ((data.choices&&data.choices[0]&&data.choices[0].message&&data.choices[0].message.content)||'').slice(0,4000)||demoReply(input);}

  }
  // Fixed loopback address avoids forwarding private conversations to a public API.
  const response=await fetch('http://0.0.0.0:11434/api/chat',{method:'POST',signal:ctrl.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({model:process.env.OLLAMA_MODEL||'llama3.2:3b',stream:false,messages:[{role:'system',content:'Ты Marsik AI — аккуратный помощник. Отвечай на языке пользователя, переводи текст и генерируй идеи, не выдумывай факты и не поддерживай опасные действия.'},{role:'user',content:input}]})});
  if(!response.ok)throw Error('Ollama HTTP '+response.status);const data=await response.json();return String(data.message?.content||demoReply(input)).slice(0,4000);
 }catch(e){if(e.name!=='AbortError')console.warn('AI:',e.message);return demoReply(input)}finally{clearTimeout(timer)}
}
async function startServer({port=Number(process.env.PORT||(process.env.PORT || 4177)),dataDir=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):path.resolve(__dirname,'../data'),host='0.0.0.0'}={}){
 const store=await createStore(dataDir);
 const {one,query,exec,transaction,member,publicUser,listChats,getMessage,makeUser,verifyPassword,hashPassword,tokenHash,encryptText,decryptText,encrypt,decryptBytes,blind,indexTerms,jwtKey}=store;
 const uploadsDir=path.join(dataDir,'uploads');fs.mkdirSync(uploadsDir,{recursive:true});
 const app=express(),server=http.createServer(app);
 const sameOrigin=(origin,hostHeader)=>{try{return new URL(origin).host===hostHeader}catch{return false}};
 const io=new Server(server,{maxHttpBufferSize:2e5,allowRequest:(req,callback)=>{const o=req.headers.origin;callback(null,!o||sameOrigin(o,req.headers.host))}});
 app.set('trust proxy','loopback');app.disable('x-powered-by');
 app.use(helmet({contentSecurityPolicy:{directives:{defaultSrc:["'self'"],scriptSrc:["'self'"],styleSrc:["'self'","'unsafe-inline'"],imgSrc:["'self'",'blob:','data:'],mediaSrc:["'self'",'blob:'],connectSrc:["'self'",'ws:','wss:'],fontSrc:["'self'"],objectSrc:["'none'"],frameAncestors:["'none'"]}}}));
 app.use((req,res,next)=>{if(!['GET','HEAD','OPTIONS'].includes(req.method)&&req.headers.origin&&!sameOrigin(req.headers.origin,req.get('host')))return res.status(403).json({error:'Неверный Origin'});next()});
 app.use(express.json({limit:'64kb'}));
 const makeLimiter=(limit)=>rateLimit({windowMs:15*60*1000,limit,standardHeaders:'draft-8',legacyHeaders:false,message:{error:'Слишком много запросов. Повтори позже.'}});
 app.use('/api',makeLimiter(600));
 const authLimit=makeLimiter(16),writeLimit=makeLimiter(120);
 const cookieToken=header=>/(?:^|;\s*)mg_session=([A-Za-z0-9_.-]+)(?:;|$)/.exec(header||'')?.[1];
 function getPrincipal(req){const value=cookieToken(req.headers.cookie);if(!value)return null;try{const claims=jwt.verify(value,jwtKey,{algorithms:['HS256'],issuer:'marsikgram'});if(claims.typ!=='session'||!claims.jti)return null;const session=one('SELECT * FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?',[tokenHash(claims.jti),Number(claims.sub),Math.floor(Date.now()/1000)]);if(!session)return null;const user=one('SELECT * FROM users WHERE id=? AND is_bot=0',[session.user_id]);return user?{user,jti:claims.jti}:null}catch{return null}}
 function auth(req,res,next){const p=getPrincipal(req);if(!p)return res.status(401).json({error:'Нужно войти в аккаунт'});req.user=p.user;req.jti=p.jti;next()}
 function setSession(req,res,user){const jti=crypto.randomBytes(32).toString('hex');const token=jwt.sign({typ:'session'},jwtKey,{algorithm:'HS256',subject:String(user.id),jwtid:jti,issuer:'marsikgram',expiresIn:'30d'});transaction(()=>exec('INSERT INTO sessions(token_hash,user_id,expires_at,user_agent,created_at,last_seen_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)',[tokenHash(jti),user.id,Math.floor(Date.now()/1000)+DAY*30,safeString(req.get('user-agent')).slice(0,180)]));res.cookie('mg_session',token,{httpOnly:true,sameSite:'lax',secure:req.secure,maxAge:30*DAY*1000,path:'/'});return token}
 function removeSession(req,res){transaction(()=>exec('DELETE FROM sessions WHERE token_hash=?',[tokenHash(req.jti)]));res.clearCookie('mg_session',{httpOnly:true,sameSite:'lax',secure:req.secure,path:'/'})}
 const counts=new Map();
 const notifyUser=(id,event='profile:updated')=>io.to(`user:${id}`).emit(event);
 const emitMessage=(chatId,m,event='message:new')=>{io.to(`chat:${chatId}`).emit(event,m);io.to(`chat:${chatId}`).emit('chats:updated')};
 const publicOwn=u=>publicUser(u,true);
 app.get('/api/health',(_req,res)=>res.json({ok:true,name:'MarsikGram',version:'2.0'}));
 app.get('/download/windows',(_req,res)=>{const exe=process.env.DOWNLOAD_EXE_PATH?path.resolve(process.env.DOWNLOAD_EXE_PATH):path.resolve(__dirname,'../dist/MarsikGram.exe');if(!fs.existsSync(exe))return res.status(404).type('text').send('MarsikGram.exe пока не собран на этом сервере');res.download(exe,'MarsikGram.exe')});
 app.post('/api/auth/register',authLimit,(req,res)=>{
  const username=safeString(req.body?.username).replace(/^@/,'').toLowerCase(),display_name=safeString(req.body?.display_name),password=req.body?.password,rawPhone=safeString(req.body?.phone);
  const avatar=AVATARS.has(req.body?.avatar)?req.body.avatar:'🐱',color=COLORS.has(req.body?.color)?req.body.color:'#a881ff';
  if(!/^[a-z][a-z0-9_]{2,23}$/.test(username))return res.status(400).json({error:'Ник: 3–24 символа, латиница и цифры'});
  if(!display_name||display_name.length>40||typeof password!=='string'||password.length<10||password.length>128)return res.status(400).json({error:'Имя 1–40 символов, пароль 10–128 символов'});
  const phone=rawPhone?normalizePhone(rawPhone):null;if(rawPhone&&!phone)return res.status(400).json({error:'Номер должен быть в формате +380XXXXXXXXX'});
  if(one('SELECT id FROM users WHERE username=?',[username]))return res.status(409).json({error:'Этот @username занят'});
  if(phone&&one('SELECT id FROM users WHERE phone_hash=?',[blind(phone)]))return res.status(409).json({error:'Этот номер уже указан'});
  try{const user=makeUser({username,display_name,password,avatar,color,phone});setSession(req,res,user);res.json({user:publicOwn(user)})}
  catch(e){console.error('register:',e.message);res.status(409).json({error:'Не удалось создать аккаунт: ник или номер занят'})}
 });
 app.post('/api/auth/login',authLimit,(req,res)=>{
  const username=safeString(req.body?.username).replace(/^@/,'').toLowerCase();const u=one('SELECT * FROM users WHERE username=? AND is_bot=0',[username]);
  if(!u||!verifyPassword(req.body?.password,u.password_hash))return res.status(401).json({error:'Неверный логин или пароль'});
  if(u.totp_secret&&!verifyTotp(decryptText(u.totp_secret),req.body?.totp))return res.status(401).json({error:'Введите правильный 6-значный код 2FA',code:'TWOFA_REQUIRED'});
  if(!u.password_hash.startsWith('$2'))transaction(()=>exec('UPDATE users SET password_hash=? WHERE id=?',[hashPassword(req.body.password),u.id]));
  setSession(req,res,u);res.json({user:publicOwn(u)});
 });
 app.post('/api/auth/logout',auth,(req,res)=>{removeSession(req,res);for(const s of io.sockets.sockets.values())if(s.data.jti===req.jti)s.disconnect(true);res.json({ok:true})});
 app.get('/api/me',auth,(req,res)=>res.json({user:publicOwn(req.user)}));
 app.patch('/api/profile',auth,writeLimit,(req,res)=>{
  const changes=[];const params=[];const p=req.body||{};
  if(p.display_name!==undefined){const v=safeString(p.display_name);if(!v||v.length>40)return res.status(400).json({error:'Имя: 1–40 символов'});changes.push('display_name=?');params.push(v)}
  if(p.avatar!==undefined){if(!AVATARS.has(p.avatar))return res.status(400).json({error:'Недопустимая аватарка'});changes.push('avatar=?');params.push(p.avatar)}
  if(p.color!==undefined){if(!COLORS.has(p.color))return res.status(400).json({error:'Недопустимый цвет'});changes.push('color=?');params.push(p.color)}
  if(p.theme!==undefined){if(!THEMES.has(p.theme))return res.status(400).json({error:'Недопустимая тема'});changes.push('theme=?');params.push(p.theme)}
  if(p.phone_visible!==undefined){changes.push('phone_visible=?');params.push(p.phone_visible?1:0)}
  if(p.phone!==undefined){const raw=safeString(p.phone),phone=raw?normalizePhone(raw):null;if(raw&&!phone)return res.status(400).json({error:'Номер должен быть в международном формате +380XXXXXXXXX'});if(phone&&one('SELECT id FROM users WHERE phone_hash=? AND id!=?',[blind(phone),req.user.id]))return res.status(409).json({error:'Этот номер уже указан'});changes.push('phone_hash=?','phone_enc=?');params.push(phone?blind(phone):null,phone?encryptText(phone):null)}
  if(!changes.length)return res.status(400).json({error:'Нет изменений'});
  try{transaction(()=>exec(`UPDATE users SET ${changes.join(',')} WHERE id=?`,[...params,req.user.id]));notifyUser(req.user.id);res.json({user:publicOwn(one('SELECT * FROM users WHERE id=?',[req.user.id]))})}
  catch(e){res.status(409).json({error:'Не удалось сохранить профиль'})}
 });
 const pending2fa=new Map();
 app.post('/api/2fa/setup',auth,authLimit,(req,res)=>{
  if(req.user.totp_secret)return res.status(409).json({error:'2FA уже включена'});
  const secret=makeTotpSecret();pending2fa.set(tokenHash(req.jti),{secret,expires:Date.now()+5*60*1000});
  res.json({secret,otpauth:`otpauth://totp/MarsikGram:${encodeURIComponent(req.user.username)}?secret=${secret}&issuer=MarsikGram&digits=6&period=30`});
 });
 app.post('/api/2fa/enable',auth,authLimit,(req,res)=>{
  const pending=pending2fa.get(tokenHash(req.jti));if(!pending||Date.now()>pending.expires)return res.status(400).json({error:'Сначала начни подключение 2FA'});
  if(!verifyTotp(pending.secret,req.body?.totp))return res.status(400).json({error:'Неверный код из приложения'});
  transaction(()=>exec('UPDATE users SET totp_secret=? WHERE id=?',[encryptText(pending.secret),req.user.id]));pending2fa.delete(tokenHash(req.jti));notifyUser(req.user.id);res.json({ok:true});
 });
 app.post('/api/2fa/disable',auth,authLimit,(req,res)=>{
  if(!req.user.totp_secret||!verifyTotp(decryptText(req.user.totp_secret),req.body?.totp))return res.status(400).json({error:'Неверный код 2FA'});
  transaction(()=>exec('UPDATE users SET totp_secret=NULL WHERE id=?',[req.user.id]));notifyUser(req.user.id);res.json({ok:true});
 });
 app.get('/api/sessions',auth,(req,res)=>res.json({sessions:query('SELECT token_hash id,user_agent,created_at,last_seen_at,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC',[req.user.id,Math.floor(Date.now()/1000)]).map(s=>({...s,current:s.id===tokenHash(req.jti)}))}));
 app.delete('/api/sessions/:id',auth,authLimit,(req,res)=>{
  const id=req.params.id;if(!/^[a-f0-9]{64}$/.test(id))return res.sendStatus(400);
  const s=one('SELECT * FROM sessions WHERE token_hash=? AND user_id=?',[id,req.user.id]);if(!s)return res.sendStatus(404);
  transaction(()=>exec('DELETE FROM sessions WHERE token_hash=? AND user_id=?',[id,req.user.id]));
  for(const socket of io.sockets.sockets.values())if(socket.data.sessionHash===id)socket.disconnect(true);
  if(id===tokenHash(req.jti))res.clearCookie('mg_session',{httpOnly:true,sameSite:'lax',secure:req.secure,path:'/'});
  res.json({ok:true});
 });
 app.get('/api/people',auth,makeLimiter(180),(req,res)=>{
  const q=safeString(req.query.q).slice(0,48);if(!q)return res.json({users:[]});
  if(/^\+?\d[\d ()-]{6,}$/.test(q)){const phone=normalizePhone(q);if(!phone)return res.json({users:[]});const u=one('SELECT * FROM users WHERE phone_hash=? AND phone_visible=1 AND id!=? AND is_bot=0',[blind(phone),req.user.id]);return res.json({users:u?[publicUser(u)]:[]})}
  const escaped=q.replace(/^@/,'').replace(/[\\%_]/g,s=>'\\'+s);
  const matches=query("SELECT * FROM users WHERE id!=? AND is_bot=0 AND (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\') ORDER BY username LIMIT 30",[req.user.id,`${escaped}%`,`${escaped}%`]);
  res.json({users:matches.map(u=>publicUser(u))});
 });
 app.get('/api/contacts',auth,(req,res)=>res.json({contacts:query('SELECT u.* FROM contacts c JOIN users u ON u.id=c.contact_id WHERE c.owner_id=? ORDER BY u.display_name LIMIT 500',[req.user.id]).map(u=>publicUser(u))}));
 app.post('/api/contacts',auth,writeLimit,(req,res)=>{
  const id=Number(req.body?.user_id),u=one('SELECT * FROM users WHERE id=? AND is_bot=0',[id]);if(!u||id===req.user.id)return res.status(404).json({error:'Пользователь не найден'});
  transaction(()=>exec('INSERT OR IGNORE INTO contacts(owner_id,contact_id) VALUES (?,?)',[req.user.id,id]));notifyUser(req.user.id,'contacts:updated');res.json({contact:publicUser(u)});
 });
 app.delete('/api/contacts/:id',auth,(req,res)=>{transaction(()=>exec('DELETE FROM contacts WHERE owner_id=? AND contact_id=?',[req.user.id,Number(req.params.id)]));notifyUser(req.user.id,'contacts:updated');res.json({ok:true})});
 app.get('/api/chats',auth,(req,res)=>res.json({chats:listChats(req.user.id).map(c=>({...c,online:c.other_id?(counts.get(c.other_id)||0)>0:false}))}));
 app.post('/api/chats/direct',auth,writeLimit,(req,res)=>{
  const other=one('SELECT * FROM users WHERE id=? AND is_bot=0',[Number(req.body?.user_id)]);if(!other||other.id===req.user.id)return res.status(400).json({error:'Пользователь не найден'});
  let chat=one("SELECT c.id FROM chats c JOIN members a ON c.id=a.chat_id AND a.user_id=? JOIN members b ON c.id=b.chat_id AND b.user_id=? WHERE c.kind='direct' LIMIT 1",[req.user.id,other.id]);
  if(!chat)chat=transaction(()=>{const existing=one("SELECT c.id FROM chats c JOIN members a ON c.id=a.chat_id AND a.user_id=? JOIN members b ON c.id=b.chat_id AND b.user_id=? WHERE c.kind='direct' LIMIT 1",[req.user.id,other.id]);if(existing)return existing;
   exec("INSERT INTO chats(kind) VALUES ('direct')");const id=Number(one('SELECT last_insert_rowid() id').id);exec('INSERT INTO members(chat_id,user_id) VALUES (?,?)',[id,req.user.id]);exec('INSERT INTO members(chat_id,user_id) VALUES (?,?)',[id,other.id]);return {id}});
  for(const id of [req.user.id,other.id]){io.in(`user:${id}`).socketsJoin(`chat:${chat.id}`);notifyUser(id,'chats:updated')}
  res.json({chat_id:chat.id});
 });
 app.patch('/api/chats/:id/pin',auth,(req,res)=>{const id=Number(req.params.id);if(!member(id,req.user.id))return res.sendStatus(404);transaction(()=>exec('UPDATE members SET pinned=? WHERE chat_id=? AND user_id=?',[req.body?.pinned?1:0,id,req.user.id]));res.json({ok:true})});
 app.get('/api/chats/:id/messages',auth,(req,res)=>{const id=Number(req.params.id);if(!member(id,req.user.id))return res.sendStatus(404);const before=Math.max(0,Number(req.query.before)||0);const rows=query(`SELECT id FROM messages WHERE chat_id=? ${before?'AND id<?':''} ORDER BY id DESC LIMIT 60`,before?[id,before]:[id]);res.json({messages:rows.reverse().map(x=>getMessage(x.id))})});
 app.get('/api/chats/:id/search',auth,makeLimiter(120),(req,res)=>{
  const chatId=Number(req.params.id);if(!member(chatId,req.user.id))return res.sendStatus(404);
  const keys=store.terms(safeString(req.query.q).slice(0,150));if(!keys.length)return res.json({messages:[]});
  const placeholders=keys.map(()=>'?').join(',');const rows=query(`SELECT message_id id FROM message_terms WHERE chat_id=? AND term_hash IN (${placeholders}) GROUP BY message_id HAVING COUNT(DISTINCT term_hash)=? ORDER BY message_id DESC LIMIT 40`,[chatId,...keys,keys.length]);res.json({messages:rows.map(x=>getMessage(x.id))});
 });
 app.patch('/api/chats/:id/read',auth,(req,res)=>{const id=Number(req.params.id);if(!member(id,req.user.id))return res.sendStatus(404);const last=one('SELECT MAX(id) max_id FROM messages WHERE chat_id=?',[id])?.max_id||0;transaction(()=>exec('UPDATE members SET last_read_id=MAX(last_read_id,?) WHERE chat_id=? AND user_id=?',[last,id,req.user.id]));io.to(`chat:${id}`).emit('chat:read',{chat_id:id,user_id:req.user.id,last_read_id:last});notifyUser(req.user.id,'chats:updated');res.json({ok:true,last_read_id:last})});
 const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:14*1024*1024,files:1}}).single('file');
 const uploadHandler=(req,res,next)=>upload(req,res,e=>e?res.status(e.code==='LIMIT_FILE_SIZE'?413:400).json({error:'Файл слишком большой или не распознан (лимит 14 МБ)'}):next());
 app.post('/api/chats/:id/messages',auth,writeLimit,uploadHandler,async(req,res)=>{
  const chatId=Number(req.params.id),chat=one('SELECT * FROM chats WHERE id=?',[chatId]);if(!chat||!member(chatId,req.user.id))return res.sendStatus(404);
  const body=safeString(req.body?.body).slice(0,4000),replyTo=req.body?.reply_to?Number(req.body.reply_to):null;
  if(replyTo&&!one('SELECT id FROM messages WHERE id=? AND chat_id=?',[replyTo,chatId]))return res.status(400).json({error:'Ответ на чужое сообщение запрещён'});
  let kind='text',filename=null,mime=null;
  if(req.file){mime=String(req.file.mimetype||'').split(';')[0].toLowerCase();const ext=mimeExtension(req.file.buffer,mime);if(!ext)return res.status(415).json({error:'Неподдерживаемый формат файла'});kind=mime.startsWith('image/')?'image':mime.startsWith('video/')?'video':'audio';filename=crypto.randomUUID()+'.bin';fs.writeFileSync(path.join(uploadsDir,filename),encrypt(req.file.buffer),{flag:'wx'})}
  else if(req.body?.kind==='sticker'&&/^[\p{Extended_Pictographic}\u200d\ufe0f]{1,20}$/u.test(body))kind='sticker';
  if(!body&&!filename)return res.status(400).json({error:'Пустое сообщение'});
  let m;try{m=transaction(()=>{const r=exec('INSERT INTO messages(chat_id,sender_id,body,kind,filename,mime,reply_to) VALUES (?,?,?,?,?,?,?)',[chatId,req.user.id,encryptText(body),kind,filename,mime,replyTo]);indexTerms(Number(r.lastInsertRowid),chatId,body);return getMessage(Number(r.lastInsertRowid))})}catch(e){if(filename)fs.rmSync(path.join(uploadsDir,filename),{force:true});console.error(e);return res.status(500).json({error:'Ошибка сохранения'})}
  emitMessage(chatId,m);res.json({message:m});
  if(chat.kind==='bot'){
   try{const bot=one('SELECT id FROM users WHERE is_bot=1');const response=await aiAnswer(body||'Привет');const answer=transaction(()=>{exec('UPDATE members SET last_read_id=MAX(last_read_id,?) WHERE chat_id=? AND user_id=?',[m.id,chatId,bot.id]);const r=exec("INSERT INTO messages(chat_id,sender_id,body,kind) VALUES (?,?,?,'text')",[chatId,bot.id,encryptText(response)]);indexTerms(Number(r.lastInsertRowid),chatId,response);return getMessage(Number(r.lastInsertRowid))});io.to(`chat:${chatId}`).emit('chat:read',{chat_id:chatId,user_id:bot.id,last_read_id:m.id});emitMessage(chatId,answer)}catch(e){console.error('bot:',e.message)}
  }
 });
 app.patch('/api/messages/:id',auth,writeLimit,(req,res)=>{
  const id=Number(req.params.id),m=one('SELECT * FROM messages WHERE id=?',[id]);if(!m||!member(m.chat_id,req.user.id))return res.sendStatus(404);
  if(m.sender_id!==req.user.id||m.deleted_at||m.kind!=='text')return res.status(403).json({error:'Можно редактировать только свои текстовые сообщения'});
  const body=safeString(req.body?.body);if(!body||body.length>4000)return res.status(400).json({error:'Текст: 1–4000 символов'});
  transaction(()=>{exec('UPDATE messages SET body=?,edited_at=CURRENT_TIMESTAMP WHERE id=?',[encryptText(body),id]);indexTerms(id,m.chat_id,body)});const updated=getMessage(id);emitMessage(m.chat_id,updated,'message:updated');res.json({message:updated});
 });
 app.delete('/api/messages/:id',auth,writeLimit,(req,res)=>{
  const id=Number(req.params.id),m=one('SELECT * FROM messages WHERE id=?',[id]);if(!m||!member(m.chat_id,req.user.id))return res.sendStatus(404);
  if(m.sender_id!==req.user.id)return res.status(403).json({error:'Можно удалить только своё сообщение'});
  transaction(()=>{exec("UPDATE messages SET body=?,filename=NULL,deleted_at=CURRENT_TIMESTAMP WHERE id=?",[encryptText(''),id]);exec('DELETE FROM message_terms WHERE message_id=?',[id]);exec('DELETE FROM reactions WHERE message_id=?',[id])});if(m.filename)fs.rmSync(path.join(uploadsDir,m.filename),{force:true});const updated=getMessage(id);emitMessage(m.chat_id,updated,'message:updated');res.json({message:updated});
 });
 app.post('/api/messages/:id/reaction',auth,writeLimit,(req,res)=>{
  const id=Number(req.params.id),m=one('SELECT * FROM messages WHERE id=?',[id]);if(!m||!member(m.chat_id,req.user.id))return res.sendStatus(404);
  const emoji=req.body?.emoji;if(!REACTIONS.has(emoji)||m.deleted_at)return res.status(400).json({error:'Неподдерживаемая реакция'});
  transaction(()=>{const old=one('SELECT emoji FROM reactions WHERE message_id=? AND user_id=?',[id,req.user.id]);if(old?.emoji===emoji)exec('DELETE FROM reactions WHERE message_id=? AND user_id=?',[id,req.user.id]);else exec('INSERT INTO reactions(message_id,user_id,emoji) VALUES (?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=excluded.emoji',[id,req.user.id,emoji])});const updated=getMessage(id);io.to(`chat:${m.chat_id}`).emit('message:updated',updated);res.json({message:updated});
 });
 app.get('/api/files/:messageId',auth,(req,res)=>{
  const m=one('SELECT * FROM messages WHERE id=?',[Number(req.params.messageId)]);if(!m||m.deleted_at||!m.filename||!member(m.chat_id,req.user.id))return res.sendStatus(404);
  try{
   const bytes=decryptBytes(fs.readFileSync(path.join(uploadsDir,m.filename)));
   res.set('Cache-Control','private,no-store');res.set('Content-Disposition','inline');res.set('Accept-Ranges','bytes');res.type(m.mime);
   const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');
   if(range){const start=range[1]?Number(range[1]):0,end=range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=bytes.length)return res.status(416).set('Content-Range',`bytes */${bytes.length}`).end();
    res.status(206).set('Content-Range',`bytes ${start}-${end}/${bytes.length}`);return res.send(bytes.subarray(start,end+1));}
   res.send(bytes);
  }catch{return res.sendStatus(404)}
 });
 io.use((socket,next)=>{const p=getPrincipal(socket.handshake);if(!p)return next(new Error('Не авторизован'));socket.data.user=p.user;socket.data.jti=p.jti;socket.data.sessionHash=tokenHash(p.jti);next()});
 io.on('connection',socket=>{
  const userId=socket.data.user.id;socket.join(`user:${userId}`);for(const c of query('SELECT chat_id FROM members WHERE user_id=?',[userId]))socket.join(`chat:${c.chat_id}`);
  counts.set(userId,(counts.get(userId)||0)+1);io.emit('presence:update',{user_id:userId,online:true});
  socket.on('rooms:refresh',()=>{for(const c of query('SELECT chat_id FROM members WHERE user_id=?',[userId]))socket.join(`chat:${c.chat_id}`)});
  let lastTyping=0;socket.on('typing',data=>{const chatId=Number(data?.chat_id);if(!Number.isSafeInteger(chatId)||!member(chatId,userId)||Date.now()-lastTyping<240)return;lastTyping=Date.now();socket.to(`chat:${chatId}`).emit('typing',{chat_id:chatId,user_id:userId,name:socket.data.user.display_name,typing:Boolean(data?.typing)})});
  socket.on('disconnect',()=>{const n=(counts.get(userId)||1)-1;if(n<=0){counts.delete(userId);io.emit('presence:update',{user_id:userId,online:false})}else counts.set(userId,n)});
 });
 const siteDir=path.resolve(__dirname,'../web/dist');if(fs.existsSync(path.join(siteDir,'index.html'))){app.use(express.static(siteDir,{index:false}));app.get(/.*/,(req,res)=>res.sendFile(path.join(siteDir,'index.html')))}else app.get('/',(_req,res)=>res.type('text').send('MarsikGram server ready. Run npm run build:web.'));
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve)});
 const actualPort=server.address().port;console.log(`🐾 MarsikGram v2: http://${host}:${actualPort}; SQLite WAL: ${store.file}`);
 return {app,server,io,store,port:actualPort,close:()=>new Promise(r=>io.close(()=>{store.close();r()}))};
}
if(require.main===module)startServer().catch(e=>{console.error(e);process.exitCode=1});
module.exports={startServer,mimeExtension};
