import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {fastMacUpdate,replaceMegaMac} from '../scripts/mega-mac-patch.mjs';
import {readFileSync} from 'node:fs';
function state(){const key=Buffer.alloc(16,7),nonce=Buffer.alloc(8,13);return {key,nonce,mac:Buffer.concat([nonce,nonce]),pos:0,posNext:131072,increment:131072,macs:[],macCipher:crypto.createCipheriv('aes-128-ecb',key,Buffer.alloc(0)),checkBounding(){this.pos+=16;if(this.pos>=this.posNext){this.macs.push(Buffer.from(this.mac));this.nonce.copy(this.mac,0);this.nonce.copy(this.mac,8);if(this.increment<1048576)this.increment+=131072;this.posNext+=this.increment}}};}
function original(s,b){for(let i=0;i<b.length;i+=16){for(let j=0;j<16;j++)s.mac[j]^=b[i+j];s.mac=s.macCipher.update(s.mac);s.checkBounding();}}
function result(s){return {mac:s.mac,macs:s.macs,pos:s.pos,posNext:s.posNext,increment:s.increment}}
test('native batched CBC-MAC is byte-identical to MEGA block MAC across boundaries and partial tail',()=>{
  for(const size of [0,1,15,16,17,131071,131072,131073,1048576,5*1048576+13]){
    const data=crypto.randomBytes(size),a=state(),b=state();
    const cut=Math.min(65536, size-size%16);for(const part of [data.subarray(0,cut),data.subarray(cut)]){original(a,part);fastMacUpdate.call(b,part,crypto);}
    assert.deepEqual(result(b),result(a),`size ${size}`);
  }
});
test('pinned library patch matches once and fails closed if changed',()=>{const raw=readFileSync(new URL('../node_modules/megajs/dist/main.node-es.mjs',import.meta.url),'utf8');const patched=replaceMegaMac(raw);assert.ok(patched.includes('padded-16'));assert.throws(()=>replaceMegaMac(''));});
