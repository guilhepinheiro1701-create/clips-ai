/**
 * The way to ClipForge. umbrelOS puts its own login in front of the app and knows a signed-in browser by a
 * cookie, so this client shares the web view's cookie store: the owner signs in on Umbrel's own page, and the
 * app never sees the password.
 */
package app.clipforge.android.data

import android.webkit.CookieManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Umbrel wants its login again. */
class SignInNeeded : Exception("Entre no Umbrel de novo.")

/** Anything else that went wrong, in words for the owner. */
class ApiError(message: String) : Exception(message)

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
    suspend fun setFavorite(id: String, on: Boolean) = send<ClipAnswer, _>("PATCH", "clips/$id", FavoriteBody(on)).clip

    suspend fun review() = get<ReviewList>("review?status=open").items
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

    suspend fun metrics(days: Int) = get<MetricsAnswer>("metrics?days=$days").metrics
    suspend fun viewx(days: Int, monthlyCost: Double, gainDays: Int = 7) = get<VxReport>("viewx?days=$days&cost=$monthlyCost&gain=$gainDays")
    suspend fun simulateViewx(body: VxSimBody) = send<VxSimAnswer, _>("POST", "viewx/simulate", body).simulation
    suspend fun saveViewxGoals(goals: VxGoals) = send<VxGoalsAnswer, _>("PUT", "viewx/goals", goals).goals
    suspend fun syncViewx() = send<VxSyncAnswer, Unit>("POST", "viewx/sync", null).sync
    suspend fun viewxCode(email: String) = send<VxCodeSent, _>("POST", "settings/viewx", VxCodeBody(email))
    suspend fun connectViewx(body: VxConnectBody) = send<VxStatus, _>("PUT", "settings/viewx", body)
    suspend fun viewxInterval(hours: Int) = send<VxStatus, _>("PATCH", "settings/viewx", VxIntervalBody(hours))
    suspend fun disconnectViewx() = send<VxStatus, Unit>("DELETE", "settings/viewx", null)
    suspend fun tiktokPrivacy(accountId: String) = get<CreatorAnswer>("social/accounts/$accountId/creator-info").creator.privacyOptions

    private suspend inline fun <reified T> get(path: String): T = json.decodeFromString(call(request(path).build()))

    private suspend inline fun <reified T, reified B> send(method: String, path: String, body: B?): T {
        val payload = if (body == null) "" else json.encodeToString(body)
        return json.decodeFromString(call(request(path).method(method, payload.toRequestBody("application/json".toMediaType())).build()))
    }

    private fun request(path: String) = Request.Builder().url("${base}api/$path").header("Accept", "application/json")

    private suspend fun call(request: Request): String = withContext(Dispatchers.IO) {
        try {
            http.newCall(request).execute().use { response ->
                val body = response.body?.string().orEmpty()
                when {
                    response.isRedirect && response.header("Location").orEmpty().contains("app-auth") -> throw SignInNeeded()
                    response.code == 401 -> throw SignInNeeded()
                    response.isSuccessful && body.startsWith("{") -> body
                    response.isSuccessful || response.isRedirect -> throw ApiError(NOT_CLIPFORGE)
                    else -> throw ApiError(serverMessage(body) ?: "O ClipForge respondeu com erro (${response.code}). Ele pode estar reiniciando.")
                }
            }
        } catch (e: IOException) {
            throw ApiError("Não foi possível falar com o ClipForge. Confira se o celular está na rede de casa, ou no Tailscale se você usa.")
        }
    }

    private companion object {
        const val NOT_CLIPFORGE = "Algo respondeu neste endereço, mas não é o ClipForge."

        fun serverMessage(body: String) = runCatching {
            json.parseToJsonElement(body).jsonObject["error"]?.jsonObject?.get("message")?.jsonPrimitive?.contentOrNull
        }.getOrNull()
    }
}
