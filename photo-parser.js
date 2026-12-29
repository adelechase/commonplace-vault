// Loaded on demand only after the visible photographs have loaded.
import {createReader,tagFilter} from 'exifreader/core';
import {jpeg,tiff,png,heic,avif,webp} from 'exifreader/formats';
import {exif,gps,xmp,iptc} from 'exifreader/groups';

const reader=createReader({formats:[jpeg,tiff,png,heic,avif,webp],groups:typeof DOMParser==="function"?[exif,gps,xmp,iptc]:[exif,gps,iptc],tagFilter});
const filters={exif:['DateTimeOriginal','OffsetTimeOriginal','GPSLatitude','GPSLatitudeRef','GPSLongitude','GPSLongitudeRef'],gps:true,xmp:['DateTimeOriginal','DateCreated','City','State','Country','Location','Sublocation'],iptc:['Date Created','Time Created','City','Province/State','Country/Primary Location Name','Sub-location']};
export async function readCaptureTags(bytes){
  return reader.load(bytes,{expanded:true,includeTags:filters});
}
