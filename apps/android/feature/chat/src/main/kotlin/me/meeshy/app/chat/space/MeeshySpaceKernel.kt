package me.meeshy.app.chat.space

import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.core.kernel.keep.KernelKeepSource
import me.meeshy.core.kernel.keep.KernelKeeping
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.KeepProvenance

/** « Ajouter au Kernel » : les médias d'une conversation y entrent, une publication n'y laisse que son lien. */
internal fun MeeshySpaceTaking.keepIn(keeping: KernelKeeping, address: (MediaUploadItem) -> String?) = when (val kept = keep) {
    is MeeshySpaceKeep.Files -> keeping.keep(keepRequests(kept.pieces, address))
    is MeeshySpaceKeep.Link -> keeping.keep(kept.mark)
    null -> Unit
}

/**
 * Ce que le Kernel reçoit des médias d'une conversation : leur copie, prêtée jusqu'à ce qu'il l'ait lue, et de qui elle vient.
 * [address] : l'adresse que le fournisseur privé de l'application donne à la copie ; sans elle, le média n'est pas remis.
 */
internal fun MeeshySpaceTaking.keepRequests(
    pieces: List<MeeshySpacePiece>,
    address: (MediaUploadItem) -> String?,
): List<KernelKeepRequest> = pieces.mapNotNull { piece ->
    val served = address(piece.item) ?: return@mapNotNull null
    lend(piece)
    KernelKeepRequest(
        url = served,
        source = KernelKeepSource.CONVERSATION,
        name = piece.file.name,
        mimeType = piece.item.mimeType,
        durationMs = piece.item.durationMs,
        release = { giveBack(piece) },
        provenance = piece.file.passedAtMillis.takeIf { it > 0L }?.let { KeepProvenance(piece.file.senderName, it) },
        piece = piece.file.attachmentId,
    )
}
