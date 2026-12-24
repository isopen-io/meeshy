package me.meeshy.sdk.mediahub

import java.util.concurrent.ConcurrentHashMap
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.sdk.model.mediahub.ConversationMediaKind
import me.meeshy.sdk.session.PerAccountCache
import me.meeshy.sdk.util.resolveMediaUrl

/**
 * Où se charge le fichier d'un fond : la vignette sert d'attente, le plein format de rendu. [authenticated] : l'adresse
 * est la route par identifiant de la passerelle, qui exige l'identité du lecteur (`GET /attachments/:id`).
 * [identityUrl] est cette route, quand la pièce est connue par une autre adresse : elle n'échoit jamais.
 */
data class BackgroundPhotoSource(
    val thumbnailUrl: String?,
    val fullUrl: String,
    val authenticated: Boolean = false,
    val identityUrl: String? = null,
) {
    /** La même pièce par sa route : ce qui se tente quand l'adresse connue est refusée, une adresse signée échoit. */
    val byIdentity: BackgroundPhotoSource?
        get() = identityUrl?.takeUnless { authenticated }?.let { copy(fullUrl = it, authenticated = true) }

    /** L'image fixe d'une vidéo (#26356) : sa vignette connue, sinon celle que sert la route de la pièce. */
    val still: BackgroundPhotoSource?
        get() {
            val route = identityUrl?.let { "$it/thumbnail" }
            return when {
                thumbnailUrl != null -> BackgroundPhotoSource(null, thumbnailUrl, identityUrl = route)
                else -> route?.let { BackgroundPhotoSource(null, it, authenticated = true, identityUrl = it) }
            }
        }
}

/**
 * D'où vient la photo ou la vidéo d'un fond (parité `ConversationBackgroundPhoto.resolve`, iOS) : la pièce connue d'abord (choisie
 * ici, ou déjà vue dans l'index des médias), à défaut la route de téléchargement de la pièce, qui vérifie
 * l'appartenance à CHAQUE lecture — un ancien membre ne la voit plus, le chargement échoue, le fond retombe sur Signature.
 * Mémoire de processus bornée, propre au compte.
 */
@Singleton
class ConversationBackgroundPhotos @Inject constructor(
    private val index: ConversationMediaHubIndex,
) : PerAccountCache {
    private val remembered = ConcurrentHashMap<String, BackgroundPhotoSource>()

    fun remember(attachmentId: String, source: BackgroundPhotoSource) {
        if (remembered.size >= CAPACITY) remembered.keys.firstOrNull()?.let(remembered::remove)
        remembered[attachmentId] = source
    }

    fun resolve(conversationId: String, attachmentId: String, apiBaseUrl: String): BackgroundPhotoSource {
        val identity = apiBaseUrl.trimEnd('/') + "/attachments/" + attachmentId
        remembered[attachmentId]?.let { return it.copy(identityUrl = identity) }
        index.read(conversationId, ConversationMediaKind.VISUAL)?.carriers.orEmpty()
            .firstNotNullOfOrNull { carrier -> carrier.attachments.firstOrNull { it.id == attachmentId } }
            ?.let { piece ->
                piece.fileUrl?.let { url ->
                    return BackgroundPhotoSource(piece.thumbnailUrl?.let { resolveMediaUrl(it, apiBaseUrl) }, resolveMediaUrl(url, apiBaseUrl), identityUrl = identity)
                }
            }
        return BackgroundPhotoSource(null, identity, authenticated = true, identityUrl = identity)
    }

    override suspend fun clear() = remembered.clear()

    private companion object {
        const val CAPACITY = 24
    }
}
