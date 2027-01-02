package com.adelechase.commonplace

import android.content.Context
import android.os.Handler
import android.os.Looper
import nz.mega.sdk.*
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Explicit user-initiated, single-file writes. No delete/rename or public sharing. */
internal object MegaNoteWriter {
    data class Request(val account:String,val root:Long,val parent:Long,val name:String,
                       val original:RemoteVaultCatalog.Entry?,val bytes:ByteArray)
    data class Result(val saved:Boolean,val message:String,val savedEntry:RemoteVaultCatalog.Entry?=null)
    private val io=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    @Volatile private var busy=false
    fun busy()=busy

    private fun scopedFolder(a:MegaApiAndroid,r:Request):MegaNode? {
        if(!a.myEmail.equals(r.account,ignoreCase=true)||a.isLoggedIn()<=0)return null
        val folder=a.getNodeByHandle(r.parent)?:return null
        if(!folder.isFolder)return null
        var p:MegaNode?=folder
        val seen=HashSet<Long>()
        while(p!=null&&seen.add(p.handle)&&seen.size<=64){
            if(p.handle==r.root)return folder
            if(!p.isFolder||!NoteWritePolicy.allowedFolderSegment(p.name?:""))return null
            p=a.getParentNode(p)
        }
        return null
    }
    // Resolve a path against the same live tree used to verify the upload.
    // A renamed or moved ancestor may make the local catalog stale even when
    // the file itself was saved correctly; the caller can refresh in that case.
    private fun relativePath(a:MegaApiAndroid,r:Request,folder:MegaNode):String? {
        val names=ArrayList<String>()
        val seen=HashSet<Long>()
        var p:MegaNode?=folder
        while(p!=null&&seen.add(p.handle)&&seen.size<=64){
            if(p.handle==r.root)return (names.asReversed()+r.name).joinToString("/")
            val name=p.name?:""
            if(!p.isFolder||!NoteWritePolicy.allowedFolderSegment(name))return null
            names.add(name);p=a.getParentNode(p)
        }
        return null
    }
    private fun matches(n:MegaNode,e:RemoteVaultCatalog.Entry)=n.isFile&&NoteWritePolicy.revisionMatches(
        e,n.handle,n.parentHandle,n.name?:"",n.size,n.modificationTime,n.fingerprint?:"")
    private fun check(a:MegaApiAndroid,r:Request):Pair<MegaNode?,String?> {
        val folder=scopedFolder(a,r)?:return null to "This folder is no longer available inside the selected vault."
        val candidates=a.getChildren(folder).filter{NoteWritePolicy.sameName(it.name?:"",r.name)}
        if(r.original==null){
            if(candidates.isNotEmpty())return null to "A file with that title already exists. Choose another title."
        }else{
            if(candidates.size!=1||!matches(candidates.single(),r.original))
                return null to "This note changed or moved in MEGA. Your edit is still here. Save a copy or reopen the latest note."
        }
        return folder to null
    }

    private fun requestListener(done:(MegaRequest,MegaError)->Unit)=object:MegaRequestListenerInterface{
        override fun onRequestStart(a:MegaApiJava,r:MegaRequest){}
        override fun onRequestUpdate(a:MegaApiJava,r:MegaRequest){}
        override fun onRequestTemporaryError(a:MegaApiJava,r:MegaRequest,e:MegaError){}
        override fun onRequestFinish(a:MegaApiJava,r:MegaRequest,e:MegaError){done(r,e)}
    }

