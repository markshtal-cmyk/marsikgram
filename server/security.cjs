'use strict';
const crypto=require('node:crypto');
const BASE32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buffer){let out='',bits=0,value=0;for(const b of buffer){value=(value<<8)|b;bits+=8;while(bits>=5){out+=BASE32[(value>>>(bits-=5))&31]}}if(bits>0)out+=BASE32[(value<<(5-bits))&31];return out}
function unbase32(str){let bits=0,value=0,bytes=[];for(const c of str.toUpperCase().replace(/\s|=/g,'')){const v=BASE32.indexOf(c);if(v<0)throw Error('bad base32');value=(value<<5)|v;bits+=5;if(bits>=8){bytes.push((value>>>(bits-=8))&255)}}return Buffer.from(bytes)}
function makeTotpSecret(){return base32(crypto.randomBytes(20))}
function totp(secret,tick=Math.floor(Date.now()/30000)){const buf=Buffer.alloc(8);buf.writeBigUInt64BE(BigInt(tick));const digest=crypto.createHmac('sha1',unbase32(secret)).update(buf).digest();const offset=digest[19]&15;const code=(digest.readUInt32BE(offset)&0x7fffffff)%1000000;return String(code).padStart(6,'0')}
function verifyTotp(secret,code){if(!/^\d{6}$/.test(String(code||'')))return false;const tick=Math.floor(Date.now()/30000);for(let offset=-1;offset<=1;offset++){const a=Buffer.from(totp(secret,tick+offset)),b=Buffer.from(String(code));if(crypto.timingSafeEqual(a,b))return true}return false}
const phoneFormat=/^\+[1-9]\d{7,14}$/;
function normalizePhone(phone){if(phone===null||phone===undefined||String(phone).trim()==='')return null;const value=String(phone).replace(/[\s()\-]/g,'');return phoneFormat.test(value)?value:null}
module.exports={makeTotpSecret,totp,verifyTotp,normalizePhone};
