package com.adelechase.commonplace

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import java.time.Instant
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Device-local daily archive scheduler. The owner authorized the native
 * cutover test; enable once for the existing verified connection, respect
 * any later manual disable. */
internal object BeeArchiveScheduler {
    @Volatile var foregroundTaskBusy=false
    @Volatile var foregroundWorkspace=false
    const val DAILY=27481
    const val NOW=27482
    private fun prefs(c:Context)=c.getSharedPreferences("bee-archive-scheduler",Context.MODE_PRIVATE)
    fun enabled(c:Context,scope:String)=prefs(c).getString("enabledScope",null)==scope
    fun enabledScope(c:Context)=prefs(c).getString("enabledScope",null)
    fun status(c:Context,scope:String)=prefs(c).getString("status-$scope",null)?:"Not yet imported."
    fun revision(c:Context,scope:String)=prefs(c).getLong("revision-$scope",0)
    fun report(c:Context,scope:String,s:String,changed:Boolean){
        val edit=prefs(c).edit().putString("status-$scope",s)
        if(changed)edit.putLong("revision-$scope",System.currentTimeMillis())
        edit.apply()
    }
    fun enable(c:Context,scope:String):Boolean{
        require(scope.matches(Regex("[0-9a-f]{64}")))
        enabledScope(c)?.takeIf{it!=scope}?.let{disable(c,it)}
        if(!prefs(c).edit().putString("enabledScope",scope).putBoolean("configured-$scope",true).commit())return false
        if(!schedule(c,DAILY)){disable(c,scope);return false}
        schedule(c,NOW);return true
    }
    fun disable(c:Context,scope:String){
        if(!enabled(c,scope))return
        prefs(c).edit().remove("enabledScope").commit()
        c.getSystemService(JobScheduler::class.java)?.apply{cancel(DAILY);cancel(NOW)}
    }
    fun ensure(c:Context,scope:String){
        if(!prefs(c).getBoolean("configured-$scope",false)&&enabledScope(c)==null){
            enable(c,scope);return
        }
        if(enabled(c,scope)&&c.getSystemService(JobScheduler::class.java)?.getPendingJob(DAILY)==null)schedule(c,DAILY)
    }
    fun runNow(c:Context,scope:String)=enabled(c,scope)&&schedule(c,NOW)
    private fun schedule(c:Context,id:Int):Boolean{
        val scheduler=c.getSystemService(JobScheduler::class.java)?:return false
        if(scheduler.getPendingJob(id)!=null)return true
        return try{
            val b=JobInfo.Builder(id,ComponentName(c,BeeArchiveJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
                .setRequiresBatteryNotLow(true).setBackoffCriteria(30_000L,JobInfo.BACKOFF_POLICY_LINEAR)
            if(id==DAILY)b.setPeriodic(60*60*1000L,15*60*1000L)
            else b.setMinimumLatency(1000L)
            scheduler.schedule(b.build())==JobScheduler.RESULT_SUCCESS
        }catch(_:Exception){false}
    }
}

/** No exported data surface: Android alone schedules this bounded job. */
class BeeArchiveJob:JobService(){
    companion object {
        @Volatile private var writing=false
        fun running()=writing
    }
    private val main=Handler(Looper.getMainLooper())
    private val worker=Executors.newSingleThreadExecutor()
    private data class Run(val params:JobParameters,val stopped:AtomicBoolean=AtomicBoolean(false),
                           var observer:((MegaRuntime.State)->Unit)?=null,var acquired:Boolean=false)
    private var run:Run?=null
    override fun onStartJob(params:JobParameters):Boolean{
        if(run!=null||writing||MegaNoteWriter.busy()||BeeArchiveScheduler.foregroundTaskBusy||(params.jobId==BeeArchiveScheduler.DAILY&&BeeArchiveScheduler.foregroundWorkspace)){
            main.post{jobFinished(params,true)};return true
        }
        val task=Run(params);run=task
        val app=applicationContext
        worker.execute{
            val session=runCatching{MegaSessionStore(app).read()}.getOrNull()
            val scope=BeeArchiveScheduler.enabledScope(app)
            main.post{
                if(task.stopped.get()||run!==task)return@post
                val root=session?.vault
                if(session==null||root==null||scope==null){finish(task,false);return@post}
                val observer:(MegaRuntime.State)->Unit={state->
                    when(state){
                        is MegaRuntime.State.Ready->{
                            detach(task)
                            val account=state.client.myEmail
                            if(state.saved.vault!=root||state.saved.session!=session.session||account.isNullOrBlank()||
                               NoteDraftStore.scope(account,root)!=scope||MegaNoteWriter.busy()||BeeArchiveScheduler.foregroundTaskBusy||writing){
                                finish(task,true)
                            }else{
                                task.acquired=true;writing=true
                                worker.execute{perform(task,state.client,root,account,scope)}
                            }
                        }
                        is MegaRuntime.State.SignIn,is MegaRuntime.State.Failed->{detach(task);BeeArchiveScheduler.report(app,scope,"MEGA connection unavailable. Reconnect in Settings.",false);finish(task,true)}
                        else->Unit
                    }
                }
                task.observer=observer
                MegaRuntime.observe(observer)
                try{MegaRuntime.open(app,session)}catch(_:Throwable){detach(task);finish(task,true)}
                // A stalled SDK login cannot leave an active JobService indefinitely.
                main.postDelayed({if(run===task&&!task.acquired){detach(task);finish(task,true)}},90_000L)
            }
        }
        return true
    }
    private fun detach(task:Run){task.observer?.let{MegaRuntime.unobserve(it)};task.observer=null}
    private fun finish(task:Run,retry:Boolean){
        detach(task)
        if(task.acquired){writing=false;task.acquired=false}
        if(run===task){run=null;if(!task.stopped.get())jobFinished(task.params,retry)}
    }
    override fun onStopJob(params:JobParameters):Boolean{
        val task=run
        if(task!=null&&task.params.jobId==params.jobId){
            task.stopped.set(true);detach(task)
            if(!task.acquired)run=null
        }
        return true
    }
    private fun perform(task:Run,api:nz.mega.sdk.MegaApiAndroid,root:Long,account:String,scope:String){
        val app=applicationContext
        fun active()=!task.stopped.get()&&BeeArchiveScheduler.enabled(app,scope)&&MegaRuntime.matches(api,root)&&
            (task.params.jobId!=BeeArchiveScheduler.DAILY||!BeeArchiveScheduler.foregroundWorkspace)
        var retry=false;var changed=false
        try{
            if(!active())return
            val credential=BeeCredentialStore(app,scope).read()?:throw IllegalStateException("Bee connection is missing.")
            val checkpoint=BeeArchiveState(app,scope)
            val old=checkpoint.read()
            val now=Instant.now()
            val force=task.params.jobId==BeeArchiveScheduler.NOW
            if(!force&&old!=null&&!BeeArchiveImport.due(old,now))return
            val network=task.params.network
            val source=BeeArchiveImport.direct(credential.token){url->
                if(!active())throw java.io.IOException("Import paused.")
                if(network!=null)network.openConnection(url) else url.openConnection()
            }
            val sink=MegaBeeArchiveSink(app,api,root,account,::active)
            var prepared=false
            val completed=BeeArchiveImport.run(credential.account,source,checkpoint,{type,note->
                if(!prepared){sink.prepare();prepared=true}
                val result=sink.upsert(type,note)
                if(result!=BeeArchiveImport.Outcome.UNCHANGED)changed=true
                result
            },::active,now,12,force)
            val state=checkpoint.read()
            if(active()){
                BeeArchiveScheduler.report(app,scope,state?.let{BeeArchiveImport.stateMessage(it)}?:"Import pending.",changed)
                retry=!completed
            }
        }catch(_:Exception){
            if(active())BeeArchiveScheduler.report(app,scope,"Import paused by a connection or archive conflict. Will retry; existing files are preserved.",changed)
            retry=true
        }finally{
            if(changed&&!active())BeeArchiveScheduler.report(app,scope,"Import interrupted; refresh imported records.",true)
            main.post{finish(task,retry)}
        }
    }
    override fun onDestroy(){
        run?.let{it.stopped.set(true);detach(it)}
        worker.shutdown()
        super.onDestroy()
    }
}
