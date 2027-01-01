package com.adelechase.commonplace

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.view.autofill.AutofillManager
import android.widget.*
import nz.mega.sdk.*
import java.io.File
import java.util.UUID

/** Direct MEGA read-only vault browser. No mutation API calls, OAuth proxy, or remote test writes. */
class MegaConnectionActivity : Activity() {
    private val ink = Color.rgb(241,241,236)
    private val gold = Color.rgb(241,206,87)
    private lateinit var body: LinearLayout
    private lateinit var store: MegaSessionStore
    private var api: MegaApiAndroid? = null
    private var saved: MegaSessionStore.State? = null
    private var current: Long? = null
    private var selectedRoot: Long? = null
    private var busy = false
    private var generation = 0
    private var cancelDownload: MegaCancelToken? = null
    private val maxNote = 2L*1024*1024

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        window.statusBarColor=Color.BLACK
        window.navigationBarColor=Color.BLACK
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        store=MegaSessionStore(this)
        File(cacheDir,"mega-note-preview").listFiles()?.filter { it.name.endsWith(".tmp") }?.forEach { it.delete() }
        try { saved=store.read() } catch (_: Exception) {
            message("Saved connection is unavailable","Forget this device's stored connection and sign in again.",true); return
        }
        val s=saved
        if(s!=null) connect(s.session,null,null,null) else form()
    }

    private fun dp(n:Int)=(resources.displayMetrics.density*n).toInt()
    private fun screen(title:String) {
        val layout=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL; setBackgroundColor(Color.BLACK)
            fitsSystemWindows=true
        }
        val heading=LinearLayout(this).apply { orientation=LinearLayout.HORIZONTAL; gravity=android.view.Gravity.CENTER_VERTICAL }
        heading.addView(TextView(this).apply {text=title; textSize=22f; setTextColor(ink); setPadding(dp(16),dp(12),0,dp(12))},
            LinearLayout.LayoutParams(0,-2,1f))
        heading.addView(Button(this,null,android.R.attr.borderlessButtonStyle).apply {
            text="Close"; setTextColor(gold); setAllCaps(false); setOnClickListener { finish() }
        })
        layout.addView(heading)
        body=LinearLayout(this).apply {orientation=LinearLayout.VERTICAL;setPadding(dp(16),dp(8),dp(16),dp(20))}
        layout.addView(ScrollView(this).apply {isFillViewport=true;addView(body)})
        setContentView(layout)
    }
    private fun label(value:String,size:Float=15f) {
        body.addView(TextView(this).apply {text=value;textSize=size;setTextColor(ink); setPadding(0,dp(7),0,dp(7));setTextIsSelectable(false)})
    }
    private fun action(title:String, run:()->Unit) {
        body.addView(Button(this,null,android.R.attr.borderlessButtonStyle).apply {
            text=title;setTextColor(gold);setAllCaps(false);gravity=android.view.Gravity.START or android.view.Gravity.CENTER_VERTICAL
            minimumHeight=dp(48);setOnClickListener{run()}
        },LinearLayout.LayoutParams(-1,-2))
    }
    private fun field(hint:String, type:Int, viewId:Int, autofillHint:String?=null):EditText=EditText(this).apply {
        this.hint=hint;inputType=type;setTextColor(ink);setHintTextColor(Color.LTGRAY);setSingleLine(true)
        id=viewId
        // Credentials are eligible for the configured Android password manager, but
        // never persisted in the Activity state. MFA remains manual.
        importantForAutofill=if(autofillHint!=null) View.IMPORTANT_FOR_AUTOFILL_YES else View.IMPORTANT_FOR_AUTOFILL_NO
        if(autofillHint!=null)setAutofillHints(autofillHint)
        isSaveEnabled=false
        body.addView(this,LinearLayout.LayoutParams(-1,-2))
    }
    private fun form(info:String?=null) {
        busy=false;screen("Connect to MEGA")
        label("Direct, read-only connection. It cannot move, upload, edit or delete your MEGA files.")
        if(info!=null)label(info)
        label("Sign in directly with your MEGA account. No application key is required.")
        val email=field("MEGA email",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS,
            R.id.mega_login_username,View.AUTOFILL_HINT_USERNAME)
        val pass=field("MEGA password",InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,
            R.id.mega_login_password,View.AUTOFILL_HINT_PASSWORD)
        val otp=field("Two-factor code, if enabled",InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD,
            R.id.mega_login_mfa)
        email.nextFocusForwardId=pass.id;pass.nextFocusForwardId=otp.id
        action("Use password manager") {
            val manager=getSystemService(AutofillManager::class.java)
            if(manager?.isEnabled==true) {
                email.requestFocus()
                manager.requestAutofill(email)
            } else label("Enable your preferred password manager in Android autofill settings.")
        }
        action("Sign in") {
            val e=email.text.toString().trim();val p=pass.text.toString();val m=otp.text.toString().trim()
            if(e.isEmpty()||p.isEmpty()) { label("Enter your email and password.");return@action }
            pass.text.clear();otp.text.clear()
            connect(null,e,p,m.ifEmpty { null })
        }
        if(saved!=null)action("Forget stored connection"){confirmForget()}
    }
    private fun active(g:Int)=!isFinishing&&!isDestroyed&&g==generation
    private fun request(g:Int, finished:(Int)->Unit)=object:MegaRequestListenerInterface {
        override fun onRequestStart(api:MegaApiJava,request:MegaRequest){}
        override fun onRequestUpdate(api:MegaApiJava,request:MegaRequest){}
        override fun onRequestTemporaryError(api:MegaApiJava,request:MegaRequest,error:MegaError){}
        override fun onRequestFinish(api:MegaApiJava,request:MegaRequest,error:MegaError) {
            if(active(g))finished(error.errorCode)
        }
    }
    private fun connect(session:String?,email:String?,password:String?,otp:String?) {
        if(busy)return
        busy=true;val g=++generation
        api?.localLogout();api=null
        screen("Connecting to MEGA");label("Establishing a private connection…")
        val client=try { MegaApiJava.setLogLevel(MegaApiJava.LOG_LEVEL_FATAL); MegaApiAndroid(null,"CommonplaceAndroid/0.3.2",null) } catch (_:Throwable) {
            message("MEGA unavailable","This device could not initialize the native MEGA library.",false);return
        }
        api=client
        val auth=request(g) { code ->
            if(code!=MegaError.API_OK) {
                busy=false
                if(code==MegaError.API_EMFAREQUIRED)form("Your account requires two-factor authentication. Enter the code and try again.")
                else if(session==null)form("MEGA sign-in failed (code $code). Check your account details.")
                else message("Connection unavailable","MEGA could not restore the saved session (code $code). Retry or forget the saved connection.",true)
            } else {
                screen("Loading MEGA");label("Reading the account folder list…")
                client.fetchNodes(request(g) { result ->
                    busy=false
                    if(result!=MegaError.API_OK) { message("Could not list folders","MEGA returned code $result. No vault files were changed.",true);return@request }
                    val token=client.dumpSession()
                    if(token.isNullOrEmpty()) { message("Could not save session","No vault files were changed.",true);return@request }
                    selectedRoot=if(session!=null)saved?.vault else null
                    if(selectedRoot!=null && client.getNodeByHandle(selectedRoot!!)?.isFolder!=true)selectedRoot=null
                    val next=MegaSessionStore.State(token,selectedRoot)
                    try {store.save(next);saved=next} catch (_:Exception) {message("Could not protect session","No unencrypted session was saved.",true);return@request}
                    val root=selectedRoot?:client.rootNode?.handle
                    if(root==null)message("No cloud drive available","Check your MEGA account.",true)
                    else browse(root)
                })
            }
        }
        if(session!=null)client.fastLogin(session,auth)
        else if(otp!=null)client.multiFactorAuthLogin(email!!,password!!,otp,auth)
        else client.login(email!!,password!!,auth)
    }
    private fun message(title:String, detail:String, canForget:Boolean) {
        busy=false;screen(title);label(detail)
        action("Try again") { val s=saved;if(s!=null)connect(s.session,null,null,null) else form() }
        if(canForget)action("Forget stored connection"){confirmForget()}
    }
    private fun confirmForget() {
        AlertDialog.Builder(this).setTitle("Forget MEGA on this phone?")
            .setMessage("This removes only Commonplace's saved login and folder selection. Your MEGA files are untouched.")
            .setPositiveButton("Forget") { _, _ ->
                generation++;cancelDownload?.cancel();api?.localLogout();api=null;saved=null;selectedRoot=null
                try {store.forget();form()} catch (_:Exception){message("Could not remove stored connection","Try again.",true)}
            }.setNegativeButton("Cancel",null).show()
    }
    private fun browse(handle:Long) {
        val client=api?:return;val node=client.getNodeByHandle(handle)
        if(node==null||!node.isFolder){message("Folder unavailable","Return to the account root.",false);return}
        current=handle;screen(if(selectedRoot==null)"Select your vault" else "MEGA vault")
        label("Signed in to "+(client.myEmail?:"MEGA"))
        label(node.name?:"Cloud drive",20f)
        if(selectedRoot==null){
            label("Browse to the exact folder that holds your Commonplace notes.")
            action("Use this folder as my vault") {
                AlertDialog.Builder(this).setTitle("Use this folder?")
                    .setMessage((node.name?:"Cloud drive")+" — read-only access")
                    .setPositiveButton("Select"){_,_->
                        val s=saved?:return@setPositiveButton
                        val updated=s.copy(vault=handle)
                        try{store.save(updated);saved=updated;selectedRoot=handle;browse(handle)}
                        catch (_:Exception){label("Could not save folder selection.")}
                    }.setNegativeButton("Cancel",null).show()
            }
        } else label("Read-only · live MEGA folders")
        val parent=client.getParentNode(node)
        if(parent!=null&&handle!=selectedRoot)action("↑ Parent folder"){browse(parent.handle)}
        val children=client.getChildren(node)
        val visible=children.sortedWith(compareBy<MegaNode>({!it.isFolder},{it.name?.lowercase()?:""}))
        if(visible.isEmpty())label("No items here.")
        for(child in visible.take(500)) {
            val name=child.name?:"Unnamed"
            if(child.isFolder) action("▸ $name"){browse(child.handle)}
            else if(selectedRoot!=null&&(name.endsWith(".md",true)||name.endsWith(".txt",true)))action(name){openNote(child)}
            else label(name)
        }
        if(visible.size>500)label("Showing the first 500 items in this folder.")
        if(selectedRoot!=null)action("Choose a different vault") {
            val s=saved?:return@action;val changed=s.copy(vault=null)
            try{store.save(changed);saved=changed;selectedRoot=null;client.rootNode?.let{browse(it.handle)}}catch(_:Exception){label("Could not change vault selection.")}
        }
        action("Forget stored connection"){confirmForget()}
    }
    private fun openNote(node:MegaNode) {
        val client=api?:return
        if(node.size<0||node.size>maxNote){label("This file is too large for the read-only note preview.");return}
        val folder=current?:return;val g=generation
        val dir=File(cacheDir,"mega-note-preview").apply{mkdirs()}
        val file=File(dir,UUID.randomUUID().toString()+".tmp")
        val token=MegaCancelToken.createInstance();cancelDownload=token
        screen("Reading note");label("Downloading a temporary private copy…")
        action("Cancel"){token.cancel();cancelDownload=null;browse(folder)}
        client.startDownload(node,file.absolutePath,null,null,true,token,MegaTransfer.COLLISION_CHECK_ALWAYSERROR,
            MegaTransfer.COLLISION_RESOLUTION_NEW_WITH_N,object:MegaTransferListenerInterface{
                override fun onTransferStart(api:MegaApiJava,t:MegaTransfer){}
                override fun onTransferUpdate(api:MegaApiJava,t:MegaTransfer){}
                override fun onTransferTemporaryError(api:MegaApiJava,t:MegaTransfer,e:MegaError){}
                override fun onTransferData(api:MegaApiJava,t:MegaTransfer,buffer:ByteArray)=true
                override fun onFolderTransferUpdate(api:MegaApiJava,t:MegaTransfer,stage:Int,folderCount:Long,createdFolderCount:Long,fileCount:Long,currentFolder:String?,currentFileLeafName:String?){}
                override fun onTransferFinish(api:MegaApiJava,t:MegaTransfer,e:MegaError){
                    val stillCurrent=active(g)&&cancelDownload===token
                    if(cancelDownload===token)cancelDownload=null
                    try{
                        if(!stillCurrent)return
                        if(e.errorCode!=MegaError.API_OK||!file.isFile||file.length()>maxNote){browse(folder);label("Note unavailable (MEGA code ${e.errorCode}).");return}
                        val content=file.readText(Charsets.UTF_8)
                        screen(node.name?:"Note")
                        action("Back to folder"){browse(folder)}
                        body.addView(TextView(this@MegaConnectionActivity).apply{text=content;textSize=16f;setTextColor(ink);setTextIsSelectable(true)})
                    }catch(_:Exception){if(stillCurrent){browse(folder);label("Could not read this file.")}}
                    finally{file.delete()}
                }
            })
    }
    override fun onDestroy() {
        generation++;cancelDownload?.cancel();api?.localLogout();api=null
        super.onDestroy()
    }
}
