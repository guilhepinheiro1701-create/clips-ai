/**
 * The way to ClipForge. umbrelOS puts its own login in front of the app and knows a signed-in browser by a
 * cookie, so this client shares the web view's cookie store: the owner signs in on Umbrel's own page, and the
 * app never sees the password.
 */
package app.clipforge.android.data

import android.webkit.CookieManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resumeWithException

/** Umbrel wants its login again. */
class SignInNeeded : Exception("Entre no Umbrel de novo.")

/** Anything else that went wrong, in words for the owner. */
class ApiError(message: String, /** The server answered, and said no. */ val refused: Boolean = false) : Exception(message)

private object WebViewCookies : CookieJar {
    override fun loadForRequest(url: HttpUrl): List<Cookie> =
        CookieManager.getInstance().getCookie(url.toString())?.split(';')?.mapNotNull { Cookie.parse(url, it.trim()) }.orEmpty()

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) =
        cookies.forEach { CookieManager.getInstance().setCookie(url.toString(), it.toString()) }
}

val http: OkHttpClient by lazy {
    OkHttpClient.Builder()
        .cookieJar(WebViewCookies)
        // A redirect is Umbrel's login page, never an answer.
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(6, TimeUnit.SECONDS)
        // Queueing a post makes the server hash the whole video first.
        .readTimeout(60, TimeUnit.SECONDS)
        .build()
}

val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false }

class Api(val base: HttpUrl) {
    fun fileUrl(key: String): String = base.newBuilder().addPathSegments("api/files").apply { key.split('/').forEach(::addPathSegment) }.build().toString()
    fun sourceUrl(projectId: String): String = base.newBuilder().addPathSegments("api/projects/$projectId/source").build().toString()
    fun absolute(path: String): String = base.resolve(path.removePrefix("/"))!!.toString()
    suspend fun androidRelease() = get<AndroidRelease>("app/android")
    fun cookieHeader(): String = CookieManager.getInstance().getCookie(base.toString()).orEmpty()

    /** Is this ClipForge, and may we in? Throws [SignInNeeded] or [ApiError]. */
    suspend fun check() {
        val me = try { get<Me>("auth/me") } catch (e: SerializationException) { throw ApiError(NOT_CLIPFORGE) }
        if (me.user == null) throw ApiError("O ClipForge está com login próprio ligado aqui. Este app precisa dele atrás do login do Umbrel.")
    }

    suspend fun dashboard() = get<Dashboard>("dashboard")
    suspend fun projects() = get<Page<Project>>("projects?pageSize=100")
    suspend fun project(id: String) = get<ProjectDetail>("projects/$id")
    suspend fun projectJob(id: String) = get<JobAnswer>("projects/$id/job").job
    suspend fun clip(id: String) = get<ClipAnswer>("clips/$id").clip
    suspend fun recentClips() = get<Page<Clip>>("clips?status=RENDERED&sort=recent&pageSize=12").items
    suspend fun finishedClips() = get<Page<Clip>>("clips?status=RENDERED&sort=recent&pageSize=100").items
    suspend fun plan() = get<app.clipforge.android.ui.Plan>("plan")
    suspend fun setFavorite(id: String, on: Boolean) = send<ClipAnswer, _>("PATCH", "clips/$id", FavoriteBody(on)).clip

    suspend fun review() = get<ReviewList>("review?status=open").items
    suspend fun archived() = get<ReviewList>("review?status=archived").items
    suspend fun reviewItem(id: String) = get<ReviewAnswer>("review/$id").item
    suspend fun saveTexts(id: String, texts: Map<String, PlatformText>) = send<ReviewAnswer, _>("PATCH", "review/$id", TextsBody(texts)).item
    suspend fun addNote(id: String, text: String, atSec: Double?) = send<ReviewAnswer, _>("POST", "review/$id/notes", NoteBody(text, atSec)).item
    suspend fun deleteNote(id: String, noteId: String) = send<ReviewAnswer, Unit>("DELETE", "review/$id/notes/$noteId", null).item
    suspend fun requestFix(id: String) = send<ReviewAnswer, Unit>("POST", "review/$id/fix", null).item
    suspend fun quickNotes() = get<QuickNotesBody>("review/quick-notes").notes
    suspend fun setQuickNotes(notes: List<QuickNote>) = send<QuickNotesBody, _>("PUT", "review/quick-notes", QuickNotesBody(notes)).notes
    suspend fun approve(id: String) = send<ReviewAnswer, Unit>("POST", "review/$id/approve", null).item
    /** Back to "pending" (undo an approval) or "archived". */
    suspend fun setReviewStatus(id: String, status: String) = send<ReviewAnswer, _>("PATCH", "review/$id", StatusBody(status)).item
    suspend fun postReview(id: String, platforms: List<String>, at: String?) = send<ReviewAnswer, _>("POST", "review/$id/post", ReviewPostBody(platforms, at)).item

