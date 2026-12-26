/**
 * Keeps what shows outside the app fresh: the widgets and the live notification. Nothing runs all the time. A job
 * asks the server every 15 minutes, a light alarm more often while the phone is awake if the owner chose so, and any
 * news from the server, or leaving the app, does it at once. With no widget and no live notification, nothing at all.
 */
package app.clipforge.android.live

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.SystemClock
import app.clipforge.android.data.Notifier
import kotlinx.coroutines.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.Duration
import java.time.Instant

object Live {
    private const val EVERY = 8
    private const val NOW = 9
    private val lock = Mutex()
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private fun wanted(c: Context) = Notifier.api(c) != null && (LiveNote.prefs(c).on || Widgets.any(c) || Routines.any(c))

    /** Start or stop, to match the widgets placed and the settings. */
    fun apply(c: Context) {
        val app = c.applicationContext
        val jobs = app.getSystemService(JobScheduler::class.java)
        if (!wanted(app)) { jobs.cancel(EVERY); app.getSystemService(AlarmManager::class.java).apply { cancel(look(app)); cancel(LiveReceiver.of(app, LiveReceiver.ROUTINES)) }; LiveNote.hide(app); return }
        if (jobs.getPendingJob(EVERY) == null) runCatching {
            jobs.schedule(JobInfo.Builder(EVERY, ComponentName(app, LiveJob::class.java)).setPeriodic(15 * 60_000L).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build())
        }
        now(app)
        work.launch { runCatching { Routines.schedule(app, Pulse.last(app)) } }
    }

    /** Ask the server as soon as there is a network. */
    fun now(c: Context) {
        val app = c.applicationContext
        if (!wanted(app)) return
        runCatching {
            app.getSystemService(JobScheduler::class.java).schedule(JobInfo.Builder(NOW, ComponentName(app, LiveJob::class.java)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(0).setOverrideDeadline(5_000).build())
        }
    }

    /** Draw what is already known again: a setting changed. */
    fun redraw(c: Context) { val app = c.applicationContext; work.launch { runCatching { val p = Pulse.last(app); Widgets.draw(app, p); LiveNote.show(app, p) } } }

    /** Ask, keep and draw. When the server is away, what was known is drawn again: its times still pass. */
    suspend fun refresh(c: Context) = lock.withLock {
        val app = c.applicationContext
        val api = Notifier.api(app) ?: return@withLock
        val old = Pulse.last(app)
        val p = if (System.currentTimeMillis() - old.at in 0..40_000) old else try { Pulse.fetch(app, api) } catch (e: CancellationException) { throw e } catch (_: Exception) { old }
        Routines.look(app, p)
        LiveNote.show(app, p)
        Widgets.draw(app, p)
        Widgets.showInList(app, p)
        next(app, p)
        Routines.schedule(app, p)
    }

    /** The clock's turn, inside a receiver: only what is already known is drawn. Asking the server there made Android stop the app for being late. */
    suspend fun tick(c: Context) {
        val app = c.applicationContext
        val p = Pulse.last(app)
        if (LiveNote.prefs(app).turning) LiveNote.turn(app)
        now(app)
        next(app, p)
        LiveNote.show(app, p, moving = false)
    }

    /** The next look: by the owner's pace for the live notification, and just after the next post is due. */
    private fun next(app: Context, p: Pulse) {
        val prefs = LiveNote.prefs(app)
        val due = p.next()?.at?.let { Duration.between(Instant.now(), it).toMillis() + 75_000 }?.takeIf { it > 0 }
        val pace = if (prefs.on) prefs.every * 60_000L else null
        val wait = listOfNotNull(due, pace).minOrNull() ?: return
        // Not one that wakes the phone: nobody looks at a dark screen, and it goes off as the screen comes on.
        runCatching { app.getSystemService(AlarmManager::class.java).set(AlarmManager.ELAPSED_REALTIME, SystemClock.elapsedRealtime() + wait.coerceAtLeast(60_000), look(app)) }
    }
    private fun look(app: Context) = LiveReceiver.of(app, LiveReceiver.LOOK)
}

class LiveJob : JobService() {
    private var job: Job? = null
    override fun onStartJob(params: JobParameters): Boolean {
        job = CoroutineScope(Dispatchers.Default).launch { runCatching { Live.refresh(this@LiveJob) }; jobFinished(params, false) }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean { job?.cancel(); return false }
}

/** The clock, and the buttons on the live notification. */
class LiveReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        if (intent.action == STOP) { LiveNote.setPrefs(app, LiveNote.prefs(app).copy(on = false)); return }
        val pending = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                withTimeoutOrNull(9_000) {
                    runCatching {
                        when (intent.action) {
                            NEXT -> { LiveNote.turn(app); LiveNote.show(app, Pulse.last(app)) }
                            ROUTINES -> { val p = Pulse.last(app); Routines.look(app, p); Routines.schedule(app, p) }
                            else -> Live.tick(app)
                        }
                    }
                }
            } finally { pending.finish() }
        }
    }

    companion object {
        const val LOOK = "app.clipforge.LOOK"
        const val NEXT = "app.clipforge.NEXT"
        const val ROUTINES = "app.clipforge.ROUTINES"
        const val STOP = "app.clipforge.STOP"
        fun of(app: Context, action: String): PendingIntent = PendingIntent.getBroadcast(app, action.hashCode(), Intent(app, LiveReceiver::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
