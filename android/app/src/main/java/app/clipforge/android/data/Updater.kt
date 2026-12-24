/**
 * The app updates itself from the ClipForge server: CI bundles the matching APK into the server's image
 * (apk/README.md), so updating ClipForge on the Umbrel also brings the phone app. The app checks on start and
 * every few hours, downloads a newer build in the background, checks its SHA-256 and hands it to Android's
 * PackageInstaller. Android asks the owner to confirm the first time (and once to allow installs from
 * ClipForge); later updates go through without a prompt, because the app is then the installer of record.
 * Every build is signed with the repository's debug key, so each one installs over the last.
 */
package app.clipforge.android.data

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.clipforge.android.BuildConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.TimeUnit

@Serializable data class AndroidRelease(
    val available: Boolean = false, val versionCode: Int = 0, val versionName: String = "", val sha256: String = "",
    val size: Long = 0, val url: String = "",
)

sealed interface UpdateState {
    data object Idle : UpdateState
    data object Checking : UpdateState
    data object UpToDate : UpdateState
    /** The server carries no app (a local or older server). */
    data object NotOffered : UpdateState
    data class Downloading(val version: String, val percent: Int) : UpdateState
    data class Ready(val version: String) : UpdateState
    data class Installing(val version: String) : UpdateState
    /** Android needs the owner to allow installs from ClipForge first. */
    data class NeedsPermission(val version: String) : UpdateState
    data class Failed(val message: String) : UpdateState
}

object Updater {
    var state by mutableStateOf<UpdateState>(UpdateState.Idle)
        private set
    var latest by mutableStateOf<AndroidRelease?>(null)
        private set

    private val lock = Mutex()
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val downloads by lazy { http.newBuilder().readTimeout(2, TimeUnit.MINUTES).build() }

    private fun dir(context: Context) = File(context.cacheDir, "updates").apply { mkdirs() }
    private fun fileFor(context: Context, r: AndroidRelease) = File(dir(context), "clipforge-${r.versionCode}.apk")

    fun autoInstall(context: Context) = context.getSharedPreferences("updates", 0).getBoolean("auto", true)
    fun setAutoInstall(context: Context, on: Boolean) = context.getSharedPreferences("updates", 0).edit().putBoolean("auto", on).apply()

    /**
     * Ask the server, download a newer build if there is one, and install it when [install] is true.
     * Returns the version that is ready to install, or null. Never throws.
     */
    suspend fun run(context: Context, api: Api, install: Boolean): String? = lock.withLock {
        val app = context.applicationContext
        if (state is UpdateState.Installing) return null
        state = UpdateState.Checking
        val release = try {
            api.androidRelease()
        } catch (e: ApiError) {
            // Offline for a moment: the next check tries again, without a word.
            state = UpdateState.Idle; return null
        } catch (e: SignInNeeded) {
            state = UpdateState.Idle; return null
        } catch (e: Exception) {
            // An older server has no such route and answers with a page.
            state = UpdateState.NotOffered; return null
        }
        latest = release
        if (!release.available) { state = UpdateState.NotOffered; return null }
        if (release.versionCode <= BuildConfig.VERSION_CODE) { state = UpdateState.UpToDate; clean(app, keep = null); return null }

        val file = fileFor(app, release)
        if (!(file.exists() && withContext(Dispatchers.IO) { sha256(file) } == release.sha256)) {
            state = UpdateState.Downloading(release.versionName, 0)
            try {
                download(api.absolute(release.url), file, release)
            } catch (e: Exception) {
                file.delete()
                state = UpdateState.Failed("Não deu para baixar o ClipForge ${release.versionName}: ${e.message ?: "conexão perdida"}. Ele tenta de novo mais tarde.")
                return null
            }
        }
        clean(app, keep = file)
        state = UpdateState.Ready(release.versionName)
        if (install) install(app, release)
        release.versionName
    }

