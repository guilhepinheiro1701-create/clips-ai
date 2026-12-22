/**
 * The last answers kept on disk, so a cold start draws the screens at once and refreshes underneath
 * instead of opening on spinners. One file per server and kind, in the app's private files; signing out
 * deletes them. A file that no longer reads (an older model) is ignored.
 */
package app.clipforge.android.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import java.io.File

object Store {
    private val written = mutableMapOf<String, Int>()

    private fun dir(context: Context) = File(context.filesDir, "last").apply { mkdirs() }
    private fun file(context: Context, server: String, kind: String) =
        File(dir(context), "${Integer.toHexString(server.hashCode())}-$kind.json")

    suspend fun <T> read(context: Context, server: String, kind: String, serializer: KSerializer<T>): T? = withContext(Dispatchers.IO) {
        runCatching { json.decodeFromString(serializer, file(context, server, kind).readText()) }.getOrNull()
    }

    /** Writes only when the answer changed since the last write. */
    suspend fun <T> write(context: Context, server: String, kind: String, serializer: KSerializer<T>, value: T) = withContext(Dispatchers.IO) {
        runCatching {
            val text = json.encodeToString(serializer, value)
            val name = "$server/$kind"
            if (written[name] == text.hashCode()) return@runCatching
            val target = file(context, server, kind)
            val part = File(target.path + ".part")
            part.writeText(text)
            if (part.renameTo(target)) written[name] = text.hashCode()
        }
        Unit
    }

    fun clear(context: Context) {
        written.clear()
        dir(context).deleteRecursively()
    }
}