    suspend fun posts() = get<PostList>("social/posts?limit=200").posts
    suspend fun postsOf(clipId: String) = get<PostList>("social/posts?clipId=$clipId").posts
    suspend fun createPosts(body: PostsBody) = send<PostList, _>("POST", "social/posts", body).posts
    suspend fun changePost(id: String, action: String) = send<PostAnswer, _>("PATCH", "social/posts/$id", ActionBody(action)).post
    suspend fun social() = get<Social>("social")
    suspend fun modes() = get<ModeState>("social/autopost")
    /** What these settings would do, without saving them. */
    suspend fun tryModes(s: ModeSettings) = get<ModeState>("social/autopost?try=${android.net.Uri.encode(s.body().toString())}")
    suspend fun setModes(s: ModeSettings) = send<ModeState, _>("PUT", "social/autopost", s.body())

    // --- Lumi ---------------------------------------------------------------

    suspend fun lumi() = get<LumiState>("agent")
    suspend fun lumiChat(id: String) = get<LumiMessages>("agent/chats/$id").messages
    suspend fun lumiAsk(text: String, chatId: String?, think: Boolean) = send<LumiAsked, _>("POST", "agent/ask", LumiAsk(text, chatId, think))
    suspend fun lumiStop(id: String) { send<JsonObject, Unit>("POST", "agent/messages/$id/stop", null) }
    suspend fun lumiTap(id: String, tap: LumiTap) = send<LumiTapped, _>("POST", "agent/messages/$id/cards", tap).message
    suspend fun lumiKnown() = get<LumiKnown>("agent/memory")
    suspend fun lumiLearn(text: String) = send<LumiKnown, _>("POST", "agent/memory", buildJsonObject { put("text", text) })
    suspend fun lumiUnlearn(id: String) = send<LumiKnown, Unit>("DELETE", "agent/memory?id=$id", null)
    suspend fun lumiForget(chatId: String) { send<JsonObject, Unit>("DELETE", "agent/chats/$chatId", null) }

    /** The answer [id] as it is written: the whole message at every change. Returns when the line ends, finished or not. */
    suspend fun lumiFollow(id: String, onChange: suspend (LumiMessage) -> Unit) = withContext(Dispatchers.IO) {
        val call = slow.newCall(request("agent/messages/$id/stream").build())
        // Reading blocks this thread: leaving the screen has to break the line itself.
        val watcher = launch { try { awaitCancellation() } finally { call.cancel() } }
        try {
            call.execute().use { response ->
                if (response.isRedirect || response.code == 401) throw SignInNeeded()
                val source = response.body?.source()
                if (!response.isSuccessful || source == null) throw ApiError(serverMessage(response.body?.string().orEmpty()) ?: LOST)
                while (true) {
                    val line = source.readUtf8Line() ?: break
                    if (line.isNotBlank()) { val m = json.decodeFromString<LumiMessage>(line); withContext(Dispatchers.Main.immediate) { onChange(m) } }
                }
            }
        } catch (e: IOException) {
            ensureActive()
            throw ApiError(OFFLINE)
        } finally {
            watcher.cancel()
        }
    }

    // --- Making and editing -------------------------------------------------

    suspend fun createProject(body: JsonObject) = send<NewProjectAnswer, _>("POST", "projects", body).project.id
    suspend fun renameProject(id: String, name: String) { send<JsonObject, _>("PATCH", "projects/$id", buildJsonObject { put("name", name) }) }
    suspend fun deleteProject(id: String) { send<JsonObject, Unit>("DELETE", "projects/$id", null) }
    /** Start the analysis, or run it again. */
    suspend fun process(id: String) { send<JsonObject, Unit>("POST", "projects/$id/process", null) }
    suspend fun cancelJob(id: String) { send<JsonObject, Unit>("POST", "jobs/$id/cancel", null) }
    suspend fun retryJob(id: String) { send<JsonObject, Unit>("POST", "jobs/$id/retry", null) }
    suspend fun createClip(projectId: String, start: Double, end: Double, title: String) = send<ClipAnswer, _>("POST", "projects/$projectId/clips", buildJsonObject {
        put("start", start); put("end", end); if (title.isNotBlank()) put("title", title.trim())
    }).clip

