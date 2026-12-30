package me.meeshy.ui.component.bubble

import me.meeshy.sdk.model.AttachmentPieceClass
import me.meeshy.sdk.model.contacts.vcard.ContactCardFile

/**
 * Ce qu'une pièce dit d'elle-même quand le message cité n'a pas de texte (#6122, web `pieceTextOf`) : la transcription
 * d'un vocal, dans la langue où sa piste se joue, ou le nom d'un fichier. `null` ⇒ le libellé du genre suffit : pièce
 * protégée, vocal sans transcription, photo ou vidéo. La citation posée et le bandeau de la zone de saisie lisent tous
 * les deux cette règle, pour qu'un même message se cite pareil avant et après l'envoi.
 */
public object QuotedPieceText {

    /** Un vocal n'a pas de nom à montrer (« note.m4a » ne dit rien) ; un son envoyé comme fichier dit le sien. */
    public fun of(voice: BubbleAudio): String? {
        if (voice.isProtected) return null
        return voice.transcriptionText.takeIf { voice.presentation.showsTranscription }.said() ?: voice.fileName.said()
    }

    public fun of(file: BubbleFile): String? =
        if (file.isProtected || file.isSealed || file.isVideo) null else ofFile(file.mimeType, file.name)

    /** Une carte de visite dit son contact, jamais le nom technique de son fichier. */
    internal fun ofFile(mimeType: String?, name: String?): String? =
        if (AttachmentPieceClass.isContactCard(mimeType, name)) {
            ContactCardFile.displayName(name.orEmpty())?.let { "👤 $it" }
        } else {
            name.said()
        }

    private fun String?.said(): String? = this?.trim()?.takeIf { it.isNotEmpty() }
}
