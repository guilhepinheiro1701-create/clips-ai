/**
 * What brought the app down, written down as it dies and told to the owner's own server at the next start
 * (src/services/app-crashes.ts), so it can be fixed without having the phone. Android's own account of the last
 * exits is read too: a crash in the graphics or video code never passes through Kotlin.
 */
package app.clipforge.android.data

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import androidx.core.content.edit
import app.clipforge.android.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import java.io.File
import java.time.Instant

@Serializable data class CrashReport(
    val id: String, val at: String, val kind: String, val version: String, val phone: String, val android: String, val screen: String, val text: String,
)
@Serializable data class CrashReports(val crashes: List<CrashReport>)

object Crashes {
    private const val LONGEST = 20_000

    /** The screen that is open, for the report. */
    @Volatile var screen = ""
    @Volatile private var folder: File? = null

    /** First thing in the process: from here on, nothing dies unseen. */
    fun watch(context: Context) {
        folder = File(context.filesDir, "crashes").apply { mkdirs() }
        val android = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            runCatching { write("crash", "Thread ${thread.name}, ${memory()}\n" + e.stackTraceToString()) }
            android?.uncaughtException(thread, e)
        }
    }

    /** An error the app survived. Worth knowing: something did not work. */
    fun caught(e: Throwable) {
        if (e is CancellationException) return
        runCatching { if ((folder?.list()?.size ?: 0) < 10) write("caught", e.stackTraceToString()) }
    }

    private fun report(id: String, at: Instant, kind: String, text: String, on: String) =
        CrashReport(id, at.toString(), kind, BuildConfig.VERSION_NAME, "${Build.MANUFACTURER} ${Build.MODEL}".take(120), "${Build.VERSION.RELEASE} (${Build.VERSION.SDK_INT})", on.take(120), text.take(LONGEST))

    private fun write(kind: String, text: String) {
        val now = Instant.now()
        val r = report("$kind-${now.toEpochMilli()}", now, kind, text, screen)
        File(folder ?: return, "${r.id}.json").writeText(json.encodeToString(CrashReport.serializer(), r))
    }

    private fun memory() = Runtime.getRuntime().let { "memory ${(it.totalMemory() - it.freeMemory()) / 1_048_576} of ${it.maxMemory() / 1_048_576} MB" }

    /** Send what is waiting; true when the app really fell. Quiet when the server is away or older: the next start tries again. */
    suspend fun send(context: Context, api: Api): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val seen = context.getSharedPreferences("crashes", 0)
            val files = folder?.listFiles()?.sortedByDescending { it.name }.orEmpty()
            files.drop(20).forEach { it.delete() }
            val waiting = files.take(20).associateWith { f -> runCatching { json.decodeFromString<CrashReport>(f.readText()) }.getOrNull() }
            waiting.filterValues { it == null }.keys.forEach { it.delete() }
            val since = seen.getLong("exits", 0)
            val exits = exits(context, since)
            val all = (waiting.values.filterNotNull() + exits.map { it.second }).take(20)
            if (all.isEmpty()) return@runCatching false
            api.tellCrashes(all)
            waiting.keys.forEach { it.delete() }
            exits.maxOfOrNull { it.first }?.let { seen.edit { putLong("exits", it) } }
            all.any { it.kind != "caught" }
        }.getOrDefault(false)
    }

    private fun exits(context: Context, since: Long): List<Pair<Long, CrashReport>> =
        context.getSystemService(ActivityManager::class.java).getHistoricalProcessExitReasons(null, 0, 12).filter { it.timestamp > since }.mapNotNull { x ->
            val kind = when (x.reason) {
                ApplicationExitInfo.REASON_CRASH_NATIVE -> "native"
                ApplicationExitInfo.REASON_ANR -> "frozen"
                ApplicationExitInfo.REASON_LOW_MEMORY -> "memory"
                // Only what happened in front of the owner: Android clears closed apps all day.
                ApplicationExitInfo.REASON_CRASH, ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE, ApplicationExitInfo.REASON_SIGNALED, ApplicationExitInfo.REASON_INITIALIZATION_FAILURE, ApplicationExitInfo.REASON_OTHER ->
                    if (x.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE) "system" else null
                else -> null
            } ?: return@mapNotNull null
            val trace = runCatching { x.traceInputStream?.use { it.readBytes() } }.getOrNull()?.let(::readable).orEmpty()
            val head = "reason ${x.reason}, status ${x.status}, importance ${x.importance}, ${x.pss / 1024} MB, ${x.description.orEmpty()}\n"
            x.timestamp to report("exit-${x.timestamp}-${x.pid}", Instant.ofEpochMilli(x.timestamp), kind, head + trace, "")
        }

    /** A frozen app's trace is text; a native crash's is binary with the names inside it. Both give their words. */
    internal fun readable(trace: ByteArray): String {
        val out = StringBuilder()
        val run = StringBuilder()
        fun end() { if (run.trim().length >= 5) out.append(run.trim()).append('\n'); run.clear() }
        for (b in trace) {
            val c = b.toInt()
            if (c == 10 || c == 13) end() else if (c in 32..126) run.append(c.toChar()) else end()
            if (out.length > LONGEST) return out.toString()
        }
        end()
        return out.toString()
    }
}
