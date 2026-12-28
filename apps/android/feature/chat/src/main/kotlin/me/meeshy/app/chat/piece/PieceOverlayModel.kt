package me.meeshy.app.chat.piece

import androidx.compose.runtime.Immutable
import me.meeshy.app.chat.kernelKeepRequest
import me.meeshy.app.chat.kernelProvenance
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.sdk.model.MessageExitOffer
import me.meeshy.sdk.model.MimeTypeResolver
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.model.SizedImage
import me.meeshy.sdk.model.exitOffer
import me.meeshy.sdk.model.piece.MessagePieceTarget
import me.meeshy.sdk.model.piece.PieceClearAddress
import me.meeshy.sdk.model.piece.PieceDeletion

/** Une page de l'aperçu d'une pièce : une tuile du message, à son ratio. [url] est nulle pour une pièce protégée (aucun pixel chargé). */
@Immutable
internal data class PiecePage(
    val attachmentId: String,
    val url: String?,
    val ratio: Float,
    val isVideo: Boolean,
    val isProtected: Boolean,
    val alt: String?,
    /** Les emojis que CE lecteur a déjà posés sur la pièce — la bande de réactions les marque. */
    val ownReactions: Set<String> = emptySet(),
    /** Le nom d'origine et le type déclaré de la pièce : « Ajouter au Kernel » les scelle avec elle (#24445). */
    val name: String? = null,
    val mimeType: String? = null,
    /**
     * [url] est celle du FICHIER, pas de sa vignette : seule une telle page se garde au Kernel — une vignette rangée sous
     * le nom et le type du média entier serait un faux succès. Faux par défaut, échec fermé.
     */
    val showsOriginal: Boolean = false,
    /** La largeur en pixels du fichier et ses formes plus légères ; vides pour une pièce protégée ou sans variante. */
    val pixelWidth: Int? = null,
    val variants: List<MeeshyImageVariant> = emptyList(),
    /** La vignette servie : l'image d'une vidéo, dont [url] est le fichier entier. */
    val posterUrl: String? = null,
) {
    /**
     * Ce que la page charge dans une scène de [widthPx] pixels (#26656) : la variante qui la couvre, sinon [url]. Le
     * fichier d'une vidéo n'est pas une image : seule sa vignette l'est (miroir de `FeedImageSource`, iOS).
     */
    fun shownAt(widthPx: Int): SizedImage? =
        if (isVideo) posterUrl?.let { SizedImage(it) } else url?.let { SizedImage(it, pixelWidth, variants, widthPx) }
}

/**
 * Les actions de la pièce dont l'effet est BRANCHÉ sur cet appareil (#13494) : une action sans effet reste absente du menu,
 * jamais grisée. L'hôte déclare ici ce qu'il sait faire ; la loi ([MessagePieceTarget.actions]) dit ce que le lecteur a le droit de faire.
 */
@Immutable
internal data class PieceCapabilities(
    val canForward: Boolean = false,
    val canCopy: Boolean = false,
    val canDelete: Boolean = false,
    val canReact: Boolean = false,
    /** Les pièces que « Partager » peut emporter hors de Meeshy (#25206) : « Envoyer » s'offre pour elles même sans transfert. */
    val leaving: Set<String> = emptySet(),
) {
    companion object {
        /**
         * Ce que cet appareil SAIT faire d'une pièce de [message], lu par le menu avec la loi (#13596). Une action dont
         * l'effet n'existe pas reste fausse — jamais grisée :
         *
         * - transférer : un message accusé, vivant, en clair — la passerelle recopie la pièce choisie ;
         * - réagir : le droit d'écrire, sur un message accusé et vivant (la passerelle n'accepte pas une bulle locale) ;
         * - supprimer : SON message accusé, vivant, hors conversation chiffrée (`DELETE /attachments/:id`) ;
         * - copier : jamais — iOS n'offre pas de « Copier » sur une pièce seule, et aucune URI de presse-papiers sûre
         *   n'existe pour un fichier téléchargé.
         */
        fun of(message: ApiMessage, viewerId: String?, viewerMayWrite: Boolean, conversationIsEndToEnd: Boolean): PieceCapabilities {
            val acknowledged = !ObjectIdGuard.isLocalId(message.id) && message.deletedAt.isNullOrBlank()
            return PieceCapabilities(
                canForward = acknowledged && !conversationIsEndToEnd,
                canCopy = false,
                canDelete = PieceDeletion.mayDelete(message, viewerId, conversationIsEndToEnd),
                canReact = acknowledged && viewerMayWrite && !conversationIsEndToEnd,
            )
        }
    }
}

/**
 * **L'aperçu d'UNE pièce** (directive porteur 2026-10-10, miroir de `MessagePieceOverlay`, iOS) : les tuiles du message,
 * la pièce pressée en première page, et ce que le menu offre pour la page affichée. Construit par la loi pure
 * [MessagePieceTarget] ; `null` quand le message est protégé — l'appui long retombe alors sur le message entier.
 */
