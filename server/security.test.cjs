'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {hashPassword,verifyPassword}=require('./db.cjs');
const {makeTotpSecret,totp,verifyTotp,normalizePhone}=require('./security.cjs');
test('password hashes use bcrypt, and invalid passwords are rejected',()=>{
 const hash=hashPassword('really-strong-test-password');
 assert.match(hash,/^\$2[aby]\$/);assert.equal(hash.includes('really-strong-test-password'),false);
 assert.equal(verifyPassword('really-strong-test-password',hash),true);
 assert.equal(verifyPassword('wrong',hash),false);
});
test('TOTP verification accepts an authenticator code, not an invalid code',()=>{
 const secret=makeTotpSecret();assert.equal(verifyTotp(secret,totp(secret)),true);assert.equal(verifyTotp(secret,'xyz123'),false);
});
test('only E.164 numbers are accepted',()=>{
 assert.equal(normalizePhone(' +380 (99) 123-45-67 '),'+380991234567');
 assert.equal(normalizePhone('abc380'),null);assert.equal(normalizePhone('01234'),null);
});
