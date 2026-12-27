/** Posting modes: who decides what goes out (src/lib/autopost.ts on the server). */
package app.clipforge.android.data

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable data class ModeSettings(
    val mode: String = "manual", val platforms: List<String> = emptyList(), val times: List<String> = emptyList(), val tiktokPrivacy: String? = null,
    val includeOld: Boolean = false, val autoRender: Boolean = true, val minScore: Int = 0, val since: String? = null,
) {
    fun body() = buildJsonObject {
        put("mode", mode); putJsonArray("platforms") { platforms.forEach { add(it) } }; putJsonArray("times") { times.forEach { add(it) } }; put("tiktokPrivacy", tiktokPrivacy)
        put("includeOld", includeOld); put("autoRender", autoRender); put("minScore", minScore)
    }
}
@Serializable data class ModeState(val settings: ModeSettings = ModeSettings(), val connected: List<String> = emptyList(), val waiting: Int = 0, val next: List<ModePost> = emptyList(), val skipped: List<ModeSkip> = emptyList(), val pace: Map<String, ModePace> = emptyMap())
/** Posts a day a network takes now; held: its last videos were hardly shown, so fewer go out. */
@Serializable data class ModePace(val most: Int = 0, val held: Boolean = false)
@Serializable data class ModePost(val clipId: String? = null, val title: String = "", val platform: String = "", val at: String = "")
@Serializable data class ModeSkip(val clipId: String = "", val platform: String = "", val why: String = "")

enum class PostingMode(val id: String, val label: String, val hint: String, val detail: String, val hue: Float) {
    Manual("manual", "Manual", "Só você posta", "Nada sai sozinho. Você escolhe clipe, rede e hora.", 252f),
    Approved("approved", "Regrado", "Posta o que você aprovar", "Aprovou na Revisão, o clipe ganha o próximo horário livre em cada rede.", 150f),
    Free("free", "Sem leis", "Posta tudo, aprovado ou não", "Todo clipe pronto vai para a fila. Só fica de fora o que você mandou corrigir, arquivou ou cancelou.", 20f);
    companion object { fun of(id: String) = entries.find { it.id == id } ?: Manual }
}