    /** The server downloads the video before it answers. Gives the video's own title when it knows it. */
    suspend fun importVideo(id: String, url: String, vodMode: String?): String? = json.decodeFromString<ImportAnswer>(
        long(request("projects/$id/import").post(buildJsonObject { put("url", url); vodMode?.let { put("vodMode", it) } }.toString().toRequestBody(JSON)).build()),
    ).source?.title

    suspend fun uploadVideo(id: String, file: Picked, body: RequestBody) { long(raw("projects/$id/upload", file, body)) }
    suspend fun uploadMedia(file: Picked, body: RequestBody) { long(raw("media", file, body)) }
    private fun raw(path: String, file: Picked, body: RequestBody) = request(path).post(body)
        .header("x-file-name", android.net.Uri.encode(file.name)).header("x-file-type", file.type)
        .apply { if (file.size > 0) header("x-file-size", "${file.size}") }.build()

    suspend fun editClip(id: String, body: JsonObject) = send<ClipAnswer, _>("PATCH", "clips/$id", body).clip
    suspend fun rewriteTexts(id: String, variation: Int) = send<ClipAnswer, _>("POST", "clips/$id/metadata", buildJsonObject { put("variation", variation) }).clip
    suspend fun duplicateClip(id: String) = send<ClipAnswer, Unit>("POST", "clips/$id/duplicate", null).clip
    suspend fun deleteClip(id: String) { send<JsonObject, Unit>("DELETE", "clips/$id", null) }
    suspend fun render(id: String) { send<JsonObject, _>("POST", "clips/$id/render", buildJsonObject { }) }
    suspend fun cancelRender(id: String) { send<JsonObject, Unit>("DELETE", "clips/$id/render", null) }
    suspend fun submitForReview(id: String) = send<ReviewAnswer, _>("POST", "review", buildJsonObject { put("clipId", id) }).item
    suspend fun clips(favorites: Boolean, sort: String, page: Int) =
        get<Page<Clip>>("clips?sort=$sort&page=$page&pageSize=30" + if (favorites) "&favorites=true" else "")

    suspend fun defaults() = get<DefaultsAnswer>("settings").settings
    suspend fun captionPresets() = get<CaptionPresets>("caption-styles").presets
    suspend fun brandKits() = get<BrandKits>("brand-kits").brandKits
    suspend fun learningPresets() = get<LearningPresets>("learning").profiles

    suspend fun media() = get<MediaList>("media").media
    suspend fun importMedia(url: String, audioOnly: Boolean) { send<JsonObject, _>("POST", "media", buildJsonObject { put("url", url); if (audioOnly) put("audioOnly", true) }) }
    suspend fun deleteMedia(id: String) { send<JsonObject, Unit>("DELETE", "media/$id", null) }
    suspend fun projectFromMedia(id: String) = send<ProjectIdAnswer, _>("POST", "media/$id/project", buildJsonObject { }).projectId
    suspend fun searchVideos(words: String) = json.decodeFromString<FoundVideos>(long(request("media/search?q=${android.net.Uri.encode(words)}&limit=12").build())).videos

    /** News since [after]; the server holds the answer up to [wait] seconds while there is none. */
    suspend fun news(after: String, seen: List<String>, wait: Int, onlyClock: Boolean = false): NewsAnswer {
        val url = request(if (onlyClock) "notifications" else "notifications?after=$after&wait=$wait&seen=${seen.joinToString(",")}").build()
        val answer = json.decodeFromString<NewsAnswer>(long(url))
        // A server from before this feature has no clock in its answer: take the phone's.
        return if (answer.now.isEmpty()) answer.copy(now = java.time.Instant.now().toString()) else answer
    }

    /** The Firebase project the owner gave the server, or null. */
    suspend fun pushConfig() = get<PushConfigAnswer>("push").config
    suspend fun signUpPush(device: PushDevice) { send<JsonObject, _>("PUT", "push", device) }
    suspend fun dropPush(token: String) { send<JsonObject, _>("DELETE", "push", buildJsonObject { put("token", token) }) }

    suspend fun tellCrashes(reports: List<CrashReport>) { send<JsonObject, _>("POST", "app/crashes", CrashReports(reports)) }

    suspend fun alerts() = get<Alerts>("notifications")
    suspend fun readAlerts() { send<JsonObject, _>("PATCH", "notifications", buildJsonObject { }) }
    suspend fun clearAlerts() { send<JsonObject, Unit>("DELETE", "notifications", null) }

    suspend fun retryPost(id: String, at: String) = send<PostAnswer, _>("PATCH", "social/posts/$id", buildJsonObject { put("action", "retry"); put("scheduleAt", at) }).post