    fun save(context:Context,a:MegaApiAndroid,r:Request,done:(Result)->Unit){
        if(busy||BeeArchiveJob.running()){r.bytes.fill(0);done(Result(false,"Another save or Bee archive import is running. Retry shortly."));return}
        busy=true
        val cache=context.applicationContext.cacheDir
        val completed=AtomicBoolean(false)
        fun finished(file:File?,result:Result){
            if(!completed.compareAndSet(false,true))return
            r.bytes.fill(0)
            io.execute{file?.delete();main.post{busy=false;done(result)}}
        }
        if(r.bytes.size>NoteWritePolicy.MAX_BYTES||!MegaRuntime.matches(a,r.root)){
            finished(null,Result(false,"The selected vault changed. Nothing was uploaded."));return
        }
        // Fetch/reconcile current nodes before evaluating a destination. A final
        // check is repeated just before startUpload; the server has no atomic
        // compare-and-swap API, so require MEGA version history for any upload.
        try{a.fetchNodes(requestListener{_,error->
            if(error.errorCode!=MegaError.API_OK||!MegaRuntime.matches(a,r.root)){
                finished(null,Result(false,"Could not refresh MEGA. Your draft is unchanged."));return@requestListener
            }
            fun proceed(){
                io.execute{
                    var file:File?=null
                    try{
                        val first=check(a,r)
                        if(first.second!=null){finished(null,Result(false,first.second!!));return@execute}
                        file=File.createTempFile("cp-note-write-",".tmp",cache)
                        file.writeBytes(r.bytes)
                        val fingerprint=a.getFingerprint(file.absolutePath)
                        if(fingerprint.isNullOrEmpty()){finished(file,Result(false,"Could not fingerprint the draft."));return@execute}
                        val staged=file
                        val latest=check(a,r)
                        if(latest.second!=null){finished(staged,Result(false,latest.second!!));return@execute}
                        main.post{
                            if(!MegaRuntime.matches(a,r.root)){
                                finished(staged,Result(false,"The vault changed. Nothing was uploaded."));return@post
                            }
                            try{
                                val token=MegaCancelToken.createInstance()
                                // The listener keeps the token alive for the full transfer.
                                val listener=object:MegaTransferListenerInterface{
                                    private val retained=token
                                    override fun onTransferStart(a:MegaApiJava,t:MegaTransfer){}
                                    override fun onTransferUpdate(a:MegaApiJava,t:MegaTransfer){}
                                    override fun onTransferTemporaryError(a:MegaApiJava,t:MegaTransfer,e:MegaError){}
                                    override fun onTransferData(a:MegaApiJava,t:MegaTransfer,b:ByteArray)=true
                                    override fun onFolderTransferUpdate(a:MegaApiJava,t:MegaTransfer,stage:Int,folders:Long,created:Long,files:Long,current:String?,leaf:String?){}
                                    override fun onTransferFinish(api:MegaApiJava,t:MegaTransfer,e:MegaError){
                                        val handle=t.nodeHandle;val code=e.errorCode
                                        io.execute{
                                            val result=try{
                                                if(code!=MegaError.API_OK)Result(false,"MEGA returned code ${code}. Refresh before retrying; the draft remains open.")
                                                else{
                                                    val n=a.getNodeByHandle(handle)
                                                    val parent=scopedFolder(a,r)
                                                    val current=parent?.let{a.getChildren(it).filter{x->NoteWritePolicy.sameName(x.name?:"",r.name)}}.orEmpty()
                                                    val verified=n!=null&&n.isFile&&n.parentHandle==r.parent&&n.name==r.name&&n.fingerprint==fingerprint&&current.size==1&&current[0].handle==handle
                                                    val history=if(n!=null)a.getVersions(n) else emptyList<MegaNode>()
                                                    val previous=history.getOrNull(1)
                                                    // MEGA returns current, then immediate prior version, then older.
                                                    val historyOk=if(r.original==null)history.size==1
                                                        else previous!=null&&previous.handle==r.original.id&&previous.fingerprint==r.original.fingerprint
                                                    if(verified&&historyOk){
                                                        // Both new notes and new versions of existing notes need their
                                                        // verified current handle for the local catalog. Path lookup is
                                                        // optional metadata; failure here must not undo a verified save.
                                                        val updated=runCatching{
                                                            n?.let{saved->parent?.let{folder->relativePath(a,r,folder)?.let{path->
                                                                RemoteVaultCatalog.Entry(handle,r.parent,r.name,path,false,saved.size,saved.modificationTime,
                                                                    r.original?.created?:saved.creationTime,false,false,saved.fingerprint?:"")
                                                            }}}
                                                        }.getOrNull()
                                                        Result(true,"Saved to MEGA.",updated)
                                                    }
                                                    else if(verified&&history.size>1)Result(false,"A different version may have arrived during the save. Check MEGA version history before continuing. Your draft remains open.")
                                                    else Result(false,"MEGA reported a save, but verification was inconclusive. Refresh and check the note before retrying. The draft is still here.")
                                                }
                                            }catch(_:Throwable){Result(false,"Save verification failed. Refresh MEGA and check before retrying.")}
                                            finished(staged,result)
                                        }
                                    }
                                }
                                a.startUpload(staged.absolutePath,latest.first!!,r.name,-1L,null,false,false,token,listener)
                            }catch(_:Throwable){finished(staged,Result(false,"Upload could not start. Your draft is still open."))}
                        }
                    }catch(_:Throwable){finished(file,Result(false,"Could not prepare the draft. Nothing was uploaded."))}
                }
            }
            try{a.getFileVersionsOption(requestListener{req,err->
                val enabled=(err.errorCode==MegaError.API_OK&&!req.flag)||err.errorCode==MegaError.API_ENOENT
                if(!enabled)finished(null,Result(false,"MEGA version history could not be confirmed. Enable version history in MEGA before saving; your draft is still here."))
                else proceed()
            })}catch(_:Throwable){finished(null,Result(false,"Could not check version history. Your draft is still here."))}
        })}catch(_:Throwable){finished(null,Result(false,"MEGA connection unavailable. Your draft is still open."))}
    }
}
