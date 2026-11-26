'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {startServer}=require('./index.cjs');
const {totp}=require('./security.cjs');

test('register > phone privacy > direct chat > encryption > search > edit > reaction > delete > sessions > TOTP',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'marsikgram-it-'));
 const server=await startServer({port:0,dataDir:dir});
 t.after(async()=>{await server.close();fs.rmSync(dir,{recursive:true,force:true})});
 const base=`http://127.0.0.1:${server.port}`;
 async function request(url,{method='GET',body,cookie,form}={}){
  const headers={};if(cookie)headers.cookie=cookie;if(body)headers['Content-Type']='application/json';
  const response=await fetch(base+'/api'+url,{method,headers,body:form|| (body?JSON.stringify(body):undefined)});
  const data=await response.json().catch(()=>({}));return {status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
 }
 const a=await request('/auth/register',{method:'POST',body:{username:'alice',display_name:'Alice',password:'StrongPasswordABC123',phone:'+380991234567'}});
 const b=await request('/auth/register',{method:'POST',body:{username:'bobcat',display_name:'Bob',password:'StrongPasswordABC124'}});
 assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(b.status,200,JSON.stringify(b.data));
 const ca=a.cookie,cb=b.cookie;assert.match(ca,/mg_session=/);
 const hidden=await request('/people?q=%2B380991234567',{cookie:cb});assert.equal(hidden.data.users.length,0);
 const visible=await request('/profile',{method:'PATCH',cookie:ca,body:{phone_visible:true,theme:'mint'}});assert.equal(visible.status,200);
 const found=await request('/people?q=%2B380991234567',{cookie:cb});assert.equal(found.data.users.length,1);
 const direct=await request('/chats/direct',{method:'POST',cookie:ca,body:{user_id:b.data.user.id}});assert.equal(direct.status,200);
 const chat=direct.data.chat_id;const form=new FormData();form.append('body','Secret blue pawprint fox');
 const sent=await request(`/chats/${chat}/messages`,{method:'POST',cookie:ca,form});assert.equal(sent.status,200,JSON.stringify(sent.data));
 const id=sent.data.message.id;
 assert.equal(server.store.one('SELECT body FROM messages WHERE id=?',[id]).body.includes('Secret blue'),false);
 const results=await request(`/chats/${chat}/search?q=blue`,{cookie:cb});assert.equal(results.data.messages.length,1);
 const edit=await request(`/messages/${id}`,{method:'PATCH',cookie:ca,body:{body:'Edited moonlight message'}});assert.equal(edit.status,200);
 const old=await request(`/chats/${chat}/search?q=blue`,{cookie:cb});assert.equal(old.data.messages.length,0);
 const reaction=await request(`/messages/${id}/reaction`,{method:'POST',cookie:cb,body:{emoji:'😻'}});assert.equal(reaction.data.message.reactions[0].count,1);
 const denied=await request(`/messages/${id}`,{method:'DELETE',cookie:cb});assert.equal(denied.status,403);
 const deleted=await request(`/messages/${id}`,{method:'DELETE',cookie:ca});assert.equal(deleted.status,200);assert.ok(deleted.data.message.deleted_at);
 const auths=await request('/sessions',{cookie:ca});assert.equal(auths.status,200);assert.equal(auths.data.sessions.length,1);
 const setup=await request('/2fa/setup',{method:'POST',cookie:ca});assert.equal(setup.status,200);
 const enable=await request('/2fa/enable',{method:'POST',cookie:ca,body:{totp:totp(setup.data.secret)}});assert.equal(enable.status,200);
 const loginNo2fa=await request('/auth/login',{method:'POST',body:{username:'alice',password:'StrongPasswordABC123'}});assert.equal(loginNo2fa.data.code,'TWOFA_REQUIRED');
 const login2fa=await request('/auth/login',{method:'POST',body:{username:'alice',password:'StrongPasswordABC123',totp:totp(setup.data.secret)}});assert.equal(login2fa.status,200);
 assert.equal(server.store.db.pragma('journal_mode',{simple:true}),'wal');
});