    /** Its words and time, while it waits. No [at]: the time stays. */
    suspend fun editPost(id: String, title: String, caption: String, tags: List<String>, at: String?) = send<PostAnswer, _>("PATCH", "social/posts/$id", buildJsonObject {
        put("action", "edit"); put("title", title); put("caption", caption); put("hashtags", JsonArray(tags.map(::JsonPrimitive))); at?.let { put("scheduleAt", it) }
    }).post

    suspend fun rivals(days: Int) = get<RvReport>("rivals?days=$days")
    suspend fun rival(id: String, days: Int) = get<RvDetail>("rivals/$id?days=$days")
    suspend fun addRival(profile: String, platform: String?) = json.decodeFromString<RvAnswer>(long(request("rivals").post(buildJsonObject { put("profile", profile); platform?.let { put("platform", it) } }.toString().toRequestBody(JSON)).build())).rival
    suspend fun setRivalAlerts(id: String, on: Boolean) = send<RvAnswer, _>("PATCH", "rivals/$id", buildJsonObject { put("alerts", on) }).rival
    suspend fun removeRival(id: String) { send<JsonObject, Unit>("DELETE", "rivals/$id", null) }
    /** Every channel, one after the other: minutes when there are many. */
    suspend fun readRivals() { slowly("POST", "rivals/read") }
    suspend fun researchSubject(words: String, shorts: Boolean) = json.decodeFromString<RvResearch>(long(request("rivals/research?q=${android.net.Uri.encode(words)}" + if (shorts) "&shorts=1" else "").build()))
    suspend fun gradeTitles(titles: List<String>) = send<RvTitles, _>("POST", "rivals/titles", buildJsonObject { put("titles", titles.asJson()) }).titles

    suspend fun metrics(days: Int) = get<MetricsAnswer>("metrics?days=$days").metrics ?: throw ApiError(NOT_CLIPFORGE)
    /** For the open panel: without the report when it is still the one with [stamp]. */
    suspend fun metricsLive(days: Int, stamp: String) = get<MetricsAnswer>("metrics?days=$days&live=1" + if (stamp.isEmpty()) "" else "&stamp=${android.net.Uri.encode(stamp)}")
    suspend fun viewx(days: Int, monthlyCost: Double, gainDays: Int = 7) = get<VxReport>("viewx?days=$days&cost=$monthlyCost&gain=$gainDays")
    suspend fun simulateViewx(body: VxSimBody) = send<VxSimAnswer, _>("POST", "viewx/simulate", body)
    suspend fun viewxClipper(name: String, days: Int) = get<VxCompare>("viewx/clipper?name=${java.net.URLEncoder.encode(name, "UTF-8")}&days=$days")
    suspend fun followClipper(name: String, follow: Boolean) = send<VxFollowed, _>("PUT", "viewx/clipper", VxFollowBody(name, follow))
    suspend fun saveViewxGoals(goals: VxGoals) = send<VxGoalsAnswer, _>("PUT", "viewx/goals", goals).goals
    suspend fun syncViewx() = send<VxSyncAnswer, Unit>("POST", "viewx/sync", null).sync
    suspend fun viewxCode(email: String) = send<VxCodeSent, _>("POST", "settings/viewx", VxCodeBody(email))
    suspend fun connectViewx(body: VxConnectBody) = send<VxStatus, _>("PUT", "settings/viewx", body)
    suspend fun viewxInterval(hours: Int) = send<VxStatus, _>("PATCH", "settings/viewx", VxIntervalBody(hours))
    suspend fun disconnectViewx() = send<VxStatus, Unit>("DELETE", "settings/viewx", null)
    suspend fun tiktokPrivacy(accountId: String) = get<CreatorAnswer>("social/accounts/$accountId/creator-info").creator.privacyOptions

    // --- Everything else ------------------------------------------------------
    // The editing pages work on whole answers (data/Loose.kt): a field this app does not know must survive a save.

