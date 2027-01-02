package com.adelechase.commonplace

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Private incremental SQLite FTS4 index. FTS stores keyed word digests, not
 * note bodies/paths or readable words. The random HMAC secret is AES-GCM wrapped
 * with an Android Keystore key. All I/O is called on the workspace worker.
 */
internal object VaultSearchIndex {
    enum class Area(val filename:String,val alias:String){
        REGULAR("commonplace-search-v1.db","commonplace-search-wrap-v1"),
        IMPORTS("commonplace-import-search-v1.db","commonplace-import-search-wrap-v1")
    }
    private val epochs=mutableMapOf(Area.REGULAR to 0L,Area.IMPORTS to 0L)
    data class Session(val scope:String,val epoch:Long,val key:ByteArray,val area:Area)
    data class Prepared(val session:Session,val indexed:Set<Long>,val skipped:Set<Long>)
    private fun file(context:Context,area:Area)=File(context.noBackupFilesDir,area.filename)
    fun scope(account:String,root:Long)=digest("vault-v1:"+account.lowercase(java.util.Locale.ROOT)+":"+root)
    private fun digest(value:String)=MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it)}
    private fun version(e:RemoteVaultCatalog.Entry)=digest("${e.parent}:${e.modified}:${e.created}:${e.size}:${e.fingerprint}:${e.path}"+if(RemoteVaultCatalog.beeJournal(e))":bee-journal-search-v1" else "")
    private fun eligible(area:Area,e:RemoteVaultCatalog.Entry)=if(area==Area.IMPORTS)RemoteVaultCatalog.importSearchCandidate(e) else RemoteVaultCatalog.contentSearchCandidate(e)
    private fun wrappingKey(area:Area,create:Boolean):SecretKey{
        val alias=area.alias
        val ks=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
        (ks.getKey(alias,null) as? SecretKey)?.let{return it}
        check(create){"Search key unavailable"}
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").run{
            init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
            generateKey()
        }
    }
    private fun wrap(area:Area,raw:ByteArray):ByteArray{
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,wrappingKey(area,true))
        return cipher.iv+cipher.doFinal(raw)
    }
    private fun unwrap(area:Area,blob:ByteArray):ByteArray{
        require(blob.size==60)
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,wrappingKey(area,false),GCMParameterSpec(128,blob.copyOfRange(0,12)))
        return cipher.doFinal(blob.copyOfRange(12,blob.size)).also{require(it.size==32)}
    }
    private fun open(context:Context,area:Area):SQLiteDatabase{
        return SQLiteDatabase.openOrCreateDatabase(file(context,area),null).apply{
            rawQuery("PRAGMA secure_delete=ON",null).use{it.moveToFirst()}
            execSQL("CREATE TABLE IF NOT EXISTS meta (scope TEXT NOT NULL, secret BLOB NOT NULL)")
            execSQL("CREATE TABLE IF NOT EXISTS docs (id INTEGER PRIMARY KEY, version TEXT NOT NULL, kind INTEGER NOT NULL)")
            execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts4(tokens, tokenize=simple)")
        }
    }
    // Vault/account changes clear both areas; the UI can explicitly clear one.
    @Synchronized fun clear(context:Context){
        Area.values().forEach{clear(context,it)}
    }
    @Synchronized fun clear(context:Context,area:Area){
        epochs[area]=(epochs[area]?:0L)+1
        val path=file(context,area)
        if(path.exists())check(SQLiteDatabase.deleteDatabase(path)){"Could not clear search index"} else SQLiteDatabase.deleteDatabase(path)
        KeyStore.getInstance("AndroidKeyStore").apply{load(null);if(containsAlias(area.alias))deleteEntry(area.alias)}
    }
    private fun remove(db:SQLiteDatabase,id:Long){
        db.execSQL("DELETE FROM terms WHERE docid=?",arrayOf(id))
        db.execSQL("DELETE FROM docs WHERE id=?",arrayOf(id))
    }
    /** Prune changed, deleted, moved or ineligible notes before returning results. */
    @Synchronized fun prepare(context:Context,scope:String,entries:List<RemoteVaultCatalog.Entry>,area:Area=Area.REGULAR):Prepared{
        var db=open(context,area)
        try{
            val prior=db.rawQuery("SELECT scope FROM meta LIMIT 1",null).use{if(it.moveToFirst())it.getString(0) else null}
            if(prior!=null&&prior!=scope){
                db.close();clear(context,area);db=open(context,area)
            }
            var key=db.rawQuery("SELECT secret FROM meta WHERE scope=?",arrayOf(scope)).use{if(it.moveToFirst())unwrap(area,it.getBlob(0)) else null}
            if(key==null){
                key=ByteArray(32).also{SecureRandom().nextBytes(it)}
                db.execSQL("INSERT INTO meta(scope,secret) VALUES(?,?)",arrayOf(scope,wrap(area,key)))
            }
            val byId=entries.filter{eligible(area,it)}.associateBy{it.id}
            val valid=HashSet<Long>();val skipped=HashSet<Long>()
            val stale=ArrayList<Long>()
            db.rawQuery("SELECT id,version,kind FROM docs",null).use{c->
                while(c.moveToNext()){
                    val id=c.getLong(0);val entry=byId[id]
                    if(entry==null||c.getString(1)!=version(entry))stale.add(id)
                    else if(c.getInt(2)==1)valid.add(id) else skipped.add(id)
                }
            }
            db.beginTransaction()
            try{stale.forEach{remove(db,it)};db.setTransactionSuccessful()}finally{db.endTransaction()}
            return Prepared(Session(scope,epochs[area]?:0L,key,area),valid,skipped)
        }finally{db.close()}
    }
    private fun current(context:Context,session:Session):SQLiteDatabase?{
        if(session.epoch!=(epochs[session.area]?:0L)||!file(context,session.area).exists())return null
        val db=open(context,session.area)
        val ok=db.rawQuery("SELECT 1 FROM meta WHERE scope=?",arrayOf(session.scope)).use{it.moveToFirst()}
        if(!ok){db.close();return null}
        return db
    }
    /** Returns false if the note cannot safely be indexed or the connection changed. */
    @Synchronized fun put(context:Context,session:Session,e:RemoteVaultCatalog.Entry,raw:String?):Boolean{
        // null = confirmed unsupported/oversized, not transient unavailable.
        if(!eligible(session.area,e))return false
        val restrictedBee=if(session.area==Area.IMPORTS)RemoteVaultCatalog.importSearchCandidate(e) else RemoteVaultCatalog.beeJournal(e)
        val terms=try{raw?.let{SearchIndexTokens.index(it,session.key,restrictedBee)}}catch(_:IllegalArgumentException){null}
        val db=current(context,session)?:return false
        try{
            db.beginTransaction()
            try{
                remove(db,e.id)
                db.execSQL("INSERT INTO docs(id,version,kind) VALUES(?,?,?)",arrayOf(e.id,version(e),if(terms!=null)1 else 0))
                if(terms!=null&&terms.isNotEmpty())db.execSQL("INSERT INTO terms(docid,tokens) VALUES(?,?)",arrayOf(e.id,terms))
                db.setTransactionSuccessful()
            }finally{db.endTransaction()}
            return terms!=null
        }finally{db.close()}
    }
    @Synchronized fun query(context:Context,session:Session,input:String):Set<Long>{
        val q=SearchIndexTokens.query(input,session.key)
        if(q.isBlank())return emptySet()
        val db=current(context,session)?:return emptySet()
        try{
            val ids=HashSet<Long>()
            db.rawQuery("SELECT docid FROM terms WHERE terms MATCH ?",arrayOf(q)).use{c->while(c.moveToNext())ids.add(c.getLong(0))}
            return ids
        }finally{db.close()}
    }
}
