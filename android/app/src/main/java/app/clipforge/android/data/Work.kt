/**
 * Long work the owner should not have to wait for: sending a video, bringing one in by link, saving one to the
 * gallery. It outlives the screen that started it, and [WorkService] keeps the process alive meanwhile.
 */
package app.clipforge.android.data

import app.clipforge.android.R
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Environment
import android.os.IBinder
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.clipforge.android.MainActivity
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody
import okio.BufferedSink
import java.io.IOException

/** One piece of work. [fraction] is null while there is no telling how far it is; [route] is what to open when done. */
data class Transfer(
    val id: Long, val name: String, val step: String, val fraction: Float? = null, val error: String? = null, val done: Boolean = false, val route: String? = null,
) {
    val active get() = !done && error == null
}

object Transfers {
    var list by mutableStateOf<List<Transfer>>(emptyList())
        private set

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val jobs = HashMap<Long, kotlinx.coroutines.Job>()
    private var last = 0L

    class Handle(private val id: Long) {
        fun step(text: String, fraction: Float? = null) = change(id) { it.copy(step = text, fraction = fraction) }
        fun name(text: String) = change(id) { it.copy(name = text) }
    }

    /** [work] says where to go once it is done, or null when there is nowhere to go. */
    fun start(context: Context, name: String, step: String, doneText: String, work: suspend Handle.() -> String?) {
        val app = context.applicationContext
        val id = ++last
        list = list + Transfer(id, name, step)
        jobs[id] = scope.launch {
            try {
                val route = Handle(id).work()
                change(id) { it.copy(step = doneText, fraction = 1f, done = true, route = route) }
            } catch (e: CancellationException) {
                list = list.filterNot { it.id == id }
                throw e
            } catch (e: Exception) {
                change(id) { it.copy(error = e.message ?: "Algo deu errado.") }
            } finally {
                jobs.remove(id)
                if (list.none { it.active }) app.stopService(Intent(app, WorkService::class.java))
            }
        }
        // Not startForegroundService: that one crashes the app when the work ends before the service is up.
        if (list.any { it.active }) runCatching { app.startService(Intent(app, WorkService::class.java)) }
    }

    fun cancel(id: Long) { jobs[id]?.cancel() }
    fun dismiss(id: Long) { list = list.filterNot { it.id == id && !it.active } }

    private fun change(id: Long, how: (Transfer) -> Transfer) {
        scope.launch { list = list.map { if (it.id == id) how(it) else it } }
    }
}

class WorkService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, "Envios e downloads", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val note = Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_note).setContentTitle("ClipForge")
            .setContentText("Enviando ou baixando vídeos").setContentIntent(open).setOngoing(true).build()
        runCatching { startForeground(1, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) }.onFailure { stopSelf() }
        return START_NOT_STICKY
    }

    /** Android 15 allows six hours of this a day. */
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

    private companion object { const val CHANNEL = "work" }
}

/** A file the owner picked or shared to the app. */
class Picked(val uri: Uri, val name: String, val size: Long, val type: String) {
    companion object {
        fun of(context: Context, uri: Uri): Picked {
            var name = uri.lastPathSegment?.substringAfterLast('/') ?: "video.mp4"
            var size = -1L
            runCatching {
                context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                    if (c.moveToFirst()) {
                        c.getString(0)?.let { name = it }
                        if (!c.isNull(1)) size = c.getLong(1)
                    }
                }
            }
            return Picked(uri, name, size, context.contentResolver.getType(uri) ?: "application/octet-stream")
        }
    }

    fun body(context: Context, onProgress: (Float) -> Unit) = object : RequestBody() {
        override fun contentType() = type.toMediaTypeOrNull()
        override fun contentLength() = size
        override fun isOneShot() = true
        override fun writeTo(sink: BufferedSink) {
            // Anything but an IOException here would take the whole app down (a share's permission ends with its screen).
            val input = runCatching { context.contentResolver.openInputStream(uri) }.getOrNull() ?: throw IOException("O arquivo não abre mais. Escolha de novo.")
            input.use {
                val buffer = ByteArray(256 * 1024)
                var sent = 0L
                var shown = -1
                while (true) {
                    val n = it.read(buffer)
                    if (n < 0) break
                    sink.write(buffer, 0, n)
                    sent += n
                    val percent = if (size > 0) (sent * 100 / size).toInt() else 0
                    if (size > 0 && percent != shown) { shown = percent; onProgress(percent / 100f) }
                }
            }
        }
    }
}

