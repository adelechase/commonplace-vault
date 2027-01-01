import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ReadingWake,relayConfigured} from '../backend/reading-wake.js';
const env={READING_WAKE_URL:'https://script.google.com/macros/s/example/exec',READING_WAKE_TOKEN:'dummy-token-'.repeat(5)};
const values=()=>{const m=new Map();const s={get:async k=>m.get(k),put:async(k,v)=>m.set(k,v),delete:async k=>m.delete(k),transaction:async fn=>fn(s)};return s;};
test('does not signal without an explicit queued event',async()=>{
  let calls=0;
  const w=new ReadingWake(values(),env,async()=>{calls++;return Response.json({ok:true})});
  assert.equal(await w.flush(),true);assert.equal(calls,0);
  await w.enqueue('synthetic-event');await w.flush();await w.flush();
  assert.equal(calls,1);
});
test('failed relay retries only pending signal, sends no personal metadata',async()=>{
  let calls=0;const storage=values();
  const w=new ReadingWake(storage,env,async(url,opts)=>{
    assert.equal(url,env.READING_WAKE_URL);assert.deepEqual(JSON.parse(opts.body),{token:env.READING_WAKE_TOKEN,event:'synthetic-event'});
    calls++;return Response.json({ok:calls===2});
  });
  await w.enqueue('synthetic-event');assert.equal(await w.flush(),false);
  assert.equal(await w.flush(),true);await w.flush();assert.equal(calls,2);
});
test('change arriving during delivery gets its own wake',async()=>{
  const events=[];const w=new ReadingWake(values(),env,async(_,opts)=>{
    const {event}=JSON.parse(opts.body);events.push(event);
    if(event==='first-event')await w.enqueue('second-event');
    return Response.json({ok:true});
  });
  await w.enqueue('first-event');await w.flush();
  assert.deepEqual(events,['first-event','second-event']);
});
test('disabled and unexpected relay URLs fail closed',async()=>{
  assert.equal(relayConfigured({}),false);
  assert.equal(relayConfigured({...env,READING_WAKE_URL:'https://example.test/macros/s/test/exec'}),false);
  const w=new ReadingWake(values(),{},async()=>assert.fail('must not send'));
  assert.equal(await w.enqueue(),false);assert.equal(await w.flush(),false);
});
test('Apps Script response redirect never carries a token or request body',async()=>{
 const calls=[];
 const w=new ReadingWake(values(),env,async(url,opts)=>{
  calls.push([url,opts]);
  return calls.length===1?new Response(null,{status:302,headers:{location:'https://script.googleusercontent.com/macros/echo?test=1'}}):Response.json({ok:true});
 });
 await w.enqueue('redirect-event');assert.equal(await w.flush(),true);
 assert.equal(calls[1][1].method,'GET');assert.equal(calls[1][1].body,undefined);
 assert.equal(calls[1][1].headers,undefined);
});
test('default fetch uses the global receiver, not the ReadingWake instance',async()=>{
 const saved=globalThis.fetch;
 try{
  globalThis.fetch=function(){assert.equal(this,undefined);return Promise.resolve(Response.json({ok:true}));};
  const w=new ReadingWake(values(),env);await w.enqueue('bound-event');assert.equal(await w.flush(),true);
 }finally{globalThis.fetch=saved;}
});
