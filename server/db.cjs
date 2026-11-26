'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const Database=require('better-sqlite3');
const {drizzle}=require('drizzle-orm/better-sqlite3');
const bcrypt=require('bcryptjs');
const schema=require('./schema.cjs');
const {randomBytes,createHash,scryptSync,timingSafeEqual,createHmac}=crypto;
const tokenHash=token=>createHash('sha256').update(token).digest('hex');
function hashPassword(s){return bcrypt.hashSync(s,12);}
function verifyPassword(s,hash){
 if(typeof s!=='string'||typeof hash!=='string')return false;
 if(hash.startsWith('$2'))return bcrypt.compareSync(s,hash);
 // Older MarsikGram accounts used scrypt; upgrade to bcrypt on successful login.
 try{const [salt,old]=hash.split(':');const raw=scryptSync(s,salt,64);const expected=Buffer.from(old,'hex');return expected.length===raw.length && timingSafeEqual(raw,expected)}catch{return false}
}
function saveSecret(dir,name){
 const file=path.join(dir,name);
 if(fs.existsSync(file)){const value=fs.readFileSync(file,'utf8').trim();if(!/^[a-f0-9]{64}$/.test(value))throw Error('Invalid server key '+file);return Buffer.from(value,'hex')}
 const value=randomBytes(32);fs.writeFileSync(file,value.toString('hex'),{flag:'wx',mode:0o600});return value;
}
function addColumn(db,table,name,sql){if(!db.pragma(`table_info(${table})`).some(x=>x.name===name))db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${sql}`)}
async function createStore(dataDir){
 fs.mkdirSync(dataDir,{recursive:true});
 const file=path.join(dataDir,'marsikgram.sqlite');
 const hadDatabase=fs.existsSync(file);
 const db=new Database(file,{timeout:8000});
 db.pragma('journal_mode = WAL');db.pragma('foreign_keys = ON');db.pragma('busy_timeout = 8000');db.pragma('synchronous = NORMAL');
 const orm=drizzle(db,{schema});
 const alreadyEncrypted=hadDatabase && Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'").get()) && Boolean(db.prepare("SELECT value FROM meta WHERE key='v2_migrated'").get());
 if(alreadyEncrypted && !fs.existsSync(path.join(dataDir,'.encryption-key')))throw Error('Missing .encryption-key for encrypted database. Restore it from your backup before starting.');
 const encryptionKey=saveSecret(dataDir,'.encryption-key');
 const jwtKey=saveSecret(dataDir,'.jwt-key');
 function encrypt(value){const input=Buffer.isBuffer(value)?value:Buffer.from(String(value),'utf8');const iv=randomBytes(12);const cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey,iv);const ciphertext=Buffer.concat([cipher.update(input),cipher.final()]);return Buffer.concat([Buffer.from('MG1'),iv,cipher.getAuthTag(),ciphertext]);}
 function decryptBytes(bytes){const payload=Buffer.from(bytes);if(payload.subarray(0,3).toString()!=='MG1')return payload;const iv=payload.subarray(3,15),tag=payload.subarray(15,31);const dec=crypto.createDecipheriv('aes-256-gcm',encryptionKey,iv);dec.setAuthTag(tag);return Buffer.concat([dec.update(payload.subarray(31)),dec.final()]);}
 function encryptText(value){return 'enc:v1:'+encrypt(String(value)).toString('base64')}
 function decryptText(value){if(value==null)return '';if(!String(value).startsWith('enc:v1:'))return String(value);return decryptBytes(Buffer.from(value.slice(7),'base64')).toString('utf8')}
 const blind=value=>createHmac('sha256',encryptionKey).update(String(value)).digest('hex');
 const terms=value=>[...new Set((String(value).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_]{2,}/gu)||[]).slice(0,250))].map(blind);
 db.exec(`
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, avatar TEXT NOT NULL, color TEXT NOT NULL, is_bot INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS chats(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK(kind IN ('direct','global','bot')), title TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS members(chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, pinned INTEGER NOT NULL DEFAULT 0, last_read_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(chat_id,user_id));
  CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE, sender_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'text', filename TEXT, mime TEXT, reply_to INTEGER REFERENCES messages(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id,id);
  CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id,chat_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id,expires_at);
  CREATE TABLE IF NOT EXISTS contacts(owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,contact_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(owner_id,contact_id));
  CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_id);
  CREATE TABLE IF NOT EXISTS reactions(message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,emoji TEXT NOT NULL,PRIMARY KEY(message_id,user_id));
  CREATE TABLE IF NOT EXISTS message_terms(chat_id INTEGER NOT NULL,message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,term_hash TEXT NOT NULL,PRIMARY KEY(message_id,term_hash));
  CREATE INDEX IF NOT EXISTS idx_message_terms_lookup ON message_terms(chat_id,term_hash,message_id);
 `);
 for(const [col,type] of Object.entries({phone_hash:'TEXT',phone_enc:'TEXT',phone_visible:'INTEGER NOT NULL DEFAULT 0',totp_secret:'TEXT',theme:"TEXT NOT NULL DEFAULT 'midnight'"}))addColumn(db,'users',col,type);
 for(const [col,type] of Object.entries({user_agent:'TEXT',created_at:'TEXT',last_seen_at:'TEXT'}))addColumn(db,'sessions',col,type);
 for(const [col,type] of Object.entries({edited_at:'TEXT',deleted_at:'TEXT'}))addColumn(db,'messages',col,type);
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_phone ON users(phone_hash) WHERE phone_hash IS NOT NULL');
 db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 const exec=(sql,p=[])=>db.prepare(sql).run(...p);
 const query=(sql,p=[])=>db.prepare(sql).all(...p);
 const one=(sql,p=[])=>db.prepare(sql).get(...p)||null;
 const transaction=fn=>db.transaction(fn)();
 function indexTerms(messageId,chatId,body){
  exec('DELETE FROM message_terms WHERE message_id=?',[messageId]);
  const stmt=db.prepare('INSERT OR IGNORE INTO message_terms(chat_id,message_id,term_hash) VALUES (?,?,?)');
  for(const t of terms(body))stmt.run(chatId,messageId,t);
 }
 // Existing sql.js exports are valid SQLite. Migrate their plaintext data once.
 const needsMigration=!one("SELECT value FROM meta WHERE key='v2_migrated'");
 if(needsMigration && hadDatabase && fs.statSync(file).size>0){
   // Server key is required to restore encrypted pre-upgrade backups.
   const backup=path.join(dataDir,'marsikgram.pre-v2.sqlite.enc');
   if(!fs.existsSync(backup))fs.writeFileSync(backup,encrypt(fs.readFileSync(file)),{flag:'wx',mode:0o600});
 }
 transaction(()=>{
  let global=one("SELECT * FROM chats WHERE kind='global'");if(!global){exec("INSERT INTO chats(kind,title) VALUES ('global','Кошачья гостиная')");}
  if(!one('SELECT id FROM users WHERE is_bot=1'))exec('INSERT INTO users(username,display_name,password_hash,avatar,color,is_bot) VALUES (?,?,?,?,?,1)',['marsik_ai','Marsik AI','__internal__','🤖','#a881ff']);
  if(needsMigration){
   for(const m of query('SELECT id,chat_id,body FROM messages')){
    exec('UPDATE messages SET body=? WHERE id=?',[encryptText(m.body),m.id]);indexTerms(m.id,m.chat_id,m.body);
   }
   exec("INSERT INTO meta(key,value) VALUES ('v2_migrated','1')");
  }
 });
 const needsMediaMigration=!one("SELECT value FROM meta WHERE key='v2_media_migrated'");
 if(needsMediaMigration){
  const uploadsDir=path.join(dataDir,'uploads');
  for(const {filename} of query('SELECT filename FROM messages WHERE filename IS NOT NULL')){
   const source=path.join(uploadsDir,path.basename(filename));
   if(!fs.existsSync(source))continue;
   const raw=fs.readFileSync(source);
   if(raw.subarray(0,3).toString()==='MG1')continue;
   const tmp=source+'.mig';fs.writeFileSync(tmp,encrypt(raw),{mode:0o600});fs.renameSync(tmp,source);
  }
  exec("INSERT INTO meta(key,value) VALUES ('v2_media_migrated','1')");
 }
 function publicUser(u,owner=false){if(!u)return null;return {id:u.id,username:u.username,display_name:u.display_name,avatar:u.avatar,color:u.color,is_bot:Boolean(u.is_bot),theme:u.theme||'midnight',phone_visible:Boolean(u.phone_visible),phone:(owner||u.phone_visible)&&u.phone_enc?decryptText(u.phone_enc):null,twofa_enabled:owner&&Boolean(u.totp_secret)};}
 function getOwnUser(id){return publicUser(orm.select().from(schema.users).where(eq(schema.users.id,id)).get() /* drizzle camelCase mapping */,true)}
 function getMessage(id){const row=one(`SELECT m.*,u.username sender_username,u.display_name sender_name,u.avatar sender_avatar,u.color sender_color,
 (SELECT body FROM messages r WHERE r.id=m.reply_to) reply_body,
 (SELECT display_name FROM users r2 JOIN messages mr ON mr.sender_id=r2.id WHERE mr.id=m.reply_to) reply_name,
 (SELECT COUNT(*) FROM members mx WHERE mx.chat_id=m.chat_id AND mx.user_id!=m.sender_id AND mx.last_read_id>=m.id) read_count
 FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=?`,[id]);
 if(!row)return null;row.body=row.deleted_at?'':decryptText(row.body);row.reply_body=row.reply_body?decryptText(row.reply_body):null;
 row.reactions=query('SELECT emoji,COUNT(*) count FROM reactions WHERE message_id=? GROUP BY emoji ORDER BY count DESC',[id]);return row;
 }
 function listChats(userId){const rows=query(`SELECT c.id,c.kind,c.title,m.pinned,m.last_read_id,
 (SELECT COUNT(*) FROM messages z WHERE z.chat_id=c.id AND z.id>m.last_read_id AND z.sender_id!=?) unread,
 (SELECT id FROM messages z WHERE z.chat_id=c.id ORDER BY z.id DESC LIMIT 1) last_id,
 (SELECT kind FROM messages z WHERE z.chat_id=c.id ORDER BY z.id DESC LIMIT 1) last_kind,
 (SELECT created_at FROM messages z WHERE z.chat_id=c.id ORDER BY z.id DESC LIMIT 1) last_time,
 (SELECT username FROM users u JOIN members other ON u.id=other.user_id WHERE other.chat_id=c.id AND u.id!=? LIMIT 1) other_username,
 (SELECT display_name FROM users u JOIN members other ON u.id=other.user_id WHERE other.chat_id=c.id AND u.id!=? LIMIT 1) other_name,
 (SELECT avatar FROM users u JOIN members other ON u.id=other.user_id WHERE other.chat_id=c.id AND u.id!=? LIMIT 1) other_avatar,
 (SELECT color FROM users u JOIN members other ON u.id=other.user_id WHERE other.chat_id=c.id AND u.id!=? LIMIT 1) other_color,
 (SELECT id FROM users u JOIN members other ON u.id=other.user_id WHERE other.chat_id=c.id AND u.id!=? LIMIT 1) other_id
 FROM chats c JOIN members m ON m.chat_id=c.id WHERE m.user_id=?
 ORDER BY m.pinned DESC,COALESCE((SELECT MAX(id) FROM messages WHERE chat_id=c.id),0) DESC,c.id DESC`,[userId,userId,userId,userId,userId,userId,userId]);
 return rows.map(r=>({...r,last_body:r.last_id?getMessage(r.last_id)?.body:''}));}
 function member(chatId,userId){return one('SELECT * FROM members WHERE chat_id=? AND user_id=?',[chatId,userId])}
 function makeUser({username,display_name,password,avatar,color,phone}){
 return transaction(()=>{
  // Profile writes use Drizzle ORM; compatible with raw prepared reads on hot paths.
  const values={username,displayName:display_name,passwordHash:hashPassword(password),avatar,color};
  if(phone){values.phoneHash=blind(phone);values.phoneEnc=encryptText(phone)}
  const result=orm.insert(schema.users).values(values).run();
  const user=one('SELECT * FROM users WHERE id=?',[Number(result.lastInsertRowid)]);
  exec('INSERT INTO members(chat_id,user_id) SELECT id,? FROM chats WHERE kind=? LIMIT 1',[user.id,'global']);
  exec("INSERT INTO chats(kind,title) VALUES ('bot','Marsik AI')");const chatId=Number(one('SELECT last_insert_rowid() id').id);
  exec('INSERT INTO members(chat_id,user_id) VALUES (?,?)',[chatId,user.id]);exec('INSERT INTO members(chat_id,user_id) SELECT ?,id FROM users WHERE is_bot=1 LIMIT 1',[chatId]);return user;
 });
 }
 function close(){db.close()}
 return {db,orm,schema,file,query,one,exec,transaction,publicUser,member,listChats,getMessage,makeUser,hashPassword,verifyPassword,tokenHash,encryptText,decryptText,encrypt,decryptBytes,blind,indexTerms,terms,jwtKey,close};
}
module.exports={createStore,hashPassword,verifyPassword};
