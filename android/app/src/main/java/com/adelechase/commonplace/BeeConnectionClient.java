package com.adelechase.commonplace;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Owner-authorized profile and explicitly selected task completion only. No task list or automatic import. */
final class BeeConnectionClient {
    private static final String BASE = "https://api.developer.bee.amazon.dev";
    interface Transport { JSONObject call(String method,String path,JSONObject body) throws Exception; }
    private final Transport transport;
    BeeConnectionClient(Transport transport){ this.transport=transport; }
    static BeeConnectionClient direct(String token){
        if(token==null||token.length()<16||token.length()>8192||!token.matches("[!-~]+"))
            throw new IllegalArgumentException("Enter a valid Bee developer token.");
        return new BeeConnectionClient((method,path,body)->{
            boolean profile="GET".equals(method)&&"/v1/me".equals(path)&&body==null;
            boolean task=path.matches("/v1/todos/[A-Za-z0-9_-]{1,120}")&&
                ("GET".equals(method)&&body==null||"PUT".equals(method)&&body!=null&&body.length()==1&&body.opt("completed") instanceof Boolean);
            if(!profile&&!task)throw new IOException("Unsupported Bee request.");
            HttpsURLConnection conn=(HttpsURLConnection)new URL(BASE+path).openConnection();
            try{
                conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
                conn.setConnectTimeout(12000);conn.setReadTimeout(15000);
                conn.setRequestMethod(method);
                conn.setRequestProperty("Authorization","Bearer "+token);
                conn.setRequestProperty("Accept","application/json");
                if(body!=null){
                    byte[] bytes=body.toString().getBytes(StandardCharsets.UTF_8);conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type","application/json");conn.setFixedLengthStreamingMode(bytes.length);
                    try(OutputStream out=conn.getOutputStream()){out.write(bytes);}
                }
                int status=conn.getResponseCode();
                if(status==401||status==403)throw new IOException("Bee authorization failed. Reconnect with your own developer token.");
                if(status<200||status>=300)throw new IOException("Bee request failed (HTTP "+status+").");
                try(InputStream in=conn.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] b=new byte[8192];int n;
                    while((n=in.read(b))!=-1){if(out.size()+n>1024*1024)throw new IOException("Bee response too large.");out.write(b,0,n);}
                    return new JSONObject(NoteWritePolicy.decode(out.toByteArray()));
                }
            }finally{conn.disconnect();}
        });
    }
    static boolean validId(String id){return id!=null&&id.matches("[A-Za-z0-9_-]{1,120}");}
    String profile()throws Exception{
        return id(transport.call("GET","/v1/me",null));
    }
    private static String id(JSONObject object)throws Exception{
        Object raw=object.get("id");
        String id=raw instanceof String||raw instanceof Number?String.valueOf(raw):"";
        if(!validId(id))throw new IOException("Unexpected Bee identifier.");
        return id;
    }
    private static boolean completed(JSONObject response,String expectedId)throws Exception{
        JSONObject todo=response.optJSONObject("todo");if(todo==null)todo=response;
        if(!expectedId.equals(id(todo))||!(todo.get("completed") instanceof Boolean))
            throw new IOException("Unexpected Bee task status.");
        return todo.getBoolean("completed");
    }
    // Only invoked by an explicit checkbox action on a canonical existing task.
    // Verify ownership and task identity before any write, and confirm provider state
    // after it. Never retry the PUT blindly, even if the response was lost.
    void setCompleted(String expectedAccount,String taskId,boolean desired)throws Exception{
        if(!validId(expectedAccount)||!expectedAccount.equals(profile()))throw new IOException("Bee account changed. Reconnect first.");
        if(!validId(taskId))throw new IOException("Invalid Bee task identifier.");
        String path="/v1/todos/"+taskId;
        boolean before=completed(transport.call("GET",path,null),taskId);
        if(before!=desired){
            try{transport.call("PUT",path,new JSONObject().put("completed",desired));}
            catch(Exception ignored){/* Verify provider even if the PUT response was lost. */}
        }
        if(completed(transport.call("GET",path,null),taskId)!=desired)
            throw new IOException("Bee did not confirm the requested status.");
    }
}
