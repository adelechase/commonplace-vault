// Shared allowlist. Never serve HTML, SVG or executable files from the app origin.
export const MAX_ATTACHMENT=25*1024*1024;
export const ATTACHMENT_FOLDER='10 Attachments';
const types={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',avif:'image/avif',heic:'image/heic',heif:'image/heif',pdf:'application/pdf',epub:'application/epub+zip',mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',ogg:'audio/ogg'};
export const fileType=name=>{const value=String(name);if(!value.includes('.'))return null;const ext=value.split('.').pop().toLowerCase();return Object.hasOwn(types,ext)?types[ext]:null};
export const validName=name=>typeof name==='string'&&name.length<=180&&name===name.trim()&&!name.startsWith('.')&&!/[\\/\u0000-\u001f\u007f\[\]#|]/.test(name)&&!!fileType(name);
export function attachmentType(file){
  if(!file||file.trashed||file.name?.startsWith('.')||file.mimeType?.startsWith('application/vnd.google-apps.'))return null;
  const type=fileType(file.name);
  if(!type)return null;
  // Drive sometimes recognizes an uploaded file as octet-stream or ZIP. The
  // response always uses the safe allowlisted type, never arbitrary upstream headers.
  return type;
}
export function previewKind(name){
  const t=fileType(name)||'';
  if(/^image\/(jpeg|png|gif|webp|avif)$/.test(t))return 'image';
  if(t.startsWith('video/'))return 'video';
  if(t.startsWith('audio/'))return 'audio';
  if(t==='application/pdf')return 'pdf';
  return 'download';
}
export function validSignature(type,bytes){
  const prefix=(offset,s)=>[...s].every((c,i)=>bytes[offset+i]===c.charCodeAt(0));
  switch(type){
    case 'image/jpeg':return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    case 'image/png':return bytes[0]===137&&prefix(1,'PNG')&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10;
    case 'image/gif':return prefix(0,'GIF87a')||prefix(0,'GIF89a');
    case 'image/webp':return prefix(0,'RIFF')&&prefix(8,'WEBP');
    case 'image/avif':case 'image/heic':case 'image/heif':case 'video/mp4':case 'audio/mp4':return prefix(4,'ftyp');
    case 'video/quicktime':return ['ftyp','moov','mdat','wide'].some(s=>prefix(4,s));
    case 'video/webm':return bytes[0]===26&&bytes[1]===69&&bytes[2]===223&&bytes[3]===163;
    case 'application/pdf':return prefix(0,'%PDF-');
    case 'application/epub+zip':return prefix(0,'PK')&&bytes[2]===3&&bytes[3]===4;
    case 'audio/mpeg':return prefix(0,'ID3')||bytes[0]===255&&(bytes[1]&224)===224;
    case 'audio/wav':return prefix(0,'RIFF')&&prefix(8,'WAVE');
    case 'audio/ogg':return prefix(0,'OggS');
    default:return false;
  }
}
export function attachmentLink(path){return '[['+path+']]'}
export function formatSize(size){const n=Number(size);return Number.isFinite(n)&&n>=0?n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB':''}
