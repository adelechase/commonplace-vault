package com.adelechase.commonplace

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** A user-entered developer token, encrypted on this device and bound to the selected vault. */
internal class BeeCredentialStore(context:Context,private val scope:String){
    data class State(val token:String,val account:String){override fun toString()="Bee connection (protected)"}
    private val file=AtomicFile(File(context.noBackupFilesDir,"bee-connection-$scope.enc"))
    private val alias="commonplace-bee-token-v1"
    init{require(scope.matches(Regex("[0-9a-f]{64}")))}
    private fun key(create:Boolean):SecretKey{
        val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (ks.getKey(alias,null) as? SecretKey)?.let{return it}
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").run{
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());generateKey()
        }
    }
    private fun aad()=("commonplace-bee-token:"+scope).toByteArray(Charsets.UTF_8)
    fun read():State?{
        if(!file.baseFile.exists()&&!File(file.baseFile.path+".bak").exists())return null
        val blob=file.openRead().use{require(it.channel.size() in 29L..65536L);it.readBytes()}
        require(blob[0]==1.toByte())
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,blob.copyOfRange(1,13)));cipher.updateAAD(aad())
        val raw=cipher.doFinal(blob.copyOfRange(13,blob.size))
        return try{
            val o=JSONObject(NoteWritePolicy.decode(raw));val s=State(o.getString("token"),o.getString("account"))
            require(BeeConnectionClient.validId(s.account)&&s.token.length in 16..8192);s
        }finally{raw.fill(0)}
    }
    fun save(s:State){
        require(BeeConnectionClient.validId(s.account)&&s.token.length in 16..8192)
        val raw=JSONObject().put("account",s.account).put("token",s.token).toString().toByteArray(Charsets.UTF_8)
        val cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key(true));cipher.updateAAD(aad())
        val encrypted=try{cipher.doFinal(raw)}finally{raw.fill(0)}
        require(cipher.iv.size==12)
        val out=file.startWrite()
        try{out.write(1);out.write(cipher.iv);out.write(encrypted);file.finishWrite(out)}catch(e:Exception){file.failWrite(out);throw e}
    }
    fun forget(){file.delete();check(!file.baseFile.exists()&&!File(file.baseFile.path+".bak").exists()&&!File(file.baseFile.path+".new").exists())}
}
