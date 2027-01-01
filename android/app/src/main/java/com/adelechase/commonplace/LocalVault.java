package com.adelechase.commonplace;

import android.content.Context;
import android.util.AtomicFile;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;

/** Isolated, app-private draft storage; failed saves never replace the previous version. */
final class LocalVault {
    private final AtomicFile file;
    LocalVault(Context context){file=new AtomicFile(new File(context.getFilesDir(),"native-vault-v1.json"));}
    VaultData read() throws Exception{
        if(!file.getBaseFile().exists()&&!new File(file.getBaseFile().getPath()+".bak").exists())return new VaultData();
        return VaultData.read(new JSONObject(new String(file.readFully(),StandardCharsets.UTF_8)));
    }
    void write(VaultData data)throws Exception{
        byte[] payload=data.toJson().toString().getBytes(StandardCharsets.UTF_8);
        FileOutputStream out=file.startWrite();
        try{out.write(payload);file.finishWrite(out);}catch(Exception e){file.failWrite(out);throw e;}
    }
}