@Immutable
internal data class PieceOverlayModel(
    val messageId: String,
    val pages: List<PiecePage>,
    val startIndex: Int,
    private val canReply: Boolean,
    private val exits: MessageExitOffer = MessageExitOffer.Unrestricted,
    private val capabilities: PieceCapabilities = PieceCapabilities(),
    /** [PieceClearAddress] du message : la même réponse que son menu. Faux par défaut — échec fermé. */
    private val servesInClear: Boolean = false,
    private val provenance: KeepProvenance? = null,
) {
    /** « Ajouter au Kernel » de la page [attachmentId] : son adresse en clair, ou `null` — alors le verbe n'existe pas. */
    fun kernelKeepRequest(attachmentId: String): KernelKeepRequest? =
        pages.firstOrNull { it.attachmentId == attachmentId }?.takeIf { servesInClear }?.kernelKeepRequest?.from(provenance)

    private fun menuFor(index: Int, kernelOffered: Boolean = false) = MessagePieceTarget.MenuContext(
        isProtected = pages.getOrNull(index)?.isProtected ?: true,
        exits = exits,
        canDelete = capabilities.canDelete,
        canForward = capabilities.canForward,
        canReply = canReply,
        canReact = capabilities.canReact,
        canCopy = capabilities.canCopy,
        offersKernel = kernelOffered && pages.getOrNull(index)?.let { kernelKeepRequest(it.attachmentId) } != null,
        canShare = pages.getOrNull(index)?.attachmentId in capabilities.leaving,
    )

    /** [kernelOffered] : le Kernel est là pour garder (#24445) ; la page doit encore avoir une adresse en clair. */
    fun actionsFor(index: Int, kernelOffered: Boolean = false): List<MessagePieceTarget.Action> =
        MessagePieceTarget.actions(menuFor(index, kernelOffered))

    /** La bande de réactions de la pièce AFFICHÉE : même verdict que celle du message, jamais sur une pièce protégée. */
    fun offersReaction(index: Int): Boolean = MessagePieceTarget.offersReaction(menuFor(index))

    companion object {
        /** Une conversation chiffrée de bout en bout n'ouvre aucun aperçu de pièce : ce téléphone n'en déchiffre pas les blobs. */
        fun of(
            message: ApiMessage,
            attachmentId: String,
            canReply: Boolean,
            conversationIsEndToEnd: Boolean = false,
            capabilities: PieceCapabilities = PieceCapabilities(),
            resolveUrl: (String) -> String,
        ): PieceOverlayModel? {
            if (conversationIsEndToEnd) return null
            MessagePieceTarget.piece(attachmentId, message) ?: return null
            val pieces = MessagePieceTarget.pieces(message)
            val pages = pieces.map { piece ->
                val protected = MessagePieceTarget.isProtected(piece, message)
                val original = piece.fileUrl?.takeIf { it.isNotBlank() }
                val source = original ?: piece.thumbnailUrl
                PiecePage(
                    attachmentId = piece.id,
                    url = if (protected) null else source?.let(resolveUrl),
                    ratio = ratioOf(piece.width, piece.height),
                    isVideo = piece.mimeType?.startsWith("video/") == true,
                    isProtected = protected,
                    alt = piece.alt?.takeIf { it.isNotBlank() },
                    ownReactions = piece.currentUserReactions.orEmpty().toSet(),
                    name = piece.originalName?.takeIf { it.isNotBlank() },
                    mimeType = piece.mimeType?.takeIf { it.isNotBlank() },
                    showsOriginal = original != null,
                    pixelWidth = piece.width,
                    variants = if (protected || original == null) emptyList()
                    else piece.imageVariants.orEmpty().filter { it.url.isNotEmpty() }.map { it.copy(url = resolveUrl(it.url)) },
                    posterUrl = if (protected) null else piece.thumbnailUrl?.takeIf { it.isNotBlank() }?.let(resolveUrl),
                )
            }
            val start = pages.indexOfFirst { it.attachmentId == attachmentId }.coerceAtLeast(0)
            return PieceOverlayModel(
                messageId = message.id,
                pages = pages,
                startIndex = start,
                canReply = canReply,
                exits = message.exitOffer(conversationIsEncrypted = conversationIsEndToEnd),
                capabilities = capabilities,
                servesInClear = PieceClearAddress.isReadable(message, conversationIsEndToEnd),
                provenance = message.kernelProvenance,
            )
        }

        private fun ratioOf(width: Int?, height: Int?): Float =
            if (width != null && height != null && width > 0 && height > 0) width.toFloat() / height else 1f
    }
}

/**
 * Où « Enregistrer » range une pièce (iOS : une photo ou une vidéo part dans Photos). Une pièce chargée va dans la
 * galerie ; une pièce protégée ou sans adresse garde le téléchargement du fichier.
 */
internal sealed interface PieceSaveRoute {
    data class Gallery(val url: String, val isVideo: Boolean) : PieceSaveRoute {
        /** Le type sous lequel la galerie range une vidéo ; `null` pour une photo, qu'elle reconnaît d'elle-même. */
        val mimeHint: String? get() = if (isVideo) MimeTypeResolver.resolve(null, url) else null
    }
    data object Download : PieceSaveRoute

    companion object {
        fun of(page: PiecePage): PieceSaveRoute {
            val url = page.url ?: return Download
            return if (page.isProtected) Download else Gallery(url, page.isVideo)
        }
    }
}
