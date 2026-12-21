package me.meeshy.sdk.model

/**
 * **Quelle suppression pour tous efface un clair** (#24493). libsignal authentifie l'APPAREIL qui signe le signal ; que cet
 * appareil soit bien celui du contact n'est prouvé que s'il a écrit le clair visé (la même session a porté les deux), si
 * j'ai comparé son numéro de sécurité, ou s'il est l'un des miens (approuvé par appairage). Sinon la bulle se masque et le
 * clair reste au coffre.
 *
 * Modèle de menace : serveur compromis qui ajoute sa paire sous un numéro de plus chez un contact. Avant mon premier envoi
 * accepté, un appareil servi par l'annuaire s'apprend sans trace : sa suppression ne doit rien détruire.
 */
object EndToEndDeletionProof {

    /** [authorDeviceId] : l'appareil auteur rangé avec le clair ; `null` quand le clair vient d'un client qui ne le posait pas. */
    fun erasesPlaintext(fromOwnAccount: Boolean, authorDeviceId: Int?, signalDeviceId: Int, signalDeviceVerified: Boolean): Boolean =
        fromOwnAccount || signalDeviceVerified || (authorDeviceId != null && authorDeviceId == signalDeviceId)
}
