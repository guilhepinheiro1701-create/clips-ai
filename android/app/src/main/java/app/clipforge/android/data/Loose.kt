/**
 * Answers kept as they came. The editor, the caption styles and the presets hold far more fields than a screen
 * shows, and saving must give back every one of them: these read and change a JSON object without naming the rest.
 */
package app.clipforge.android.data

import kotlinx.serialization.json.*

fun JsonObject?.obj(key: String): JsonObject? = this?.get(key) as? JsonObject
fun JsonObject?.list(key: String): List<JsonObject> = (this?.get(key) as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
fun JsonObject?.words(key: String): List<String> = (this?.get(key) as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
fun JsonObject?.str(key: String): String? = (this?.get(key) as? JsonPrimitive)?.contentOrNull
fun JsonObject?.num(key: String): Double? = (this?.get(key) as? JsonPrimitive)?.doubleOrNull
fun JsonObject?.flag(key: String): Boolean? = (this?.get(key) as? JsonPrimitive)?.booleanOrNull

/** The same object with some fields changed. A null takes the field out. */
fun JsonObject?.with(vararg change: Pair<String, Any?>): JsonObject = JsonObject(
    this.orEmpty().toMutableMap().apply { change.forEach { (key, value) -> if (value == null) remove(key) else put(key, value.asJson()) } },
)

fun Any?.asJson(): JsonElement = when (this) {
    null -> JsonNull
    is JsonElement -> this
    is Boolean -> JsonPrimitive(this)
    // 0.30000000000000004 helps nobody, and whole numbers must stay whole for the server's checks.
    is Float -> toDouble().asJson()
    is Double -> (Math.round(this * 1000) / 1000.0).let { if (it == Math.rint(it)) JsonPrimitive(it.toLong()) else JsonPrimitive(it) }
    is Number -> JsonPrimitive(this)
    is Iterable<*> -> JsonArray(map { it.asJson() })
    is Map<*, *> -> JsonObject(entries.associate { it.key.toString() to it.value.asJson() })
    else -> JsonPrimitive(toString())
}

fun jsonOf(vararg fields: Pair<String, Any?>): JsonObject = JsonObject(fields.associate { it.first to it.second.asJson() })
