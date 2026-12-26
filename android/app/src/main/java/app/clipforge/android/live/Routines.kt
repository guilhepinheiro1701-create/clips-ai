/**
 * ClipForge inside Samsung's own Modes and Routines: its conditions under "If" and its actions under "Then", next to
 * the phone's. Samsung publishes no guide for this. The names, keys and numbers below are the ones its own apps
 * answer to (the phone's Settings offers "Mobile Hotspot" the same way); the code is ours.
 *
 * How it goes: res/xml/routine_conditions.xml and routine_actions.xml list what there is. Routines asks through
 * [RoutineDoor], a provider only it may call. A condition is a state: true or not. When one may have changed we say
 * so by its address, and Routines asks again. Things that merely happen (a post went out) are true for [HOLD].
 */
package app.clipforge.android.live

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.provider.Settings
import androidx.core.content.edit
import androidx.core.net.toUri
import app.clipforge.android.data.*
import app.clipforge.android.ui.*
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.IsoFields

/** The conditions. [tag] is what the lists in res/xml call them; [amounts] are the quick choices. */
enum class Cause(val tag: String, val label: String, val hint: String, val unit: String = "", val amounts: List<Int> = emptyList(), val networks: Boolean = false, /** It happens, instead of being so. */ val event: Boolean = false) {
    DayViews("day_views", "Views em um dia", "Acontece quando um dia passa desse número, uma vez por dia", "views", listOf(500, 1_000, 5_000, 10_000, 50_000, 100_000), true, true),
    WeekViews("week_views", "Views em 7 dias", "Acontece quando a soma dos últimos 7 dias passa desse número, uma vez por semana", "views", listOf(5_000, 10_000, 50_000, 100_000, 500_000), event = true),
    VideoViews("video_views", "Views em um vídeo", "Acontece para cada vídeo que passa desse número", "views", listOf(1_000, 5_000, 10_000, 50_000, 100_000, 1_000_000), true, true),
    Posted("posted", "Um post saiu", "Acontece quando a rede publica o vídeo", networks = true, event = true),
    Failed("failed", "Um post falhou", "Acontece quando a rede recusa o vídeo", networks = true, event = true),
    Before("before_post", "Antes de um post", "Vale desses minutos antes até a hora do post", "min", listOf(5, 10, 30, 60)),
    Review("review", "Clipes para revisar", "Vale enquanto houver essa quantidade ou mais", "clipes", listOf(1, 3, 5, 10)),
    Place("place", "Posição na Viewx", "Vale enquanto você estiver nessa colocação ou melhor", "º", listOf(1, 3, 5, 10, 15));

    companion object { fun of(tag: String?) = entries.find { it.tag == tag } }
}

/** What was chosen for a condition. */
@Serializable data class Wish(val cause: Cause, val amount: Int = 0, val network: String? = null) {
    val label: String get() {
        val n = whole(amount.toDouble())
        val much = when (cause) {
            Cause.DayViews, Cause.WeekViews, Cause.VideoViews -> "$n views"
            Cause.Before -> "$amount minutos antes"
            Cause.Review -> if (amount == 1) "1 clipe ou mais" else "$amount clipes ou mais"
            Cause.Place -> "${amount}º lugar ou melhor"
            Cause.Posted, Cause.Failed -> null
        }
        val where = if (cause.networks) network?.let(::platformName) ?: "Todas as redes" else null
        return listOfNotNull(much, where).joinToString(" · ")
    }
    val ready get() = cause.amounts.isEmpty() || amount > 0
}

/** Samsung's way of writing what was chosen: {"amount": "{\"TYPE\":\"NUMBER\",\"VALUE\":\"1000.0\"}"}. */
object Written {
    fun read(text: String?, key: String): String? = runCatching { JSONObject(JSONObject(text.orEmpty()).getString(key)).getString("VALUE") }.getOrNull()
    fun write(vararg values: Pair<String, Any>) = JSONObject().apply {
        for ((key, v) in values) put(key, JSONObject().put("TYPE", when (v) { is Boolean -> "BOOLEAN"; is Number -> "NUMBER"; else -> "STRING" }).put("VALUE", if (v is Number) v.toFloat().toString() else v.toString()).toString())
    }.toString()

