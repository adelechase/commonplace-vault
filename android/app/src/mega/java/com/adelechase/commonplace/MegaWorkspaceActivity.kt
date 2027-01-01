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
 * folder, show live records by handle, never save a draft or mutate remote files.
 */
class MegaWorkspaceActivity : Activity(){
    private val ink=Color.rgb(241,241,236)
    private val muted=Color.rgb(180,180,173)
    private val gold=Color.rgb(241,206,87)
    private val tabs=listOf("Studio","Today","Journal","Library","Media","Search")
    private lateinit var body:LinearLayout
    private var view="Studio"
    private var folder:Long?=null
    private var mediaFolder:Long?=null
    private var query=""
    private var page=0
    private var showingNote=false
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
        super.onStart();foreground=true
        MegaRuntime.observe(observer)
        try{MegaRuntime.open(this,MegaSessionStore(this).read())}
        catch(_:Exception){status="Could not read the saved connection. Open MEGA settings to reconnect.";render()}
    }
    override fun onStop(){
        foreground=false;MegaRuntime.unobserve(observer);readRequest++;cancelSearch();if(showingNote)body.removeAllViews();closePreview();showingNote=false
        super.onStop()
    }
    override fun onDestroy(){
        stopped.set(true);generation++;closePreview();worker.shutdownNow();super.onDestroy()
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
                status="MEGA vault · Read-only"
                if(catalog==null&&!loading)scan() else render()
            }
        }
    }
    private fun clearCatalog(){
        generation++;readRequest++;cancelSearch(true);closePreview();api=null;rootHandle=null;catalog=null;catalogError=null;loading=false
        folder=null;mediaFolder=null;page=0;props.clear();attempted.clear();propertiesRunning=false;showingNote=false
    }
    private fun connectSettings(){startActivity(Intent(this,MegaConnectionActivity::class.java))}
    private fun refresh(){
        val a=api;val r=rootHandle
        if(a==null||r==null||busyConnection)return
        generation++;readRequest++;cancelSearch(true);closePreview();catalog=null;loading=false;catalogError=null;props.clear();attempted.clear()
        propertiesRunning=false;folder=null;mediaFolder=null;page=0;showingNote=false
        MegaRuntime.refresh(this)
    }
    private data class Pending(val handle:Long,val path:String,val archive:Boolean,val depth:Int)
    private fun scan(){
        val a=api?:return;val r=rootHandle?:return;val g=++generation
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
                        list.add(RemoteVaultCatalog.Entry(child.handle,parent.handle,name,path,child.isFolder,child.size,child.modificationTime,child.creationTime,archived,false))
                        if(child.isFolder)q.add(Pending(child.handle,path,archived,parent.depth+1))
                    }
                }
                if(q.isNotEmpty())partial=true
                val result=RemoteVaultCatalog(r,list,partial)
                runOnUiThread{
                    if(g!=generation||isFinishing||isDestroyed)return@runOnUiThread
                    catalog=result;loading=false;render();maybeLoadProperties()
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
    private fun leaveReader(){showingNote=false;readRequest++;closePreview();render()}
    private fun cancelSearch(clear:Boolean=false){
        searchRun++;searching=false
        if(clear){contentHits.clear();searchedQuery="";searchProgress=0;searchTotal=0;searchSkipped=0}
    }
    private fun divider(parent:LinearLayout){parent.addView(View(this).apply{setBackgroundColor(Color.rgb(47,47,47))},LinearLayout.LayoutParams(-1,dp(1)))}
    private fun navIcon(tab:String)=when(tab){
        "Today"->R.drawable.nav_today;"Journal"->R.drawable.nav_journal;"Library"->R.drawable.nav_library
        "Media"->R.drawable.nav_media;"Search"->R.drawable.nav_search;else->R.drawable.nav_studio
    }
    private fun layout(title:String,back:Boolean=false){
        val root=col().apply{setBackgroundColor(Color.BLACK);fitsSystemWindows=true}
        val head=row()
        val header=TextView(this).apply{text=title;textSize=24f;setTextColor(ink);setTypeface(Typeface.DEFAULT,Typeface.BOLD);setPadding(dp(16),dp(8),0,dp(8))}
        head.addView(header,LinearLayout.LayoutParams(0,-2,1f))
        if(back)head.addView(MegaControls.icon(this,R.drawable.action_back,"Back"){leaveReader()},LinearLayout.LayoutParams(dp(48),dp(48)))
        else{
            head.addView(MegaControls.icon(this,R.drawable.action_index,"Index"){navigate("Index")},LinearLayout.LayoutParams(dp(48),dp(48)))
            head.addView(MegaControls.icon(this,R.drawable.action_refresh,"Refresh vault"){refresh()},LinearLayout.LayoutParams(dp(48),dp(48)))
        }
        root.addView(head);divider(root)
        body=col().apply{setPadding(dp(16),dp(8),dp(16),dp(20))}
        root.addView(ScrollView(this).apply{isFillViewport=true;addView(body)},LinearLayout.LayoutParams(-1,0,1f))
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
        cancelSearch(true);closePreview();view=next;folder=null;mediaFolder=null;query="";page=0;showingNote=false;readRequest++
        getPreferences(MODE_PRIVATE).edit().putString("view",view).apply();render();maybeLoadProperties()
    }
    private fun render(){
        if(!foreground&&catalog!=null)return
        if(showingNote)return
        if(searching)cancelSearch()
        layout(if(view=="Media")"Media Archive" else view)
        label(body,status,13f,muted)
        val c=catalog
        if(c==null){
            if(loading)label(body,"Reading folder and file names from MEGA. No note contents are downloaded yet.",15f,muted)
            else if(busyConnection)label(body,"Connecting…",15f,muted)
            else{
                if(catalogError!=null)label(body,catalogError!!,15f,muted)
                action(body,"MEGA connection / choose vault"){connectSettings()}
                if(api!=null&&rootHandle!=null)action(body,"Retry folder index"){scan()}
            }
            return
        }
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
        action(body,"MEGA connection / choose vault"){connectSettings()}
        action(body,"Browse Index"){navigate("Index")}
        divider(body);label(body,"Recent notes",18f,ink,true)
        val recent=c.notes().filter{RemoteVaultCatalog.dashboardCandidate(it)&&props[it.id]?.restricted!=true}.take(12)
        if(recent.isEmpty())label(body,"No recent notes in this vault.",15f,muted)
        recent.forEach{noteRow(body,it)}
        label(body,"Read-only preview. Note content is retrieved only when opened or for bounded dashboard properties.",13f,muted)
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
            notePage(body,c.notes(),"No Markdown or text notes found.")
        }else{
            val id=folder!!
            val node=c.entries.find{it.id==id&&it.folder&&!it.archive}
            label(body,node?.path?:"Vault root",16f,gold,true)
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
    private fun search(c:RemoteVaultCatalog){
        label(body,"Search your notes",18f,ink,true)
        label(body,"Search",13f,muted)
        val input=EditText(this).apply{
            setTextColor(ink);setHintTextColor(muted);hint="Title, path, or words in a note"
            setSingleLine(true);setText(query);minHeight=dp(48)
            imeOptions=android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH
        }
        body.addView(input)
        val controls=row();body.addView(controls)
        val start=MegaControls.button(this,"Search contents",true){}
        val stop=MegaControls.button(this,"Stop",false){}
        controls.addView(start,LinearLayout.LayoutParams(0,-2,1f));controls.addView(stop)
        val progress=ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal)
        body.addView(progress,LinearLayout.LayoutParams(-1,dp(8)))
        val summary=label(body,"",13f,muted)
        val results=col();body.addView(results)
        fun draw(){
            if(!results.isAttachedToWindow&&searching)return
            val same=searchedQuery==query.trim()
            val hits=c.notes().filter{e->e.path.contains(query.trim(),ignoreCase=true)||(same&&contentHits.contains(e.id))}
            summary.text=if(same&&searchTotal>0)"${hits.size} matches · Checked $searchProgress/$searchTotal notes"+(if(searchSkipped>0)" · $searchSkipped unavailable or restricted" else "")+(if(searching)" · searching…" else "")
                else "${hits.size} title/path matches. Tap Search contents to search inside notes."
            progress.visibility=if(same&&searchTotal>0)View.VISIBLE else View.GONE
            progress.max=searchTotal.coerceAtLeast(1);progress.progress=searchProgress
            start.isEnabled=!searching&&query.trim().isNotEmpty();stop.isEnabled=searching
            results.removeAllViews()
            hits.take(100).forEach{noteRow(results,it,if(contentHits.contains(it.id)&&same)"Content match" else "")}
            if(hits.size>100)label(results,"Showing the first 100. Narrow your search.",13f,muted)
        }
        fun launch(){
            val q=query.trim();if(q.isEmpty()||searching)return
            cancelSearch(true);searchedQuery=q;searching=true
            val ticket=searchRun
            val notes=c.notes().filter{RemoteVaultCatalog.contentSearchCandidate(it)}
            searchTotal=notes.size
            getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(input.windowToken,0)
            draw()
            fun step(i:Int){
                if(ticket!=searchRun||!foreground||view!="Search"||isDestroyed||showingNote)return
                if(i>=notes.size){searching=false;draw();return}
                val e=notes[i]
                readBytes(e,2L*1024*1024,false){bytes->
                    if(ticket!=searchRun||!foreground||view!="Search"||showingNote){bytes?.fill(0);return@readBytes}
                    if(bytes==null)searchSkipped++ else {
                        val text=bytes.toString(Charsets.UTF_8);bytes.fill(0)
                        val properties=RemoteVaultCatalog.properties(text)
                        if(properties.restricted||!properties.valid)searchSkipped++
                        else if(RemoteVaultCatalog.contentMatches(text,q))contentHits.add(e.id)
                    }
                    searchProgress=i+1
                    if(searchProgress%8==0||i+1==notes.size)draw()
                    // Yield between items, even if the SDK rejects an oversized file synchronously.
                    input.post{step(i+1)}
                }
            }
            step(0)
        }
        start.setOnClickListener{launch()};stop.setOnClickListener{cancelSearch();draw()}
        input.setOnEditorActionListener{_,actionId,_->if(actionId==android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH){launch();true}else false}
        input.addTextChangedListener(object:TextWatcher{
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){cancelSearch(true);query=s?.toString()?:"";draw()}
            override fun afterTextChanged(s:Editable?){}
        });draw()
    }
    private fun candidates(c:RemoteVaultCatalog)=c.notes().filter{RemoteVaultCatalog.dashboardCandidate(it)}
    private fun propertyStatus(c:RemoteVaultCatalog){
        val candidates=candidates(c)
        val total=candidates.size
        val looked=candidates.count{attempted.contains(it.id)}
        label(body,"Note properties loaded: ${candidates.count{props.containsKey(it.id)}} / $total"+if(propertiesRunning)" · Loading…" else "",13f,muted)
        if(looked<total&&!propertiesRunning)action(body,"Load more note properties"){loadProperties()}
    }
    private fun today(c:RemoteVaultCatalog){
        val day=LocalDate.now().toString()
        label(body,LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, MMMM d")),23f,ink,true)
        label(body,"Open tasks",18f,ink,true)
        val tasks=candidates(c).filter{props[it.id]?.openTask()==true}
            .sortedWith(compareBy({props[it.id]?.due?.ifBlank{"9999"}},{"${it.name}"}))
        if(tasks.isEmpty())label(body,if(propertiesRunning)"Checking task properties…" else "No open tasks identified in the scanned notes.",14f,muted)
        tasks.take(60).forEach{e->noteRow(body,e,props[e.id]?.due?.takeIf{it.isNotBlank()}?.let{"Due $it"}?:"Open task")}
        divider(body);label(body,"Today's notes",18f,ink,true)
        val daily=candidates(c).filter{e->val p=props[e.id];p?.restricted!=true&&!tasks.contains(e)&&(e.day()==day||p?.today(day)==true)}
        if(daily.isEmpty())label(body,"No notes identified for today.",14f,muted)
        daily.take(60).forEach{noteRow(body,it)}
        propertyStatus(c)
    }
    private fun journal(c:RemoteVaultCatalog){
        label(body,"Memories and journal entries",18f,ink,true)
        val entries=candidates(c).filter{e->
            val p=props[e.id];p?.restricted!=true&&(p?.memory()==true||(p==null&&RemoteVaultCatalog.journalHint(e)))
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
            if(!foreground||i>=next.size||searching){propertiesRunning=false;if(!searching)render();return}
            val e=next[i];attempted.add(e.id)
            readBytes(e,32768L,true){raw->
                if(g!=generation||isDestroyed)return@readBytes
                if(raw!=null){props[e.id]=RemoteVaultCatalog.properties(raw.toString(Charsets.UTF_8));raw.fill(0)}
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
    private fun readBytes(e:RemoteVaultCatalog.Entry,max:Long,prefix:Boolean,done:(ByteArray?)->Unit){
        val a=api?:run{done(null);return}
        val g=generation
        val n=scopedNode(e)?:run{done(null);return}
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
                runOnUiThread{if(g==generation&&!isDestroyed)done(bytes) else bytes?.fill(0)}
            }
        })}catch(_:Throwable){done(null)}
    }
    private fun openNote(e:RemoteVaultCatalog.Entry){
        cancelSearch();closePreview();val request=++readRequest;showingNote=true
        layout(title(e),true);label(body,"Reading from MEGA · Read-only",13f,muted)
        if(e.size>2L*1024*1024){label(body,"This note exceeds the 2 MB preview limit. Use your existing web app or Obsidian to open it.",15f,muted);return}
        readBytes(e,2L*1024*1024,false){bytes->
            if(request!=readRequest||!showingNote||!foreground){bytes?.fill(0);return@readBytes}
            if(bytes==null){label(body,"Could not read this note. Go back and refresh the vault.",15f,muted);return@readBytes}
            val raw=RemoteVaultCatalog.normalized(bytes.toString(Charsets.UTF_8));bytes.fill(0)
            val p=RemoteVaultCatalog.properties(raw);props[e.id]=p;attempted.add(e.id)
            val noteTitle=if(p.valid&&p.title.isNotBlank())p.title else e.title()
            layout(noteTitle,true);label(body,e.folderPath()+" · Read-only Markdown",13f,muted)
            var text=if(p.bodyOffset>0)raw.substring(p.bodyOffset) else raw
            if(text.trimStart().lineSequence().firstOrNull()=="# $noteTitle")text=text.trimStart().substringAfter('\n',"").trimStart()
            label(body,text.ifEmpty{"(Empty note)"},16f).setTextIsSelectable(true)
            val links=catalog?.linkedMedia(e,text).orEmpty()
            if(links.isNotEmpty()){
                divider(body);label(body,"Attachments",18f,ink,true)
                links.forEach{mediaRow(body,it)}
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
        if(view=="Library"&&folder!=null){folder=null;page=0;render();return}
        if(view!="Studio"){navigate("Studio");return}
        super.onBackPressed()
    }
}
