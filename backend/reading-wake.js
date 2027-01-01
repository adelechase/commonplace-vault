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
  constructor(storage,env,send=fetch){this.storage=storage;this.env=env;this.send=send;this.running=null;}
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
        const res=await this.send(this.env.READING_WAKE_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:this.env.READING_WAKE_TOKEN,event}),signal:AbortSignal.timeout(15000)});
        if(!res.ok||(await res.json())?.ok!==true)return false;
      }catch{return false;}
      await this.storage.transaction(async tx=>{if(await tx.get(pendingKey)===event)await tx.delete(pendingKey);});
    }
  }
}
