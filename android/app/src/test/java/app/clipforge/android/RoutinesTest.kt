package app.clipforge.android

import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Bundle
import android.view.View
import androidx.test.core.app.ApplicationProvider
import app.clipforge.android.data.*
import app.clipforge.android.live.*
import com.samsung.android.sdk.routines.v3.internal.RoutineSdkContentProvider
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.xmlpull.v1.XmlPullParser
import java.io.File
import java.time.Instant

/** ClipForge as Samsung's Modes and Routines sees it. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w412dp-h900dp-xhdpi")
class RoutinesTest {
    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val p = Sample.pulse
    private lateinit var door: RoutineSdkContentProvider

    @Before fun open() {
        door = Robolectric.setupContentProvider(RoutineSdkContentProvider::class.java)
        Store.clear(context)
        context.getSharedPreferences("server", 0).edit().putString("address", "http://127.0.0.1:1/").commit()
        keep(p)
    }
    private fun keep(p: Pulse) = runBlocking { Store.write(context, "http://127.0.0.1:1/", "pulse", Pulse.serializer(), p) }
    private fun ask(type: String, tag: String, method: String, values: String? = null, id: Long = 7) =
        door.call(method, null, Bundle().apply { putString("type", type); putString("tag", tag); putLong("instanceId", id); values?.let { putString("parameterValues", it) } })
    private fun number(b: Bundle?) = b!!.getInt("resultInt", 99)

    /** The lists name real screens, words and pictures, and nothing the door does not know. */
    @Test fun lists() {
        fun read(id: Int, name: String): Map<String, String> {
            val x = context.resources.getXml(id)
            val found = linkedMapOf<String, String>()
            var tag = ""
            while (x.next() != XmlPullParser.END_DOCUMENT) if (x.eventType == XmlPullParser.START_TAG) when (x.name) {
                name -> {
                    tag = x.getAttributeValue(null, "tag")
                    for (a in listOf("label", "description", "icon")) assertTrue("$tag $a", x.getAttributeResourceValue(null, a, 0) != 0)
                }
                "configuration" -> found[tag] = x.getAttributeValue(null, "targetUi")
            }
            return found
        }
        val conditions = read(R.xml.routine_conditions, "condition")
        assertEquals(Cause.entries.map { it.tag }, conditions.keys.toList())
        val actions = read(R.xml.routine_actions, "action")
        assertEquals(listOf(RoutineDoor.LIVE, RoutineDoor.NOTES, RoutineDoor.EDGE), actions.keys.toList())
        for (screen in (conditions + actions).values.filter { !it.contains("template") }) {
            val a = context.packageManager.getActivityInfo(android.content.ComponentName(context, screen), 0)
            assertTrue(a.exported)
        }
        assertEquals("@template/TOGGLE", actions[RoutineDoor.LIVE])
        val info = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PROVIDERS or PackageManager.GET_META_DATA)
        val provider = info.providers!!.single { it.name == RoutineSdkContentProvider::class.java.name }
        assertEquals("${context.packageName}.provider.routines.v3", provider.authority)
        // Anyone else must stay out.
        assertEquals("com.samsung.android.permission.sdk.routines.v3.ACCESS_ROUTINES", provider.readPermission)
    }

    @Test fun values() {
        val text = Written.of(Wish(Cause.DayViews, 1000, "tiktok"))
        val amount = JSONObject(JSONObject(text).getString("amount"))
        assertEquals("NUMBER", amount.getString("TYPE")); assertEquals("1000.0", amount.getString("VALUE"))
        assertEquals(Wish(Cause.DayViews, 1000, "tiktok"), Written.wish(Cause.DayViews, text))
        assertEquals(Wish(Cause.Posted, 0, null), Written.wish(Cause.Posted, Written.of(Wish(Cause.Posted))))
        assertEquals(1_000, Written.wish(Cause.DayViews, null).amount)
        assertEquals("1.000 views · TikTok", ask("condition", "day_views", "getLabelParam", text)!!.getString("labelParams"))
    }

    /** What was already so when the routine was made is not news; what comes next is, once, for a while. */
    @Test fun happens() {
        val wish = Wish(Cause.Posted)
        val now = Instant.now()
        val w = Routines.look(Routines.Watch(wish), p, now)
        assertFalse(w.told)
        val more = p.copy(posts = p.posts.map { if (it.id == "9") it.copy(status = "published", publishedAt = now.minusSeconds(30).toString(), url = "https://x") else it })
        val hit = Routines.look(w, more, now)
        assertTrue(hit.told)
        assertTrue(Routines.look(hit, more, now.plusSeconds(60)).told)
        assertFalse(Routines.look(hit, more, now.plusSeconds(121)).told)
        // Nothing read yet when it was made: the first numbers are only learnt.
        assertFalse(Routines.look(Routines.look(Routines.Watch(wish), Pulse(), now), p, now).told)
        assertEquals(now.plus(Routines.HOLD).toEpochMilli(), Routines.nextLook(listOf(hit), Pulse(), now)!!.toEpochMilli())
    }

    @Test fun numbers() {
        val best = p.days.takeLast(3).maxOf { it.views }.toInt()
        assertTrue(Routines.facts(Wish(Cause.DayViews, best), p).isNotEmpty())
        assertTrue(Routines.facts(Wish(Cause.DayViews, best + 1), p).isEmpty())
        assertEquals(1, Routines.facts(Wish(Cause.Place, 12), p).size)
        assertEquals(0, Routines.facts(Wish(Cause.Place, 11), p).size)
        val next = p.next()!!.at
        val before = Wish(Cause.Before, 10)
        assertEquals(1, Routines.facts(before, p, next.minusSeconds(599)).size)
        assertEquals(0, Routines.facts(before, p, next.minusSeconds(601)).size)
        assertEquals(0, Routines.facts(before, p, next).size)
        assertEquals(next.minusSeconds(600), Routines.nextLook(listOf(Routines.Watch(before)), p, next.minusSeconds(3600)))
        assertEquals(next, Routines.nextLook(listOf(Routines.Watch(before)), p, next.minusSeconds(300)))
    }

    /** A whole life of a condition, asked the way Samsung's app does. */
    @Test fun condition() = runBlocking {
        val four = Written.of(Wish(Cause.Review, 4))
        assertEquals(1, number(ask("condition", "review", "isSupport")))
        assertEquals(1, number(ask("condition", "review", "isValid", four)))
        assertEquals(1, number(ask("condition", "review", "isSatisfied", four)))
        assertEquals(0, number(ask("condition", "review", "isSatisfied", Written.of(Wish(Cause.Review, 5)))))
        ask("condition", "review", "onEnabled", four)
        assertEquals(Wish(Cause.Review, 4), Routines.watches(context)[7L]!!.wish)
        val told = mutableListOf<String>()
        val address = android.net.Uri.parse("content://${context.packageName}.provider.routines.v3/review")
        context.contentResolver.registerContentObserver(address, false, object : android.database.ContentObserver(null) { override fun onChange(self: Boolean, uri: android.net.Uri?) { told += "$uri" } })
        Routines.look(context, p); assertEquals(0, told.size)
        val less = p.copy(waiting = p.waiting.take(1))
        keep(less); Routines.look(context, less)
        assertEquals(listOf("$address"), told)
        assertEquals(0, number(ask("condition", "review", "isSatisfied", four)))
        ask("condition", "review", "onDisabled", four)
        assertFalse(Routines.any(context))
        keep(Pulse())
        assertEquals("nothing known yet", -1, number(ask("condition", "review", "isSatisfied", four)))
        assertNull(ask("condition", "unknown", "isSupport")); assertNull(ask("other", "review", "isSupport"))
        assertTrue(Routines.heard(context) != null)
    }

    @Test fun action() {
        org.robolectric.Shadows.shadowOf(context as android.app.Application).grantPermissions(android.Manifest.permission.POST_NOTIFICATIONS)
        LiveNote.setPrefs(context, LivePrefs(on = true))
        val before = ask("action", "live", "getCurrentParam")!!.getString("parameterValues")
        val off = Written.write("on" to false)
        assertEquals("Desligar", ask("action", "live", "getLabelParam", off)!!.getString("labelParams"))
        val done = ask("action", "live", "performAction", off)!!
        assertEquals(1, number(done)); assertEquals(7, done.getLong("instanceId"))
        assertFalse(LiveNote.prefs(context).on)
        // The routine is over: back to how it was.
        assertEquals(1, number(ask("action", "live", "recoverAction", before)))
        assertTrue(LiveNote.prefs(context).on)
        // The light needs leave, and says how to give it.
        val gold = Written.write("colour" to "Dourado")
        org.robolectric.shadows.ShadowSettings.setCanDrawOverlays(false)
        assertEquals(-2, number(ask("action", "edge", "isValid", gold)))
        assertTrue(ask("action", "edge", "getErrorDialogContents", gold)!!.getBundle("errorDialogContents")!!.getString("errorDialogMessage")!!.isNotBlank())
        org.robolectric.shadows.ShadowSettings.setCanDrawOverlays(true)
        assertEquals(1, number(ask("action", "edge", "isValid", gold)))
        assertEquals("Dourado", ask("action", "edge", "getLabelParam", gold)!!.getString("labelParams"))
    }

    /** android/app/build/screens/glow.png and live-badges.png. */
    @Test fun draws() {
        val dir = File("build/screens").apply { mkdirs() }
        val v = GlowView(context, 285f).apply { at = 0.4f; measure(View.MeasureSpec.makeMeasureSpec(824, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(1800, View.MeasureSpec.EXACTLY)); layout(0, 0, 824, 1800) }
        val b = Bitmap.createBitmap(824, 1800, Bitmap.Config.ARGB_8888)
        Canvas(b).apply { drawColor(0xFF101014.toInt()); v.draw(this) }
        File(dir, "glow.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 100, it) }
        assertEquals("clear in the middle", 0xFF101014.toInt(), b.getPixel(412, 900))
        assertTrue((0 until 1800 step 20).any { b.getPixel(3, it) != 0xFF101014.toInt() })
        val sheet = Bitmap.createBitmap(256 * LiveKind.entries.size, 512, Bitmap.Config.ARGB_8888)
        LiveKind.entries.forEachIndexed { i, k ->
            val card = LiveNote.card(k, p)!!
            Canvas(sheet).drawBitmap(LiveNote.badge(card, null, 1f, 0.4f), 256f * i, 0f, null)
            Canvas(sheet).drawBitmap(LiveNote.badge(card, null, 0.4f, 1.1f), 256f * i, 256f, null)
        }
        File(dir, "live-badges.png").outputStream().use { sheet.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