/** Where a new project's video comes from. */
sealed interface Source {
    data class Link(val url: String, val vodMode: String? = null) : Source
    data class FromFile(val file: Picked) : Source
}

/** Create a project, bring its video in and start the analysis: the site's "New project", in the background. */
fun startProject(context: Context, api: Api, name: String, source: Source, options: JsonObject, brandKitId: String?, description: String = "") {
    val app = context.applicationContext
    val given = name.trim()
    val label = given.ifEmpty { (source as? Source.FromFile)?.file?.name?.substringBeforeLast('.') ?: "Vídeo importado" }.take(120)
    Transfers.start(app, label, "Criando o projeto", "Análise começou") {
        val id = api.createProject(buildJsonObject {
            put("name", label)
            put("options", options)
            brandKitId?.let { put("brandKitId", it) }
            if (description.isNotBlank()) put("description", description.trim())
        })
        try {
            when (source) {
                is Source.FromFile -> {
                    step("Enviando o vídeo", 0f)
                    api.uploadVideo(id, source.file, source.file.body(app) { step(if (it < 1f) "Enviando o vídeo" else "Guardando no servidor", it) })
                }
                is Source.Link -> {
                    step("O servidor está baixando o vídeo")
                    val title = api.importVideo(id, source.url, source.vodMode)
                    if (given.isEmpty() && !title.isNullOrBlank()) {
                        name(title)
                        runCatching { api.renameProject(id, title.take(120)) }
                    }
                }
            }
        } catch (e: ApiError) {
            // Refused by the server: the project holds nothing. After a lost connection it may still be downloading.
            if (e.refused) withContext(NonCancellable) { runCatching { api.deleteProject(id) } }
            throw e
        } catch (e: CancellationException) {
            withContext(NonCancellable) { runCatching { api.deleteProject(id) } }
            throw e
        }
        step("Começando a análise")
        api.process(id)
        "project/$id"
    }
}

fun startMediaUpload(context: Context, api: Api, file: Picked, onDone: () -> Unit) {
    val app = context.applicationContext
    Transfers.start(app, file.name, "Enviando para a biblioteca", "Na biblioteca") {
        api.uploadMedia(file, file.body(app) { step("Enviando para a biblioteca", it) })
        onDone()
        "library"
    }
}

/** Save a finished video in the phone's gallery (Movies/ClipForge). [then] gets its address there, to share it. */
fun saveVideo(context: Context, api: Api, url: String, title: String, then: ((Uri) -> Unit)? = null) {
    val app = context.applicationContext
    val name = title.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ").trim().take(80).ifEmpty { "clipe" }
    Transfers.start(app, name, "Baixando", "Salvo na galeria, em Movies/ClipForge") {
        val store = app.contentResolver
        val uri = store.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, "$name.mp4")
            put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
            put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/ClipForge")
            put(MediaStore.Video.Media.IS_PENDING, 1)
        }) ?: throw ApiError("O Android não deixou criar o arquivo.")
        try {
            api.download(url, { store.openOutputStream(uri) ?: throw IOException("O arquivo não abriu.") }) { step("Baixando", it) }
            store.update(uri, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null)
        } catch (e: Throwable) {
            store.delete(uri, null, null)
            throw e
        }
        then?.invoke(uri)
        null
    }
}

/** Save a file the server writes in the phone's Downloads. */
fun saveDocument(context: Context, api: Api, path: String, title: String, ending: String, type: String) {
    val app = context.applicationContext
    val name = title.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ").trim().take(80).ifEmpty { "clipe" }
    Transfers.start(app, "$name.$ending", "Montando o arquivo", "Salvo em Downloads") {
        val store = app.contentResolver
        val uri = store.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, "$name.$ending")
            put(MediaStore.Downloads.MIME_TYPE, type)
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/ClipForge")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }) ?: throw ApiError("O Android não deixou criar o arquivo.")
        try {
            api.download(path, { store.openOutputStream(uri) ?: throw IOException("O arquivo não abriu.") }) { step("Baixando", it) }
            store.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        } catch (e: Throwable) {
            store.delete(uri, null, null)
            throw e
        }
        null
    }
}
