/**
 * Notifications from the owner's own server. With a Firebase project they come through Google's push ([Push]);
 * without one there is no company in between and the phone asks ClipForge for news.
 * No permanent notification keeps it alive. While the app is open it holds a request open and hears at once.
 * Closed, with the battery left unrestricted, an alarm asks every few minutes; otherwise a job, every 15.
 * (Holding the line in jobs is no way around: Android gives an app about four hours of them a day.)
 */
package app.clipforge.android.data

import android.Manifest
import android.app.*
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import app.clipforge.android.MainActivity
import app.clipforge.android.R
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.time.Instant
import java.time.ZoneId

object Notifier {
    private const val SILENT = "silent"
    private const val JOB = 7
    const val ROUTE = "route"

    private val lock = Mutex()
    /** Is a screen of the app in front? Then news is listened for in the app itself. */
    @Volatile var open = false
        private set
    private var listening: kotlinx.coroutines.Job? = null

    fun opened(c: Context) {
        open = true
        val app = c.applicationContext
        listening?.cancel()
        listening = work.launch { listen(app) }
        signUp(app)
    }

    /** Tell the push what the owner wants now, and stop or start asking the server to match. */
    private fun signUp(app: Context) = scopeless { api(app)?.let { Push.sync(app, it) }; wake(app) }

    fun closed(c: Context) {
        open = false
        listening?.cancel()
        wake(c.applicationContext)
    }

    private fun store(c: Context) = c.applicationContext.getSharedPreferences("notes", 0)
    fun prefs(c: Context): NotePrefs = store(c).getString("prefs", null)?.let { runCatching { json.decodeFromString<NotePrefs>(it) }.getOrNull() } ?: NotePrefs()
    private fun state(c: Context): NoteState = store(c).getString("state", null)?.let { runCatching { json.decodeFromString<NoteState>(it) }.getOrNull() } ?: NoteState()
    private fun save(c: Context, s: NoteState) = store(c).edit { putString("state", json.encodeToString(NoteState.serializer(), s)) }

    fun setPrefs(c: Context, p: NotePrefs) {
        val before = prefs(c)
        store(c).edit { putString("prefs", json.encodeToString(NotePrefs.serializer(), p)) }
        // Turned on: from here on, not everything that happened while it was off.
        if (p.on && !before.on) scopeless { lock.withLock { save(c, NoteState()) } }
        if (p.on != before.on) { apply(c); if (open) opened(c) } else if (p != before) signUp(c.applicationContext)
    }

    /** Forget the server's news (another server, or signed out). */
    fun forget(c: Context) {
        store(c).edit { remove("state") }
        Push.forget(c)
        c.getSystemService(NotificationManager::class.java).cancelAll()
        apply(c)
    }

    fun allowed(c: Context) = Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    fun api(c: Context): Api? = c.applicationContext.getSharedPreferences("server", 0).getString("address", null)?.toHttpUrlOrNull()?.let(::Api)

    /** Start or stop listening, to match the settings. */
    fun apply(c: Context) {
        val app = c.applicationContext
        val p = prefs(app)
        val on = p.on && api(app) != null
        val jobs = app.getSystemService(JobScheduler::class.java)
        if (on) jobs.schedule(
            JobInfo.Builder(JOB, ComponentName(app, NewsJob::class.java)).setPeriodic(15 * 60_000L)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build(),
        ) else jobs.cancel(JOB)
        wake(app)
    }

    /** Out of battery saving, by the owner's choice. Only then are exact alarms allowed without another permission, and kept on time. */
    fun unrestricted(c: Context) = c.getSystemService(PowerManager::class.java).isIgnoringBatteryOptimizations(c.packageName)

    /** Set the next look at the server, or none when the settings or the battery say so. */
    fun wake(app: Context) {
        val alarms = app.getSystemService(AlarmManager::class.java)
        val look = PendingIntent.getBroadcast(app, 0, Intent(app, WakeReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)
        // With the push the job every 15 minutes is enough, for what Google may lose.
        if (!prefs(app).on || api(app) == null || !unrestricted(app) || Push.works(app)) return alarms.cancel(look)
        val minutes = if (app.getSystemService(PowerManager::class.java).isInteractive) 1L else 3L
        runCatching { alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + minutes * 60_000, look) }
    }

