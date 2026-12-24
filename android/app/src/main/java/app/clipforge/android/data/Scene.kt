/** What the editor draws and plays while a draft runs, as the server works it out (src/services/clip-draft.ts), and the curves both sides sample. */
package app.clipforge.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlin.math.sin

@Serializable data class Size2(val w: Double = 0.0, val h: Double = 0.0)
@Serializable data class Canvas2(val width: Double = 1080.0, val height: Double = 1920.0)
@Serializable data class Box4(val x: Double = 0.0, val y: Double = 0.0, val w: Double = 0.0, val h: Double = 0.0)
@Serializable data class Cut(val start: Double, val end: Double)
@Serializable data class Muted(val a: Double, val b: Double)
@Serializable data class Key(val t: Double, val v: Double)
@Serializable data class CropKey(val t: Double, val x: Double, val y: Double, val w: Double, val h: Double)
@Serializable data class ZoomKey(val t: Double, val z: Double)
@Serializable data class LookOf(val matrix: List<Float> = emptyList(), val vignette: Double = 0.0)
@Serializable data class StillPanel(val rect: Box4, val crop: Box4, val blur: Boolean = false)
@Serializable data class Framing(
    val source: Size2, val main: Box4, val crop: List<CropKey> = emptyList(), val zoom: List<ZoomKey> = emptyList(), val zoomAnchor: Double = 0.4,
    val still: StillPanel? = null, val seam: Double? = null,
)
@Serializable data class FootagePiece(
    val id: String, val a: Double, val b: Double, val rect: Box4, val url: String? = null, val still: Boolean = false, val from: Double = 0.0, val speed: Double = 1.0,
    val volume: Double = 0.0, val zoom: Double = 1.0, val zoomTo: Double? = null, val focusX: Double = 0.5, val focusY: Double = 0.5, val fade: Double = 0.0,
)
@Serializable data class Movement(
    val x: List<List<Key>> = emptyList(), val y: List<List<Key>> = emptyList(), val scale: List<List<Key>> = emptyList(), val fadeIn: Double = 0.0, val fadeOut: Double = 0.0,
)
@Serializable data class SceneLayer(
    val id: String, val a: Double, val b: Double, val over: Boolean = true, val opacity: Double = 1.0, val motion: Movement = Movement(), val w: Double, val h: Double,
    val rotate: Double = 0.0, val artKey: String? = null, val art: String? = null, val url: String? = null, val still: Boolean = false, val look: LookOf? = null,
    val zoom: Double = 1.0, val zoomTo: Double? = null, val focusX: Double = 0.5, val focusY: Double = 0.5, val radius: Double = 0.0, val borderColor: String? = null,
    val borderWidth: Double = 0.0, val from: Double = 0.0, val speed: Double = 1.0, val volume: Double = 0.0,
)
@Serializable data class SceneEffect(val a: Double, val b: Double, val type: String, val strength: Double = 0.6, val color: String = "#FFFFFF", val blur: Double = 0.0)
@Serializable data class OldText(
    val start: Double, val end: Double, val x: Double = 0.5, val y: Double = 0.5, val fontSize: Double = 64.0, val color: String = "#FFFFFF", val backgroundColor: String? = null,
    val fontWeight: Double = 700.0, val lines: List<String> = emptyList(),
)
@Serializable data class ProgressLine(val color: String, val height: Double = 10.0, val position: String = "bottom")
@Serializable data class VoiceMix(val volume: Double = 1.0, val mutes: List<Muted> = emptyList())
@Serializable data class SceneSound(
    val a: Double, val b: Double, val url: String? = null, val from: Double = 0.0, val volume: Double = 1.0, val fadeIn: Double = 0.0, val fadeOut: Double = 0.0,
    val duck: Boolean = false, val loop: Boolean = false,
)
@Serializable data class SceneMusic(val url: String, val offsetSec: Double = 0.0, val gain: List<Double> = emptyList())