    /** Hand the downloaded build to Android. */
    fun install(context: Context, release: AndroidRelease? = latest) {
        val app = context.applicationContext
        val r = release ?: return
        if (state is UpdateState.Installing) return
        val file = fileFor(app, r)
        if (!file.exists()) { state = UpdateState.Failed("O download sumiu. Procure atualizações de novo."); return }
        if (!app.packageManager.canRequestPackageInstalls()) { state = UpdateState.NeedsPermission(r.versionName); return }
        state = UpdateState.Installing(r.versionName)
        // Megabytes to copy: not on the thread that draws.
        work.launch { hand(app, r, file) }
    }

    private fun hand(app: Context, r: AndroidRelease, file: File) {
        try {
            val installer = app.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                setAppPackageName(app.packageName)
                setSize(file.length())
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
                if (Build.VERSION.SDK_INT >= 34) setRequestUpdateOwnership(true)
            }
            val id = installer.createSession(params)
            installer.openSession(id).use { session ->
                session.openWrite("base.apk", 0, file.length()).use { out ->
                    file.inputStream().use { it.copyTo(out) }
                    session.fsync(out)
                }
                val done = Intent(app, InstallReceiver::class.java).setPackage(app.packageName)
                val pending = PendingIntent.getBroadcast(app, id, done, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                session.commit(pending.intentSender)
            }
        } catch (e: Exception) {
            state = UpdateState.Failed("O Android recusou a atualização: ${e.message ?: "motivo desconhecido"}.")
        }
    }

    /** The system page where the owner allows ClipForge to install apps. */
    fun permissionIntent(context: Context) =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    /** Android asks the owner to confirm: until they do, the build stays ready. */
    internal fun waiting() { state = latest?.let { UpdateState.Ready(it.versionName) } ?: UpdateState.Idle }

    internal fun finished(message: String?) {
        state = if (message == null) UpdateState.Idle else UpdateState.Failed(message)
    }

    private suspend fun download(url: String, file: File, r: AndroidRelease) = withContext(Dispatchers.IO) {
        val part = File(file.path + ".part")
        downloads.newCall(Request.Builder().url(url).build()).execute().use { response ->
            if (!response.isSuccessful) throw IOException("o servidor respondeu ${response.code}")
            val body = response.body ?: throw IOException("resposta vazia")
            val total = body.contentLength().takeIf { it > 0 } ?: r.size
            val digest = MessageDigest.getInstance("SHA-256")
            var done = 0L
            var shown = -1
            body.byteStream().use { input ->
                part.outputStream().use { out ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        digest.update(buffer, 0, n)
                        done += n
                        val pct = if (total > 0) (done * 100 / total).toInt().coerceIn(0, 100) else 0
                        if (pct != shown) { shown = pct; state = UpdateState.Downloading(r.versionName, pct) }
                    }
                }
            }
            val sum = digest.digest().joinToString("") { "%02x".format(it) }
            if (sum != r.sha256) { part.delete(); throw IOException("o arquivo chegou corrompido") }
        }
        if (!part.renameTo(file)) throw IOException("não deu para salvar")
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun clean(context: Context, keep: File?) {
        dir(context).listFiles()?.forEach { if (it != keep) it.delete() }
    }
}

/** PackageInstaller's answer: Android's confirmation page when it wants one, or how the install ended. */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
                confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let { runCatching { context.startActivity(it) } }
                Updater.waiting()
            }
            PackageInstaller.STATUS_SUCCESS -> Updater.finished(null)
            PackageInstaller.STATUS_FAILURE_ABORTED -> Updater.finished("Atualização cancelada. Instale pelos Ajustes quando quiser.")
            else -> {
                val why = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
                Updater.finished(
                    if (status == PackageInstaller.STATUS_FAILURE_CONFLICT || status == PackageInstaller.STATUS_FAILURE_INCOMPATIBLE)
                        "O ClipForge deste celular foi assinado com outra chave, então o Android não o atualiza. Desinstale uma vez e instale o APK do servidor; daí em diante ele se atualiza sozinho."
                    else "A atualização não instalou${why?.let { ": $it" } ?: "."}",
                )
            }
        }
    }
}
