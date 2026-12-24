/** The app's state: which server, whether Umbrel lets us in, and the lists every tab shares. */
package app.clipforge.android

import android.app.Application
import android.webkit.CookieManager
import android.webkit.WebStorage
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.clipforge.android.data.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

sealed interface Session {
    data object NoServer : Session
    data class SignIn(val api: Api) : Session
    data class Ready(val api: Api) : Session
}

/** Null lists have never loaded; [problem] is why the last refresh failed, while old data stays on screen. */
@kotlinx.serialization.Serializable
data class Overview(
    val dashboard: Dashboard? = null,
    val review: List<ReviewItem>? = null,
    val posts: List<Post>? = null,
    val projects: List<Project>? = null,
    val recent: List<Clip>? = null,
    val accounts: List<Account> = emptyList(),
    val problem: String? = null,
    /** Notices not seen yet. */
    val unread: Int = 0,
)

class AppModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("server", 0)

    private val _session = MutableStateFlow(
        prefs.getString("address", null)?.toHttpUrlOrNull()?.let { Session.Ready(Api(it)) } ?: Session.NoServer,
    )
    val session: StateFlow<Session> = _session.asStateFlow()

    private val _overview = MutableStateFlow(Overview())
    val overview: StateFlow<Overview> = _overview.asStateFlow()

    /** One line that shows for a moment at the top of the screen. */
    val notice = MutableStateFlow<Notice?>(null)

    /** Which part of the review queue is open. Home's tiles choose it too. */
    var reviewFilter by mutableStateOf("pending")

    /** TikTok's "who can see it", chosen once in a quick review and used for the rest of it. */
    var quickPrivacy by mutableStateOf<String?>(null)

    /** How fast clips play while reviewing. */
    var reviewSpeed by mutableStateOf(1f)

    /** A screen to open, from a tapped notification, and a video another app shared. */
    var goTo by mutableStateOf<String?>(null)
    var incoming by mutableStateOf<app.clipforge.android.data.Source?>(null)

    val lastAddress: String? get() = prefs.getString("address", null)

    init {
        viewModelScope.launch {
            (_session.value as? Session.Ready)?.let { if (Crashes.send(app, it.api)) tell("O app fechou sozinho da última vez. O motivo foi guardado no seu servidor para ser corrigido.") }
        }
        // The last lists seen, drawn at once while the first refresh runs.
        (_session.value as? Session.Ready)?.let { ready ->
            viewModelScope.launch {
                Store.read(app, ready.api.base.toString(), "overview", Overview.serializer())?.let { cached ->
                    _overview.update { now -> if (now.dashboard == null && now.review == null) cached.copy(problem = null) else now }
                }
            }
        }
    }

    /** Null when the server is there; otherwise what to tell the owner. */
    suspend fun connect(url: HttpUrl): String? {
        val api = Api(url)
        return try {
            api.check()
            enter(api)
            null
        } catch (_: SignInNeeded) {
            _session.value = Session.SignIn(api)
            null
        } catch (e: ApiError) {
            e.message
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Crashes.caught(e)
            "Este endereço respondeu algo que não é o ClipForge."
        }
    }

    /** Called as Umbrel's login page moves on; true once its cookie opens ClipForge. */
    suspend fun signedIn(api: Api): Boolean = try {
        api.check()
        CookieManager.getInstance().flush()
        enter(api)
        true
    } catch (_: SignInNeeded) {
        false
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        tell(e.message ?: "O ClipForge não respondeu.", bad = true)
        false
    }

    private fun enter(api: Api) {
        val moved = lastAddress != null && lastAddress != api.base.toString()
        prefs.edit(commit = true) { putString("address", api.base.toString()) }
        // The lists on screen are the other server's.
        if (moved) _overview.value = Overview()
        if (moved) Notifier.forget(getApplication()) else Notifier.apply(getApplication())
        _session.value = Session.Ready(api)
    }

    fun changeServer() { _session.value = Session.NoServer }

    /** Forget the server and everything its pages stored here. */
    fun signOut() {
        prefs.edit(commit = true) { clear() }
        Notifier.forget(getApplication())
        Store.clear(getApplication())
        CookieManager.getInstance().removeAllCookies(null)
        WebStorage.getInstance().deleteAllData()
        _overview.value = Overview()
        _session.value = Session.NoServer
    }

    suspend fun refresh() {
        val api = (_session.value as? Session.Ready)?.api ?: return
        attempt(onError = { message -> _overview.update { it.copy(problem = message) } }) {
            coroutineScope {
                val dashboard = async { api.dashboard() }
                val review = async { api.review() }
                val posts = async { api.posts() }
                val projects = async { api.projects().items }
                val recent = async { api.recentClips() }
                val social = async { api.social().accounts }
                val unread = async { try { api.alerts().unread } catch (_: ApiError) { 0 } }
                val fresh = Overview(dashboard.await(), review.await(), posts.await(), projects.await(), recent.await(), social.await(), unread = unread.await())
                _overview.value = fresh
                Store.write(getApplication(), api.base.toString(), "overview", Overview.serializer(), fresh)
            }
        }
    }

    /** Put a changed item straight into the list, without waiting for the next refresh. */
    fun replace(item: ReviewItem) = _overview.update { o ->
        o.copy(review = o.review?.let { list -> if (list.none { it.id == item.id }) list + item else list.map { if (it.id == item.id) item else it } })
    }

    /** Run a server call. A lost login goes to Umbrel's page; any other failure goes to [onError]. */
    suspend fun <T> attempt(onError: (String) -> Unit = { tell(it, bad = true) }, block: suspend () -> T): T? = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: SignInNeeded) {
        (_session.value as? Session.Ready)?.let { _session.value = Session.SignIn(it.api) }
        null
    } catch (e: ApiError) {
        onError(e.message!!)
        null
    } catch (e: kotlinx.serialization.SerializationException) {
        Crashes.caught(e)
        onError("Esta versão do ClipForge responde de um jeito que o app não conhece. Um dos dois precisa de atualização.")
        null
    } catch (e: Exception) {
        // One thing that went wrong is a message, never the end of the app.
        Crashes.caught(e)
        onError("Isso não deu certo por um erro do app. O motivo foi guardado para ser corrigido.")
        null
    }

    /** An action the owner asked for: it finishes even if they leave the screen. */
    fun act(done: String? = null, block: suspend () -> Unit) {
        viewModelScope.launch {
            if (attempt { block(); true } == true) {
                done?.let { tell(it) }
                refresh()
            }
        }
    }

    fun tell(text: String, bad: Boolean = false, action: String? = null, onAction: (() -> Unit)? = null) {
        notice.value = Notice(text, bad, action, onAction)
    }
}

/** Not a data class: the same words twice are two notices. [action] is a button on it, such as Undo. */
class Notice(val text: String, val bad: Boolean, val action: String? = null, val onAction: (() -> Unit)? = null)