    /** Hold a request open with the server, one after another, until cancelled. */
    suspend fun listen(app: Context) {
        var rest = 5_000L
        while (currentCoroutineContext().isActive) {
            val api = api(app)
            if (api == null || !prefs(app).on) return
            val began = System.nanoTime()
            try {
                check(app, api, wait = 50)
                rest = 5_000
                // An older server answers at once instead of holding the line.
                if (System.nanoTime() - began < 1_000_000_000L) delay(15_000)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Away from home, or the server is restarting: ask less and less often.
                delay(rest)
                rest = (rest * 2).coerceAtMost(5 * 60_000)
            }
        }
    }

    fun channels(c: Context) {
        val m = c.getSystemService(NotificationManager::class.java)
        // Until 1.9.0 a permanent notification kept the line open.
        m.deleteNotificationChannel("line")
        m.createNotificationChannels(
            Kind.entries.map { k ->
                NotificationChannel(k.name, k.label, if (k == Kind.Daily || k == Kind.Render) NotificationManager.IMPORTANCE_DEFAULT else NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = k.hint }
            } + NotificationChannel(SILENT, "Horário de silêncio", NotificationManager.IMPORTANCE_LOW).apply { description = "O que chega no horário de silêncio, sem som" },
        )
    }

    /** Ask for news, holding the line up to [wait] seconds, and show what came. Throws when the server can't be reached. */
    suspend fun check(context: Context, api: Api, wait: Int = 0) {
        val app = context.applicationContext
        if (!prefs(app).on) return
        val before = state(app)
        // First time: only learn the server's clock.
        val cursor = before.cursor ?: api.news(Instant.EPOCH.toString(), emptyList(), 0, onlyClock = true).now
        if (before.cursor == null) lock.withLock { save(app, state(app).copy(cursor = cursor)) }
        val answer = try {
            // With something held back, come back soon to see whether its time is up.
            api.news(cursor, before.seen, if (before.held.isEmpty()) wait else minOf(wait, 20))
        } catch (e: SignInNeeded) {
            lock.withLock {
                val s = state(app)
                if (!s.signInTold) { save(app, s.copy(signInTold = true)); tellSignIn(app) }
            }
            throw e
        }
        tell(app, api, answer.items) { s -> s.copy(cursor = answer.items.maxByOrNull { it.at }?.createdAt ?: s.cursor ?: cursor, signInTold = false) }
    }

    /** News that came through the push. The cursor stays, so the next look at the server still finds what the push lost. */
    suspend fun pushed(context: Context, news: PushedNews) {
        val app = context.applicationContext
        val api = api(app) ?: return
        if (!prefs(app).on) return
        if (news.test) return show(app, api, Note("push-test", Kind.Goal, "O push do Google funciona", "É assim que os avisos do ClipForge vão chegar.", emptyList(), "notify-settings", false, null, emptyList(), Instant.now()), prefs(app))
        tell(app, api, news.items) { it }
    }

    /** Show what of [items] was not seen yet, and remember it. */
    private suspend fun tell(app: Context, api: Api, items: List<News>, moved: (NoteState) -> NoteState) = lock.withLock {
        val p = prefs(app)
        val s = state(app)
        val fresh = items.filter { it.id !in s.seen }
        val manager = app.getSystemService(NotificationManager::class.java)
        val quietNow = open && !p.whileOpen
        val (notes, next) = Notes.plan(fresh, p, s, manager.activeNotifications.mapNotNull { it.tag }.toSet(), Instant.now(), ZoneId.systemDefault())
        save(app, moved(next.copy(seen = (s.seen + fresh.map { it.id }).takeLast(100))))
        if (!quietNow) for (n in notes) show(app, api, n, p)
    }

