// A minimal, private notification following a committed user reading operation.
// Relay credentials live only in Worker secrets. No reading data leaves this module.
const pendingKey='reading-wake-pending';
export const relayConfigured=env=>{
  try{
    const url=new URL(env.READING_WAKE_URL);
    return url.origin==='https://script.google.com'&&/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname)&&!url.search&&!url.hash&&typeof env.READING_WAKE_TOKEN==='string'&&env.READING_WAKE_TOKEN.length>=40;
  }catch{return false;}
};
export class ReadingWake {
  constructor(storage,env,send=(...args)=>fetch(...args)){this.storage=storage;this.env=env;this.send=send;this.running=null;this.lastFailure='';}
  async enqueue(event=crypto.randomUUID()){
    if(!relayConfigured(this.env))return false;
    // Replacing an unsent signal is safe: the receiving wake reads the whole queue.
    await this.storage.put(pendingKey,event);
    return true;
  }
  async flush(){
    if(!relayConfigured(this.env))return false;
    if(this.running)return this.running;
    this.running=this.drain();
    try{return await this.running;}finally{this.running=null;}
  }
  async drain(){
    while(true){
      const event=await this.storage.get(pendingKey);
      if(!event)return true;
      try{
        let res=await this.send(this.env.READING_WAKE_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:this.env.READING_WAKE_TOKEN,event}),redirect:'manual',signal:AbortSignal.timeout(15000)});
        // Apps Script ContentService redirects to a one-use response URL. Read it
        // with GET only; never forward the secret or request body to a redirect.
        if([301,302,303].includes(res.status)){
          let target;try{target=new URL(res.headers.get('Location'));}catch{this.lastFailure='invalid redirect';return false;}
          if(target.origin!=='https://script.googleusercontent.com'){this.lastFailure='unexpected redirect';return false;}
          res=await this.send(target.href,{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000)});
        }
        if(!res.ok){this.lastFailure='HTTP '+res.status;return false;}
        let result;try{result=await res.json();}catch{this.lastFailure='unexpected response';return false;}
        if(result?.ok!==true){this.lastFailure='relay rejected signal';return false;}
        this.lastFailure='';
      }catch(e){this.lastFailure=e?.name==='TypeError'?'transport error':e?.name==='TimeoutError'?'timed out':'request failed';return false;}
      await this.storage.transaction(async tx=>{if(await tx.get(pendingKey)===event)await tx.delete(pendingKey);});
    }
  }
}
