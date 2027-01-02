package com.adelechase.commonplace

import android.content.Context
import nz.mega.sdk.*
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** Dedicated, tightly scoped writer for exactly the two Bee archive categories.
 * Ordinary note editing remains restricted. No deletes, moves, shares or arbitrary paths. */
internal class MegaBeeArchiveSink(
    private val context:Context,private val api:MegaApiAndroid,private val root:Long,
    private val account:String,private val active:()->Boolean
):BeeArchiveImport.Sink {
    private var verifiedVersions=false
    private fun demand(){
        if(!active()||!MegaRuntime.matches(api,root)||!api.myEmail.equals(account,ignoreCase=true)||api.isLoggedIn()<=0)
            throw IOException("Selected vault changed or import paused.")
    }
    private data class Reply(val code:Int,val flag:Boolean,val nodeHandle:Long)
    private fun request(run:(MegaRequestListenerInterface)->Unit):Reply{
        demand()
        val result=AtomicReference<Reply>()
        val latch=CountDownLatch(1)
        run(object:MegaRequestListenerInterface{
            override fun onRequestStart(a:MegaApiJava,r:MegaRequest){}
            override fun onRequestUpdate(a:MegaApiJava,r:MegaRequest){}
            override fun onRequestTemporaryError(a:MegaApiJava,r:MegaRequest,e:MegaError){}
            override fun onRequestFinish(a:MegaApiJava,r:MegaRequest,e:MegaError){result.set(Reply(e.errorCode,r.flag,r.nodeHandle));latch.countDown()}
        })
        if(!latch.await(45,TimeUnit.SECONDS))throw IOException("MEGA request timed out; import will recheck before retrying.")
        demand();return result.get()?:throw IOException("MEGA did not confirm response.")
    }
    fun prepare(){
        val response=request{api.fetchNodes(it)}
        if(response.code!=MegaError.API_OK)throw IOException("Could not refresh MEGA archive.")
        val version=request{api.getFileVersionsOption(it)}
        verifiedVersions=(version.code==MegaError.API_OK&&!version.flag)||version.code==MegaError.API_ENOENT
        if(!verifiedVersions)throw IOException("Enable MEGA version history before importing.")
    }
    private fun named(parent:MegaNode,name:String):MegaNode?{
        demand()
        val p=api.getNodeByHandle(parent.handle)?:throw IOException("Archive folder vanished.")
        if(!p.isFolder||p.name!=parent.name||p.parentHandle!=parent.parentHandle)throw IOException("Archive folder changed.")
        val hits=api.getChildren(p).filter{it.name?.equals(name,ignoreCase=true)==true}
        if(hits.size>1||hits.any{it.name!=name})throw IOException("Conflicting name inside Bee archive.")
        return hits.singleOrNull()
    }
    private fun childFolder(parent:MegaNode,name:String):MegaNode{
        named(parent,name)?.let{if(!it.isFolder)throw IOException("Bee archive path is not a folder.");return it}
        demand()
        val createdReply=request{api.createFolder(name,parent,it)}
        if(createdReply.code!=MegaError.API_OK)throw IOException("Could not create Bee archive folder.")
        val created=named(parent,name)
        if(created?.isFolder!=true||created.handle!=createdReply.nodeHandle)throw IOException("Bee archive folder creation was not verified.")
        return created
    }
    private fun category(type:String,create:Boolean):MegaNode{
        demand()
        val vault=api.getNodeByHandle(root)?.takeIf{it.isFolder}?:throw IOException("Vault folder no longer available.")
        fun step(parent:MegaNode,name:String):MegaNode{
            val current=named(parent,name)
            if(current!=null&&current.isFolder)return current
            if(current!=null||!create)throw IOException("Bee archive path changed.")
            return childFolder(parent,name)
        }
        return step(step(step(vault,"11 Imports"),"Bee"),BeeArchiveImport.folder(type))
    }
    private data class Revision(val handle:Long,val parent:Long,val size:Long,val modified:Long,val fingerprint:String?)
    private fun revision(n:MegaNode)=Revision(n.handle,n.parentHandle,n.size,n.modificationTime,n.fingerprint)
    private fun read(n:MegaNode):String{
        demand()
        val before=revision(n);if(!n.isFile||n.size<0||n.size>5_000_000)throw IOException("Archive record exceeds read limit.")
        if(n.size==0L)return ""
        val bytes=ByteArrayOutputStream(n.size.toInt());val latch=CountDownLatch(1);val code=AtomicReference<Int>()
        api.startStreaming(n,0,n.size,object:MegaTransferListenerInterface{
            override fun onTransferStart(a:MegaApiJava,t:MegaTransfer){}
            override fun onTransferUpdate(a:MegaApiJava,t:MegaTransfer){}
            override fun onTransferTemporaryError(a:MegaApiJava,t:MegaTransfer,e:MegaError){}
            override fun onTransferData(a:MegaApiJava,t:MegaTransfer,b:ByteArray):Boolean{
                if(!active())return false
                synchronized(bytes){if(bytes.size()+b.size>n.size)return false;bytes.write(b)};return true
            }
            override fun onFolderTransferUpdate(a:MegaApiJava,t:MegaTransfer,stage:Int,folders:Long,created:Long,files:Long,current:String?,leaf:String?){}
            override fun onTransferFinish(a:MegaApiJava,t:MegaTransfer,e:MegaError){code.set(e.errorCode);latch.countDown()}
        })
        if(!latch.await(60,TimeUnit.SECONDS)||code.get()!=MegaError.API_OK)throw IOException("Could not read archive record.")
        demand()
        val current=api.getNodeByHandle(n.handle)
        if(current==null||revision(current)!=before||bytes.size().toLong()!=n.size)throw IOException("Archive record changed while reading.")
        val raw=synchronized(bytes){bytes.toByteArray()}
        return try{NoteWritePolicy.decode(raw)}finally{raw.fill(0)}
    }
    private fun upload(type:String,parent:MegaNode,name:String,body:String,original:Revision?){
        demand()
        check(verifiedVersions&&BeeArchiveImport.validName(type,name)&&BeeArchiveImport.isManaged(body))
        val raw=body.toByteArray(Charsets.UTF_8)
        if(raw.size>5_000_000)throw IOException("Archive note exceeds safe size.")
        val temp=File.createTempFile("cp-bee-archive-",".tmp",context.cacheDir)
        try{
            temp.writeBytes(raw);raw.fill(0)
            val expected=api.getFingerprint(temp.absolutePath)?:throw IOException("Archive fingerprint unavailable.")
            // Re-resolve the entire exact path immediately before the upload.
            val target=category(type,false)
            if(target.handle!=parent.handle)throw IOException("Archive destination changed.")
            val found=named(target,name)
            if((found?.let{revision(it)})!=original)throw IOException("Bee archive record changed; retry after refreshing.")
            demand()
            val latch=CountDownLatch(1);val result=AtomicReference<Pair<Long,Int>>()
            val cancel=MegaCancelToken.createInstance()
            api.startUpload(temp.absolutePath,target,name,-1L,null,false,false,cancel,object:MegaTransferListenerInterface{
                private val retained=cancel
                override fun onTransferStart(a:MegaApiJava,t:MegaTransfer){}
                override fun onTransferUpdate(a:MegaApiJava,t:MegaTransfer){}
                override fun onTransferTemporaryError(a:MegaApiJava,t:MegaTransfer,e:MegaError){}
                override fun onTransferData(a:MegaApiJava,t:MegaTransfer,b:ByteArray)=true
                override fun onFolderTransferUpdate(a:MegaApiJava,t:MegaTransfer,stage:Int,folders:Long,created:Long,files:Long,current:String?,leaf:String?){}
                override fun onTransferFinish(a:MegaApiJava,t:MegaTransfer,e:MegaError){result.set(t.nodeHandle to e.errorCode);latch.countDown()}
            })
            // Do not advance the cursor if the OS stops the job or an upload's outcome is unclear.
            // Allow the SDK to finish cancellation before releasing the write lease.
            var ticks=0
            while(!latch.await(2,TimeUnit.SECONDS)){
                if(!active()||++ticks>=30){
                    cancel.cancel(true)
                    // Cancellation is asynchronous. Keep the lease until the SDK reports completion.
                    latch.await(30,TimeUnit.SECONDS)
                    throw IOException("Import upload interrupted; next run will recheck the record.")
                }
            }
            demand()
            val (handle,code)=result.get()?:throw IOException("Upload was not confirmed.")
            if(code!=MegaError.API_OK)throw IOException("MEGA archive upload failed.")
            val saved=named(category(type,false),name)
            if(saved==null||!saved.isFile||saved.handle!=handle||saved.fingerprint!=expected)throw IOException("Archive upload verification was inconclusive.")
            val versions=api.getVersions(saved)
            val prior=versions.getOrNull(1)
            // Version nodes may have a different parent handle from the original live node.
            val priorOk=if(original==null)versions.size==1 else prior!=null&&prior.handle==original.handle&&prior.fingerprint==original.fingerprint
            if(!priorOk)throw IOException("Archive version history changed; inspect the record before retrying.")
        }finally{raw.fill(0);temp.delete()}
    }
    override fun upsert(type:String,note:BeeArchiveImport.Note):BeeArchiveImport.Outcome{
        demand();require(BeeArchiveImport.validName(type,note.name)&&BeeArchiveImport.isManaged(note.body))
        val dir=category(type,true)
        val existing=named(dir,note.name)
        if(existing==null){upload(type,dir,note.name,note.body,null);return BeeArchiveImport.Outcome.CREATED}
        if(!existing.isFile)throw IOException("Conflicting Bee archive record.")
        val old=read(existing)
        if(old==note.body)return BeeArchiveImport.Outcome.UNCHANGED
        if(BeeArchiveImport.isManaged(old)){
            upload(type,dir,note.name,note.body,revision(existing));return BeeArchiveImport.Outcome.UPDATED
        }
        val name=BeeArchiveImport.revision(note)
        val prior=named(dir,name)
        if(prior==null)upload(type,dir,name,note.body,null)
        else if(!prior.isFile||read(prior)!=note.body)throw IOException("Conflicting Bee archive revision; original preserved.")
        return BeeArchiveImport.Outcome.PRESERVED_EDIT
    }
}
