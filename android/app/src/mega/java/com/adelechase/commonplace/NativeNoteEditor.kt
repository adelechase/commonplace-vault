package com.adelechase.commonplace

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Editable
import android.text.Spanned
import android.text.TextWatcher
import android.text.style.ForegroundColorSpan
import android.text.style.RelativeSizeSpan
import android.text.style.ReplacementSpan
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.text.style.TypefaceSpan
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.*
import java.util.ArrayDeque

/** Native editable Markdown. Formatting changes source only at the selection; spans never serialize. */
internal class NativeNoteEditor(context:Context,initial:String,originalSource:String):LinearLayout(context){
    private val ink=Color.rgb(241,241,236)
    private val muted=Color.rgb(158,158,154)
    private val gold=Color.rgb(241,206,87)
    private val prefix=originalSource.substring(0,MarkdownEdit.propertiesEnd(originalSource)).takeIf{initial.startsWith(it)}?:""
    private val decorations=ArrayList<Any>()
    private var visual=true
    private var restoring=false
    private var frozen=false
    private var ready=false
    private data class Snapshot(val text:String,val start:Int,val end:Int)
    private val undo=ArrayDeque<Snapshot>()
    private val redo=ArrayDeque<Snapshot>()
    private var historyBefore:Snapshot?=null
    private val controls=ArrayList<Button>()
    private val toolbar=LinearLayout(context).apply{orientation=HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
    private val field=object:EditText(context){
        override fun onSelectionChanged(selStart:Int,selEnd:Int){super.onSelectionChanged(selStart,selEnd);if(ready)scheduleStyle()}
    }
    private val styleTask=Runnable{style()}
    private var change:()->Unit={}
    private fun dp(v:Int)=MegaControls.dp(context,v)
    private fun snap()=Snapshot(field.text.toString(),field.selectionStart.coerceAtLeast(0),field.selectionEnd.coerceAtLeast(0))
    private fun push(seq:ArrayDeque<Snapshot>,s:Snapshot){if(seq.size>=20)seq.removeFirst();seq.addLast(s)}
    init{
        orientation=VERTICAL
        val scroll=HorizontalScrollView(context).apply{isHorizontalScrollBarEnabled=true;addView(toolbar,android.widget.FrameLayout.LayoutParams(-2,-2))}
        addView(scroll,LayoutParams(-1,-2))
        fun tool(text:String,desc:String,action:()->Unit):Button{
            val b=MegaControls.button(context,text,false){if(!frozen)action()}.apply{
                contentDescription=desc;tooltipText=desc;minWidth=dp(48);minimumWidth=dp(48)
                setPadding(dp(12),0,dp(12),0);isFocusableInTouchMode=false
            };toolbar.addView(b,LayoutParams(-2,dp(48)));controls.add(b);return b
        }
        tool("H","Cycle headings H1 through H6"){applyEdit{t,a,b->MarkdownEdit.heading(t,a,b)}}
        tool("B","Bold"){applyEdit{t,a,b->MarkdownEdit.inline(t,a,b,"**")}}.setTypeface(Typeface.DEFAULT,Typeface.BOLD)
        tool("I","Italic"){applyEdit{t,a,b->MarkdownEdit.inline(t,a,b,"*")}}.setTypeface(Typeface.DEFAULT,Typeface.ITALIC)
        tool("S̶","Strikethrough"){applyEdit{t,a,b->MarkdownEdit.inline(t,a,b,"~~")}}
        tool("• List","Bulleted list"){applyEdit{t,a,b->MarkdownEdit.block(t,a,b,"- ")}}
        tool("1. List","Numbered list"){applyEdit{t,a,b->MarkdownEdit.block(t,a,b,"1. ")}}
        tool("☐","Checklist"){applyEdit{t,a,b->MarkdownEdit.block(t,a,b,"- [ ] ")}}
        tool("❝","Block quote"){applyEdit{t,a,b->MarkdownEdit.block(t,a,b,"> ")}}
        tool("<>" ,"Inline code"){applyEdit{t,a,b->MarkdownEdit.inline(t,a,b,"`")}}
        tool("Link","Insert Markdown link"){applyEdit{t,a,b->val selected=t.substring(minOf(a,b),maxOf(a,b));val v="[${selected.ifEmpty{"text"}}](url)";MarkdownEdit.insert(t,a,b,v,v.length-4)}}
        tool("Table","Insert Markdown table"){applyEdit{t,a,b->val v="\n| Column 1 | Column 2 |\n| --- | --- |\n|  |  |\n";MarkdownEdit.insert(t,a,b,v,3)}}
        tool("↶","Undo"){if(undo.isNotEmpty()){push(redo,snap());restore(undo.removeLast())}}
        tool("↷","Redo"){if(redo.isNotEmpty()){push(undo,snap());restore(redo.removeLast())}}
        val mode=tool("Markdown","Show raw Markdown"){visual=!visual;style()}
        mode.setOnClickListener{if(!frozen){visual=!visual;mode.text=if(visual)"Markdown" else "Formatted";mode.contentDescription=if(visual)"Show raw Markdown" else "Show formatted text";style()}}
        if(prefix.isNotEmpty())addView(TextView(context).apply{text="Note properties preserved";setTextColor(muted);textSize=12f;setPadding(0,dp(6),0,dp(4))})
        field.apply{
            setTextColor(ink);setHintTextColor(muted);hint="Write your note…";textSize=17f
            inputType=android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE or android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            gravity=Gravity.TOP or Gravity.START;minHeight=dp(240);setText(initial.substring(prefix.length));isSaveEnabled=false
            importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO;imeOptions=EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            filters=arrayOf(android.text.InputFilter.LengthFilter(NoteWritePolicy.MAX_BYTES-prefix.length))
        }
        addView(field,LayoutParams(-1,-2))
        ready=true
        field.addTextChangedListener(object:TextWatcher{
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){if(!restoring)historyBefore=snap()}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){}
            override fun afterTextChanged(s:Editable?){
                if(!restoring){historyBefore?.let{if(it.text!=s.toString()){push(undo,it);redo.clear()}};historyBefore=null}
                scheduleStyle();change()
            }
        });scheduleStyle()
    }
    fun source():String=prefix+field.text.toString()
    fun onChanged(listener:()->Unit){change=listener}
    fun setEditingEnabled(enabled:Boolean){frozen=!enabled;field.isEnabled=enabled;controls.forEach{it.isEnabled=enabled}}
    fun hideKeyboard(){context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.hideSoftInputFromWindow(field.windowToken,0)}
    private fun restore(s:Snapshot){
        restoring=true;try{field.setText(s.text);field.setSelection(s.start.coerceIn(0,s.text.length),s.end.coerceIn(0,s.text.length))}finally{restoring=false};scheduleStyle()
    }
    private fun applyEdit(edit:(String,Int,Int)->MarkdownEdit.Change){
        val before=snap();val a=before.start.coerceIn(0,before.text.length);val b=before.end.coerceIn(0,before.text.length)
        val c=edit(before.text,a,b)
        if(before.text.length-(c.to-c.from)+c.replacement.length>NoteWritePolicy.MAX_BYTES-prefix.length)return
        field.requestFocus();field.text.replace(c.from,c.to,c.replacement)
        field.setSelection(c.start.coerceIn(0,field.length()),c.end.coerceIn(0,field.length()));scheduleStyle()
    }
    private fun scheduleStyle(){if(!ready)return;removeCallbacks(styleTask);postDelayed(styleTask,60)}
    private class HiddenMarker:ReplacementSpan(){
        override fun getSize(paint:Paint,text:CharSequence,start:Int,end:Int,fm:Paint.FontMetricsInt?)=0
        override fun draw(canvas:Canvas,text:CharSequence,start:Int,end:Int,x:Float,top:Int,y:Int,bottom:Int,paint:Paint){}
    }
    private fun style(){
        val e=field.text?:return;decorations.forEach{e.removeSpan(it)};decorations.clear()
        if(!visual||e.length>24_000)return // large notes remain fully editable as source
        val s=e.toString();val selStart=field.selectionStart;val selEnd=field.selectionEnd
        fun span(o:Any,a:Int,b:Int){if(a<b&&a>=0&&b<=e.length){e.setSpan(o,a,b,Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);decorations.add(o)}}
        var pos=0;var fenced=false;var fence=""
        val heading=Regex("^(#{1,6})[ \\t]+")
        val inline=Regex("(?<![\\\\*])(?:\\*\\*([^*\\n]+)\\*\\*|\\*([^*\\n]+)\\*|~~([^~\\n]+)~~|`([^`\\n]+)`)")
        val quote=Regex("^> +")
        while(pos<s.length&&decorations.size<1800){
            val end=s.indexOf('\n',pos).let{if(it<0)s.length else it};val line=s.substring(pos,end)
            val active=selStart in pos..end||selEnd in pos..end||(selStart<pos&&selEnd>end)
            fun marker(a:Int,b:Int){span(if(active)ForegroundColorSpan(muted) else HiddenMarker(),pos+a,pos+b)}
            val trim=line.trimStart()
            if(trim.startsWith("```")||trim.startsWith("~~~")){
                val f=trim.take(3);if(!fenced){fenced=true;fence=f}else if(f==fence)fenced=false
                span(TypefaceSpan("monospace"),pos,end)
            }else if(fenced||line.startsWith("    "))span(TypefaceSpan("monospace"),pos,end)
            else{
                heading.find(line)?.let{m->val n=m.groupValues[1].length;val k=m.range.last+1;marker(0,k);span(StyleSpan(Typeface.BOLD),pos+k,end);span(RelativeSizeSpan(1.7f-(n-1)*0.12f),pos+k,end)}
                quote.find(line)?.let{m->span(ForegroundColorSpan(gold),pos,end);marker(0,m.range.last+1)}
                // Avoid modifying escaped, nested, embedded or unsupported Markdown syntax.
                if(!line.contains("[[")&&!line.contains("\\")&&!line.contains("][")&&!line.contains("!["))inline.findAll(line).forEach{m->
                    val g=(1..4).firstOrNull{m.groups[it]!=null}?:return@forEach;val bounds=m.groups[g]!!.range
                    val start=pos+bounds.first;val stop=pos+bounds.last+1
                    span(when(g){1->StyleSpan(Typeface.BOLD);2->StyleSpan(Typeface.ITALIC);3->StrikethroughSpan();else->TypefaceSpan("monospace")},start,stop)
                    marker(m.range.first,bounds.first);marker(bounds.last+1,m.range.last+1)
                }
            }
            pos=end+1
        }
    }
    override fun onDetachedFromWindow(){removeCallbacks(styleTask);super.onDetachedFromWindow()}
}
