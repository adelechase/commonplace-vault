package com.adelechase.commonplace

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.exifinterface.media.ExifInterface
import java.io.ByteArrayInputStream
import java.io.File
import android.view.inputmethod.InputMethodManager
import android.graphics.Typeface
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.*
import nz.mega.sdk.*
import java.io.ByteArrayOutputStream
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.ArrayDeque
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Main workspace for the MEGA build. Catalog only metadata beneath the chosen
 * folder, show live records by handle, and require explicit user actions for note saves.
 */
class MegaWorkspaceActivity : Activity(){
    private val ink=Color.rgb(241,241,236)
    private val muted=Color.rgb(180,180,173)
    private val gold=Color.rgb(241,206,87)
    private val tabs=listOf("Studio","Today","Journal","Library","Media","Search")
    private lateinit var body:LinearLayout
    private var view="Studio"
    private var settingsOpen=false
    private var importLibraryOpen=false
    private var importQuery=""
    private var catalogBeeRevision=0L
    private var folder:Long?=null
    private var mediaFolder:Long?=null
    private var query=""
    private var page=0
    private var showingNote=false
    private var editorOpen=false
    private var editorDirty:()->Boolean={false}
    private var taskOrderScope:String?=null
    private var taskOrder:List<String> = emptyList()
    private var taskOrderReady=false
    private var beeScope:String?=null
    private var beeState:BeeCredentialStore.State?=null
    private var beeReady=false
    private var beeWorking=false
    private var beeInfo=""
    private var taskBusy=false
        set(value){field=value;BeeArchiveScheduler.foregroundTaskBusy=value}
    private var pendingTaskCompletion:Pair<Long,Boolean>?=null
    private val taskGroupOverrides=HashMap<String,Boolean>()
    private val confirmedBeeStatus=HashMap<String,Boolean>()
    private val completedOrder=ArrayList<String>()
    private var currentScroll:ScrollView?=null
    private var currentLayoutToday=false
    private fun clearTaskPresentation(){taskGroupOverrides.clear();confirmedBeeStatus.clear();completedOrder.clear();currentLayoutToday=false}
    private var taskDragging=false
    private var taskCompletedExpanded=false
    private var taskVisibleLimit=120
    private data class TaskDrag(val scope:String,val key:String)
    private var editorSaving=false
    private var draftScope:String?=null
    private var draftReady=false
    private var draftFailed=false
    private var savedDraft:NoteDraftStore.Draft?=null
    private var draftSnapshot:(()->NoteDraftStore.Draft)?=null
    private var draftNotice:TextView?=null
    private var draftTicket=0
    private val draftHandler=android.os.Handler(android.os.Looper.getMainLooper())
    private var checkpointScheduled=false
    private var editorSetEnabled:((Boolean)->Unit)?=null
    private val checkpoint=Runnable{checkpointScheduled=false;if(editorOpen&&!editorSaving)persistEditorDraft()}


