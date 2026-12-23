/**
 * Notifications from the owner's own server, with no company in between: the phone asks ClipForge for news.
 * Either a foreground service holds a request open and hears at once, or a job asks every 15 minutes.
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
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.IBinder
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
    private const val LINE = "line"
    private const val JOB = 7
    const val ROUTE = "route"

    private val lock = Mutex()
    /** Is a screen of the app in front? */
    @Volatile var open = false

    private fun store(c: Context) = c.applicationContext.getSharedPreferences("notes", 0)
    fun prefs(c: Context): NotePrefs = store(c).getString("prefs", null)?.let { runCatching { json.decodeFromString<NotePrefs>(it) }.getOrNull() } ?: NotePrefs()
    private fun state(c: Context): NoteState = store(c).getString("state", null)?.let { runCatching { json.decodeFromString<NoteState>(it) }.getOrNull() } ?: NoteState()
    private fun save(c: Context, s: NoteState) = store(c).edit { putString("state", json.encodeToString(NoteState.serializer(), s)) }

    fun setPrefs(c: Context, p: NotePrefs) {
        val before = prefs(c)
        store(c).edit { putString("prefs", json.encodeToString(NotePrefs.serializer(), p)) }
        // Turned on: from here on, not everything that happened while it was off.
        if (p.on && !before.on) scopeless { lock.withLock { save(c, NoteState()) } }
        if (p.on != before.on || p.instant != before.instant) apply(c)
    }

    /** Forget the server's news (another server, or signed out). */
    fun forget(c: Context) {
        store(c).edit { remove("state") }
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
        val line = Intent(app, NewsService::class.java)
        // Android may refuse to start it from the background; the job above still runs then.
        if (on && p.instant) runCatching { app.startForegroundService(line) } else app.stopService(line)
    }

    fun channels(c: Context) {
        val m = c.getSystemService(NotificationManager::class.java)
        m.createNotificationChannels(
            Kind.entries.map { k ->
                NotificationChannel(k.name, k.label, if (k == Kind.Daily || k == Kind.Render) NotificationManager.IMPORTANCE_DEFAULT else NotificationManager.IMPORTANCE_HIGH)
                    .apply { description = k.hint }
            } + NotificationChannel(SILENT, "Horário de silêncio", NotificationManager.IMPORTANCE_LOW).apply { description = "O que chega no horário de silêncio, sem som" }
                + NotificationChannel(LINE, "Conexão com o ClipForge", NotificationManager.IMPORTANCE_MIN).apply { description = "O aviso fixo que mantém as notificações na hora. Pode ser escondido." },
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
        lock.withLock {
            val p = prefs(app)
            val s = state(app)
            val fresh = answer.items.filter { it.id !in s.seen }
            val last = answer.items.maxByOrNull { it.at }
            val manager = app.getSystemService(NotificationManager::class.java)
            val quietNow = open && !p.whileOpen
            val (notes, next) = Notes.plan(fresh, p, s, manager.activeNotifications.mapNotNull { it.tag }.toSet(), Instant.now(), ZoneId.systemDefault())
            save(app, next.copy(cursor = last?.createdAt ?: s.cursor ?: cursor, seen = (s.seen + fresh.map { it.id }).takeLast(100), signInTold = false))
            if (!quietNow) for (n in notes) show(app, api, n, p)
        }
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

    fun line(c: Context): Notification {
        channels(c)
        return Notification.Builder(c, LINE).setSmallIcon(R.drawable.ic_note).setContentTitle("ClipForge").setContentText("Notificações na hora ligadas")
            .setContentIntent(tap(c, "line", "notify-settings")).setOngoing(true).build()
    }

    private val work = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private fun scopeless(block: suspend () -> Unit) { work.launch { runCatching { block() } } }
}

/** Holds a request open with the server, so news arrives the second it happens. */
class NewsService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var listening: kotlinx.coroutines.Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val note = Notifier.line(this)
        if (Build.VERSION.SDK_INT >= 34) startForeground(2, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE) else startForeground(2, note)
        if (listening?.isActive != true) listening = scope.launch {
            var rest = 5_000L
            while (isActive) {
                val api = Notifier.api(this@NewsService)
                if (api == null || !Notifier.prefs(this@NewsService).on) { stopSelf(); break }
                val began = System.nanoTime()
                try {
                    Notifier.check(this@NewsService, api, wait = 50)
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
        return START_STICKY
    }

    override fun onDestroy() { scope.cancel() }
}

class NewsJob : JobService() {
    private var job: kotlinx.coroutines.Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val api = Notifier.api(this) ?: return false
        job = CoroutineScope(Dispatchers.Default).launch {
            runCatching { Notifier.check(this@NewsJob, api) }
            if (Notifier.prefs(this@NewsJob).instant) runCatching { startForegroundService(Intent(this@NewsJob, NewsService::class.java)) }
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean { job?.cancel(); return true }
}

/** After a restart of the phone or an update of the app. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) { Notifier.apply(context) }
}
