package com.adelechase.commonplace

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypted, account/vault scoped cursor metadata. Never stores Bee source text. */
internal class BeeArchiveState(context:Context,private val scope:String):BeeArchiveImport.Store {
    private val file=AtomicFile(File(context.noBackupFilesDir,"bee-archive-$scope.enc"))
    private val alias="commonplace-bee-archive-state-v1"
    init{require(scope.matches(Regex("[0-9a-f]{64}")))}
    private fun key(create:Boolean):SecretKey {
        val keys=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (keys.getKey(alias,null) as? SecretKey)?.let{return it}
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").run{
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());generateKey()
        }
    }
    private fun aad()="commonplace-bee-archive:$scope".toByteArray(Charsets.UTF_8)
    @Synchronized override fun read():JSONObject?{
        if(!file.baseFile.exists()&&!File(file.baseFile.path+".bak").exists())return null
        val blob=file.openRead().use{require(it.channel.size() in 29L..5_000_000L);it.readBytes()}
        require(blob[0]==1.toByte())
        val c=Cipher.getInstance("AES/GCM/NoPadding").apply{
            init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,blob.copyOfRange(1,13)));updateAAD(aad())
        }
        val raw=c.doFinal(blob.copyOfRange(13,blob.size))
        return try{JSONObject(NoteWritePolicy.decode(raw))}finally{raw.fill(0)}
    }
    @Synchronized override fun save(state:JSONObject){
        val c=Cipher.getInstance("AES/GCM/NoPadding").apply{init(Cipher.ENCRYPT_MODE,key(true));updateAAD(aad())}
        val bytes=state.toString().toByteArray(Charsets.UTF_8)
        val encrypted=try{require(bytes.size<=4_900_000);c.doFinal(bytes)}finally{bytes.fill(0)}
        require(c.iv.size==12)
        val output=file.startWrite()
        try{output.write(1);output.write(c.iv);output.write(encrypted);file.finishWrite(output)}
        catch(e:Exception){file.failWrite(output);throw e}
    }
}
