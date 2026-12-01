package me.meeshy.app.share

import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.guest.GuestAttachmentAllowance
import me.meeshy.sdk.model.guest.GuestAttachmentScreening

/**
 * Le partage entrant d'un invité restreint (#13531) passe la loi `GuestAttachmentAllowance` de sa session, la même que
 * son composeur : les pièces hors des familles du lien ne gagnent pas la feuille, et chacune est nommée. `null` = un
 * compte, que rien ne restreint.
 */
internal object GuestShareScreening {
    data class Outcome(val items: List<MediaUploadItem>, val refusals: List<GuestAttachmentScreening.Refusal>)

    fun screen(items: List<MediaUploadItem>, allowance: GuestAttachmentAllowance?): Outcome {
        if (allowance == null || !allowance.isRestricted) return Outcome(items, emptyList())
        val screening = GuestAttachmentScreening.of(items.map { GuestAttachmentScreening.Candidate(it.fileName, it.sizeBytes) }, allowance)
        return Outcome(screening.acceptedIndices.map(items::get), screening.refusals)
    }
}
