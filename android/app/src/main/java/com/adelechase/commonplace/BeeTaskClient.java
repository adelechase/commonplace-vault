package com.adelechase.commonplace;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

/** Direct, owner-authorized Bee developer API; no proxy, redirect, telemetry or AI. */
final class BeeTaskClient {
    private static final String BASE="https://api.developer.bee.amazon.dev";
    private static final int MAX_BYTES=4*1024*1024;
    interface Transport {JSONObject call(String method,String path,JSONObject body)throws Exception;}
    static final class Todo {
        final String id,text,created;
        final boolean completed;
        Todo(String id,String text,boolean completed,String created){this.id=id;this.text=text;this.completed=completed;this.created=created;}
    }
    static final class PageResult {
        final List<Todo> items;final boolean partial;
        PageResult(List<Todo> items,boolean partial){this.items=items;this.partial=partial;}
    }
    private final Transport transport;
    BeeTaskClient(Transport transport){this.transport=transport;}
    static BeeTaskClient direct(String token){
        if(token==null||token.length()<16||token.length()>8192||!token.matches("[!-~]+"))throw new IllegalArgumentException("Enter a valid Bee developer token.");
        return new BeeTaskClient((method,path,body)->{
            // All paths are generated locally from validated IDs and encoded cursors.
            if(!path.matches("^/v1/(?:me|todos(?:/[A-Za-z0-9_-]{1,120})?(?:\\?[^#\\r\\n]+)?)$"))throw new IOException("Unsupported Bee request.");
            HttpsURLConnection conn=(HttpsURLConnection)new URL(BASE+path).openConnection();
            try{
                conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);conn.setConnectTimeout(12000);conn.setReadTimeout(15000);
                conn.setRequestMethod(method);conn.setRequestProperty("Authorization","Bearer "+token);conn.setRequestProperty("Accept","application/json");
                if(body!=null){
                    byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);conn.setDoOutput(true);conn.setRequestProperty("Content-Type","application/json");
                    conn.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=conn.getOutputStream()){out.write(bytes);}
                }
                int status=conn.getResponseCode();
                if(status==401||status==403)throw new IOException("Bee authorization failed. Reconnect with your own developer token.");
                if(status<200||status>=300)throw new IOException("Bee request failed (HTTP "+status+").");
                try(InputStream in=conn.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] b=new byte[8192];int n;while((n=in.read(b))!=-1){if(out.size()+n>MAX_BYTES)throw new IOException("Bee response too large.");out.write(b,0,n);}
                    return new JSONObject(NoteWritePolicy.decode(out.toByteArray()));
                }
            }finally{conn.disconnect();}
        });
    }
    static boolean validId(String id){return id!=null&&id.matches("[A-Za-z0-9_-]{1,120}");}
    private static String id(JSONObject o)throws Exception{
        Object raw=o.get("id");String id=raw instanceof String||raw instanceof Number?String.valueOf(raw):"";
        if(!validId(id))throw new IOException("Unexpected Bee identifier.");return id;
    }
    String profile()throws Exception{return id(transport.call("GET","/v1/me",null));}
    private void verify(String expected)throws Exception{if(!validId(expected)||!profile().equals(expected))throw new IOException("Bee account changed. Reconnect before continuing.");}
    private static Todo todo(JSONObject raw)throws Exception{
        JSONObject o=raw.optJSONObject("todo");if(o==null)o=raw;
        String text=o.getString("text");if(!(o.get("completed") instanceof Boolean)||text.length()>50000)throw new IOException("Unexpected Bee todo.");
        String created="";
        Object value=o.opt("created_at");
        try{
            if(value instanceof Number){long n=((Number)value).longValue();created=Instant.ofEpochMilli(n>100000000000L?n:n*1000).atZone(ZoneId.systemDefault()).toLocalDate().toString();}
            else if(value instanceof String){String v=(String)value;created=Instant.parse(v).atZone(ZoneId.systemDefault()).toLocalDate().toString();}
        }catch(Exception ignored){}
        return new Todo(id(o),text,o.getBoolean("completed"),created);
    }
    PageResult list(String account)throws Exception{
        verify(account);Map<String,Todo> items=new LinkedHashMap<>();Set<String> seen=new HashSet<>();String cursor=null;long totalChars=0;
        for(int i=0;i<50;i++){
            String path="/v1/todos?limit=50"+(cursor==null?"":"&cursor="+URLEncoder.encode(cursor,"UTF-8"));
            JSONObject page=transport.call("GET",path,null);JSONArray a=page.getJSONArray("todos");
            if(a.length()>200)throw new IOException("Unexpected Bee page size.");
            for(int j=0;j<a.length();j++){
                Todo t=todo(a.getJSONObject(j));Todo prior=items.get(t.id);
                long next=totalChars+t.text.length()-(prior==null?0:prior.text.length());
                if(next>2_000_000L||prior==null&&items.size()>=2500)return new PageResult(new ArrayList<>(items.values()),true);
                totalChars=next;items.put(t.id,t);
            }
            cursor=page.isNull("next_cursor")?null:page.optString("next_cursor",null);
            if(cursor==null||cursor.isEmpty())return new PageResult(new ArrayList<>(items.values()),false);
            if(cursor.length()>4096||!seen.add(cursor))throw new IOException("Invalid Bee pagination.");
        }
        return new PageResult(new ArrayList<>(items.values()),true);
    }
    Todo setCompleted(String account,String todoId,boolean target)throws Exception{
        verify(account);if(!validId(todoId))throw new IOException("Invalid task identifier.");
        String path="/v1/todos/"+todoId;
        Todo before=todo(transport.call("GET",path,null));if(!before.id.equals(todoId))throw new IOException("Bee returned a different task.");
        if(before.completed!=target){
            try{transport.call("PUT",path,new JSONObject().put("completed",target));}catch(Exception ignored){/* Verify even if the response was lost; never resend automatically. */}
        }
        Todo after=todo(transport.call("GET",path,null));
        if(!after.id.equals(todoId)||after.completed!=target)throw new IOException("Bee did not confirm the change. Refresh before retrying.");
        return after;
    }
}
