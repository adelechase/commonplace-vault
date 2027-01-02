package com.adelechase.commonplace

import android.content.Context
import nz.mega.sdk.MegaApiAndroid
import nz.mega.sdk.MegaApiJava
import nz.mega.sdk.MegaError
import nz.mega.sdk.MegaNode
import nz.mega.sdk.MegaRequest
import nz.mega.sdk.MegaRequestListenerInterface
import java.io.File

/**
 * One SDK connection for the application process. MegaApiAndroid posts
 * callbacks to the main looper. Activity recreation only attaches/detaches UI
 * observers; it never logs the SDK out or starts a concurrent login.
 */
internal object MegaRuntime {
    sealed class State {
        data class SignIn(val info:String?=null):State()
        data class Working(val title:String,val detail:String):State()
        data class Ready(val client:MegaApiAndroid,val saved:MegaSessionStore.State):State()
        data class Failed(val title:String,val detail:String,val canForget:Boolean):State()
    }
    @Volatile private var state:State=State.SignIn()
    private var client:MegaApiAndroid?=null
    private val observers=LinkedHashSet<(State)->Unit>()
    private var serial=0
    private var cacheDir:File?=null
    fun matches(api:MegaApiAndroid,root:Long):Boolean {
        val ready=state as? State.Ready?:return false
        return ready.client===api&&ready.saved.vault==root
    }
    fun observe(observer:(State)->Unit){observers.add(observer)}
    fun unobserve(observer:(State)->Unit){observers.remove(observer)}
    private fun publish(next:State) {
        state=next
        observers.toList().forEach { it(next) }
    }
    private fun sdk(context:Context):MegaApiAndroid {
        client?.let{return it}
        // The pinned SDK's node manager requires a writable SQLite node table.
        // Never use null (process cwd), external storage, or backed-up files.
        val directory=File(context.noBackupFilesDir,"mega-sdk-node-cache")
        check(directory.isDirectory||directory.mkdirs())
        check(directory.isDirectory&&directory.canWrite())
        // A new process has no active transfers; clean abandoned note previews.
        context.cacheDir.listFiles()?.filter{(it.name.startsWith("cp-note-write-")||it.name.startsWith("cp-bee-archive-"))&&it.name.endsWith(".tmp")}?.forEach{it.delete()}
        File(context.cacheDir,"mega-note-preview").listFiles()?.filter{it.name.endsWith(".tmp")}?.forEach{it.delete()}
        MegaApiJava.setLogLevel(MegaApiJava.LOG_LEVEL_FATAL)
        return MegaApiAndroid(null,"CommonplaceAndroid/0.4.0",directory.absolutePath).also{
            cacheDir=directory;client=it
        }
    }
    private fun listener(id:Int,done:(Int)->Unit)=object:MegaRequestListenerInterface{
        override fun onRequestStart(api:MegaApiJava,request:MegaRequest){}
        override fun onRequestUpdate(api:MegaApiJava,request:MegaRequest){}
        override fun onRequestTemporaryError(api:MegaApiJava,request:MegaRequest,error:MegaError){}
        override fun onRequestFinish(api:MegaApiJava,request:MegaRequest,error:MegaError){
            if(id==serial)done(error.errorCode)
        }
    }
    fun open(context:Context,saved:MegaSessionStore.State?) {
        val current=state
        if(current is State.Working){publish(current);return}
        if(current is State.Ready&&saved!=null&&current.client.isLoggedIn()>0&&current.client.rootNode!=null){
            publish(current);return
        }
        if(saved!=null)connect(context,saved,null,null,null)
        else publish(State.SignIn())
    }
    fun connect(context:Context,previous:MegaSessionStore.State?,email:String?,password:String?,otp:String?) {
        if(state is State.Working||MegaNoteWriter.busy()||BeeArchiveJob.running())return
        val app=context.applicationContext
        val id=++serial
        publish(State.Working("Connecting to MEGA","Establishing a private connection…"))
        val api=try{sdk(app)}catch(_:Throwable){
            publish(State.Failed("MEGA unavailable","Could not initialize the private MEGA node database.",true));return
        }
        val auth=listener(id){code->
            if(code!=MegaError.API_OK){
                if(code==MegaError.API_EMFAREQUIRED)publish(State.SignIn("Your account requires two-factor authentication. Enter the code and try again."))
                else if(previous==null)publish(State.SignIn("MEGA sign-in failed (code $code). Check your account details."))
                else publish(State.Failed("Connection unavailable","Could not restore your session (MEGA code $code). Retry or forget the stored connection.",true))
            }else{
                // Store the resumable token immediately, so closing during fetchNodes
                // cannot lose a successful sign-in. Password and MFA stay out of storage.
                val token=api.dumpSession()
                if(token.isNullOrEmpty()){
                    publish(State.Failed("Could not save session","No vault files changed.",true));return@listener
                }
                val saved=MegaSessionStore.State(token,previous?.vault)
                try{MegaSessionStore(app).save(saved)}catch(_:Exception){
                    publish(State.Failed("Could not protect session","No unencrypted session was saved.",true));return@listener
                }
                loadNodes(app,api,saved,id)
            }
        }
        if(previous!=null&&api.isLoggedIn()>0&&api.dumpSession()==previous.session)loadNodes(app,api,previous,id)
        else if(previous!=null)api.fastLogin(previous.session,auth)
        else if(otp!=null)api.multiFactorAuthLogin(email!!,password!!,otp,auth)
        else api.login(email!!,password!!,auth)
    }
    private fun loadNodes(context:Context,api:MegaApiAndroid,saved:MegaSessionStore.State,id:Int) {
        publish(State.Working("Loading MEGA","Reading the account folder list…"))
        api.fetchNodes(listener(id){code->
            if(code!=MegaError.API_OK){
                publish(State.Failed("Could not list folders","MEGA returned code $code. No vault files were changed.",true));return@listener
            }
            val root=api.rootNode
            if(root==null){
                publish(State.Failed("No cloud drive available","MEGA did not return a cloud-drive root.",true));return@listener
            }
            val node: MegaNode?=saved.vault?.let{if(it==root.handle)root else api.getNodeByHandle(it)}
            val updated=if(saved.vault!=null&&node?.isFolder!=true)saved.copy(vault=null) else saved
            try{MegaSessionStore(context).save(updated)}catch(_:Exception){
                publish(State.Failed("Could not protect session","No unencrypted session was saved.",true));return@listener
            }
            publish(State.Ready(api,updated))
        })
    }
    fun refresh(context:Context) {
        if(MegaNoteWriter.busy()||BeeArchiveJob.running())return
        val current=state as? State.Ready?:return
        val id=++serial
        loadNodes(context.applicationContext,current.client,current.saved,id)
    }
    fun select(context:Context,vault:Long?):MegaSessionStore.State {
        check(!MegaNoteWriter.busy()&&!BeeArchiveJob.running())
        val current=state as? State.Ready?:error("No ready connection")
        if(current.saved.vault!=vault){
            BeeArchiveScheduler.enabledScope(context)?.let{BeeArchiveScheduler.disable(context,it)}
            VaultSearchIndex.clear(context.applicationContext)
        }
        val updated=current.saved.copy(vault=vault)
        MegaSessionStore(context.applicationContext).save(updated)
        state=current.copy(saved=updated)
        return updated
    }
    fun forget(context:Context) {
        if(state is State.Working||MegaNoteWriter.busy()||BeeArchiveJob.running())return
        val app=context.applicationContext
        BeeArchiveScheduler.enabledScope(app)?.let{BeeArchiveScheduler.disable(app,it)}
        val id=++serial
        publish(State.Working("Disconnecting MEGA","Removing only this app’s local connection…"))
        fun clear(){
            try{
                VaultSearchIndex.clear(app)
                MegaSessionStore(app).forget()
                // localLogout is finished; discard only the dedicated SDK directory's
                // cache files while retaining the path for the next use of this client.
                val directory=cacheDir?:File(app.noBackupFilesDir,"mega-sdk-node-cache")
                directory.listFiles()?.forEach{check(it.deleteRecursively())}
                publish(State.SignIn())
            }catch(_:Exception){
                publish(State.Failed("Could not remove stored connection","Retry Forget stored connection.",true))
            }
        }
        val api=client
        if(api==null||api.isLoggedIn()==0)clear()
        else api.localLogout(listener(id){code->
            if(code==MegaError.API_OK)clear()
            else publish(State.Failed("Could not disconnect MEGA","MEGA returned $code; retry Forget stored connection.",true))
        })
    }
}
