/** Clips kept on the phone once watched or fetched ahead, so review never waits twice for the same video. */
package app.clipforge.android.ui

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.CacheWriter
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import app.clipforge.android.data.http
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File

@OptIn(UnstableApi::class)
object Media {
    /** Enough for a long review session of light copies; the oldest go first. */
    private const val CACHE_BYTES = 800L * 1024 * 1024

    @Volatile private var cache: SimpleCache? = null

    private fun cache(context: Context): SimpleCache = cache ?: synchronized(this) {
        cache ?: SimpleCache(
            File(context.applicationContext.cacheDir, "media"), LeastRecentlyUsedCacheEvictor(CACHE_BYTES),
            StandaloneDatabaseProvider(context.applicationContext),
        ).also { cache = it }
    }

    /**
     * Video reads go through the same client as the API (the web view's live
     * cookies; a redirect is Umbrel's login, so an error) and are kept on the
     * phone as they arrive.
     */
    fun source(context: Context): CacheDataSource.Factory = CacheDataSource.Factory()
        .setCache(cache(context))
        .setUpstreamDataSourceFactory(OkHttpDataSource.Factory(http))
        .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private var wanted: List<String> = emptyList()
    @Volatile private var writer: CacheWriter? = null

    /**
     * Fetch these videos, one after the other, in the background, replacing
     * any earlier list. Call it once the video on screen has fully arrived, so
     * the two never share a slow connection.
     */
    fun prefetch(context: Context, urls: List<String>) {
        if (urls == wanted) return
        stop()
        wanted = urls
        if (urls.isEmpty()) return
        val app = context.applicationContext
        job = scope.launch {
            for (url in urls) {
                if (!isActive) break
                val w = CacheWriter(source(app).createDataSource(), DataSpec(Uri.parse(url)), null, null)
                writer = w
                // Already here, cut short, or the server said no: the player will try again when it is opened.
                runCatching { w.cache() }
                writer = null
            }
        }
    }

    fun stop() {
        wanted = emptyList()
        writer?.cancel()
        job?.cancel()
        job = null
    }
}
