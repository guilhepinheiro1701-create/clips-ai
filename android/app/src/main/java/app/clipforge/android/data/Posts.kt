/** How a post is described. Kept apart from the UI because honesty about "published" matters and is tested. */
package app.clipforge.android.data

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

enum class PostKind { Scheduled, Working, Live, Draft, Failed, Cancelled }

/**
 * A TikTok post ClipForge calls "published" without a link was only handed to TikTok: it waits as a draft in
 * the TikTok inbox (or is private) and nobody can see it yet.
 */
val Post.kind
    get() = when (status) {
        "scheduled" -> PostKind.Scheduled
        "posting", "processing" -> PostKind.Working
        "published" -> if (platform == "tiktok" && url == null) PostKind.Draft else PostKind.Live
        "failed" -> PostKind.Failed
        else -> PostKind.Cancelled
    }

val Post.label
    get() = when (kind) {
        PostKind.Scheduled -> "Agendado"
        PostKind.Working -> if (status == "posting") "Enviando" else "Processando"
        PostKind.Live -> "Publicado"
        PostKind.Draft -> "Na caixa do TikTok"
        PostKind.Failed -> "Falhou"
        PostKind.Cancelled -> "Cancelado"
    }

/** What the label alone would leave unsaid. */
val Post.explanation: String?
    get() = when (kind) {
        PostKind.Draft -> "O TikTok recebeu o vídeo e avisou você na Caixa de entrada do app dele, não na pasta Rascunhos do perfil. Ele só fica público quando você publica por aquele aviso. Se já publicou, está tudo certo: o TikTok não conta para o ClipForge."
        PostKind.Live -> when {
            url == null -> "O ${platformName(platform)} aceitou o vídeo mas não devolveu link."
            platform == "youtube" && privacy == "private" -> "Enviado como privado: só você vê."
            platform == "youtube" && privacy == "unlisted" -> "Enviado como não listado: só quem tem o link vê."
            platform == "youtube" -> "O YouTube pode manter envios pela API privados até o Google auditar o app. Confira no YouTube Studio."
            else -> null
        }
        PostKind.Scheduled -> error
        PostKind.Failed -> error ?: "O ${platformName(platform)} não disse o motivo."
        else -> null
    }

/** On its way or out: the server refuses a second post of the same video on that platform. */
val Post.isLive get() = status in setOf("scheduled", "posting", "processing", "published")

val Post.displayTitle get() = title.ifBlank { clipTitle ?: caption.lineSequence().firstOrNull().orEmpty() }.ifBlank { "Clipe sem título" }

val Post.instant: Instant? get() = (publishedAt ?: scheduledAt).toInstant()

fun String?.toInstant(): Instant? = this?.let { runCatching { Instant.parse(it) }.getOrNull() }

fun List<Post>.byDay(zone: ZoneId): Map<LocalDate, List<Post>> =
    filter { it.kind != PostKind.Cancelled }
        .mapNotNull { post -> post.instant?.let { it.atZone(zone).toLocalDate() to post } }
        .groupBy({ it.first }, { it.second })
        .mapValues { (_, posts) -> posts.sortedBy { it.instant } }