    fun wish(cause: Cause, text: String?) = Wish(cause, read(text, "amount")?.toFloatOrNull()?.toInt() ?: cause.amounts.getOrElse(1) { 0 }, read(text, "network")?.takeIf { it in PLATFORMS })
    fun of(w: Wish) = write("amount" to w.amount, "network" to (w.network ?: "all"))
}

object Routines {
    /** How long a thing that happened stays true: long enough for a routine to start, and short enough for the next one. */
    val HOLD: Duration = Duration.ofMinutes(2)
    const val APP = "com.samsung.android.app.routines"

    /** One routine waiting for one of our conditions. [seen] is null until the first numbers came. */
    @Serializable data class Watch(val wish: Wish, val seen: List<String>? = null, val until: Long = 0, val told: Boolean = false)
    @Serializable private data class State(val watches: Map<Long, Watch> = emptyMap())

    private val lock = Mutex()
    private fun store(c: Context) = c.applicationContext.getSharedPreferences("routines", 0)
    private fun state(c: Context): State = store(c).getString("state", null)?.let { runCatching { json.decodeFromString<State>(it) }.getOrNull() } ?: State()
    private fun save(c: Context, s: State) = store(c).edit { putString("state", json.encodeToString(State.serializer(), s)) }

    fun watches(c: Context) = state(c).watches
    fun any(c: Context) = watches(c).isNotEmpty()
    /** When Samsung's app last spoke to this one: the proof that this phone takes part. */
    fun heard(c: Context): Instant? = store(c).getLong("heard", 0).takeIf { it > 0 }?.let(Instant::ofEpochMilli)
    internal fun hear(c: Context) { val now = System.currentTimeMillis(); if (now - store(c).getLong("heard", 0) > 5_000) store(c).edit { putLong("heard", now) } }

    /** Everything that makes [w] true now. The same facts always give the same words. */
    fun facts(w: Wish, p: Pulse, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): List<String> {
        if (!w.ready) return emptyList()
        fun there(network: String) = w.network == null || w.network == network
        fun posts(kind: PostKind) = p.posts.filter { it.kind == kind && there(it.platform) && it.instant?.let { at -> at < now && Duration.between(at, now).toHours() < 6 } == true }.map { it.id }
        return when (w.cause) {
            Cause.DayViews -> p.days.takeLast(3).filter { d -> (w.network?.let { d.byPlatform[it] ?: 0.0 } ?: d.views) >= w.amount }.map { it.date }
            Cause.WeekViews -> if (p.sum(7) >= w.amount) listOf(now.atZone(zone).run { "${get(IsoFields.WEEK_BASED_YEAR)}-${get(IsoFields.WEEK_OF_WEEK_BASED_YEAR)}" }) else emptyList()
            Cause.VideoViews -> p.top.filter { there(it.platform) && it.views >= w.amount }.mapNotNull { it.url ?: it.clipId ?: it.title }
            Cause.Posted -> posts(PostKind.Live)
            Cause.Failed -> posts(PostKind.Failed)
            Cause.Before -> p.outings(now).map { it.at }.filter { it > now && Duration.between(now, it) <= Duration.ofMinutes(w.amount.toLong()) }.map { "$it" }
            Cause.Review -> if (p.waiting.size >= w.amount) listOf("review") else emptyList()
            Cause.Place -> p.outlook?.takeIf { (it.position ?: Int.MAX_VALUE) <= w.amount }?.let { listOf(it.slug) }.orEmpty()
        }
    }

    /** [w] after a look at [p]. What was already so when the routine was made is not news. */
    fun look(w: Watch, p: Pulse, now: Instant = Instant.now(), zone: ZoneId = ZoneId.systemDefault()): Watch {
        if (p.empty) return w
        val facts = facts(w.wish, p, now, zone)
        if (!w.wish.cause.event) return w.copy(told = facts.isNotEmpty())
        val fresh = w.seen != null && facts.any { it !in w.seen }
        val until = if (fresh) now.plus(HOLD).toEpochMilli() else w.until
        return w.copy(seen = (w.seen.orEmpty() + facts).distinct().takeLast(80), until = until, told = until > now.toEpochMilli())
    }