/** Times `a` and `b` are seconds of what is left once pauses are cut, before the speed; crops, zooms and captions are clip seconds. */
@Serializable data class Scene(
    val canvas: Canvas2 = Canvas2(), val duration: Double = 0.0, val outDuration: Double = 0.0, val speed: Double = 1.0, val removed: List<Cut> = emptyList(),
    val framing: Framing, val look: LookOf? = null, val footageLook: LookOf? = null, val footage: List<FootagePiece> = emptyList(), val layers: List<SceneLayer> = emptyList(),
    val effects: List<SceneEffect> = emptyList(), val shakeZoom: Double = 1.0, val captions: Boolean = false, val captionStyle: JsonObject = JsonObject(emptyMap()),
    val overlays: List<OldText> = emptyList(), val progress: ProgressLine? = null, val voice: VoiceMix = VoiceMix(), val sounds: List<SceneSound> = emptyList(),
    val music: SceneMusic? = null, val duck: List<Double> = emptyList(),
) {
    /** Where clip second [t] lands once the cuts are out. */
    fun output(t: Double) = t - removed.sumOf { (minOf(t, it.end) - it.start).coerceAtLeast(0.0) }
    /** The end of the cut [t] falls in. */
    fun cutEnd(t: Double) = removed.find { t >= it.start - 0.001 && t < it.end - 0.02 }?.end

    fun cropAt(t: Double): Box4 {
        val keys = framing.crop
        if (keys.isEmpty()) return Box4(0.0, 0.0, framing.source.w, framing.source.h)
        val (a, b, p) = between(keys, t) { it.t }
        fun mix(pick: (CropKey) -> Double) = pick(a) + (pick(b) - pick(a)) * p
        return Box4(mix { it.x }, mix { it.y }, mix { it.w }, mix { it.h })
    }
    fun zoomAt(t: Double): Double {
        if (framing.zoom.isEmpty()) return 1.0
        val (a, b, p) = between(framing.zoom, t) { it.t }
        return a.z + (b.z - a.z) * p
    }
}

private fun smooth(p: Double) = p * p * (3 - 2 * p)

private fun <K> between(keys: List<K>, t: Double, at: (K) -> Double): Triple<K, K, Double> {
    val next = keys.indexOfFirst { at(it) > t }
    if (next == 0) return Triple(keys[0], keys[0], 0.0)
    if (next < 0) return Triple(keys.last(), keys.last(), 0.0)
    val a = keys[next - 1]
    val b = keys[next]
    return Triple(a, b, smooth(((t - at(a)) / maxOf(1e-6, at(b) - at(a))).coerceIn(0.0, 1.0)))
}

/** A track's value: held before the first key and after the last, eased between. */
fun List<Key>.sample(t: Double): Double {
    if (isEmpty()) return 0.0
    val (a, b, p) = between(this, t) { it.t }
    return a.v + (b.v - a.v) * p
}

class Pose(val x: Double, val y: Double, val scale: Double, val opacity: Double)

/** Where a layer is [t] seconds after it appeared, when it stays for [length]. */
fun Movement.pose(t: Double, length: Double) = Pose(
    x.sumOf { it.sample(t) }, y.sumOf { it.sample(t) }, scale.fold(1.0) { all, k -> all * k.sample(t) },
    minOf(if (fadeIn > 0) (t / fadeIn).coerceIn(0.0, 1.0) else 1.0, if (fadeOut > 0) ((length - t) / fadeOut).coerceIn(0.0, 1.0) else 1.0),
)

/** A slow zoom from one value to another over a piece's stay. */
fun slowZoom(from: Double, to: Double?, a: Double, b: Double, t: Double) = if (to == null) from else from + (to - from) * ((t - a) / maxOf(0.05, b - a)).coerceIn(0.0, 1.0)

/** A shaken frame's offset, canvas pixels (src/lib/design/effects.ts). */
fun shake(t: Double, strength: Double): Pair<Double, Double> {
    val far = 6 + strength * 24
    return -far * sin(t * 61) to -far * sin(t * 47 + 1)
}