    private var api:MegaApiAndroid?=null
    private var rootHandle:Long?=null
    private var catalog:RemoteVaultCatalog?=null
    private var loading=false
    private var catalogError:String?=null
    private val worker=Executors.newSingleThreadExecutor()
    private var generation=0
    private val stopped=AtomicBoolean(false)
    private var foreground=false
    private var status="Connect to your MEGA vault."
    private var busyConnection=false
    private val props=HashMap<Long,RemoteVaultCatalog.Properties>()
    private val attempted=HashSet<Long>()
    private var propertiesRunning=false
    private var readRequest=0
    private var searchRun=0
    private var searching=false
    private var searchProgress=0
    private var searchTotal=0
    private var searchSkipped=0
    private var searchedQuery=""
    private val contentHits=HashSet<Long>()
    private var previewBitmap:Bitmap?=null
    private var pdfFile:File?=null
    private val observer:(MegaRuntime.State)->Unit={connection(it)}
    private val limit=20000
    private fun dp(n:Int)=(n*resources.displayMetrics.density).toInt()
    override fun onCreate(savedInstanceState:Bundle?){
        super.onCreate(savedInstanceState)
        cacheDir.listFiles()?.filter{it.name.startsWith("cp-pdf-")&&it.name.endsWith(".pdf")}?.forEach{it.delete()}
        window.statusBarColor=Color.BLACK;window.navigationBarColor=Color.BLACK
        view=getPreferences(MODE_PRIVATE).getString("view","Studio")?.takeIf{it in tabs||it=="Index"}?:"Studio"
        render()
    }
    override fun onStart(){
        super.onStart();foreground=true;BeeArchiveScheduler.foregroundWorkspace=true
        MegaRuntime.observe(observer)
        try{MegaRuntime.open(this,MegaSessionStore(this).read())}
        catch(_:Exception){status="Could not read the saved connection. Open MEGA settings to reconnect.";render()}
    }
    override fun onStop(){
        foreground=false;BeeArchiveScheduler.foregroundWorkspace=false;MegaRuntime.unobserve(observer);readRequest++;cancelSearch();
        if(editorOpen&&!editorSaving){draftHandler.removeCallbacks(checkpoint);checkpointScheduled=false;persistEditorDraft()}
        if(!editorOpen){if(showingNote)body.removeAllViews();closePreview();showingNote=false}
        super.onStop()
    }
    override fun onDestroy(){
        draftHandler.removeCallbacks(checkpoint);stopped.set(true);BeeArchiveScheduler.foregroundTaskBusy=false;generation++;closePreview();worker.shutdownNow();super.onDestroy()
    }
    private fun connection(state:MegaRuntime.State){
        if(isFinishing||isDestroyed)return
        when(state){
            is MegaRuntime.State.SignIn->{clearCatalog();busyConnection=false;status=state.info?:"Connect to your MEGA vault.";render()}
            is MegaRuntime.State.Working->{busyConnection=true;status=state.detail;render()}
            is MegaRuntime.State.Failed->{clearCatalog();busyConnection=false;status=state.detail;render()}
            is MegaRuntime.State.Ready->{
                busyConnection=false
                val target=state.saved.vault
                if(target==null){clearCatalog();status="Choose the folder that contains your Commonplace vault.";render();return}
                if(api!==state.client||rootHandle!=target){clearCatalog();api=state.client;rootHandle=target}
                status="MEGA vault · Connected"
                prepareDraftScope(state.client,target);prepareTaskOrder(state.client,target);prepareBee(state.client,target)
                if(catalog==null&&!loading)scan() else render()
            }
        }
    }
    private fun clearCatalog(){
        if(!MegaNoteWriter.busy()){taskBusy=false;pendingTaskCompletion=null};clearTaskPresentation()
        generation++;readRequest++;cancelSearch(true);closePreview();api=null;rootHandle=null;catalog=null;catalogError=null;loading=false
        folder=null;mediaFolder=null;page=0;props.clear();attempted.clear();propertiesRunning=false;catalogBeeRevision=0;if(!editorOpen)showingNote=false
    }
    private fun connectSettings(){startActivity(Intent(this,MegaConnectionActivity::class.java))}
    private fun refresh(){
        val a=api;val r=rootHandle
        if(a==null||r==null||busyConnection||taskBusy||MegaNoteWriter.busy()||BeeArchiveJob.running())return
        clearTaskPresentation()
        generation++;readRequest++;cancelSearch(true);closePreview();catalog=null;loading=false;catalogError=null;props.clear();attempted.clear()
        propertiesRunning=false;folder=null;mediaFolder=null;page=0;showingNote=false
        MegaRuntime.refresh(this)
    }
    private data class Pending(val handle:Long,val path:String,val archive:Boolean,val depth:Int)
    private fun scan(){
        val a=api?:return;val r=rootHandle?:return;val g=++generation
        val revisionAtStart=a.myEmail?.let{BeeArchiveScheduler.revision(this,NoteDraftStore.scope(it,r))}?:0L
        loading=true;catalogError=null;render()
        worker.execute {
            try{
                val list=ArrayList<RemoteVaultCatalog.Entry>()
                val q=ArrayDeque<Pending>();q.add(Pending(r,"",false,0))
                val seen=HashSet<Long>();seen.add(r)
                var partial=false
                while(q.isNotEmpty()&&list.size<limit&&!stopped.get()&&!Thread.currentThread().isInterrupted){
                    val parent=q.removeFirst()
                    if(parent.depth>64){partial=true;continue}
                    val node=a.getNodeByHandle(parent.handle)?:if(parent.handle==a.rootNode?.handle)a.rootNode else null
                    if(node==null||!node.isFolder){partial=true;continue}
                    for(child in a.getChildren(node)){
                        if(list.size>=limit){partial=true;break}
                        if(!seen.add(child.handle))continue
                        val name=child.name?:""
                        if(name.isBlank()||RemoteVaultCatalog.hiddenName(name))continue
                        val path=if(parent.path.isEmpty())name else parent.path+"/"+name
                        val archived=parent.archive||(parent.handle==r&&child.isFolder&&RemoteVaultCatalog.archiveName(name))
                        list.add(RemoteVaultCatalog.Entry(child.handle,parent.handle,name,path,child.isFolder,child.size,child.modificationTime,child.creationTime,archived,false,child.fingerprint?:""))
                        if(child.isFolder)q.add(Pending(child.handle,path,archived,parent.depth+1))
                    }
                }
                if(q.isNotEmpty())partial=true
                val result=RemoteVaultCatalog(r,list,partial)
                runOnUiThread{
                    if(g!=generation||isFinishing||isDestroyed)return@runOnUiThread
                    catalog=result;catalogBeeRevision=revisionAtStart;loading=false;render();maybeLoadProperties()
                }
            }catch(_:Throwable){
                runOnUiThread{if(g==generation&&!isDestroyed){loading=false;catalogError="Could not read the vault folder index. Try refresh.";render()}}
            }
        }
    }
    private fun col()=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL}
    private fun row()=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
    private fun label(parent:LinearLayout,s:String,size:Float=15f,color:Int=ink,bold:Boolean=false):TextView{
        return TextView(this).apply{
            text=s;textSize=size;setTextColor(color);if(bold)setTypeface(Typeface.DEFAULT,Typeface.BOLD)
            setPadding(0,dp(6),0,dp(6));parent.addView(this,LinearLayout.LayoutParams(-1,-2))
        }
    }
    private fun button(s:String,click:()->Unit)=MegaControls.button(this,s,false,click)
    private fun action(parent:LinearLayout,s:String,click:()->Unit){
        parent.addView(MegaControls.button(this,s,s=="Connect to MEGA"||s=="Search note contents",click),LinearLayout.LayoutParams(-1,-2))
    }
    private fun folderRow(parent:LinearLayout,s:String,click:()->Unit){
        parent.addView(MegaControls.rowButton(this,s,R.drawable.action_folder,click),LinearLayout.LayoutParams(-1,-2))
    }
    private fun mediaRow(parent:LinearLayout,e:RemoteVaultCatalog.Entry){
        val kind=RemoteVaultCatalog.previewKind(e)
        if(kind.isEmpty()) label(parent,e.name,14f,muted)
        else parent.addView(MegaControls.rowButton(this,e.name,if(kind=="image")R.drawable.action_photo else R.drawable.action_file){openMedia(e)},LinearLayout.LayoutParams(-1,-2))
    }
    private fun closePreview(){
        previewBitmap=null
        pdfFile?.delete();pdfFile=null
    }
    private fun prepareDraftScope(client:MegaApiAndroid,root:Long){
        val account=client.myEmail?:return
        val scope=NoteDraftStore.scope(account,root)
        if(draftScope==scope)return
        if(editorOpen)return // retain original scope while the editor is open
        draftScope=scope;draftReady=false;draftFailed=false;savedDraft=null
        NoteDraftStore.load(applicationContext,scope){result->
            if(isDestroyed||draftScope!=scope)return@load
            draftReady=result.isSuccess;draftFailed=result.isFailure;savedDraft=result.getOrNull();render()
        }
    }
    private fun persistEditorDraft(done:((Boolean)->Unit)?=null){
        draftHandler.removeCallbacks(checkpoint);checkpointScheduled=false
        val scope=draftScope;val d=draftSnapshot?.invoke()
        if(scope==null||d==null){done?.invoke(false);return}
        val ticket=++draftTicket
        NoteDraftStore.save(applicationContext,scope,d){ok->
            if(!isDestroyed&&draftScope==scope){
                if(ok)savedDraft=d
                if(ticket==draftTicket&&editorOpen)draftNotice?.text=if(ok)"Draft saved on this phone" else "Could not save local draft. Keep this editor open."
            }
            done?.invoke(ok)
        }
    }
    private fun scheduleDraft(){
        draftNotice?.text="Saving draft…";if(!checkpointScheduled){checkpointScheduled=true;draftHandler.postDelayed(checkpoint,250)}
    }
    private fun forgetEditorDraft(done:(Boolean)->Unit){
        draftHandler.removeCallbacks(checkpoint);checkpointScheduled=false;val scope=draftScope;val d=draftSnapshot?.invoke()?:savedDraft
        if(scope==null||d==null){done(true);return}
        NoteDraftStore.clear(applicationContext,scope,d.id){ok->
            if(ok&&draftScope==scope)savedDraft=null
            if(!isDestroyed)done(ok)
        }
    }
    private fun leaveReader(){
        if(editorSaving||MegaNoteWriter.busy())return
        if(editorOpen){
            if(editorDirty()){
                android.app.AlertDialog.Builder(this).setTitle("Leave note?")
                    .setMessage("Keep a private draft on this phone, or discard the unsaved changes. Your MEGA note is unchanged.")
                    .setNeutralButton("Discard"){_,_->editorSetEnabled?.invoke(false);forgetEditorDraft{ok->editorSetEnabled?.invoke(true);if(ok)closeEditor() else draftNotice?.text="Could not discard the local draft."}}
                    .setNegativeButton("Keep editing",null)
                    .setPositiveButton("Keep draft"){_,_->editorSetEnabled?.invoke(false);persistEditorDraft{ok->if(!isDestroyed){editorSetEnabled?.invoke(true);if(ok)closeEditor()}}}.show()
                return
            }
            editorSetEnabled?.invoke(false);forgetEditorDraft{ok->editorSetEnabled?.invoke(true);if(ok)closeEditor() else draftNotice?.text="Could not clear the local draft."};return
        }
        closeEditor()
    }
    private fun closeEditor(){
        draftHandler.removeCallbacks(checkpoint);checkpointScheduled=false;draftSnapshot=null;draftNotice=null;editorSetEnabled=null
        editorOpen=false;editorDirty={false};showingNote=false;readRequest++;closePreview()
        val a=api;val root=rootHandle;if(a!=null&&root!=null)prepareDraftScope(a,root)
        render()
    }
    private fun resumeDraft(){
        val d=savedDraft?:return
        openEditor(d.original,d.parent,d.title,d.text,d)
    }
    private fun draftBanner(){
        if(!draftReady){
            if(draftFailed){
                label(body,"Could not read your encrypted draft. It has not been overwritten.",13f,muted)
                action(body,"Retry draft recovery"){val a=api;val r=rootHandle;if(a!=null&&r!=null){draftScope=null;prepareDraftScope(a,r);render()}}
                action(body,"Discard inaccessible draft"){val scope=draftScope?:return@action
                    android.app.AlertDialog.Builder(this).setTitle("Discard local draft?")
                        .setMessage("Only this unreadable local draft will be removed. Your MEGA files will not change.")
                        .setNegativeButton("Cancel",null).setPositiveButton("Discard"){_,_->
                            NoteDraftStore.discardUnreadable(applicationContext,scope){ok->if(!isDestroyed&&scope==draftScope){draftReady=ok;draftFailed=!ok;savedDraft=null;render()}}
                        }.show()
                }
            }
            return
        }
        if(savedDraft!=null){action(body,"Resume saved draft"){resumeDraft()};divider(body)}
    }

    private fun cancelSearch(clear:Boolean=false){
        searchRun++;searching=false
        if(clear){contentHits.clear();searchedQuery="";searchProgress=0;searchTotal=0;searchSkipped=0}
    }
    private fun divider(parent:LinearLayout){parent.addView(View(this).apply{setBackgroundColor(Color.rgb(47,47,47))},LinearLayout.LayoutParams(-1,dp(1)))}
    private fun navIcon(tab:String)=when(tab){
        "Today"->R.drawable.nav_today;"Journal"->R.drawable.nav_journal;"Library"->R.drawable.nav_library
        "Media"->R.drawable.nav_media;"Search"->R.drawable.nav_search;else->R.drawable.nav_studio
    }
    private fun layout(title:String,back:Boolean=false,settingsTabs:Boolean=false,backAction:(()->Unit)?=null){
        val isToday=!back&&title=="Today"
        val restoreY=if(isToday&&currentLayoutToday)currentScroll?.scrollY?:0 else 0
        currentLayoutToday=isToday
        val root=col().apply{setBackgroundColor(Color.BLACK);fitsSystemWindows=true}
        val head=row()
        val header=TextView(this).apply{text=title;textSize=24f;setTextColor(ink);setTypeface(Typeface.DEFAULT,Typeface.BOLD);setPadding(dp(16),dp(8),0,dp(8))}
        head.addView(header,LinearLayout.LayoutParams(0,-2,1f))
        if(back)head.addView(MegaControls.icon(this,R.drawable.action_back,"Back"){if(backAction!=null)backAction() else leaveReader()},LinearLayout.LayoutParams(dp(48),dp(48)))
        else{
            head.addView(MegaControls.icon(this,R.drawable.action_index,"Index"){navigate("Index")},LinearLayout.LayoutParams(dp(48),dp(48)))
            head.addView(MegaControls.icon(this,R.drawable.action_refresh,"Refresh vault"){refresh()},LinearLayout.LayoutParams(dp(48),dp(48)))
            head.addView(MegaControls.icon(this,R.drawable.action_settings,"Settings"){openAppSettings()},LinearLayout.LayoutParams(dp(48),dp(48)))
        }
        root.addView(head);divider(root)
        if(settingsTabs)settingsNavigation(root)
        body=col().apply{setPadding(dp(16),dp(8),dp(16),dp(20))}
        val scroll=ScrollView(this).apply{isFillViewport=true;addView(body)}
        currentScroll=scroll
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        if(restoreY>0)scroll.addOnLayoutChangeListener(object:View.OnLayoutChangeListener{
            override fun onLayoutChange(v:View,l:Int,t:Int,r:Int,b:Int,ol:Int,ot:Int,orr:Int,ob:Int){
                scroll.removeOnLayoutChangeListener(this);scroll.scrollTo(0,restoreY)
            }
        })
        if(!back){
            divider(root);val nav=row()
            tabs.forEach{tab->
                nav.addView(ImageButton(this,null,android.R.attr.borderlessButtonStyle).apply{
                    setImageResource(navIcon(tab));scaleType=ImageView.ScaleType.CENTER_INSIDE
                    setPadding(dp(8),dp(8),dp(8),dp(8));contentDescription=if(tab=="Media")"Media Archive" else tab
                    tooltipText=contentDescription;setColorFilter(if(tab==view)gold else muted)
                    isSelected=tab==view;setOnClickListener{navigate(tab)}
                },LinearLayout.LayoutParams(0,dp(56),1f))
            };root.addView(nav)
        }
        setContentView(root)
    }
    private fun navigate(next:String){
        if(taskBusy||MegaNoteWriter.busy())return
        if(view!=next)clearTaskPresentation()
        cancelSearch(true);closePreview();view=next;folder=null;mediaFolder=null;query="";page=0;showingNote=false;readRequest++
        getPreferences(MODE_PRIVATE).edit().putString("view",view).apply();render();maybeLoadProperties()
    }
    private fun render(){
        if(!foreground&&catalog!=null)return
        if(showingNote||taskDragging)return
        // The native checkbox itself changes immediately. Do not rebuild its
        // entire scrolling parent while the provider/MEGA write is pending.
        if(currentLayoutToday&&taskBusy&&pendingTaskCompletion!=null)return
        if(settingsOpen){if(importLibraryOpen)renderImportLibrary() else renderAppSettings();return}
        if(view=="Search"||searching)cancelSearch()
        layout(if(view=="Media")"Media Archive" else view)
        label(body,status,13f,muted)
        val c=catalog
        if(c==null){
            if(loading)label(body,"Reading folder and file names from MEGA. No note contents are downloaded yet.",15f,muted)
            else if(busyConnection)label(body,"Connecting…",15f,muted)
            else{
                if(catalogError!=null)label(body,catalogError!!,15f,muted)
                action(body,"Open Settings"){openAppSettings()}
                if(api!=null&&rootHandle!=null)action(body,"Retry folder index"){scan()}
            }
            return
        }
        if(view=="Studio"||view=="Library")draftBanner()
        if(c.partial)label(body,"Partial index: a folder was unavailable or the catalog reached its limit. Refresh to retry.",13f,muted)
        when(view){
            "Index"->index(c)
            "Today"->today(c)
            "Journal"->journal(c)
            "Library"->library(c)
            "Search"->search(c)
            "Media"->media(c)
            else->studio(c)
        }
    }
    private fun openAppSettings(){
        if(settingsOpen||showingNote||taskBusy||taskDragging||MegaNoteWriter.busy())return
        clearTaskPresentation();cancelSearch();importLibraryOpen=false;importQuery="";settingsOpen=true;render()
    }
    private fun closeAppSettings(){
        if(beeWorking)return
        importLibraryOpen=false;importQuery="";cancelSearch();settingsOpen=false;render();maybeLoadProperties()
    }
    private fun settingsNavigation(parent:LinearLayout){
        val navigation=row()
        listOf("Connections","Imported records").forEachIndexed{index,name->
            val selected=(index==1)==importLibraryOpen
            val tab=col()
            tab.addView(Button(this,null,android.R.attr.borderlessButtonStyle).apply{
                text=name;setAllCaps(false);textSize=14f
                setTextColor(if(selected)gold else muted);isSelected=selected
                setTypeface(Typeface.DEFAULT,if(selected)Typeface.BOLD else Typeface.NORMAL)
                minHeight=dp(48);minimumHeight=dp(48)
                isEnabled=!beeWorking&&!taskBusy
                setOnClickListener{if(!selected){if(index==1)openImportLibrary() else closeImportLibrary()}}
            },LinearLayout.LayoutParams(-1,dp(48)))
            tab.addView(View(this).apply{
                setBackgroundColor(if(selected)gold else Color.TRANSPARENT)
                importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
            },LinearLayout.LayoutParams(-1,dp(3)))
            navigation.addView(tab,LinearLayout.LayoutParams(0,-2,1f))
        }
        parent.addView(navigation,LinearLayout.LayoutParams(-1,-2));divider(parent)
    }
    private fun renderAppSettings(){
        layout("Settings",true,settingsTabs=true){closeAppSettings()}
        label(body,"MEGA",18f,ink,true)
        val megaConnected=api!=null&&rootHandle!=null&&!busyConnection
        val megaDetail=when{
            busyConnection->"Connecting…"
            megaConnected->"Connected"
            else->"Not connected"
        }
        label(body,"MEGA vault · $megaDetail",14f,muted)
        if(!megaConnected&&status.isNotBlank())label(body,status,13f,muted)
        body.addView(button("Manage MEGA connection"){connectSettings()}.apply{
            isEnabled=!beeWorking&&!taskBusy&&!MegaNoteWriter.busy()&&!BeeArchiveJob.running()
        },LinearLayout.LayoutParams(-1,-2))
        divider(body)
        label(body,"Bee",18f,ink,true)
        val a=api;val r=rootHandle;val scope=beeScope
        val current=a!=null&&r!=null&&scope!=null&&beeActive(scope,a,r)
        val available=current&&beeReady&&!beeWorking
        val detail=when{
            !current->"Not connected"
            beeWorking->"Connecting…"
            !beeReady->"Checking connection…"
            beeState!=null->"Connected"
            else->"Not connected"
        }
        label(body,"Bee vault · $detail",14f,muted)
        if(!current)label(body,"Connect to a MEGA vault first.",13f,muted)
        else if(beeInfo.isNotBlank())label(body,beeInfo,13f,muted)
        body.addView(button("Manage Bee connection"){showBeeConnection()}.apply{
            isEnabled=available&&!taskBusy&&!BeeArchiveJob.running()
        },LinearLayout.LayoutParams(-1,-2))
    }
    private fun renderImportControls(){
        label(body,"Daily Bee imports",18f,ink,true)
        val a=api;val r=rootHandle;val scope=beeScope
        val current=a!=null&&r!=null&&scope!=null&&beeActive(scope,a,r)
        if(current&&beeReady&&beeState!=null&&scope!=null){
            val enabled=BeeArchiveScheduler.enabled(this,scope)
            val automatic=Switch(this).apply{
                text="Import conversations and facts automatically";setTextColor(ink)
                isChecked=enabled;isEnabled=!beeWorking&&!taskBusy;minHeight=dp(48)
            }
            body.addView(automatic,LinearLayout.LayoutParams(-1,-2))
            label(body,if(enabled)BeeArchiveScheduler.status(this,scope) else
                "Direct phone-to-MEGA sync is paused. Enable to resume daily imports.",13f,muted)
            if(enabled)body.addView(button("Run import now"){
                val ok=BeeArchiveScheduler.runNow(this,scope)
                Toast.makeText(this,if(ok)"Import queued for a connected network." else "Could not queue the import.",Toast.LENGTH_SHORT).show()
            }.apply{isEnabled=!BeeArchiveJob.running()},LinearLayout.LayoutParams(-1,-2))
            automatic.setOnCheckedChangeListener{_,checked->
                if(checked){
                    if(!BeeArchiveScheduler.enable(this,scope))Toast.makeText(this,"Could not schedule imports.",Toast.LENGTH_LONG).show()
                }else BeeArchiveScheduler.disable(this,scope)
                render()
            }
        }else label(body,"Connect Bee under Connections to enable daily imports.",13f,muted)
        divider(body)
    }
    private fun openImportLibrary(){
        if(!settingsOpen||importLibraryOpen||taskBusy||beeWorking)return
        cancelSearch();importLibraryOpen=true
        val scope=beeScope
        if(scope!=null&&BeeArchiveScheduler.revision(this,scope)>catalogBeeRevision&&!loading)scan() else render()
    }
    private fun closeImportLibrary(){
        if(beeWorking)return
        cancelSearch();importLibraryOpen=false;render()
    }
    private fun renderImportLibrary(){
        cancelSearch()
        layout("Settings",true,settingsTabs=true){closeImportLibrary()}
        renderImportControls()
        val c=catalog
        if(c==null){label(body,if(loading)"Refreshing imported records…" else "Connect to your vault to browse imported records.",14f,muted);return}
        label(body,"Bee conversations, facts and archived source records.",13f,muted)
        val scope=beeScope
        if(scope!=null&&BeeArchiveScheduler.revision(this,scope)>catalogBeeRevision)
            label(body,"New imported records are available.",13f,gold)
        action(body,"Refresh imported records"){if(!loading)scan()}
        search(c,imports=true)
    }
    private fun title(e:RemoteVaultCatalog.Entry):String{
        val p=props[e.id]
        return if(p!=null&&p.valid&&p.title.isNotBlank())p.title else e.title()
    }
    private fun noteRow(parent:LinearLayout,e:RemoteVaultCatalog.Entry,detail:String=""){
        val p=props[e.id]
        val symbol=when{p?.type=="task"->if(p.openTask())"• " else "× ";p?.type=="memory"->"○ ";p?.type=="idea"->"! ";else->""}
        val line=row().apply{minimumHeight=dp(64);setPadding(dp(8),dp(4),dp(8),dp(4));MegaControls.ripple(this);setOnClickListener{openNote(e)}}
        line.addView(ImageView(this).apply{setImageResource(R.drawable.action_file);setColorFilter(muted);contentDescription=null},LinearLayout.LayoutParams(dp(24),dp(24)))
        val copy=col().apply{setPadding(dp(12),0,dp(8),0)}
        label(copy,symbol+title(e),16f,ink,true)
        label(copy,listOf(e.folderPath(),e.day(),detail).filter{it.isNotBlank()}.joinToString(" · "),12f,muted)
        line.addView(copy,LinearLayout.LayoutParams(0,-2,1f))
        line.addView(ImageView(this).apply{setImageResource(R.drawable.action_chevron);setColorFilter(muted);contentDescription=null},LinearLayout.LayoutParams(dp(24),dp(24)))
        parent.addView(line);divider(parent)
    }
    private fun notePage(parent:LinearLayout,notes:List<RemoteVaultCatalog.Entry>,empty:String){
        if(notes.isEmpty()){label(parent,empty,15f,muted);return}
        notes.drop(page*60).take(60).forEach{noteRow(parent,it)}
        if(page>0)action(parent,"Previous"){page--;render()}
        if((page+1)*60<notes.size)action(parent,"More"){page++;render()}
    }
    private fun studio(c:RemoteVaultCatalog){
        label(body,"Your commonplace book",23f,ink,true)
        label(body,"${c.notes().size} notes · ${c.folders().size} folders",14f,muted)
        action(body,"Browse Index"){navigate("Index")}
        action(body,"New note"){openNewNote(c,null)}
        divider(body);label(body,"Recent notes",18f,ink,true)
        val recent=c.notes().filter{RemoteVaultCatalog.dashboardCandidate(it)&&props[it.id]?.restricted!=true}.take(12)
        if(recent.isEmpty())label(body,"No recent notes in this vault.",15f,muted)
        recent.forEach{noteRow(body,it)}
        label(body,"Notes open directly from MEGA. Save explicitly to write changes.",13f,muted)
    }
    private fun index(c:RemoteVaultCatalog){
        label(body,"Vault folders",18f,ink,true)
        folderRow(body,"Vault root   ${c.noteCount(c.root)}"){view="Library";folder=c.root;page=0;render()}
        val fs=c.folders()
        fs.drop(page*80).take(80).forEach{e->
            folderRow(body,"${e.path}   ${c.noteCount(e.id)}"){view="Library";folder=e.id;page=0;render()};divider(body)
        }
        if(page>0)action(body,"Previous folders"){page--;render()}
        if((page+1)*80<fs.size)action(body,"More folders"){page++;render()}
    }
    private fun library(c:RemoteVaultCatalog){
        label(body,"Notes and file names",18f,ink,true)
        if(folder==null){action(body,"Browse folders"){navigate("Index")}
            action(body,"New note"){openNewNote(c,null)}
            notePage(body,c.notes(),"No Markdown or text notes found.")
        }else{
            val id=folder!!
            val node=c.entries.find{it.id==id&&it.folder&&!it.archive}
            label(body,node?.path?:"Vault root",16f,gold,true)
            if(writableFolders(c).any{it.first==id})action(body,"New note"){openNewNote(c,id)}
            action(body,"All notes"){folder=null;page=0;render()}
            if(node!=null)action(body,"↑ Parent folder"){folder=node.parent;page=0;render()}
            val children=c.children(id,false)
            if(children.isEmpty())label(body,"No items in this folder.",15f,muted)
            children.drop(page*80).take(80).forEach{e->
                if(e.folder)folderRow(body,e.name){folder=e.id;page=0;render()}
                else if(e.note())noteRow(body,e) else mediaRow(body,e)
            }
            if(page>0)action(body,"Previous"){page--;render()}
            if((page+1)*80<children.size)action(body,"More"){page++;render()}
        }
    }
    private fun search(c:RemoteVaultCatalog,imports:Boolean=false){
        val area=if(imports)VaultSearchIndex.Area.IMPORTS else VaultSearchIndex.Area.REGULAR
        fun currentQuery()=if(imports)importQuery else query
        label(body,if(imports)"Search imported records" else "Search your notes",18f,ink,true)
        label(body,"Search",13f,muted)
        val input=EditText(this).apply{
            setTextColor(ink);setHintTextColor(muted);hint=if(imports)"Search Bee imports" else "Title, path, or words in a note"
            setSingleLine(true);setText(currentQuery());minHeight=dp(48)
            imeOptions=android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH
        }
        body.addView(input)
        val controls=row();body.addView(controls)
        val start=MegaControls.button(this,"Build index",true){}
        val stop=MegaControls.button(this,"Pause",false){}
        controls.addView(start,LinearLayout.LayoutParams(0,-2,1f));controls.addView(stop)
        val progress=ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal)
        body.addView(progress,LinearLayout.LayoutParams(-1,dp(8)))
        val summary=label(body,"",13f,muted)
        val info=label(body,"Private, on-device word index. No note bodies are stored. First build takes time; future searches use SQLite.",12f,muted)
        val clear=MegaControls.button(this,"Clear local search index",false){}
        body.addView(clear,LinearLayout.LayoutParams(-1,-2))
        val results=col();body.addView(results)
        val screen=searchRun
        val all=if(imports)c.importNotes() else c.notes()
        val candidates=all.filter{if(imports)RemoteVaultCatalog.importSearchCandidate(it) else RemoteVaultCatalog.contentSearchCandidate(it)}
        var session:VaultSearchIndex.Session?=null
        val indexed=HashSet<Long>();val skipped=HashSet<Long>();val unavailable=HashSet<Long>()
        var preparing=true;var failed=false;var queryTicket=0;var buildTicket=0
        var indexedQuery="";var queryError=""
        val hits=HashSet<Long>();var lastMatchCount=0;var displayLimit=100
        fun active()=screen==searchRun&&foreground&&!isDestroyed&&!showingNote&&(if(imports)settingsOpen&&importLibraryOpen else !settingsOpen&&view=="Search")
        fun draw(redrawResults:Boolean=true){
            if(!active())return
            val q=currentQuery().trim()
            val matches=if(!redrawResults)emptyList() else if(q.isBlank()){if(imports)all else emptyList()} else all.filter{e->e.path.contains(q,ignoreCase=true)||(indexedQuery==q&&hits.contains(e.id))}
            if(redrawResults)lastMatchCount=matches.size
            val checked=indexed.size+skipped.size+unavailable.size
            progress.max=candidates.size.coerceAtLeast(1);progress.progress=checked
            progress.visibility=if(preparing||searching||checked>0)View.VISIBLE else View.GONE
            progress.isIndeterminate=preparing
            summary.text=when{
                preparing->"Opening local search index…"
                failed->"Search index unavailable. Clear it and rebuild."
                else->"$lastMatchCount matches · ${indexed.size}/${candidates.size} notes indexed"+(if(searching)" · Indexing…" else "")+
                    (if(skipped.isNotEmpty())" · ${skipped.size} restricted/unsupported" else "")+
                    (if(unavailable.isNotEmpty())" · ${unavailable.size} unavailable; retry" else "")
            }
            info.text=if(queryError.isNotEmpty())queryError else if(indexed.isEmpty()&&!searching&&!preparing)
                "Tap Build index once to search note contents. Titles and paths already work."
                else "Content searches match all complete words, not partial words; titles and paths match as you type."
            start.text=if(indexed.isEmpty())"Build index" else if(checked>=candidates.size&&unavailable.isEmpty())"Index up to date" else "Update index"
            start.isEnabled=!preparing&&!failed&&!searching&&session!=null&&(indexed.size+skipped.size<candidates.size)
            stop.isEnabled=searching;clear.isEnabled=!preparing&&!searching
            if(redrawResults){
                results.removeAllViews()
                matches.take(displayLimit).forEach{noteRow(results,it,if(indexedQuery==q&&hits.contains(it.id))"Content match" else "")}
                if(matches.size>displayLimit){
                    if(imports)action(results,"Show more records (${matches.size-displayLimit} remaining)"){displayLimit+=100;draw()}
                    else label(results,"Showing the first 100. Narrow your search.",13f,muted)
                }
                if(imports&&matches.isEmpty())label(results,if(q.isBlank())"No imported records yet." else "No matching records.",14f,muted)
            }
        }
        fun localQuery(){
            if(!active())return
            val q=currentQuery().trim();val ticket=++queryTicket;val held=session
            if(indexedQuery!=q){hits.clear();indexedQuery="";queryError="";draw()}
            else draw(false)
            if(q.isBlank()||held==null)return
            worker.execute{
                val result=try{VaultSearchIndex.query(applicationContext,held,q) to ""}
                catch(_:IllegalArgumentException){emptySet<Long>() to "Use 12 or fewer distinct search words."}
                catch(_:Exception){emptySet<Long>() to "Could not query the local index. Try clearing and rebuilding."}
                runOnUiThread{
                    if(!active()||ticket!=queryTicket||q!=currentQuery().trim())return@runOnUiThread
                    hits.clear();hits.addAll(result.first.filter{indexed.contains(it)})
                    indexedQuery=q;queryError=result.second;draw()
                }
            }
        }
        fun build(){
            val held=session?:return;if(searching||!active())return
            unavailable.clear()
            val todo=candidates.filter{!indexed.contains(it.id)&&!skipped.contains(it.id)}
            if(todo.isEmpty()){draw();return}
            val token=++buildTicket;searching=true;draw()
            var next=0;var inflight=0
            fun advance(){
                if(!active()||token!=buildTicket||!searching)return
                if(next>=todo.size&&inflight==0){searching=false;localQuery();return}
                while(inflight<4&&next<todo.size){
                    val entry=todo[next++];inflight++
                    fun complete(bytes:ByteArray?,oversized:Boolean){
                        if(!active()||token!=buildTicket){bytes?.fill(0);return}
                        worker.execute {
                            var outcome=-1
                            try{
                                if(oversized) { VaultSearchIndex.put(applicationContext,held,entry,null);outcome=0 }
                                else if(bytes!=null){
                                    val raw=bytes.toString(Charsets.UTF_8)
                                    outcome=if(VaultSearchIndex.put(applicationContext,held,entry,raw))1 else 0
                                }
                            }catch(_:Exception){outcome=-1}finally{bytes?.fill(0)}
                            runOnUiThread{
                                if(!active()||token!=buildTicket)return@runOnUiThread
                                inflight--
                                when(outcome){1->indexed.add(entry.id);0->skipped.add(entry.id);else->unavailable.add(entry.id)}
                                if((indexed.size+skipped.size+unavailable.size)%16==0)localQuery() else draw(false)
                                input.post{advance()}
                            }
                        }
                    }
                    val max=if(imports||RemoteVaultCatalog.beeJournal(entry))5L*1024*1024 else 2L*1024*1024
                    if(entry.size>max)complete(null,true)
                    else readBytes(entry,max,false,true){complete(it,false)}
                }
            }
            advance()
        }
        fun prepare(auto:Boolean){
            if(!active())return
            preparing=true;failed=false;session=null;indexed.clear();skipped.clear();unavailable.clear();draw()
            val r=rootHandle?:return
            val account=api?.myEmail?:run{preparing=false;failed=true;draw();return}
            val scope=VaultSearchIndex.scope(account,r)
            worker.execute{
                val existing=try{VaultSearchIndex.prepare(applicationContext,scope,candidates,area)}catch(_:Exception){null}
                runOnUiThread{
                    if(!active())return@runOnUiThread
                    preparing=false
                    if(existing==null){failed=true;draw();return@runOnUiThread}
                    session=existing.session;indexed.addAll(existing.indexed);skipped.addAll(existing.skipped)
                    localQuery()
                    if(auto&&indexed.isNotEmpty()&&indexed.size+skipped.size<candidates.size)build()
                }
            }
        }
        start.setOnClickListener{build()}
        stop.setOnClickListener{buildTicket++;searching=false;localQuery()}
        clear.setOnClickListener{
            android.app.AlertDialog.Builder(this).setTitle(if(imports)"Clear imported records search index?" else "Clear regular search index?")
                .setMessage("This only removes this library’s index on your phone. The other index and MEGA files are unchanged.")
                .setNegativeButton("Cancel",null).setPositiveButton("Clear"){_,_->
                    preparing=true;session=null;queryTicket++;hits.clear();indexed.clear();skipped.clear();unavailable.clear();draw()
                    worker.execute{
                        val ok=try{VaultSearchIndex.clear(applicationContext,area);true}catch(_:Exception){false}
                        runOnUiThread{if(active()){if(ok)prepare(false)else{preparing=false;failed=true;draw()}}}
                    }
                }.show()
        }
        input.setOnEditorActionListener{_,actionId,_->if(actionId==android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH){
            getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(input.windowToken,0)
            localQuery();if(indexed.isEmpty()&&!searching&&!preparing)build();true
        }else false}
        input.addTextChangedListener(object:TextWatcher{
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){
                val q=s?.toString()?:""
                if(imports)importQuery=q else query=q
                displayLimit=100;queryTicket++;hits.clear();indexedQuery="";draw()
                input.postDelayed({if(active()&&q==currentQuery())localQuery()},160)
            }
            override fun afterTextChanged(s:Editable?){}
        })
        draw();prepare(true)
    }
    private fun candidates(c:RemoteVaultCatalog)=c.notes().filter{RemoteVaultCatalog.dashboardCandidate(it)}
    private fun propertyStatus(c:RemoteVaultCatalog){
        val candidates=candidates(c)
        val total=candidates.size
        val looked=candidates.count{attempted.contains(it.id)}
        label(body,"Note properties loaded: ${candidates.count{props.containsKey(it.id)}} / $total"+if(propertiesRunning)" · Loading…" else "",13f,muted)
        if(looked<total&&!propertiesRunning)action(body,"Load more note properties"){loadProperties()}
    }
    private fun prepareBee(a:MegaApiAndroid,root:Long){
        val account=a.myEmail?:return;val scope=NoteDraftStore.scope(account,root)
        if(beeScope==scope)return
        beeScope=scope;beeState=null;beeReady=false;beeWorking=false;beeInfo=""
        worker.execute{
            val result=runCatching{BeeCredentialStore(applicationContext,scope).read()}
            runOnUiThread{
                if(isDestroyed||scope!=beeScope)return@runOnUiThread
                beeState=result.getOrNull();beeReady=true
                if(beeState!=null)BeeArchiveScheduler.ensure(this,scope)
                beeInfo=if(result.isFailure)"Stored Bee connection could not be read. Reconnect." else ""
                if(settingsOpen||view=="Today")render()
            }
        }
    }
    private fun showBeeConnection(){
        val scope=beeScope?:return;val a=api?:return;val root=rootHandle?:return
        if(!beeReady||beeWorking||taskBusy||BeeArchiveJob.running()||!beeActive(scope,a,root))return
        if(beeState==null){connectBee();return}
        android.app.AlertDialog.Builder(this).setTitle("Bee connection")
            .setMessage(beeInfo.ifBlank{"Bee vault · Connected"})
            .setNegativeButton("Close",null)
            .setPositiveButton("Disconnect"){_,_->if(beeActive(scope,a,root))forgetBee()}
            .show()
    }
    private fun beeFolder(c:RemoteVaultCatalog):RemoteVaultCatalog.Entry?{
        val roots=c.children(c.root,false).filter{it.folder&&RemoteVaultCatalog.segment(it.name)=="tasks"}
        if(roots.size!=1)return null
        return c.children(roots.single().id,false).filter{it.folder&&it.name=="Bee"}.singleOrNull()
    }
    private fun canonicalBee(e:RemoteVaultCatalog.Entry,p:RemoteVaultCatalog.Properties):Boolean{
        val parent=catalog?.let{beeFolder(it)}?:return false
        return e.parent==parent.id&&e.name=="Bee todo ${p.sourceId}.md"&&TaskMarkdown.beeOrigin(p,p.sourceId)
    }
    private fun beeActive(scope:String,a:MegaApiAndroid,root:Long)=!isDestroyed&&!isFinishing&&beeScope==scope&&api===a&&rootHandle==root&&MegaRuntime.matches(a,root)
    private fun connectBee(){
        val scope=beeScope?:return;val a=api?:return;val root=rootHandle?:return
        if(beeWorking||taskBusy||!beeReady)return
        val form=col().apply{setPadding(dp(20),dp(8),dp(20),dp(6))}
        label(form,"Enter your own Bee developer token. It stays encrypted on this phone. Do not send it in chat.",14f,ink)
        val token=EditText(this).apply{
            hint="Bee developer token";setSingleLine(true);inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled=false;importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO
            imeOptions=android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            filters=arrayOf(android.text.InputFilter.LengthFilter(8192))
        }
        form.addView(token);val note=label(form,"Use the developer connection already authorized for your Bee account.",13f,muted)
        val dialog=android.app.AlertDialog.Builder(this).setTitle("Connect Bee").setView(form).setNegativeButton("Cancel",null).setPositiveButton("Connect",null).create()
        dialog.setOnShowListener{
            dialog.window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
            val confirm=dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
            confirm.setOnClickListener{
                val raw=token.text.toString().trim()
                if(raw.length !in 16..8192){note.text="Enter a valid developer token.";return@setOnClickListener}
                confirm.isEnabled=false;token.isEnabled=false;dialog.setCancelable(false);dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).isEnabled=false
                beeWorking=true;note.text="Verifying Bee account…"
                val previous=beeState?.account
                worker.execute{
                    val result=runCatching{
                        val client=BeeConnectionClient.direct(raw);val id=client.profile()
                        if(previous!=null&&previous!=id)throw IllegalArgumentException("Different Bee account. Disconnect the previous connection first.")
                        val state=BeeCredentialStore.State(raw,id);BeeCredentialStore(applicationContext,scope).save(state);state
                    }
                    runOnUiThread{
                        if(!beeActive(scope,a,root))return@runOnUiThread
                        beeWorking=false
                        if(result.isSuccess){beeState=result.getOrNull();BeeArchiveScheduler.ensure(this,scope);token.text.clear();beeInfo="";dialog.dismiss();render()}
                        else{note.text="Could not verify or protect the Bee connection. Check your developer token.";confirm.isEnabled=true;token.isEnabled=true;dialog.setCancelable(true);dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).isEnabled=true}
                    }
                }
            }
        };dialog.show()
    }
    private fun forgetBee(){
        val scope=beeScope?:return;if(beeWorking||taskBusy)return
        android.app.AlertDialog.Builder(this).setTitle("Disconnect Bee?")
            .setMessage("Removes the saved token from this phone only. Existing imported notes are preserved.")
            .setNegativeButton("Cancel",null).setPositiveButton("Disconnect"){_,_->
                BeeArchiveScheduler.disable(this,scope);beeWorking=true;render()
                worker.execute{
                    val ok=runCatching{BeeCredentialStore(applicationContext,scope).forget()}.isSuccess
                    runOnUiThread{if(!isDestroyed&&scope==beeScope){beeWorking=false;if(ok){beeState=null;beeInfo=""}else beeInfo="Could not remove the local Bee connection. Try again.";render()}}
                }
            }.show()
    }
    private fun prepareTaskOrder(client:MegaApiAndroid,root:Long){
        val account=client.myEmail?:return
        val scope=NoteDraftStore.scope(account,root)
        if(taskOrderScope==scope)return
        taskOrderScope=scope;taskOrder=emptyList();taskOrderReady=false
        worker.execute {
            val saved=TaskOrderStore.load(applicationContext,scope)
            runOnUiThread{if(!isDestroyed&&scope==taskOrderScope){taskOrder=saved;taskOrderReady=true;if(view=="Today")render()}}
        }
    }
    private fun moveTask(tasks:List<RemoteVaultCatalog.Entry>,from:String,to:String,after:Boolean){
        val scope=taskOrderScope?:return
        if(!taskOrderReady||from==to)return
        val keys=tasks.map{TaskOrderStore.key(it)}
        if(keys.distinct().size!=keys.size||from !in keys||to !in keys)return
        val sorted=keys.toMutableList();sorted.remove(from)
        sorted.add(sorted.indexOf(to)+(if(after)1 else 0),from)
        // Preserve unloaded or completed positions outside the currently visible set.
        val newOrder=(sorted+taskOrder.filter{it !in keys}).distinct().take(10000)
        taskOrder=newOrder
        worker.execute{TaskOrderStore.save(applicationContext,scope,newOrder)}
        if(!taskDragging)render()
    }
    private fun startTaskDrag(row:View,handle:View,key:String):Boolean{
        val scope=taskOrderScope?:return false
        if(taskBusy||taskDragging||!taskOrderReady)return false
        val ok=handle.startDragAndDrop(null,View.DragShadowBuilder(row),TaskDrag(scope,key),0)
        taskDragging=ok;return ok
    }
    private fun beeTaskSource(p:RemoteVaultCatalog.Properties)=p.source.equals("bee",true)
    private fun taskDone(e:RemoteVaultCatalog.Entry,p:RemoteVaultCatalog.Properties):Boolean=
        confirmedBeeStatus[TaskOrderStore.key(e)]?: (p.status in listOf("done","completed")||p.completed.isNotBlank())
    private fun taskRow(e:RemoteVaultCatalog.Entry,p:RemoteVaultCatalog.Properties,tasks:List<RemoteVaultCatalog.Entry>,complete:Boolean,inCompletedGroup:Boolean){
        val line=row();line.setPadding(0,dp(4),0,dp(4))
        val bee=beeTaskSource(p)||e.folderPath().split("/").any{it.equals("Bee",true)}
        val writable=NoteWritePolicy.editable(e)&&e.fingerprint.isNotEmpty()
        val localTask=if(bee)canonicalBee(e,p)&&TaskMarkdown.taskToggleable(p) else TaskMarkdown.localEditable(p)
        val editable=localTask&&!taskBusy&&!MegaNoteWriter.busy()&&writable
        val canToggle=editable&&(!bee||(beeReady&&beeState!=null&&!beeWorking))
        val pending=pendingTaskCompletion?.takeIf{it.first==e.id}?.second
        val check=CheckBox(this).apply{
            isChecked=pending?:complete;isEnabled=canToggle;contentDescription=(if(complete)"Reopen " else "Complete ")+title(e)
            minWidth=dp(48);minimumHeight=dp(48);buttonTintList=android.content.res.ColorStateList.valueOf(if(complete)muted else gold)
            setOnClickListener{if(canToggle&&!taskBusy&&!MegaNoteWriter.busy()){isEnabled=false;mutateTask(e,!complete,null)} else isChecked=complete}
        };line.addView(check,LinearLayout.LayoutParams(dp(48),dp(48)))
        val words=col();val name=label(words,title(e),16f,if(complete)muted else ink,true)
        if(complete)name.paintFlags=name.paintFlags or android.graphics.Paint.STRIKE_THRU_TEXT_FLAG
        val dates=listOf("Start: "+TaskMarkdown.startDate(p,e).ifBlank{"—"},"Due: "+p.due.ifBlank{"—"}).joinToString("   ·   ")
        label(words,dates,12f,if(!complete&&p.due.isNotBlank()&&p.due<LocalDate.now().toString())gold else muted)
        if(bee)label(words,if(beeState!=null)"Bee" else "Bee · connect in Settings",12f,muted)
        words.setOnClickListener{if(!taskBusy&&!MegaNoteWriter.busy())openNote(e)}
        words.isFocusable=true;words.contentDescription=title(e)+". "+dates
        line.addView(words,LinearLayout.LayoutParams(0,-2,1f))
        if(editable){
            val edit=MegaControls.button(this,"Due",false){showTaskForm(e,p)}.apply{contentDescription="Edit due date for "+title(e);tooltipText=contentDescription;setPadding(dp(8),0,dp(8),0);minWidth=dp(48);minimumWidth=dp(48)}
            line.addView(edit,LinearLayout.LayoutParams(-2,dp(48)))
        }
        if(!inCompletedGroup){
            val key=TaskOrderStore.key(e);val at=tasks.indexOf(e)
            val handle=MegaControls.icon(this,R.drawable.action_drag_handle,"Reorder "+title(e)){
                val opts=ArrayList<String>();if(at>0)opts.add("Move up");if(at<tasks.lastIndex)opts.add("Move down")
                if(opts.isNotEmpty())android.app.AlertDialog.Builder(this).setTitle("Reorder task").setItems(opts.toTypedArray()){_,i->
                    val up=opts[i]=="Move up";moveTask(tasks,key,TaskOrderStore.key(tasks[at+if(up)-1 else 1]),!up)
                }.show()
            }.apply{isEnabled=taskOrderReady&&!taskBusy;tooltipText="Drag to reorder; tap for move controls"}
            handle.setOnLongClickListener{startTaskDrag(line,handle,key)}
            var x=0f;var y=0f;val slop=android.view.ViewConfiguration.get(this).scaledTouchSlop
            handle.setOnTouchListener{v,event->
                when(event.actionMasked){
                    android.view.MotionEvent.ACTION_DOWN->{x=event.x;y=event.y;v.parent?.requestDisallowInterceptTouchEvent(true);false}
                    android.view.MotionEvent.ACTION_MOVE->{if(!taskDragging&&(kotlin.math.abs(event.x-x)>slop||kotlin.math.abs(event.y-y)>slop)){
                        v.cancelLongPress();startTaskDrag(line,handle,key)
                    }else false}
                    android.view.MotionEvent.ACTION_UP,android.view.MotionEvent.ACTION_CANCEL->{v.parent?.requestDisallowInterceptTouchEvent(false);false}
                    else->false
                }
            }
            line.addView(handle,LinearLayout.LayoutParams(dp(48),dp(48)))
            line.setOnDragListener{v,event->
                val drag=event.localState as? TaskDrag
                if(drag==null||drag.scope!=taskOrderScope)return@setOnDragListener false
                when(event.action){
                    android.view.DragEvent.ACTION_DRAG_STARTED->true
                    android.view.DragEvent.ACTION_DRAG_ENTERED->{v.setBackgroundColor(Color.rgb(37,37,37));true}
                    android.view.DragEvent.ACTION_DRAG_EXITED->{v.setBackgroundColor(Color.TRANSPARENT);true}
                    android.view.DragEvent.ACTION_DROP->{moveTask(tasks,drag.key,key,event.y>v.height/2f);true}
                    android.view.DragEvent.ACTION_DRAG_ENDED->{v.setBackgroundColor(Color.TRANSPARENT);if(taskDragging){taskDragging=false;v.post{render()}};true}
                    else->true
                }
            }
        }
        body.addView(line,LinearLayout.LayoutParams(-1,-2));divider(body)
    }
    private fun showTaskForm(existing:RemoteVaultCatalog.Entry?=null,properties:RemoteVaultCatalog.Properties?=null){
        val c=catalog?:return;if(taskBusy||MegaNoteWriter.busy())return
        val taskFolders=writableFolders(c).filter{item->item.second.split("/").any{RemoteVaultCatalog.segment(it)=="tasks"}&&!item.second.split("/").any{it.equals("Bee",true)}}
        if(existing==null&&taskFolders.isEmpty()){Toast.makeText(this,"No task folder found in this vault.",Toast.LENGTH_LONG).show();return}
        val form=col().apply{setPadding(dp(20),dp(8),dp(20),dp(4))}
        val title=EditText(this).apply{hint="Task";setSingleLine(true);setText(properties?.title?:"");isEnabled=existing==null
            importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO;imeOptions=android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            filters=arrayOf(android.text.InputFilter.LengthFilter(250))}
        form.addView(title)
        var due=properties?.due?:""
        fun dateRow(caption:String,initial:String,update:(String)->Unit){
            val row=row();var chosen=initial
            val picker=MegaControls.button(this,caption+": "+initial.ifBlank{"Not set"},false){}
            picker.setOnClickListener{
                val d=try{LocalDate.parse(chosen)}catch(_:Exception){LocalDate.now()}
                android.app.DatePickerDialog(this,{_,year,month,day->
                    chosen=LocalDate.of(year,month+1,day).toString();update(chosen);picker.text=caption+": "+chosen
                },d.year,d.monthValue-1,d.dayOfMonth).show()
            }
            row.addView(picker,LinearLayout.LayoutParams(0,-2,1f))
            row.addView(button("Clear"){chosen="";update("");picker.text=caption+": Not set"}.apply{contentDescription="Clear "+caption},LinearLayout.LayoutParams(-2,-2))
            form.addView(row)
        }
        dateRow("Due",due){due=it}
        val destination=Spinner(this).apply{adapter=ArrayAdapter(this@MegaWorkspaceActivity,android.R.layout.simple_spinner_dropdown_item,taskFolders.map{it.second})}
        if(existing==null){label(form,"Save in",13f,muted);form.addView(destination)}
        val notice=label(form,"",13f,gold)
        val d=android.app.AlertDialog.Builder(this).setTitle(if(existing==null)"New task" else "Due date")
            .setView(form).setNegativeButton("Cancel",null).setPositiveButton("Save",null).create()
        d.setOnShowListener{
            val save=d.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
            save.setOnClickListener{
                try{TaskMarkdown.date(due)
                    if(existing!=null){
                        save.isEnabled=false;d.setCancelable(false);d.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).isEnabled=false
                        mutateTask(existing,null,due){result->
                            if(!isDestroyed){if(result.saved)d.dismiss() else {notice.text=result.message;d.setCancelable(true);d.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).isEnabled=true}}
                        }
                    }
                    else{
                        val raw=TaskMarkdown.newTask(title.text.toString(),due,LocalDate.now().toString())
                        val parent=taskFolders.getOrNull(destination.selectedItemPosition)?.first?:throw IllegalArgumentException("Choose a task folder.")
                        val filename="Task "+java.util.UUID.randomUUID()+".md"
                        if(taskBusy||MegaNoteWriter.busy())throw IllegalArgumentException("Another save is running.")
                        // Keep form open on failure; no silent duplicate retry.
                        save.isEnabled=false;d.setCancelable(false)
                        d.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).isEnabled=false
                        submitTask(parent,filename,null,raw){result->
                            if(isDestroyed)return@submitTask
                            if(result.saved)d.dismiss() else {notice.text=result.message;save.isEnabled=false;d.setCancelable(true);d.getButton(android.app.AlertDialog.BUTTON_NEGATIVE).isEnabled=true}
                        }
                    }
                }catch(e:IllegalArgumentException){notice.text=e.message}
            }
        };d.show()
    }
    private fun mutateTask(e:RemoteVaultCatalog.Entry,completed:Boolean?,due:String?,done:((MegaNoteWriter.Result)->Unit)?=null){
        fun result(r:MegaNoteWriter.Result){
            pendingTaskCompletion=null
            if(done!=null)done(r) else if(!r.saved)Toast.makeText(this,r.message,Toast.LENGTH_LONG).show()
            if(!isDestroyed)render()
        }
        val properties=props[e.id]
        val isBee=e.folderPath().split("/").any{it.equals("Bee",true)}||(properties!=null&&beeTaskSource(properties))
        val beeEditable=isBee&&properties!=null&&canonicalBee(e,properties)&&TaskMarkdown.taskToggleable(properties)
        if(taskBusy||MegaNoteWriter.busy()||BeeArchiveJob.running()||!NoteWritePolicy.editable(e)||e.fingerprint.isEmpty()||
            (if(isBee)!beeEditable else properties==null||!TaskMarkdown.localEditable(properties))){
            result(MegaNoteWriter.Result(false,"This task cannot be edited locally."));return
        }
        if(beeEditable&&completed!=null){
            syncBeeCompletion(e,properties!!,completed,result={result(it)})
            return
        }
        if(completed!=null)pendingTaskCompletion=e.id to completed
        taskBusy=true;render()
        readBytes(e,NoteWritePolicy.MAX_BYTES.toLong(),false,true){bytes->
            if(bytes==null){taskBusy=false;result(MegaNoteWriter.Result(false,"Task changed or unavailable. Refresh first."));return@readBytes}
            val raw=try{NoteWritePolicy.decode(bytes)}catch(_:Exception){null}finally{bytes.fill(0)}
            val next=try{
                if(raw==null)throw IllegalArgumentException("Invalid task text.")
                val today=LocalDate.now().toString()
                if(completed!=null)TaskMarkdown.complete(raw,completed,today)
                else if(beeEditable)TaskMarkdown.beeDue(raw,properties!!.sourceId,due?:"",today)
                else TaskMarkdown.changeDue(raw,due?:"",today)
            }catch(ex:Exception){taskBusy=false;result(MegaNoteWriter.Result(false,ex.message?:"Could not edit task."));return@readBytes}
            taskBusy=false;submitTask(e.parent,e.name,e,next,retainPosition=completed!=null){result(it)}
        }
    }
    private fun syncBeeCompletion(e:RemoteVaultCatalog.Entry,p:RemoteVaultCatalog.Properties,target:Boolean,result:(MegaNoteWriter.Result)->Unit){
        val scope=beeScope;val state=beeState;val a=api;val root=rootHandle
        if(scope==null||state==null||a==null||root==null||!beeReady||beeWorking||BeeArchiveJob.running()||!beeActive(scope,a,root)){
            result(MegaNoteWriter.Result(false,"Connect Bee in Settings to update this task."));return
        }
        taskBusy=true;beeWorking=true;pendingTaskCompletion=e.id to target;render()
        fun fail(message:String){
            taskBusy=false;beeWorking=false;result(MegaNoteWriter.Result(false,message))
        }
        readBytes(e,NoteWritePolicy.MAX_BYTES.toLong(),false,true){bytes->
            if(bytes==null){fail("The task changed or is unavailable. Refresh first.");return@readBytes}
            val raw=try{NoteWritePolicy.decode(bytes)}catch(_:Exception){null}finally{bytes.fill(0)}
            if(raw==null||!TaskMarkdown.beeOrigin(RemoteVaultCatalog.properties(raw),p.sourceId)){
                fail("The Bee task link could not be verified.");return@readBytes
            }
            // Validate that this exact note can be updated before contacting Bee.
            val next=try{TaskMarkdown.completeBee(raw,p.sourceId,target,LocalDate.now().toString())}
                catch(_:Exception){fail("This task has unsupported properties. No Bee update was sent.");return@readBytes}
            worker.execute{
                val verified=runCatching{BeeConnectionClient.direct(state.token).setCompleted(state.account,p.sourceId,target)}.isSuccess
                runOnUiThread{
                    if(!beeActive(scope,a,root)){taskBusy=false;beeWorking=false;pendingTaskCompletion=null;return@runOnUiThread}
                    if(!verified){fail("Bee did not confirm the change. Check your connection and retry.");return@runOnUiThread}
                    val key=TaskOrderStore.key(e)
                    taskGroupOverrides.putIfAbsent(key,taskDone(e,p))
                    confirmedBeeStatus[key]=target
                    taskBusy=false;beeWorking=false
                    // Only save locally after receiving the matching provider status.
                    submitTask(e.parent,e.name,e,next,retainPosition=true){out->
                        if(out.saved)result(out)
                        else result(MegaNoteWriter.Result(false,"Bee confirmed the change, but the MEGA copy could not be saved. Refresh and retry."))
                    }
                }
            }
        }
    }
    // Update the in-memory catalog from the verified upload rather than walking
    // every remote folder again. The on-device search index sees its new revision
    // on the next search and keeps all unchanged records.
    private fun acceptSavedNote(a:MegaApiAndroid,root:Long,original:RemoteVaultCatalog.Entry?,
                                result:MegaNoteWriter.Result,raw:String,retainPosition:Boolean=false){
        if(!result.saved||api!==a||rootHandle!=root||!MegaRuntime.matches(a,root))return
        val c=catalog
        val replacement=result.savedEntry
        val updated=if(c!=null&&c.root==root&&replacement!=null)c.withSavedNote(original,replacement) else null
        if(updated==null||replacement==null){
            // The upload is verified, but local metadata is stale or incomplete.
            // Retain the safe recovery behavior only for this exceptional case.
            generation++;catalog=null;loading=false;catalogError=null
            props.clear();attempted.clear();propertiesRunning=false;page=0
            if(foreground)scan()
            return
        }
        if(original!=null){
            if(retainPosition){
                val key=TaskOrderStore.key(original)
                props[original.id]?.let{previous->taskGroupOverrides.putIfAbsent(key,taskDone(original,previous))}
                confirmedBeeStatus.remove(key)
            }
            props.remove(original.id);attempted.remove(original.id)
        }
        props[replacement.id]=RemoteVaultCatalog.properties(raw);attempted.add(replacement.id)
        catalog=updated
        render();maybeLoadProperties()
    }
    private fun submitTask(parent:Long,name:String,original:RemoteVaultCatalog.Entry?,raw:String,retainPosition:Boolean=false,done:(MegaNoteWriter.Result)->Unit){
        val a=api;val r=rootHandle;val account=a?.myEmail
        if(a==null||r==null||account==null||taskBusy||MegaNoteWriter.busy()||BeeArchiveJob.running()){done(MegaNoteWriter.Result(false,"MEGA not ready. Refresh first."));return}
        val bytes=try{NoteWritePolicy.checkedBytes(raw)}catch(ex:Exception){done(MegaNoteWriter.Result(false,ex.message?:"Invalid task"));return}
        taskBusy=true;render()
        MegaNoteWriter.save(applicationContext,a,MegaNoteWriter.Request(account,r,parent,name,original,bytes)){result->
            taskBusy=false;if(isDestroyed||isFinishing)return@save
            if(result.saved){
                Toast.makeText(this,"Task saved",Toast.LENGTH_SHORT).show()
                acceptSavedNote(a,r,original,result,raw,retainPosition)
            }else if(!retainPosition)render()
            done(result)
        }
    }
    private fun today(c:RemoteVaultCatalog){
        label(body,LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, MMMM d")),23f,ink,true)
        val header=row();label(header,"Tasks",18f,ink,true).layoutParams=LinearLayout.LayoutParams(0,-2,1f)
        header.addView(MegaControls.button(this,"+ Task",true){showTaskForm()}.apply{isEnabled=!taskBusy&&!MegaNoteWriter.busy()},LinearLayout.LayoutParams(-2,dp(48)))
        body.addView(header)
        if(taskBusy)label(body,"Working on tasks…",13f,muted)
        // Keep a way to scan remaining notes for tasks without a diagnostic footer.
        if(!propertiesRunning&&candidates(c).any{it.id !in attempted})
            action(body,"Find more tasks"){loadProperties()}
        val taskNotes=candidates(c).filter{e->val p=props[e.id];p!=null&&p.valid&&!p.restricted&&p.type=="task"}
        val ranks=taskOrder.withIndex().associate{it.value to it.index}
        fun done(e:RemoteVaultCatalog.Entry)=taskDone(e,props[e.id]!!)
        fun inCompletedGroup(e:RemoteVaultCatalog.Entry)=taskGroupOverrides[TaskOrderStore.key(e)]?:done(e)
        val tasks=taskNotes.filter{e->val p=props[e.id]!!;!inCompletedGroup(e)&&(p.openTask()||taskGroupOverrides.containsKey(TaskOrderStore.key(e)))}
            .sortedWith(compareBy({ranks[TaskOrderStore.key(it)]?:Int.MAX_VALUE},{props[it.id]?.due?.ifBlank{"9999"}},{"${it.name}"}))
        if(tasks.isEmpty())label(body,if(propertiesRunning)"Checking task properties…" else "Nothing to do yet. Add a task.",14f,muted)
        val visible=tasks.take(taskVisibleLimit)
        visible.forEach{e->taskRow(e,props[e.id]!!,visible,done(e),false)}
        if(tasks.size>visible.size)action(body,"Show more tasks (${tasks.size-visible.size} remaining)"){taskVisibleLimit+=120;render()}
        val grouped=taskNotes.filter{inCompletedGroup(it)}
        grouped.forEach{val key=TaskOrderStore.key(it);if(key !in completedOrder)completedOrder.add(key)}
        val completedRanks=completedOrder.withIndex().associate{it.value to it.index}
        val completed=grouped.sortedBy{completedRanks[TaskOrderStore.key(it)]?:Int.MAX_VALUE}
        if(completed.isNotEmpty()){
            action(body,(if(taskCompletedExpanded)"▾ " else "▸ ")+"Completed (${completed.size})"){taskCompletedExpanded=!taskCompletedExpanded;render()}
            if(taskCompletedExpanded)completed.take(100).forEach{e->taskRow(e,props[e.id]!!,emptyList(),done(e),true)}
        }
    }
    private fun journal(c:RemoteVaultCatalog){
        label(body,"Memories and journal entries",18f,ink,true)
        val entries=c.notes().filter{e->
            val p=props[e.id]
            RemoteVaultCatalog.beeJournal(e)||RemoteVaultCatalog.dashboardCandidate(e)&&p?.restricted!=true&&(p?.memory()==true||(p==null&&RemoteVaultCatalog.journalHint(e)))
        }
        if(entries.isEmpty())label(body,"No journal entries identified yet.",15f,muted)
        notePage(body,entries,"No entries")
        propertyStatus(c)
    }
    private fun media(c:RemoteVaultCatalog){
        label(body,"Stored media archive",18f,ink,true)
        label(body,"Separate from note search and Index. Tap a picture or PDF to preview it.",13f,muted)
        val roots=c.entries.filter{it.archive&&it.parent==c.root&&it.folder}
        if(mediaFolder==null){
            if(roots.isEmpty())label(body,"No Media Archive folder found.",15f,muted)
            roots.forEach{e->folderRow(body,e.name){mediaFolder=e.id;page=0;render()}}
        }else{
            val node=c.entries.find{it.id==mediaFolder}
            label(body,node?.path?:"Media Archive",16f,gold,true)
            action(body,"↑ Back"){mediaFolder=if(node?.parent==c.root)null else node?.parent;page=0;render()}
            val children=c.children(mediaFolder!!,true)
            children.drop(page*80).take(80).forEach{e->
                if(e.folder)folderRow(body,e.name){mediaFolder=e.id;page=0;render()}
                else mediaRow(body,e)
            }
            if(page>0)action(body,"Previous"){page--;render()}
            if((page+1)*80<children.size)action(body,"More"){page++;render()}
        }
    }
    private fun maybeLoadProperties(){
        if((view=="Today"||view=="Journal")&&attempted.isEmpty()&&!propertiesRunning&&catalog!=null&&foreground)loadProperties()
    }
    private fun loadProperties(){
        val c=catalog?:return;if(propertiesRunning||!foreground)return
        val g=generation;val day=LocalDate.now().toString()
        val next=candidates(c).filter{!attempted.contains(it.id)}.sortedWith(compareBy<RemoteVaultCatalog.Entry>(
            {if(view=="Journal"&&RemoteVaultCatalog.journalHint(it)||view=="Today"&&RemoteVaultCatalog.taskHint(it))0 else if(it.day()==day)1 else 2},
            {-it.modified}
        )).take(24)
        if(next.isEmpty())return
        propertiesRunning=true;render()
        fun step(i:Int){
            if(g!=generation||isDestroyed)return
            if(!foreground||i>=next.size||searching){
                propertiesRunning=false;if(!searching)render()
                if(foreground&&view=="Today"&&!searching&&catalog?.let{current->candidates(current).any{RemoteVaultCatalog.taskHint(it)&&it.id !in attempted}}==true)
                    body.post{if(!isDestroyed&&!propertiesRunning&&view=="Today"&&catalog!=null)loadProperties()}
                return
            }
            val e=next[i]
            // An incremental save may have replaced this exact entry while the
            // property loader was reading older metadata. Keep the other reads,
            // but do not restore stale properties or resurrect an old handle.
            if(catalog?.entries?.any{it===e}!=true){step(i+1);return}
            attempted.add(e.id)
            readBytes(e,32768L,true){raw->
                if(g!=generation||isDestroyed){raw?.fill(0);return@readBytes}
                if(raw!=null){
                    if(catalog?.entries?.any{it===e}==true)props[e.id]=RemoteVaultCatalog.properties(raw.toString(Charsets.UTF_8))
                    raw.fill(0)
                }
                step(i+1)
            }
        }
        step(0)
    }
    /** Recheck the live node is beneath the selected vault; a handle alone is not sufficient. */
    private fun scopedNode(e:RemoteVaultCatalog.Entry):MegaNode?{
        val a=api?:return null;val r=rootHandle?:return null
        val node=a.getNodeByHandle(e.id)?:return null
        if(!node.isFile||node.parentHandle!=e.parent)return null
        var p: MegaNode?=node
        val seen=HashSet<Long>()
        while(p!=null&&seen.add(p.handle)&&seen.size<=64){if(p.handle==r)return node;p=a.getParentNode(p)}
        return null
    }
    /** Reads a bounded byte range in RAM, never downloads the whole vault or writes notes. */
    private fun readBytes(e:RemoteVaultCatalog.Entry,max:Long,prefix:Boolean,verifyRevision:Boolean=false,done:(ByteArray?)->Unit){
        val a=api?:run{done(null);return}
        val g=generation
        val n=scopedNode(e)?:run{done(null);return}
        fun matches(node:MegaNode?)=node!=null&&node.size==e.size&&node.modificationTime==e.modified&&(node.fingerprint?:"")==e.fingerprint
        if(verifyRevision&&!matches(n)){done(null);return}
        if(n.size<0||(!prefix&&n.size>max)){done(null);return}
        val length=minOf(n.size,max)
        if(length==0L){done(ByteArray(0));return}
        val out=ByteArrayOutputStream(length.toInt())
        try{a.startStreaming(n,0L,length,object:MegaTransferListenerInterface{
            override fun onTransferStart(api:MegaApiJava,t:MegaTransfer){}
            override fun onTransferUpdate(api:MegaApiJava,t:MegaTransfer){}
            override fun onTransferTemporaryError(api:MegaApiJava,t:MegaTransfer,e:MegaError){}
            override fun onTransferData(api:MegaApiJava,t:MegaTransfer,buffer:ByteArray):Boolean{
                if(stopped.get())return false
                synchronized(out){if(out.size()+buffer.size>length)return false;out.write(buffer)}
                return true
            }
            override fun onFolderTransferUpdate(api:MegaApiJava,t:MegaTransfer,stage:Int,folderCount:Long,createdFolderCount:Long,fileCount:Long,currentFolder:String?,currentFileLeafName:String?){}
            override fun onTransferFinish(api:MegaApiJava,t:MegaTransfer,error:MegaError){
                val bytes=synchronized(out){if(error.errorCode==MegaError.API_OK&&out.size().toLong()==length)out.toByteArray() else null}
                runOnUiThread{
                    if(g==generation&&!isDestroyed){
                        if(verifyRevision&&!matches(scopedNode(e))){bytes?.fill(0);done(null)}else done(bytes)
                    }else bytes?.fill(0)
                }
            }
        })}catch(_:Throwable){done(null)}
    }
    private fun openNote(e:RemoteVaultCatalog.Entry){
        if(view=="Today")clearTaskPresentation()
        cancelSearch();closePreview();val request=++readRequest;showingNote=true
        layout(title(e),true);label(body,"Reading from MEGA…",13f,muted)
        val beeRecord=RemoteVaultCatalog.beeArchive(e)
        val max=if(beeRecord)5L*1024*1024 else 2L*1024*1024
        if(e.size>max){label(body,"This note exceeds the ${max/(1024*1024)} MB preview limit. Use Obsidian to open it.",15f,muted);return}
        readBytes(e,max,false,true){bytes->
            if(request!=readRequest||!showingNote||!foreground){bytes?.fill(0);return@readBytes}
            if(bytes==null){label(body,"Could not read this note. Go back and refresh the vault.",15f,muted);return@readBytes}
            val original=try{NoteWritePolicy.decode(bytes)}catch(_:Exception){null}
            val raw=RemoteVaultCatalog.normalized(original?:bytes.toString(Charsets.UTF_8));bytes.fill(0)
            val p=RemoteVaultCatalog.properties(raw);props[e.id]=p;attempted.add(e.id)
            val noteTitle=if(p.valid&&p.title.isNotBlank())p.title else e.title()
            layout(noteTitle,true);label(body,e.folderPath()+" · Markdown",13f,muted)
            if(original!=null&&NoteWritePolicy.editable(e)&&p.valid&&!p.restricted&&e.fingerprint.isNotEmpty())
                action(body,"Edit note"){openEditor(e,e.parent,e.title(),original)}
            var text=if(p.bodyOffset>0)raw.substring(p.bodyOffset) else raw
            if(text.trimStart().lineSequence().firstOrNull()=="# $noteTitle")text=text.trimStart().substringAfter('\n',"").trimStart()
            if(beeRecord&&text.length>32_000){
                // Avoid asking TextView to lay out several megabytes of transcript.
                // Cut at safe UTF-16 boundaries and render one selectable page at a time.
                val offsets=ArrayList<Int>();offsets.add(0)
                var at=0
                while(at<text.length){
                    var next=minOf(text.length,at+32_000)
                    if(next<text.length&&Character.isHighSurrogate(text[next-1]))next--
                    offsets.add(next);at=next
                }
                var selected=0
                val controls=row();body.addView(controls)
                val previous=button("Previous"){}
                val position=TextView(this).apply{setTextColor(ink);gravity=Gravity.CENTER}
                val next=button("Next"){}
                controls.addView(previous);controls.addView(position,LinearLayout.LayoutParams(0,-2,1f));controls.addView(next)
                val content=label(body,"",16f).apply{setTextIsSelectable(true)}
                fun pageText(){
                    position.text="${selected+1} / ${offsets.size-1}"
                    previous.isEnabled=selected>0;next.isEnabled=selected<offsets.size-2
                    content.text=text.substring(offsets[selected],offsets[selected+1])
                    currentScroll?.scrollTo(0,0)
                }
                previous.setOnClickListener{if(selected>0){selected--;pageText()}}
                next.setOnClickListener{if(selected<offsets.size-2){selected++;pageText()}}
                pageText()
            }else label(body,text.ifEmpty{"(Empty note)"},16f).setTextIsSelectable(true)
            // Archive records are untrusted source material; do not interpret their
            // text as implicit links to the owner's other files.
            val links=if(beeRecord)emptyList() else catalog?.linkedMedia(e,text).orEmpty()
            if(links.isNotEmpty()){
                divider(body);label(body,"Attachments",18f,ink,true)
                links.forEach{mediaRow(body,it)}
            }
        }
    }
    private fun writableFolders(c:RemoteVaultCatalog):List<Pair<Long,String>>{
        return listOf(c.root to "Vault root")+c.folders().filter{e->
            e.path.split("/").all{NoteWritePolicy.allowedFolderSegment(it)}
        }.map{it.id to it.path}
    }
    private fun openNewNote(c:RemoteVaultCatalog,parent:Long?){
        val choices=writableFolders(c)
        val selected=parent?:choices.firstOrNull{RemoteVaultCatalog.segment(it.second)=="inbox"}?.first?:c.root
        openEditor(null,selected,"","")
    }
    private fun openEditor(original:RemoteVaultCatalog.Entry?,parent:Long,title:String,markdown:String,recovered:NoteDraftStore.Draft?=null){
        val c=catalog?:return
        if(editorSaving||MegaNoteWriter.busy())return
        if(!draftReady){Toast.makeText(this,"Wait for your private drafts to load before editing.",Toast.LENGTH_SHORT).show();return}
        if(recovered==null&&savedDraft!=null){
            android.app.AlertDialog.Builder(this).setTitle("A draft is waiting")
                .setMessage("Resume your saved draft before starting another note.")
                .setNegativeButton("Cancel",null).setPositiveButton("Resume draft"){_,_->resumeDraft()}.show();return
        }
        val root=rootHandle?:return
        val a=api?:return
        val account=a.myEmail?:return
        val scope=NoteDraftStore.scope(account,root)
        if(scope!=draftScope)return
        cancelSearch();closePreview();readRequest++
        showingNote=true;editorOpen=true
        layout(if(original==null)"New note" else "Edit note",true)
        val baseline=recovered?.baseline?:markdown
        val draftId=recovered?.id?:java.util.UUID.randomUUID().toString()
        val choices=writableFolders(c).toMutableList()
        if(choices.none{it.first==parent})choices.add(parent to "Previous folder (unavailable)")
        val titleInput=EditText(this).apply{
            setSingleLine(true);setTextColor(ink);setHintTextColor(muted);hint="Title";setText(title)
            minHeight=dp(48);isSaveEnabled=false;filters=arrayOf(android.text.InputFilter.LengthFilter(1024))
            imeOptions=android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO
        }
        val select=Spinner(this).apply{
            adapter=ArrayAdapter(this@MegaWorkspaceActivity,android.R.layout.simple_spinner_dropdown_item,choices.map{it.second})
            setSelection(choices.indexOfFirst{it.first==parent}.coerceAtLeast(0))
            contentDescription="Destination folder";isEnabled=original==null
        }
        if(original==null){
            body.addView(titleInput);label(body,"Save in",13f,muted);body.addView(select)
        }else label(body,original.name+" · "+original.folderPath(),13f,muted)
        val input=NativeNoteEditor(this,markdown,if(original!=null)baseline else "")
        body.addView(input,LinearLayout.LayoutParams(-1,-2))
        val notice=label(body,if(original==null)"Save creates a new Markdown file in MEGA." else "Save checks the original MEGA version. Version history must be enabled.",13f,muted)
        draftNotice=label(body,if(recovered!=null)"Recovered local draft" else "Unsaved edits are kept locally.",13f,muted)
        fun destination()=if(original==null)choices.getOrNull(select.selectedItemPosition)?.first?:parent else original.parent
        draftSnapshot={NoteDraftStore.Draft(draftId,destination(),titleInput.text.toString(),input.source(),baseline,original)}
        editorDirty={if(original==null)input.source().isNotEmpty()||titleInput.text.isNotEmpty() else input.source()!=baseline}
        input.onChanged{if(!editorSaving)scheduleDraft()}
        titleInput.addTextChangedListener(object:TextWatcher{
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){if(!editorSaving)scheduleDraft()}
            override fun afterTextChanged(s:Editable?){}
        })
        select.onItemSelectedListener=object:android.widget.AdapterView.OnItemSelectedListener{
            override fun onItemSelected(p:android.widget.AdapterView<*>?,v:View?,position:Int,id:Long){if(!editorSaving&&destination()!=parent)scheduleDraft()}
            override fun onNothingSelected(p:android.widget.AdapterView<*>?){}
        }
        val save=MegaControls.button(this,"Save to MEGA",true){}
        val copy=MegaControls.button(this,"Save as a new copy",false){}
        body.addView(save,LinearLayout.LayoutParams(-1,-2))
        if(original!=null)body.addView(copy,LinearLayout.LayoutParams(-1,-2))
        fun enabled(value:Boolean){
            editorSaving=!value;save.isEnabled=value;copy.isEnabled=value;input.setEditingEnabled(value)
            titleInput.isEnabled=value;select.isEnabled=value&&original==null
        }
        editorSetEnabled={enabled(it)}
        save.setOnClickListener{
            if(editorSaving)return@setOnClickListener
            val text=input.source()
            if(original!=null&&text==baseline){enabled(false);forgetEditorDraft{ok->enabled(true);if(ok)closeEditor() else notice.text="Could not clear the local draft."};return@setOnClickListener}
            val fileName=try{if(original==null)NoteWritePolicy.newTitle(titleInput.text.toString())+".md" else original.name}
                catch(e:IllegalArgumentException){titleInput.error=e.message;return@setOnClickListener}
            val target=destination()
            val bytes=try{NoteWritePolicy.checkedBytes(text)}catch(e:IllegalArgumentException){notice.text=e.message;return@setOnClickListener}
            enabled(false);notice.text="Saving private draft before upload…";input.hideKeyboard()
            persistEditorDraft checkpointDone@{ok->
                if(!ok||isDestroyed||isFinishing){bytes.fill(0);if(!isDestroyed){enabled(true);notice.text="Draft checkpoint failed. No upload started."};return@checkpointDone}
                notice.text="Checking MEGA and saving…"
                MegaNoteWriter.save(applicationContext,a,MegaNoteWriter.Request(account,root,target,fileName,original,bytes)) callback@{result->
                    if(!result.saved){if(!isDestroyed&&!isFinishing){enabled(true);notice.text=result.message};return@callback}
                    // The remote save is verified; clear exactly this checkpoint even if the Activity died.
                    NoteDraftStore.clear(applicationContext,scope,draftId){cleared->
                        if(isDestroyed||isFinishing)return@clear
                        enabled(true);notice.text=result.message
                        if(!cleared){notice.text="Saved to MEGA, but local draft cleanup failed. Verify the note before retrying.";return@clear}
                        if(draftScope==scope)savedDraft=null
                        Toast.makeText(this,"Saved to MEGA",Toast.LENGTH_SHORT).show()
                        draftSnapshot=null;draftNotice=null;editorSetEnabled=null;editorOpen=false;editorDirty={false};showingNote=false;readRequest++
                        acceptSavedNote(a,root,original,result,text)
                        // If a connection changed while the draft was being
                        // cleared, do not apply metadata from the previous scope.
                        val current=api;val currentRoot=rootHandle
                        if(current!=null&&currentRoot!=null)prepareDraftScope(current,currentRoot)
                        render()
                    }
                }
            }
        }
        copy.setOnClickListener{
            if(editorSaving)return@setOnClickListener
            val draft=NoteDraftStore.Draft(draftId,parent,title+" (copy)",input.source(),"",null)
            enabled(false);draftHandler.removeCallbacks(checkpoint);checkpointScheduled=false
            NoteDraftStore.save(applicationContext,scope,draft){ok->
                if(isDestroyed)return@save
                enabled(true)
                if(ok){savedDraft=draft;openEditor(null,parent,draft.title,draft.text,draft)}else notice.text="Could not prepare the local copy."
            }
        }
    }
    private fun openMedia(e:RemoteVaultCatalog.Entry){
        cancelSearch();closePreview()
        val request=++readRequest;showingNote=true
        layout(e.name,true);label(body,"Loading from MEGA…",13f,muted)
        val kind=RemoteVaultCatalog.previewKind(e)
        readBytes(e,25L*1024*1024,false){bytes->
            if(request!=readRequest||!showingNote||!foreground){bytes?.fill(0);return@readBytes}
            if(bytes==null){label(body,"Could not preview this file (25 MB limit or unavailable).",14f,muted);return@readBytes}
            worker.execute{
                var bitmap:Bitmap?=null;var file:File?=null
                try{
                    if(kind=="image"){
                        val options=BitmapFactory.Options().apply{inJustDecodeBounds=true}
                        BitmapFactory.decodeByteArray(bytes,0,bytes.size,options)
                        if(options.outWidth>0&&options.outHeight>0){
                            var sample=1;while(maxOf(options.outWidth,options.outHeight)/sample>1800)sample*=2
                            options.inJustDecodeBounds=false;options.inSampleSize=sample
                            bitmap=BitmapFactory.decodeByteArray(bytes,0,bytes.size,options)
                            val rotation=try{ExifInterface(ByteArrayInputStream(bytes)).rotationDegrees}catch(_:Exception){0}
                            if(rotation!=0&&bitmap!=null){
                                val old=bitmap!!
                                bitmap=Bitmap.createBitmap(old,0,0,old.width,old.height,Matrix().apply{postRotate(rotation.toFloat())},true)
                                if(old!==bitmap)old.recycle()
                            }
                        }
                    }else if(kind=="pdf"){
                        file=File.createTempFile("cp-pdf-",".pdf",cacheDir);file!!.writeBytes(bytes)
                    }
                }catch(_:Exception){file?.delete();file=null;bitmap=null}
                finally{bytes.fill(0)}
                runOnUiThread{
                    if(request!=readRequest||!showingNote||!foreground||isDestroyed){file?.delete();bitmap?.recycle();return@runOnUiThread}
                    if(bitmap!=null){layout(e.name,true);label(body,e.folderPath()+" · "+e.day(),13f,muted);showBitmap(bitmap!!)}
                    else if(file!=null){pdfFile=file;showPdf(e,0,request)}
                    else{layout(e.name,true);label(body,"This file could not be previewed.",15f,muted)}
                }
            }
        }
    }
    private fun showBitmap(bitmap:Bitmap){
        previewBitmap=bitmap
        body.addView(ImageView(this).apply{setImageBitmap(bitmap);adjustViewBounds=true;scaleType=ImageView.ScaleType.FIT_CENTER;contentDescription="File preview"},LinearLayout.LayoutParams(-1,-2))
    }
    private fun showPdf(e:RemoteVaultCatalog.Entry,index:Int,request:Int){
        val file=pdfFile?:return
        layout(e.name,true);label(body,"Loading PDF page…",13f,muted)
        worker.execute{
            var bitmap:Bitmap?=null;var count=0
            try{
                ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY).use{fd->
                    PdfRenderer(fd).use{renderer->
                        count=renderer.pageCount
                        if(index in 0 until count)renderer.openPage(index).use{page->
                            val scale=minOf(1.8f,1600f/maxOf(page.width,page.height))
                            bitmap=Bitmap.createBitmap(maxOf(1,(page.width*scale).toInt()),maxOf(1,(page.height*scale).toInt()),Bitmap.Config.ARGB_8888)
                            bitmap!!.eraseColor(Color.WHITE);page.render(bitmap!!,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        }
                    }
                }
            }catch(_:Exception){bitmap=null}
            runOnUiThread{
                if(request!=readRequest||file!==pdfFile||!foreground||!showingNote||isDestroyed){bitmap?.recycle();return@runOnUiThread}
                layout(e.name,true)
                if(bitmap==null){label(body,"PDF preview unavailable.",14f,muted);return@runOnUiThread}
                val controls=row();body.addView(controls)
                controls.addView(button("Previous"){showPdf(e,index-1,request)}.apply{isEnabled=index>0})
                val pageLabel=TextView(this).apply{text="${index+1} / $count";setTextColor(ink);gravity=Gravity.CENTER}
                controls.addView(pageLabel,LinearLayout.LayoutParams(0,-2,1f))
                controls.addView(button("Next"){showPdf(e,index+1,request)}.apply{isEnabled=index+1<count})
                showBitmap(bitmap!!)
            }
        }
    }
    override fun onBackPressed(){
        if(showingNote){leaveReader();return}
        if(importLibraryOpen){closeImportLibrary();return}
        if(settingsOpen){closeAppSettings();return}
        if(view=="Library"&&folder!=null){folder=null;page=0;render();return}
        if(view!="Studio"){navigate("Studio");return}
        super.onBackPressed()
    }
}
