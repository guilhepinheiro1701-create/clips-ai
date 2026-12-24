package app.clipforge.android

import androidx.activity.ComponentActivity
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.clipforge.android.ui.rememberWriting
import app.clipforge.android.ui.wordEnd
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The pace at which Lumi's answer appears. Needs Robolectric's Android: with -Pscreens. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WritingTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private var text by mutableStateOf("")
    private var running by mutableStateOf(true)
    private val at = mutableFloatStateOf(-1f)

    private fun show() {
        compose.mainClock.autoAdvance = false
        compose.setContent { at.floatValue = rememberWriting(text, running) }
        compose.mainClock.advanceTimeBy(100)
    }

    private fun change(what: () -> Unit) = compose.runOnUiThread { what(); Snapshot.sendApplyNotifications() }

    private fun after(ms: Long): Float { compose.mainClock.advanceTimeBy(ms); return at.floatValue }

    @Test fun `writes evenly, never back, and the next words start from the end`() {
        show()
        assertEquals(0f, at.floatValue)
        change { text = "uma palavra ".repeat(10) }
        val seen = List(8) { after(250) }
        assertTrue("$seen", seen[0] < 80 && seen.zipWithNext().all { (a, b) -> b >= a })
        assertEquals(120f, after(3_000))
        change { text += "outras duas palavras" }
        assertTrue(after(100) in 120f..135f)
        change { running = false }
        // Past the end, so that the last word is whole.
        assertTrue(after(2_000) > text.length)
    }

    @Test fun `an answer that was already there is not written again`() {
        text = "Pronta."; running = false
        show()
        assertTrue(at.floatValue > text.length)
    }

    @Test fun `no word shows by halves`() {
        assertEquals(4, wordEnd("uma palavra", 1f))
        assertEquals(11, wordEnd("uma palavra", 6f))
    }
}
