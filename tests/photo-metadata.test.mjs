import test from 'node:test';
import assert from 'node:assert/strict';
import {formatCaptureTags,parseCaptureBytes,fetchBounded,visiblePhotosPending} from '../photo-metadata.js';

// A small synthetic JPEG with an embedded EXIF TIFF containing a capture time,
// explicit offset, and synthetic GPS values. No actual user's image or location.
function cameraFixture(){
  const data=Buffer.alloc(256);
  data.write('II',0);data.writeUInt16LE(42,2);data.writeUInt32LE(8,4);
  const exif=38,gps=68,date=122,offset=142,lat=150,lon=174;
  const entry=(pos,tag,type,count,v)=>{data.writeUInt16LE(tag,pos);data.writeUInt16LE(type,pos+2);data.writeUInt32LE(count,pos+4);data.writeUInt32LE(v,pos+8)};
  data.writeUInt16LE(2,8);entry(10,0x8769,4,1,exif);entry(22,0x8825,4,1,gps);
  data.writeUInt16LE(2,exif);entry(exif+2,0x9003,2,20,date);entry(exif+14,0x9011,2,7,offset);
  data.writeUInt16LE(4,gps);entry(gps+2,1,2,2,78);entry(gps+14,2,5,3,lat);entry(gps+26,3,2,2,87);entry(gps+38,4,5,3,lon);
  data.write('2026:11:16 13:27:06\0',date,'ascii');data.write('-05:00\0',offset,'ascii');
  const rational=(at,nums)=>nums.forEach((n,i)=>{data.writeUInt32LE(n,at+i*8);data.writeUInt32LE(1,at+i*8+4)});
  rational(lat,[23,30,0]);rational(lon,[45,15,0]);
  const payload=Buffer.concat([Buffer.from('Exif\0\0'),data]);
  const marker=Buffer.alloc(4);marker.writeUInt16BE(0xffe1,0);marker.writeUInt16BE(payload.length+2,2);
  return Buffer.concat([Buffer.from([0xff,0xd8]),marker,payload,Buffer.from([0xff,0xd9])]);
}
test('extract EXIF original capture date/time, original offset and signed coordinates',async()=>{
 const actual=await parseCaptureBytes(cameraFixture());
 assert.match(actual.date,/Nov.*16.*2026|16.*Nov.*2026/);
 assert.match(actual.time,/1:27|13:27/);
 assert.equal(actual.offset,'UTC-05:00');
 assert.equal(actual.location,'23.5000° N, 45.2500° W');
 assert.deepEqual(actual.coordinates,{lat:23.5,lon:-45.25});
});
test('prefer an embedded human-readable place, preserve capture local time, ignore modifications',()=>{
 const v=formatCaptureTags({exif:{DateTimeOriginal:{description:'2025:08:12 18:20:30'},DateTime:{description:'2026:12:01 00:00:00'}},iptc:{City:{description:'Example City'},'Province/State':{description:'Example State'}},gps:{Latitude:1,Longitude:2}});
 assert.match(v.date,/Aug.*12.*2025|12.*Aug.*2025/);
 assert.match(v.time,/6:20|18:20/);assert.equal(v.location,'Example City, Example State');assert.equal(v.offset,'');
 assert.deepEqual(formatCaptureTags({exif:{DateTime:{description:'2026:12:01 00:00:00'}},gps:{Latitude:999,Longitude:2}}),{date:'',time:'',offset:'',location:''});
});
test('invalid metadata fails safely instead of guessing',async()=>{
 assert.deepEqual(await parseCaptureBytes(new Uint8Array([1,2,3])),{date:'',time:'',offset:'',location:''});
 assert.equal(formatCaptureTags({exif:{DateTimeOriginal:{description:'2026:02:31 23:59:59'}}}).date,'');
});

test('bounded streams parse responses without a content-length, and stop at the requested limit',async()=>{
 const bytes=Uint8Array.from([1,2,3,4,5,6]);
 let asked;
 const fetched=await fetchBounded('https://example.test/attachment',4,undefined,true,async(url,opts)=>{asked=opts;return new Response(bytes,{status:206})});
 assert.deepEqual([...new Uint8Array(fetched)],[1,2,3,4]);
 assert.equal(asked.headers.Range,'bytes=0-3');
 assert.equal(asked.credentials,'same-origin');
 assert.equal(await fetchBounded('https://example.test/attachment',4,undefined,true,async()=>new Response('',{status:403})),null);
});

test('only incomplete visible photographs block the caption queue',()=>{
  const img=(complete,box)=>({complete,getBoundingClientRect:()=>box});
  const inside={left:1,right:100,top:10,bottom:100,width:99,height:90};
  const outside={...inside,top:1000,bottom:1090};
  const hidden={...inside,width:0,height:0};
  const root=images=>({querySelectorAll:()=>images});
  assert.equal(visiblePhotosPending(root([img(false,inside)]),400,800),true);
  assert.equal(visiblePhotosPending(root([img(true,inside),img(false,outside),img(false,hidden)]),400,800),false);
});