    suspend fun read(path: String): JsonObject = get(path)
    suspend fun change(method: String, path: String, body: JsonObject? = null): JsonObject = send(method, path, body)
    /** Many minutes may pass before the server answers (a whole video read again, frames drawn). */
    suspend fun slowly(method: String, path: String, body: JsonObject? = null): JsonObject =
        json.decodeFromString(long(request(path).method(method, if (method == "GET") null else (body?.toString() ?: "").toRequestBody(JSON)).build()))
    suspend fun sendFile(path: String, file: Picked, body: RequestBody): JsonObject = json.decodeFromString(long(raw(path, file, body)))
    /** A picture drawn for this request, not one kept on the server. */
    suspend fun picture(path: String, body: JsonObject): ByteArray = suspendCancellableCoroutine { waiting ->
        val call = http.newCall(request(path).post(body.toString().toRequestBody(JSON)).build())
        waiting.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { if (waiting.isActive) waiting.resumeWithException(ApiError(OFFLINE)) }
            override fun onResponse(call: Call, response: Response) {
                val answer = runCatching { response.use { if (it.isSuccessful) it.body!!.bytes() else { read(it); throw ApiError(LOST) } } }
                if (waiting.isActive) waiting.resumeWith(answer.recoverCatching { throw if (it is IOException) ApiError(OFFLINE) else it })
            }
        })
    }
    suspend fun sendText(path: String, text: String, type: String): JsonObject = json.decodeFromString(long(request(path).post(text.toRequestBody(type.toMediaType())).build()))

    private suspend inline fun <reified T> get(path: String): T = json.decodeFromString(call(request(path).build()))

    private suspend inline fun <reified T, reified B> send(method: String, path: String, body: B?): T {
        val payload = if (body == null) "" else json.encodeToString(body)
        return json.decodeFromString(call(request(path).method(method, payload.toRequestBody("application/json".toMediaType())).build()))
    }

    private fun request(path: String) = Request.Builder().url("${base}api/$path").header("Accept", "application/json")

    private suspend fun call(request: Request): String = withContext(Dispatchers.IO) {
        try {
            http.newCall(request).execute().use { read(it) }
        } catch (e: IOException) {
            throw ApiError(OFFLINE)
        }
    }

    private fun read(response: Response): String {
        val body = response.body?.string().orEmpty()
        return when {
            response.isRedirect && response.header("Location").orEmpty().contains("app-auth") -> throw SignInNeeded()
            response.code == 401 -> throw SignInNeeded()
            response.isSuccessful && body.startsWith("{") -> body
            response.isSuccessful || response.isRedirect -> throw ApiError(NOT_CLIPFORGE)
            else -> throw ApiError(serverMessage(body) ?: "O ClipForge respondeu com erro (${response.code}). Ele pode estar reiniciando.", refused = response.code in 400..499)
        }
    }

    /** A call that may take many minutes, and stops when its coroutine does. */
    private suspend fun long(request: Request): String = suspendCancellableCoroutine { waiting ->
        val call = slow.newCall(request)
        waiting.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { if (waiting.isActive) waiting.resumeWithException(ApiError(e.takeIf { it.message?.startsWith("O arquivo") == true }?.message ?: LOST)) }
            override fun onResponse(call: Call, response: Response) {
                val answer = runCatching { response.use { read(it) } }
                if (waiting.isActive) waiting.resumeWith(answer.recoverCatching { throw if (it is IOException) ApiError(LOST) else it })
            }
        })
    }

    /** Fetch a file from this server into [open]'s stream. */
    suspend fun download(url: String, open: () -> OutputStream, onProgress: (Float) -> Unit) = withContext(Dispatchers.IO) {
        try {
            slow.newCall(Request.Builder().url(absolute(url)).build()).execute().use { response ->
                if (response.isRedirect || response.code == 401) throw SignInNeeded()
                val body = response.body
                if (!response.isSuccessful || body == null) throw ApiError("O servidor não entregou o arquivo (${response.code}).", refused = true)
                val size = body.contentLength()
                open().use { out ->
                    val buffer = ByteArray(256 * 1024)
                    var got = 0L
                    var shown = -1
                    val input = body.byteStream()
                    while (true) {
                        ensureActive()
                        val n = input.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        got += n
                        val percent = if (size > 0) (got * 100 / size).toInt() else 0
                        if (percent != shown) { shown = percent; onProgress(percent / 100f) }
                    }
                }
            }
        } catch (e: IOException) {
            throw ApiError(LOST)
        }
    }

    private companion object {
        val JSON = "application/json".toMediaType()
        const val LOST = "A conexão com o ClipForge caiu no meio. Veja em Projetos se ele continuou sozinho, ou tente de novo."
        val slow: OkHttpClient by lazy { http.newBuilder().readTimeout(30, TimeUnit.MINUTES).writeTimeout(5, TimeUnit.MINUTES).build() }

        const val OFFLINE = "Não foi possível falar com o ClipForge. Confira se o celular está na rede de casa, ou no Tailscale se você usa."
        const val NOT_CLIPFORGE = "Algo respondeu neste endereço, mas não é o ClipForge."

        fun serverMessage(body: String) = runCatching {
            json.parseToJsonElement(body).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
        }.getOrNull()
    }
}
