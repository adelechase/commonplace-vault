package com.adelechase.commonplace;

import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.*;
import java.time.format.*;
import java.util.*;
import java.util.function.BooleanSupplier;
import javax.net.ssl.HttpsURLConnection;

/** Read-only Bee archive protocol. Durable checkpoints contain IDs and cursors, never transcript text. */
final class BeeArchiveImport {
    static final String HOST="https://api.developer.bee.amazon.dev";
    static final int MAX_RESPONSE=16_000_000, MAX_FILE=4_500_000, PAGE=20;
    static final String[] TYPES={"facts","conversations"};
    enum Outcome { CREATED, UPDATED, UNCHANGED, PRESERVED_EDIT }
    static final class Note {
        final String name,body;
        Note(String name,String body){this.name=name;this.body=body;}
    }
    static final class Expired extends IOException { Expired(){super("Bee change cursor expired.");} }
    interface Source { JSONObject get(String path)throws Exception; }
    interface Store { JSONObject read()throws Exception; void save(JSONObject state)throws Exception; }
    interface Sink { Outcome upsert(String type,Note note)throws Exception; }
    interface RecordObserver { void verified(String type,JSONObject record)throws Exception; }
    interface OpenConnection { URLConnection open(URL url)throws IOException; }
    static Source direct(String token,OpenConnection connection){
        if(token==null||!token.matches("[!-~]{16,8192}"))throw new IllegalArgumentException("Invalid Bee connection.");
        return path->{
            if(!path.matches("/v1/(me|changes(?:\\?cursor=[A-Za-z0-9%+._~-]+)?|(?:facts|conversations)(?:/[A-Za-z0-9_-]{1,120}|\\?limit=20(?:&cursor=[A-Za-z0-9%+._~-]+)?)?)"))
                throw new IOException("Invalid Bee archive request.");
            HttpsURLConnection c=(HttpsURLConnection)connection.open(new URL(HOST+path));
            try{
                c.setInstanceFollowRedirects(false);c.setUseCaches(false);
                c.setConnectTimeout(12000);c.setReadTimeout(20000);c.setRequestMethod("GET");
                c.setRequestProperty("Authorization","Bearer "+token);c.setRequestProperty("Accept","application/json");
                int status=c.getResponseCode();
                if(status==404)return null;
                if(status==401||status==403)throw new IOException("Bee authorization failed. Reconnect.");
                if(status==400&&path.startsWith("/v1/changes")){
                    try(InputStream err=c.getErrorStream()){
                        if(err!=null&&"cursor_too_old".equals(new JSONObject(read(err,65536)).optString("error")))throw new Expired();
                    }catch(JSONException ignored){}
                }
                if(status<200||status>=300)throw new IOException("Bee archive request failed (HTTP "+status+").");
                try(InputStream in=c.getInputStream()){return new JSONObject(read(in,MAX_RESPONSE));}
            }finally{c.disconnect();}
        };
    }
    private static String read(InputStream in,int max)throws IOException{
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] b=new byte[8192];int n;
        while((n=in.read(b))!=-1){if(n>max-out.size())throw new IOException("Bee response exceeds safe limit.");out.write(b,0,n);}
        return NoteWritePolicy.decode(out.toByteArray());
    }
    private static String id(Object x)throws IOException{
        if(x instanceof JSONObject)x=((JSONObject)x).opt("id");
        String s=x instanceof String||x instanceof Number?String.valueOf(x):"";
        if(!BeeConnectionClient.validId(s))throw new IOException("Unexpected Bee identifier.");
        return s;
    }
    private static String cursor(Object x)throws IOException{
        if(!(x instanceof String)||((String)x).isEmpty()||((String)x).length()>4096)throw new IOException("Unexpected Bee cursor.");
        return (String)x;
    }
    private static String q(String s)throws Exception{return URLEncoder.encode(s,"UTF-8");}
    private static JSONObject required(JSONObject o)throws IOException{if(o==null)throw new IOException("Bee response is missing.");return o;}
    private static JSONArray array(JSONObject o,String key)throws Exception{return required(o).getJSONArray(key);}
    static String localDay(Instant now){return now.atZone(ZoneId.of("America/New_York")).toLocalDate().toString();}
    static boolean due(JSONObject s,Instant now){
        return !"idle".equals(s.optString("phase"))||(!localDay(now).equals(s.optString("completedDay"))&&now.atZone(ZoneId.of("America/New_York")).getHour()>=5);
    }
    static JSONObject fresh(String account)throws JSONException{return new JSONObject().put("version",1).put("owner",account).put("phase","initial").put("queue",new JSONArray()).put("typeIndex",0);}
    static String stateMessage(JSONObject s){
        if("idle".equals(s.optString("phase")))return "Last successful import: "+s.optString("completedDay","—");
        if(s.optString("phase").isEmpty())return "Not yet imported.";
        return "Import pending · "+s.optLong("processed")+" records checked";
    }
    /** Small resumable batch: persist each page before writes and each acknowledged record afterwards.
        Never advance the change cursor until every requested detail has been verified/saved. */
    static boolean run(String account,Source source,Store store,Sink sink,BooleanSupplier active,Instant now,int batch,boolean force)throws Exception{
        return run(account,source,store,sink,active,now,batch,force,(type,record)->{});
    }
    static boolean run(String account,Source source,Store store,Sink sink,BooleanSupplier active,Instant now,int batch,boolean force,RecordObserver observer)throws Exception{
        if(!BeeConnectionClient.validId(account)||batch<1||batch>20)throw new IOException("Invalid import scope.");
        JSONObject s=store.read();if(s==null)s=fresh(account);
        if(s.optInt("version")!=1||!account.equals(s.optString("owner")))throw new IOException("Bee account changed. Reset import checkpoint in Settings.");
        if(!force&&!due(s,now))return true;
        if(!active.getAsBoolean())return false;
        if(!account.equals(id(required(source.get("/v1/me")))))throw new IOException("Bee account changed. Reconnect.");
        try{
            int processed=0;
            for(int loop=0;loop<64&&processed<batch&&active.getAsBoolean();loop++){
                String phase=s.getString("phase");JSONArray queue=s.getJSONArray("queue");
                if(queue.length()>0){
                    JSONObject entry=queue.getJSONObject(0);
                    String type=entry.getString("type"),record=id(entry.get("id"));
                    if(!Arrays.asList(TYPES).contains(type))throw new IOException("Invalid archived type.");
                    JSONObject detail=source.get("/v1/"+type+"/"+record);
                    if(!active.getAsBoolean())return false;
                    if(detail!=null){
                        JSONObject item=type.equals("conversations")?detail.optJSONObject("conversation"):detail.optJSONObject("fact");
                        if(item==null)item=detail;
                        if(!record.equals(id(item)))throw new IOException("Bee record identity mismatch.");
                        for(Note n:format(type,item)){if(!active.getAsBoolean())return false;sink.upsert(type,n);}
                        if(active.getAsBoolean())observer.verified(type,item);
                    }
                    JSONArray rest=new JSONArray();for(int i=1;i<queue.length();i++)rest.put(queue.get(i));
                    s.put("queue",rest).put("processed",s.optLong("processed")+1);store.save(s);processed++;
                    continue;
                }
                switch(phase){
                    case "idle":
                        s.put("phase","changes");store.save(s);break;
                    case "initial":{
                        JSONObject changes=required(source.get("/v1/changes"));
                        s.put("changeCursor",cursor(changes.get("next_cursor"))).put("phase","full").put("typeIndex",0);
                        store.save(s);break;
                    }
                    case "full":{
                        int at=s.getInt("typeIndex");
                        if(s.optBoolean("pageLoaded")){
                            if(s.has("nextListCursor"))s.put("listCursor",s.getString("nextListCursor"));
                            else{s.put("typeIndex",++at);s.remove("listCursor");}
                            s.remove("nextListCursor");s.put("pageLoaded",false);store.save(s);break;
                        }
                        if(at>=TYPES.length){s.put("phase","changes");store.save(s);break;}
                        if(at<0)throw new IOException("Invalid import checkpoint.");
                        String type=TYPES[at],previous=s.optString("listCursor","");
                        JSONObject page=required(source.get("/v1/"+type+"?limit="+PAGE+(previous.isEmpty()?"":"&cursor="+q(previous))));
                        JSONArray records=array(page,type);if(records.length()>1000)throw new IOException("Bee page exceeds safe limit.");
                        JSONArray entries=new JSONArray();Set<String> seen=new HashSet<>();
                        for(int i=0;i<records.length();i++){String rec=id(records.get(i));if(seen.add(rec))entries.put(new JSONObject().put("type",type).put("id",rec));}
                        Object next=page.opt("next_cursor");
                        if(next!=null&&next!=JSONObject.NULL&&!"".equals(next)){
                            String c=cursor(next);if(c.equals(previous))throw new IOException("Bee pagination did not advance.");
                            s.put("nextListCursor",c);
                        }
                        s.put("queue",entries).put("pageLoaded",true);store.save(s);break;
                    }
                    case "changes":{
                        if(s.has("pendingCursor")){
                            s.put("changeCursor",s.getString("pendingCursor")).put("phase","idle").put("completedDay",localDay(now));
                            s.remove("pendingCursor");store.save(s);return true;
                        }
                        String old=s.optString("changeCursor","");
                        JSONObject changes=required(source.get("/v1/changes"+(old.isEmpty()?"":"?cursor="+q(old))));
                        JSONArray entries=new JSONArray();Set<String> seen=new HashSet<>();
                        for(String type:TYPES){
                            JSONArray records=array(changes,type);if(records.length()>10000)throw new IOException("Bee changes exceed safe limit.");
                            for(int i=0;i<records.length();i++){String rec=id(records.get(i));if(seen.add(type+":"+rec))entries.put(new JSONObject().put("type",type).put("id",rec));}
                        }
                        s.put("pendingCursor",cursor(changes.get("next_cursor"))).put("queue",entries);store.save(s);break;
                    }
                    default:throw new IOException("Invalid import phase.");
                }
            }
            if(s.getJSONArray("queue").length()==0&&"changes".equals(s.optString("phase"))&&s.has("pendingCursor")){
                s.put("changeCursor",s.getString("pendingCursor")).put("phase","idle").put("completedDay",localDay(now));s.remove("pendingCursor");store.save(s);return true;
            }
            return false;
        }catch(Expired expired){store.save(fresh(account));return false;}
    }
    static String folder(String type){if("facts".equals(type))return "Facts";if("conversations".equals(type))return "Conversations";throw new IllegalArgumentException("Invalid archive category.");}
    static String sha(String text){
        try{byte[] hash=MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));StringBuilder b=new StringBuilder();for(byte x:hash)b.append(String.format(Locale.ROOT,"%02x",x&255));return b.toString();}
        catch(Exception e){throw new IllegalStateException(e);}
    }
    private static String managed(String text){return text+"\n<!-- commonplace-bee-sha256:"+sha(text)+" -->\n";}
    static boolean isManaged(String body){
        String marker="\n<!-- commonplace-bee-sha256:";int at=body.lastIndexOf(marker);
        return at>=0&&body.substring(at).equals(marker+sha(body.substring(0,at))+" -->\n");
    }
    static String revision(Note note){return note.name.substring(0,note.name.length()-3)+" - Bee revision "+sha(note.body).substring(0,16)+".md";}
    static boolean validName(String type,String name){
        String prefix="facts".equals(type)?"Fact":("conversations".equals(type)?"Conversation":"");
        return !prefix.isEmpty()&&name.matches(prefix+" [A-Za-z0-9_-]{1,120}(?: - source part [0-9]{4})?(?: - Bee revision [0-9a-f]{16})?\\.md");
    }
    private static String quote(String s){
        StringBuilder b=new StringBuilder("\"");
        for(int i=0;i<s.length();i++){char c=s.charAt(i);switch(c){
            case '"':b.append("\\\"");break;
            case '\\':b.append("\\\\");break;
            case '\b':b.append("\\b");break;
            case '\f':b.append("\\f");break;
            case '\n':b.append("\\n");break;
            case '\r':b.append("\\r");break;
            case '\t':b.append("\\t");break;
            default:if(c<32||Character.isHighSurrogate(c)&&(i+1>=s.length()||!Character.isLowSurrogate(s.charAt(i+1)))||Character.isLowSurrogate(c)&&(i==0||!Character.isHighSurrogate(s.charAt(i-1))))b.append(String.format(Locale.ROOT,"\\u%04x",(int)c));else b.append(c);
        }}return b.append('"').toString();
    }
    static String canonical(Object x,int depth)throws JSONException{
        if(depth>64)throw new JSONException("Bee source nesting exceeds safe limit.");
        if(x==null||x==JSONObject.NULL)return "null";
        if(x instanceof JSONObject){
            JSONObject o=(JSONObject)x;List<String> keys=new ArrayList<>();Iterator<String> it=o.keys();while(it.hasNext())keys.add(it.next());
            // JSON.stringify uses ascending integer-index keys before lexical non-index keys.
            keys.sort((a,b)->{Long aa=index(a),bb=index(b);if(aa!=null&&bb!=null)return Long.compare(aa,bb);if(aa!=null)return -1;if(bb!=null)return 1;return a.compareTo(b);});
            if(keys.isEmpty())return "{}";
            StringJoiner j=new StringJoiner(",\n","{\n","\n"+repeat("  ",depth)+"}");
            for(String k:keys)j.add(repeat("  ",depth+1)+quote(k)+": "+canonical(o.get(k),depth+1));return j.toString();
        }
        if(x instanceof JSONArray){
            JSONArray a=(JSONArray)x;if(a.length()==0)return "[]";StringJoiner j=new StringJoiner(",\n","[\n","\n"+repeat("  ",depth)+"]");
            for(int i=0;i<a.length();i++)j.add(repeat("  ",depth+1)+canonical(a.get(i),depth+1));return j.toString();
        }
        if(x instanceof String)return quote((String)x);
        if(x instanceof Boolean)return x.toString();
        if(x instanceof Number)return JSONObject.numberToString((Number)x);
        throw new JSONException("Unsupported source value.");
    }
    private static String repeat(String s,int n){StringBuilder b=new StringBuilder(s.length()*n);for(int i=0;i<n;i++)b.append(s);return b.toString();}
    private static Long index(String s){try{long n=Long.parseLong(s);return n>=0&&n<4294967295L&&Long.toString(n).equals(s)?n:null;}catch(Exception e){return null;}}
    private static String iso(Object value){
        if(value==null||value==JSONObject.NULL||"".equals(value))return "";
        try{Instant i=value instanceof Number?Instant.ofEpochMilli(((Number)value).longValue()):parseDate(String.valueOf(value));return new DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(i);}
        catch(Exception e){return "";}
    }
    private static Instant parseDate(String s){try{return Instant.parse(s);}catch(Exception e){try{return OffsetDateTime.parse(s).toInstant();}catch(Exception x){return LocalDate.parse(s).atStartOfDay(ZoneOffset.UTC).toInstant();}}}
    private static String fenced(String s,String language){
        int max=2,run=0;for(int i=0;i<s.length();i++){run=s.charAt(i)=='`'?run+1:0;max=Math.max(max,run);}
        String f=repeat("`",max+1);return f+language+"\n"+s+"\n"+f+"\n";
    }
    private static void section(StringBuilder b,String name,Object value)throws JSONException{
        if(value==null||value==JSONObject.NULL||"".equals(value))return;
        b.append("## ").append(name).append("\n\n").append(value instanceof String?(String)value:fenced(canonical(value,0),"json")).append("\n\n");
    }
    private static String clean(String s){String c=s.replaceAll("[\\x00-\\x1f\\x7f]"," ").trim();return c.substring(0,Math.min(180,c.length()));}
    static List<Note> format(String type,JSONObject item)throws Exception{
        String id=id(item),label=folder(type).equals("Facts")?"Fact":"Conversation",name=label+" "+id;
        String day="";for(String key:new String[]{"date_time","start_time","generated_at","created_at","updated_at"}){String v=iso(item.opt(key));if(!v.isEmpty()){day=v.substring(0,10);break;}}
        StringBuilder b=new StringBuilder("---\nsource: bee\nbee_type: "+type+"\nbee_id: "+quote(id)+"\nprivacy: restricted\n"+(day.isEmpty()?"":"created: "+day+"\n")+"---\n# "+label+(day.isEmpty()?"":" · "+day)+"\n\n");
        if(type.equals("facts")){section(b,"Text",item.opt("text"));section(b,"Status",item.optBoolean("confirmed")?"Confirmed":"Unconfirmed");}
        else{
            section(b,"Short summary",item.opt("short_summary"));section(b,"Summary",item.opt("summary"));
            JSONArray trans=item.optJSONArray("transcriptions");if(trans!=null)for(int i=0;i<trans.length();i++){
                JSONObject t=trans.getJSONObject(i);JSONArray utter=t.optJSONArray("utterances");if(utter==null||utter.length()==0)continue;
                StringJoiner lines=new StringJoiner("\n");for(int j=0;j<utter.length();j++){
                    JSONObject u=utter.getJSONObject(j);StringJoiner line=new StringJoiner(" · ");String time=iso(u.opt("spoken_at")),speaker=clean(u.optString("speaker","")),text=u.optString("text","");
                    if(!time.isEmpty())line.add(time);line.add(speaker.isEmpty()?"Speaker":speaker);if(!text.isEmpty())line.add(text);lines.add(line.toString());
                }
                section(b,"Transcript "+t.optString("id",""),fenced(lines.toString(),"text"));
            }
        }
        String raw=canonical(item,0),readable=b.toString(),full=readable+"## Complete source record\n\n"+fenced(raw,"json");
        List<Note> out=new ArrayList<>();
        if(full.getBytes(StandardCharsets.UTF_8).length<=MAX_FILE-100){out.add(new Note(name+".md",managed(full)));return out;}
        List<String> parts=new ArrayList<>();for(int at=0;at<raw.length();){int end=Math.min(at+500000,raw.length());if(end<raw.length()&&Character.isHighSurrogate(raw.charAt(end-1)))end--;parts.add(raw.substring(at,end));at=end;}
        int end=Math.min(readable.length(),300000);if(end<readable.length()&&end>0&&Character.isHighSurrogate(readable.charAt(end-1)))end--;
        out.add(new Note(name+".md",managed(readable.substring(0,end)+"\n\n## Source record\n\nComplete source record split into "+parts.size()+" numbered parts. Concatenate their fenced contents in order to recover the JSON.\n")));
        for(int i=0;i<parts.size();i++)out.add(new Note(name+" - source part "+String.format(Locale.ROOT,"%04d",i+1)+".md",managed("# "+name+" · source part "+(i+1)+" of "+parts.size()+"\n\n"+fenced(parts.get(i),"text"))));
        return out;
    }
}
