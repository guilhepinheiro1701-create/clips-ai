/** The server address as a person types it. */
package app.clipforge.android.data

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** ClipForge's port on umbrelOS (umbrel-app.yml). */
const val DEFAULT_PORT = 8794

/** The name every Umbrel answers to on its own network unless its owner changed it. */
const val DEFAULT_HOST = "umbrel.local"

/**
 * "umbrel.local", "10.0.0.5:8794" or a whole URL, as the app's root URL; null when it can't be one.
 * Without a scheme it is http, and without a port it is ClipForge's own.
 */
fun parseAddress(typed: String): HttpUrl? {
    val text = typed.trim().trimEnd('/')
    if (text.isEmpty() || text.any { it.isWhitespace() }) return null
    val hasScheme = text.contains("://")
    val url = (if (hasScheme) text else "http://$text").toHttpUrlOrNull() ?: return null
    val authority = text.substringAfter("://").substringBefore('/')
    val hasPort = Regex(""":\d+$""").containsMatchIn(authority)
    return HttpUrl.Builder()
        .scheme(url.scheme)
        .host(url.host)
        .port(if (hasPort || url.isHttps) url.port else DEFAULT_PORT)
        .build()
}
