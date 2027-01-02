package com.adelechase.commonplace

import android.content.Context
import org.json.JSONArray
import java.security.MessageDigest

/** Order is a device-local preference, not a rewrite of the user's MEGA notes.
 * Path digest stays stable across MEGA file versions. No task titles stored here. */
internal object TaskOrderStore {
    private fun hash(value:String)=MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it.toInt() and 255)}
    fun key(e:RemoteVaultCatalog.Entry):String=hash(e.path)
    fun load(context:Context,scope:String):List<String>{
        require(scope.matches(Regex("[0-9a-f]{64}")))
        return try{
            val a=JSONArray(context.getSharedPreferences("task-order-v1",Context.MODE_PRIVATE).getString(scope,"[]"))
            (0 until minOf(a.length(),10000)).map{a.getString(it)}.filter{it.matches(Regex("[0-9a-f]{64}"))}.distinct()
        }catch(_:Exception){emptyList()}
    }
    fun save(context:Context,scope:String,order:List<String>){
        require(scope.matches(Regex("[0-9a-f]{64}"))&&order.size<=10000&&order.all{it.matches(Regex("[0-9a-f]{64}"))})
        context.getSharedPreferences("task-order-v1",Context.MODE_PRIVATE).edit().putString(scope,JSONArray(order.distinct()).toString()).apply()
    }
}
