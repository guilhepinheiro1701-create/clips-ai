/** The phone on its side: a rail in place of the dock, and pages laid out as a board of panels instead of one long column. */
package app.clipforge.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Lying down, with room for things side by side. */
@Composable
fun isWide() = LocalConfiguration.current.let { it.screenWidthDp >= 560 && it.screenWidthDp > it.screenHeightDp }

/** How much of the left edge the rail takes on this screen. */
val LocalRail = compositionLocalOf { 0.dp }
val RailWidth = 76.dp

private object Full : ParentDataModifier {
    override fun Density.modifyParentData(parentData: Any?) = this@Full
}

/** Across every column of a [Board]. */
fun Modifier.full(): Modifier = this.then(Full)

/**
 * One column upright. On its side, as many as fit, each panel going to the shortest one, so a page fills the
 * screen instead of scrolling past it.
 */
@Composable
fun Board(modifier: Modifier = Modifier, gap: Dp = 12.dp, column: Dp = 290.dp, content: @Composable () -> Unit) {
    val wide = isWide()
    val come = arrival()
    Layout(content, modifier.fillMaxWidth()) { parts, constraints ->
        val space = gap.roundToPx()
        val columns = if (wide) ((constraints.maxWidth + space) / (column.roundToPx() + space)).coerceIn(1, 3) else 1
        val width = (constraints.maxWidth - space * (columns - 1)) / columns
        val bottoms = IntArray(columns)
        val placed = parts.map { part ->
            val across = columns == 1 || part.parentData === Full
            val w = if (across) constraints.maxWidth else width
            val it = part.measure(constraints.copy(minWidth = w, maxWidth = w, minHeight = 0))
            val at = if (across) 0 else bottoms.indices.minBy { i -> bottoms[i] }
            val y = if (across) bottoms.max() else bottoms[at]
            val next = if (it.height == 0) y else y + it.height + space
            if (across) bottoms.fill(next) else bottoms[at] = next
            Triple(it, at * (width + space), y)
        }
        layout(constraints.maxWidth, (bottoms.max() - space).coerceAtLeast(0)) {
            placed.forEachIndexed { i, (it, x, y) ->
                it.placeWithLayer(x, y) { val t = turnOf(come.value, i); alpha = t; translationY = (1f - t) * 26.dp.toPx(); scaleX = 0.97f + 0.03f * t; scaleY = scaleX }
            }
        }
    }
}

/** Things that stay together on a [Board]: a heading and what it names. */
@Composable
fun Group(modifier: Modifier = Modifier, gap: Dp = 12.dp, content: @Composable ColumnScope.() -> Unit) =
    Column(modifier.fillMaxWidth(), Arrangement.spacedBy(gap), content = content)
