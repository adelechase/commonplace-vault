// MEGA authenticates each 128 KiB to 1 MiB segment with a CBC-MAC.
// megajs 1.3.10 computes this by calling the native ECB cipher once per
// 16-byte block. Batch exactly the same AES-CBC operation per segment,
// keeping the original nonce, boundaries, padding and MAC condensation.
// Only the staging bundle is patched; refuse a changed library implementation.
export function fastMacUpdate(buffer, crypto) {
  for(let offset=0;offset<buffer.length;){
    const span=Math.min(buffer.length-offset,this.posNext-this.pos);
    const padded=Math.ceil(span/16)*16;
    let block=buffer.subarray(offset,offset+span);
    if(padded!==span){const tail=Buffer.alloc(padded);block.copy(tail);block=tail;}
    const cipher=crypto.createCipheriv('aes-128-cbc',this.key,this.mac).setAutoPadding(false);
    const encrypted=Buffer.concat([cipher.update(block),cipher.final()]);
    this.mac=Buffer.from(encrypted.subarray(-16));
    this.pos+=padded-16;this.checkBounding();offset+=span;
  }
}
const original=`  update(buffer) {
    for (let i = 0; i < buffer.length; i += 16) {
      for (let j = 0; j < 16; j++) this.mac[j] ^= buffer[i + j];
      this.mac = this.macCipher.update(this.mac);
      this.checkBounding();
    }
  }`;
export function replaceMegaMac(source){
  if(source.split(original).length!==2)throw Error('megajs MAC implementation changed; review before building.');
  return source.replace(original,`  update(buffer) { return (${fastMacUpdate.toString()}).call(this,buffer,crypto); }`);
}
