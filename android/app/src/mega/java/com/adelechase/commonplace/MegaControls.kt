package com.adelechase.commonplace

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.ImageButton
import android.widget.ImageView

/** Consistent native controls: raised action, ripple list row, toolbar icon. */
internal object MegaControls {
    private val gold=Color.rgb(241,206,87)
    private val ink=Color.rgb(241,241,236)
    fun dp(c:Context,n:Int)=(n*c.resources.displayMetrics.density).toInt()
    fun button(c:Context,text:String,primary:Boolean=false,run:()->Unit)=Button(c).apply {
        this.text=text;setAllCaps(false);setTextColor(if(primary)Color.BLACK else ink)
        backgroundTintList=ColorStateList.valueOf(if(primary)gold else Color.rgb(42,42,42))
        minHeight=dp(c,48);minimumHeight=dp(c,48)
        setOnClickListener{run()}
    }
    fun icon(c:Context,resource:Int,description:String,run:()->Unit)=ImageButton(c,null,android.R.attr.borderlessButtonStyle).apply{
        setImageResource(resource);setColorFilter(ink);scaleType=ImageView.ScaleType.CENTER_INSIDE
        setPadding(dp(c,12),dp(c,12),dp(c,12),dp(c,12))
        contentDescription=description;tooltipText=description;setOnClickListener{run()}
    }
    fun ripple(view:View){
        val value=TypedValue()
        if(view.context.theme.resolveAttribute(android.R.attr.selectableItemBackground,value,true))
            view.setBackgroundResource(value.resourceId)
        view.isClickable=true;view.isFocusable=true
    }
    fun rowButton(c:Context,text:String,resource:Int,run:()->Unit)=Button(c,null,android.R.attr.borderlessButtonStyle).apply{
        this.text=text;setTextColor(ink);setAllCaps(false);gravity=Gravity.START or Gravity.CENTER_VERTICAL
        minHeight=dp(c,48);setCompoundDrawablesRelativeWithIntrinsicBounds(resource,0,R.drawable.action_chevron,0)
        compoundDrawableTintList=ColorStateList.valueOf(ink);compoundDrawablePadding=dp(c,12)
        setPadding(dp(c,8),0,dp(c,8),0);setOnClickListener{run()}
    }
}
