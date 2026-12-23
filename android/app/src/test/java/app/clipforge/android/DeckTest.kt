package app.clipforge.android

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.clipforge.android.ui.*
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Dragging through the review cards. Draws nothing, but needs Robolectric's Android: with -Pscreens. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
class DeckTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()
    private val deck = Deck()

    @Before fun show() = compose.setContent {
        ClipForgeTheme {
            CompositionLocalProvider(LocalLight provides remember { mutableStateOf(Accent.Home) }) {
                Box(Modifier.testTag("deck")) { DeckView(deck, listOf("a", "b", "c")) { i, front -> if (front) Text("card $i") } }
            }
        }
    }

    private fun swipe(by: Float, ms: Long = 150) = compose.onNodeWithTag("deck").performTouchInput {
        swipe(center, center.copy(x = center.x + width * by), ms)
    }
    private fun on(card: Int) { compose.waitForIdle(); assertEquals(card, deck.index); compose.onNodeWithText("card $card").assertExists() }

    @Test fun `left is the next card, right brings the last one back`() {
        swipe(-0.45f); on(1)
        swipe(-0.45f); on(2)
        swipe(0.45f); on(1)
    }

    @Test fun `a small slow drag changes nothing`() { swipe(-0.12f, 1500); on(0) }

    @Test fun `the ends hold`() {
        swipe(0.45f); on(0)
        swipe(-0.45f); swipe(-0.45f); swipe(-0.45f); on(2)
    }

    @Test fun `quick swipes on top of each other all count`() {
        compose.mainClock.autoAdvance = false
        swipe(-0.4f, 60); compose.mainClock.advanceTimeBy(50)
        swipe(-0.4f, 60); compose.mainClock.advanceTimeBy(50)
        compose.mainClock.autoAdvance = true
        on(2)
    }
}
