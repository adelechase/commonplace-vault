package com.adelechase.commonplace

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** A single recoverable draft per account/vault. No plaintext on disk or in backups. */
internal object NoteDraftStore {
    data class Draft(val id:String,val parent:Long,val title:String,val text:String,
                     val baseline:String,val original:RemoteVaultCatalog.Entry?)
    private const val alias="commonplace-note-drafts-v1"
    private const val MAX_BLOB=4*1024*1024
    private val io=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    fun scope(account:String,root:Long):String=MessageDigest.getInstance("SHA-256")
        .digest((account.trim().lowercase(Locale.ROOT)+"\u0000"+root).toByteArray(Charsets.UTF_8))
        .joinToString(""){"%02x".format(it.toInt() and 255)}
    private fun file(context:Context,scope:String):AtomicFile {
        require(scope.matches(Regex("[0-9a-f]{64}")))
        return AtomicFile(File(context.noBackupFilesDir,"note-draft-$scope.enc"))
    }
    private fun key(create:Boolean):SecretKey {
        val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (ks.getKey(alias,null) as? SecretKey)?.let{return it}
        check(create)
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").run{
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());generateKey()
        }
    }
    private fun aad(scope:String)=("commonplace-draft-v1:"+scope).toByteArray(Charsets.UTF_8)
    private fun encode(d:Draft):ByteArray {
        require(d.title.length<=1024&&d.text.length<=NoteWritePolicy.MAX_BYTES&&d.baseline.length<=NoteWritePolicy.MAX_BYTES)
        val e=d.original
        val original=e?.let{JSONObject().put("id",it.id).put("parent",it.parent).put("name",it.name).put("path",it.path)
            .put("size",it.size).put("modified",it.modified).put("created",it.created).put("fingerprint",it.fingerprint)}
        return JSONObject().put("id",d.id).put("parent",d.parent).put("title",d.title).put("text",d.text)
            .put("baseline",d.baseline).put("original",original?:JSONObject.NULL).toString().toByteArray(Charsets.UTF_8)
    }
    private fun decode(raw:ByteArray):Draft {
        val o=JSONObject(NoteWritePolicy.decode(raw));val e=o.optJSONObject("original")?.let{
            RemoteVaultCatalog.Entry(it.getLong("id"),it.getLong("parent"),it.getString("name"),it.getString("path"),false,
                it.getLong("size"),it.getLong("modified"),it.getLong("created"),false,false,it.getString("fingerprint"))
        }
        require(e==null||(NoteWritePolicy.editable(e)&&e.fingerprint.isNotEmpty()))
        val d=Draft(o.getString("id"),o.getLong("parent"),o.getString("title"),o.getString("text"),o.getString("baseline"),e)
        require(d.title.length<=1024&&d.text.length<=NoteWritePolicy.MAX_BYTES&&d.baseline.length<=NoteWritePolicy.MAX_BYTES)
        return d
    }
    private fun read(context:Context,scope:String):Draft? {
        val f=file(context,scope)
        // AtomicFile recovers a partially interrupted rename when opened.
        if(!f.baseFile.exists()&&!File(f.baseFile.path+".bak").exists())return null
        val blob=f.openRead().use{stream->
            require(stream.channel.size() in 29L..MAX_BLOB.toLong());stream.readBytes()
        }
        require(blob.size in 29..MAX_BLOB&&blob[0]==1.toByte())
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,key(false),GCMParameterSpec(128,blob.copyOfRange(1,13)));cipher.updateAAD(aad(scope))
        val raw=cipher.doFinal(blob.copyOfRange(13,blob.size))
        return try{decode(raw)}finally{raw.fill(0)}
    }
    private fun write(context:Context,scope:String,d:Draft){
        val raw=encode(d);val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,key(true));cipher.updateAAD(aad(scope))
        val encrypted=try{cipher.doFinal(raw)}finally{raw.fill(0)}
        require(cipher.iv.size==12&&encrypted.size+13<=MAX_BLOB)
        val f=file(context,scope);val out=f.startWrite()
        try{out.write(1);out.write(cipher.iv);out.write(encrypted);f.finishWrite(out)}
        catch(e:Exception){f.failWrite(out);throw e}
    }
    fun load(context:Context,scope:String,done:(Result<Draft?>)->Unit){
        val app=context.applicationContext
        io.execute{val result=runCatching{read(app,scope)};main.post{done(result)}}
    }
    fun save(context:Context,scope:String,d:Draft,done:(Boolean)->Unit){
        val app=context.applicationContext
        io.execute{val ok=runCatching{write(app,scope,d)}.isSuccess;main.post{done(ok)}}
    }
    /** Only invoked by an explicit discard confirmation for an unreadable file. */
    fun discardUnreadable(context:Context,scope:String,done:(Boolean)->Unit){
        val app=context.applicationContext
        io.execute{val ok=runCatching{val f=file(app,scope);f.delete();check(!f.baseFile.exists()&&!File(f.baseFile.path+".bak").exists())}.isSuccess;main.post{done(ok)}}
    }
    fun clear(context:Context,scope:String,id:String,done:(Boolean)->Unit){
        val app=context.applicationContext
        io.execute{
            val ok=runCatching{
                val d=read(app,scope)
                if(d!=null&&d.id==id){file(app,scope).delete();check(read(app,scope)==null)}
                else check(d==null)
            }.isSuccess
            main.post{done(ok)}
        }
    }
}