    private suspend fun show(c: Context, api: Api, n: Note, p: NotePrefs) {
        if (!allowed(c)) return
        channels(c)
        val b = Notification.Builder(c, if (n.silent) SILENT else n.kind.name).setSmallIcon(R.drawable.ic_note).setContentTitle(n.title).setContentText(n.text)
            .setContentIntent(tap(c, n.tag, n.route)).setAutoCancel(true).setOnlyAlertOnce(p.alertOnce).setShowWhen(true).setWhen(n.at.toEpochMilli())
            .setColor(0xFF9D86FF.toInt()).setGroup(n.kind.name)
        when {
            n.route == "calendar" || n.kind == Kind.Review && n.lines.isNotEmpty() -> b.setStyle(Notification.InboxStyle().also { s -> n.lines.take(7).forEach(s::addLine) })
            n.lines.isNotEmpty() -> b.setStyle(Notification.BigTextStyle().bigText(n.lines.joinToString("\n")))
            n.text.length > 40 -> b.setStyle(Notification.BigTextStyle().bigText(n.text))
        }
        n.picture?.let { picture(api, it) }?.let { b.setLargeIcon(it) }
        n.links.forEachIndexed { i, (name, url) ->
            val view = PendingIntent.getActivity(c, (n.tag + i).hashCode(), Intent(Intent.ACTION_VIEW, Uri.parse(url)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            b.addAction(Notification.Action.Builder(null, name, view).build())
        }
        if (p.privateOnLock) {
            b.setVisibility(Notification.VISIBILITY_PRIVATE)
            b.setPublicVersion(Notification.Builder(c, n.kind.name).setSmallIcon(R.drawable.ic_note).setContentTitle("ClipForge").setContentText(n.kind.label).build())
        } else b.setVisibility(Notification.VISIBILITY_PUBLIC)
        c.getSystemService(NotificationManager::class.java).notify(n.tag, 1, b.build())
    }

    private suspend fun picture(api: Api, key: String): Bitmap? = withContext(Dispatchers.IO) {
        runCatching {
            http.newCall(Request.Builder().url(api.fileUrl(key)).build()).execute().use { r ->
                if (!r.isSuccessful) return@use null
                val bytes = r.body?.bytes() ?: return@use null
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.let { full ->
                    // Square, small enough to cross to the system.
                    val side = minOf(full.width, full.height)
                    Bitmap.createScaledBitmap(Bitmap.createBitmap(full, (full.width - side) / 2, (full.height - side) / 3, side, side), 256, 256, true)
                }
            }
        }.getOrNull()
    }

    private fun tap(c: Context, tag: String, route: String) = PendingIntent.getActivity(
        c, tag.hashCode(), Intent(c, MainActivity::class.java).putExtra(ROUTE, route).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun tellSignIn(c: Context) {
        if (!allowed(c)) return
        channels(c)
        c.getSystemService(NotificationManager::class.java).notify("sign-in", 1, Notification.Builder(c, Kind.Failed.name).setSmallIcon(R.drawable.ic_note)
            .setContentTitle("Entre no Umbrel de novo").setContentText("Sem isso as notificações do ClipForge param de chegar.").setContentIntent(tap(c, "sign-in", "home")).setAutoCancel(true).build())
    }

    /** An example in the owner's own settings: four networks finishing one clip. */
    fun example(c: Context, api: Api, picture: String?) {
        val now = Instant.now()
        val news = listOf("youtube", "instagram", "facebook", "tiktok").mapIndexed { i, p ->
            News("example-${now.toEpochMilli()}-$i", if (p == "tiktok") "draft" else "published", createdAt = now.plusMillis(i.toLong()).toString(),
                data = NewsData("example", null, p, "Exemplo: o gol que ninguém esperava", picture, null, emptyList()))
        }
        val p = prefs(c)
        val (notes, _) = Notes.plan(news, p.copy(on = true, muted = emptySet(), quiet = false), NoteState(), emptySet(), now, ZoneId.systemDefault())
        scopeless { notes.forEach { show(c.applicationContext, api, it.copy(route = "home"), p) } }
    }

    private val work = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private fun scopeless(block: suspend () -> Unit) { work.launch { runCatching { block() } } }
}

class NewsJob : JobService() {
    private var job: kotlinx.coroutines.Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val api = Notifier.api(this) ?: return false
        job = CoroutineScope(Dispatchers.Default).launch {
            // The app listens for itself while it is in front.
            if (!Notifier.open) runCatching { Notifier.check(this@NewsJob, api) }
            Notifier.wake(applicationContext)
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean { job?.cancel(); return true }
}

class WakeReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        // First, so one bad answer never breaks the chain.
        Notifier.wake(app)
        val api = Notifier.api(app)
        if (Notifier.open || api == null) return
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            // Android gives a receiver ten seconds, and a call that hangs cannot be stopped: the wait for it ends, not the call.
            val look = CoroutineScope(Dispatchers.IO).launch { runCatching { Notifier.check(app, api) } }
            try { withTimeoutOrNull(8_000) { look.join() } } finally { pending.finish() }
        }
    }
}

/** After a restart of the phone or an update of the app. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) { Notifier.apply(context); app.clipforge.android.live.Live.apply(context) }
}
