package com.adelechase.commonplace;

import java.io.*;
import java.net.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Owner-authorized, read-only Bee profile verification. No to-do API. */
final class BeeConnectionClient {
    private static final String PROFILE = "https://api.developer.bee.amazon.dev/v1/me";
    interface Transport { JSONObject profile() throws Exception; }
    private final Transport transport;
    BeeConnectionClient(Transport transport){ this.transport=transport; }
    static BeeConnectionClient direct(String token){
        if(token==null||token.length()<16||token.length()>8192||!token.matches("[!-~]+"))
            throw new IllegalArgumentException("Enter a valid Bee developer token.");
        return new BeeConnectionClient(()->{
            HttpsURLConnection conn=(HttpsURLConnection)new URL(PROFILE).openConnection();
            try{
                conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
                conn.setConnectTimeout(12000);conn.setReadTimeout(15000);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Authorization","Bearer "+token);
                conn.setRequestProperty("Accept","application/json");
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
        Object raw=transport.profile().get("id");
        String id=raw instanceof String||raw instanceof Number?String.valueOf(raw):"";
        if(!validId(id))throw new IOException("Unexpected Bee identifier.");
        return id;
    }
}
