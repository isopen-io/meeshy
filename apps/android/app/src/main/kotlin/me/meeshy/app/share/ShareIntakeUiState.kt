package me.meeshy.app.share

import me.meeshy.app.chat.IncomingSharePiece
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.guest.GuestAttachmentKind
import me.meeshy.sdk.model.guest.GuestAttachmentScreening
import me.meeshy.sdk.model.share.ShareIntake
import me.meeshy.sdk.model.share.ShareShortfall
import me.meeshy.sdk.model.share.ShareStagingError
import me.meeshy.sdk.model.share.ShareStagingPolicy

/** Ce que l'activité de partage montre : la feuille dès l'intent lu, chaque pièce avec sa copie quand elle est prête (#26812). */
sealed interface ShareIntakeUiState {
    /** L'intent se lit : aucune pièce n'est encore connue. */
    data object Preparing : ShareIntakeUiState

    data class Ready(
        val text: String?,
        val signedIn: Boolean,
        /** Ce qui part, dans l'ordre de l'expéditeur : une pièce en échec ou retirée n'y est plus. */
        val pieces: List<IncomingSharePiece> = emptyList(),
        /** Ce que la lecture de l'intent a écarté avant toute copie. */
        val dropped: List<ShareStagingError> = emptyList(),
        /** Les copies en échec, par rang. */
        val failures: Map<Int, ShareStagingError> = emptyMap(),
        /** Les pièces qu'un invité restreint ne peut joindre (#13531), par rang, et les familles que son lien ouvre. */
        val refusals: Map<Int, GuestAttachmentScreening.Refusal> = emptyMap(),
        val guestKinds: List<GuestAttachmentKind> = emptyList(),
        /** Ce qui identifie une pièce de l'appareil, pour que le Kernel ne la garde pas deux fois (#25158). */
        val identities: Map<MediaUploadItem, String> = emptyMap(),
    ) : ShareIntakeUiState {
        /** Les copies de toutes les pièces gardées ; `null` tant qu'une seule se prépare encore. */
        val files: List<MediaUploadItem>? get() = pieces.mapNotNull { it.file }.takeIf { it.size == pieces.size }

        /** Les pièces trop lourdes pour partir ([ShareStagingPolicy.MAX_FILE_BYTES]), par leur nom assaini. */
        val tooLarge: List<String> get() = failures.toSortedMap().values.filterIsInstance<ShareStagingError.TooLarge>().map { it.fileName }

        val shortfalls: List<ShareShortfall>
            get() = ShareIntake.shortfalls(failures.values.filterNot { it is ShareStagingError.TooLarge } + dropped)

        val guestRefusals: List<GuestAttachmentScreening.Refusal> get() = refusals.toSortedMap().values.toList()

        fun shows(rank: Int): Boolean = pieces.any { it.rank == rank }

        fun typed(mimes: Map<Int, String>): Ready =
            copy(pieces = pieces.map { piece -> mimes[piece.rank]?.let { piece.copy(mimeType = it) } ?: piece })

        fun landed(rank: Int, file: MediaUploadItem, identity: Map<MediaUploadItem, String>): Ready = ifShown(rank) {
            copy(pieces = pieces.map { if (it.rank == rank) it.copy(file = file) else it }, identities = identities + identity)
        }

        fun failed(rank: Int, error: ShareStagingError): Ready = ifShown(rank) {
            copy(pieces = without(rank), failures = failures + (rank to error))
        }

        fun refused(rank: Int, refusal: GuestAttachmentScreening.Refusal, kinds: List<GuestAttachmentKind>): Ready = ifShown(rank) {
            copy(pieces = without(rank), refusals = refusals + (rank to refusal), guestKinds = kinds)
        }

        fun keeping(keys: Set<String>): Ready = copy(pieces = pieces.filter { it.key in keys })

        private fun without(rank: Int): List<IncomingSharePiece> = pieces.filterNot { it.rank == rank }

        /** Une pièce déjà retirée par l'utilisateur n'arrive plus et n'a plus rien à dire. */
        private fun ifShown(rank: Int, change: () -> Ready): Ready = if (shows(rank)) change() else this
    }

    /** Rien d'envoyable, rien à dire : l'activité se ferme. */
    data object Empty : ShareIntakeUiState
}