    /** Look at every watch, and tell Routines which conditions to ask about again. */
    suspend fun look(c: Context, p: Pulse) {
        val app = c.applicationContext
        val changed = lock.withLock {
            val old = state(app).watches
            if (old.isEmpty()) return@withLock emptySet()
            val new = old.mapValues { (_, w) -> look(w, p) }
            if (new != old) save(app, State(new))
            new.filter { (id, w) -> w.told != old[id]?.told }.values.map { it.wish.cause.tag }.toSet()
        }
        for (tag in changed) app.contentResolver.notifyChange("content://${app.packageName}.provider.routines.v3/$tag".toUri(), null)
        Glow.late(app)
    }

    /** When something changes by the clock alone. */
    fun nextLook(watches: Collection<Watch>, p: Pulse, now: Instant = Instant.now()): Instant? = watches.flatMap { w ->
        if (w.wish.cause == Cause.Before) p.outings(now).flatMap { listOf(it.at.minusSeconds(w.wish.amount * 60L), it.at) } else listOf(Instant.ofEpochMilli(w.until))
    }.filter { it > now }.minOrNull()

    fun schedule(c: Context, p: Pulse) {
        val alarms = c.getSystemService(AlarmManager::class.java)
        val look = LiveReceiver.of(c, LiveReceiver.ROUTINES)
        val at = nextLook(watches(c).values, p)?.toEpochMilli()?.plus(500) ?: return alarms.cancel(look)
        // To the minute when the battery is left unrestricted; otherwise Android may be some minutes late.
        runCatching { if (alarms.canScheduleExactAlarms()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, look) else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, look) }
    }

    /** A routine with one of our conditions was switched on. The same one again (after a restart) keeps what it saw. */
    suspend fun begin(c: Context, id: Long, wish: Wish) {
        val app = c.applicationContext
        val p = Pulse.last(app)
        lock.withLock { val s = state(app); if (s.watches[id]?.wish != wish) save(app, State(s.watches + (id to look(Watch(wish), p)))) }
        Live.apply(app)
    }
    suspend fun end(c: Context, id: Long) { lock.withLock { save(c, State(state(c).watches - id)) }; Live.apply(c) }

    /** Null when it cannot be told yet. */
    suspend fun holds(c: Context, id: Long, wish: Wish): Boolean? {
        val p = Pulse.last(c)
        if (wish.cause.event) return (watches(c)[id]?.until ?: 0) > System.currentTimeMillis()
        return if (p.empty) null else facts(wish, p).isNotEmpty()
    }
}

