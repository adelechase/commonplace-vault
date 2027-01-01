package com.adelechase.commonplace

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.nio.ByteBuffer
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** Account session, never the user's password or MFA code, encrypted with a device-only key. */
internal class MegaSessionStore(context: Context) {
    data class State(val appKey: String, val session: String, val vault: Long?)
    private val file = AtomicFile(File(context.noBackupFilesDir, "mega-session.enc"))
    private val alias = "commonplace-mega-session-v1"
    private fun key(create: Boolean): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val saved = ks.getKey(alias, null) as? SecretKey
        if (saved != null) return saved
        check(create) { "Session key unavailable" }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build())
            generateKey()
        }
    }
    fun read(): State? {
        if (!file.baseFile.exists()) return null
        val blob = file.readFully()
        require(blob.size in 29..65536 && blob[0] == 1.toByte())
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, blob.copyOfRange(1, 13)))
        val raw = cipher.doFinal(blob.copyOfRange(13, blob.size))
        try {
            val o = JSONObject(String(raw, Charsets.UTF_8))
            return State(o.getString("appKey"), o.getString("session"),
                if (o.isNull("vault")) null else o.getString("vault").toLong())
        } finally { raw.fill(0) }
    }
    fun save(state: State) {
        val bytes = JSONObject().put("appKey", state.appKey).put("session", state.session)
            .put("vault", state.vault?.toString() ?: JSONObject.NULL).toString().toByteArray(Charsets.UTF_8)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(true))
        val encrypted = try { cipher.doFinal(bytes) } finally { bytes.fill(0) }
        require(cipher.iv.size == 12)
        val out = file.startWrite()
        try {
            out.write(ByteBuffer.allocate(1+12+encrypted.size).put(1.toByte()).put(cipher.iv)
                .put(encrypted).array())
            file.finishWrite(out)
        } catch (e: Exception) { file.failWrite(out); throw e }
    }
    fun forget() {
        file.delete()
        KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
    }
}
