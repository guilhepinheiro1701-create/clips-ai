/**
 * Google's push, so news arrives at once with the app closed and no permanent notification. Off until the owner
 * gives their server a Firebase project (Ajustes › Avisos no celular, on the site): the app reads the project
 * from the server, so nothing about it is built in here.
 *
 * Google only carries the messages. This phone makes a random key and tells it to the owner's server alone;
 * the news travels encrypted with it. Without a project, [Notifier] keeps asking the server as before.
 */
package app.clipforge.android.data

import android.content.Context
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

@Serializable data class PushConfig(val projectId: String, val senderId: String, val appId: String, val apiKey: String)
@Serializable data class PushConfigAnswer(val config: PushConfig? = null)
@Serializable data class PushDevice(val token: String, val key: String, val name: String, val kinds: List<String>, val waitAll: Boolean)
/** What a message says once opened. */
@Serializable data class PushedNews(val items: List<News> = emptyList(), val test: Boolean = false)

object Push {
    enum class State { Off, On, Broken }

    /** For the settings screen. */
    var state by mutableStateOf(State.Off)
        private set
    private val lock = Mutex()

    private fun store(c: Context) = c.applicationContext.getSharedPreferences("push", 0)
    private fun config(c: Context) = store(c).getString("config", null)?.let { runCatching { json.decodeFromString<PushConfig>(it) }.getOrNull() }

    /** Signed up with Google and with the server: no need to keep asking for news. */
    fun works(c: Context) = store(c).getString("token", null) != null

    /** On every start of the process, messages included: Firebase must know the project before one arrives. */
    fun start(c: Context) {
        state = if (works(c)) State.On else State.Off
        config(c)?.let { runCatching { firebase(c, it) } }
    }

    private fun firebase(c: Context, p: PushConfig): FirebaseApp {
        val app = c.applicationContext
        FirebaseApp.getApps(app).find { it.name == FirebaseApp.DEFAULT_APP_NAME }?.let { now ->
            if (now.options.applicationId == p.appId && now.options.projectId == p.projectId) return now
            now.delete()
        }
        return FirebaseApp.initializeApp(app, FirebaseOptions.Builder().setProjectId(p.projectId).setGcmSenderId(p.senderId).setApplicationId(p.appId).setApiKey(p.apiKey).build())
    }

    /** Match the server and the settings: sign this phone up, or off. Safe to call often. */
    suspend fun sync(c: Context, api: Api) = lock.withLock {
        val prefs = Notifier.prefs(c)
        val wanted = try { api.pushConfig() } catch (e: ApiError) {
            // An older server has no such page. One that can't be reached says nothing about the push.
            if (e.refused) null else return@withLock
        }
        if (wanted == null || !prefs.on || !Notifier.allowed(c)) {
            store(c).getString("token", null)?.let { runCatching { api.dropPush(it) } }
            forget(c)
            return@withLock
        }
        try {
            firebase(c, wanted)
            val token = withTimeout(30_000) { token() }
            val kinds = Kind.entries.filter(prefs::wants).flatMap { it.server }
            val name = listOf(Build.MANUFACTURER, Build.MODEL).joinToString(" ").trim().replaceFirstChar { it.uppercase() }.take(80).ifEmpty { "Android" }
            api.signUpPush(PushDevice(token, key(c), name, kinds, prefs.grouping == Grouping.Clip && prefs.waitAll))
            store(c).edit { putString("config", json.encodeToString(PushConfig.serializer(), wanted)); putString("token", token) }
            state = State.On
        } catch (e: TimeoutCancellationException) {
            broken(c)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // The server going away for a moment does not undo a sign-up that works.
            if (!(e is ApiError && !e.refused && works(c))) broken(c)
        }
    }

    /** Back to asking the server. The key stays: it is this phone's. */
    private fun broken(c: Context) {
        store(c).edit { remove("token") }
        state = State.Broken
    }

    /** Signed out, another server, or switched off. */
    fun forget(c: Context) {
        val had = works(c)
        store(c).edit { remove("token"); remove("config") }
        state = State.Off
        // Google drops the token; the server learns it at its next message.
        if (had) runCatching { FirebaseMessaging.getInstance().deleteToken() }
    }

    private suspend fun token(): String = suspendCancellableCoroutine { waiting ->
        FirebaseMessaging.getInstance().token.addOnCompleteListener { t ->
            if (!waiting.isActive) return@addOnCompleteListener
            if (t.isSuccessful && t.result != null) waiting.resume(t.result) else waiting.resumeWithException(t.exception ?: IllegalStateException("No token"))
        }
    }

    private fun key(c: Context): String = store(c).getString("key", null)
        ?: Base64.getEncoder().encodeToString(ByteArray(32).also(SecureRandom()::nextBytes)).also { store(c).edit { putString("key", it) } }

    fun read(c: Context, sealed: String): PushedNews? = store(c).getString("key", null)?.let { open(it, sealed) }

    /** AES-256-GCM: 12 bytes of iv, then the text with its tag. Null when it is not from our server. */
    fun open(key: String, sealed: String): PushedNews? = runCatching {
        val raw = Base64.getDecoder().decode(sealed)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(Base64.getDecoder().decode(key), "AES"), GCMParameterSpec(128, raw, 0, 12))
        json.decodeFromString<PushedNews>(cipher.doFinal(raw, 12, raw.size - 12).decodeToString())
    }.getOrNull()
}

class PushService : FirebaseMessagingService() {
    /** Google gives this about ten seconds, on a thread of its own. */
    override fun onMessageReceived(message: RemoteMessage) {
        if (!Push.works(this)) return
        val news = message.data["c"]?.let { Push.read(this, it) } ?: return
        runBlocking { withTimeoutOrNull(9_000) { runCatching { Notifier.pushed(this@PushService, news) } } }
    }

    /** Google changed this phone's address. */
    override fun onNewToken(token: String) {
        val api = Notifier.api(this) ?: return
        if (Push.works(this)) runBlocking { withTimeoutOrNull(9_000) { runCatching { Push.sync(applicationContext, api) } } }
    }
}