/** What Samsung's app asks, and the answers. Nobody else may call it: the permission in the manifest is Samsung's own. */
open class RoutineDoor : ContentProvider() {
    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        val c = context ?: return null
        val tag = extras?.getString("tag") ?: return null
        val values = extras.getString("parameterValues")
        val id = extras.getLong("instanceId", 0)
        val me = Binder.clearCallingIdentity()
        return try {
            Routines.hear(c)
            when (extras.getString("type")) {
                "condition" -> Cause.of(tag)?.let { condition(c, method, id, Written.wish(it, values)) }
                "action" -> action(c, method, tag, values)?.apply { if (method == "performAction" || method == "recoverAction") putLong("instanceId", id) }
                else -> null
            }
        } catch (e: Exception) { Crashes.caught(e); null } finally { Binder.restoreCallingIdentity(me) }
    }

    private fun result(n: Int) = Bundle().apply { putInt("resultInt", n) }
    private fun problem(title: String, text: String, button: String, open: Intent) = Bundle().apply {
        putBundle("errorDialogContents", Bundle().apply {
            putString("errorDialogTitle", title); putString("errorDialogMessage", text); putString("errorDialogButtonText", button)
            putParcelable("errorDialogButtonIntent", PendingIntent.getActivity(context, 40, open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        })
    }

    private fun condition(c: Context, method: String, id: Long, wish: Wish): Bundle? = when (method) {
        "isSupport" -> result(YES)
        "isValid" -> result(if (!wish.ready) BAD_VALUES else if (Notifier.api(c) == null) NOT_NOW else YES)
        "isSatisfied" -> result(when (runBlocking { Routines.holds(c, id, wish) }) { true -> 1; false -> 0; null -> -1 })
        "onEnabled" -> { runBlocking { Routines.begin(c, id, wish) }; null }
        "onDisabled" -> { runBlocking { Routines.end(c, id) }; null }
        "getLabelParam" -> Bundle().apply { putString("labelParams", wish.label) }
        "getErrorDialogContents" -> problem("ClipForge sem servidor", "Abra o ClipForge e conecte ao seu servidor para usar esta condição.", "Abrir", c.packageManager.getLaunchIntentForPackage(c.packageName) ?: Intent())
        else -> null
    }

    private fun action(c: Context, method: String, tag: String, values: String?): Bundle? {
        if (tag !in listOf(LIVE, NOTES, EDGE)) return null
        val on = Written.read(values, "on") != "false"
        val blocked = if (tag == EDGE) !Glow.overApps(c) else on && !Notifier.allowed(c)
        return when (method) {
            "isSupport" -> result(YES)
            "isValid" -> result(if (blocked) NOT_NOW else YES)
            "getLabelParam" -> Bundle().apply { putString("labelParams", if (tag == EDGE) colour(values).first else if (on) "Ligar" else "Desligar") }
            // What to come back to when the routine is over.
            "getCurrentParam" -> Bundle().apply { putString("parameterValues", when (tag) { LIVE -> Written.write("on" to LiveNote.prefs(c).on); NOTES -> Written.write("on" to Notifier.prefs(c).on); else -> values ?: Written.write("colour" to "Roxo") }) }
            "getConfigTemplateContents" -> Bundle().apply {
                putBundle("configTemplate", Bundle().apply { putString("title", if (tag == LIVE) "Notificação ao vivo" else "Avisos do ClipForge"); putString("label_on", "Ligar"); putString("label_off", "Desligar"); putBoolean("default_selection", false) })
            }
            "performAction" -> if (blocked) result(NOT_NOW) else { act(c, tag, on, values); result(YES) }
            // The light goes out by itself: there is nothing to undo.
            "recoverAction" -> { if (tag != EDGE && !blocked) act(c, tag, on, values); result(YES) }
            "getErrorDialogContents" ->
                if (tag == EDGE) problem("Falta uma permissão", "Para a luz acender por cima dos outros apps, permita que o ClipForge apareça em cima.", "Permitir", Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:${c.packageName}".toUri()))
                else problem("Falta uma permissão", "Permita as notificações do ClipForge.", "Permitir", Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.packageName))
            else -> null
        }
    }

    private fun act(c: Context, tag: String, on: Boolean, values: String?) {
        when (tag) {
            LIVE -> {
                LiveNote.setPrefs(c, LiveNote.prefs(c).copy(on = on))
                // Before answering: Android may freeze the app as soon as the call is over.
                if (on) runBlocking { withTimeoutOrNull(2_000) { LiveNote.show(c, Pulse.last(c), moving = false) } }
            }
            NOTES -> Notifier.setPrefs(c, Notifier.prefs(c).copy(on = on))
            EDGE -> Glow.show(c, colour(values).second)
        }
    }

    override fun onCreate() = true
    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?) = null
    override fun getType(uri: Uri) = null
    override fun insert(uri: Uri, v: ContentValues?) = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0

    companion object {
        const val LIVE = "live"; const val NOTES = "notes"; const val EDGE = "edge"
        private const val YES = 1; private const val BAD_VALUES = -1; private const val NOT_NOW = -2
        val Colours = listOf("Roxo" to 285f, "Azul" to 225f, "Verde" to 150f, "Dourado" to 60f, "Vermelho" to 15f, "Rosa" to 350f)
        fun colour(values: String?) = Colours.find { it.first == Written.read(values, "colour") } ?: Colours[0]
    }
}
