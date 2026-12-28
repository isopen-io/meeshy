package me.meeshy.sdk.model

/**
 * LES ENTRÉES DU MENU D'UN MESSAGE QU'iOS OFFRE ET QU'ANDROID N'AVAIT PAS (#13778, #13779) — miroir des conditions de
 * `MessageActionResolver` (iOS : `primaryActions` et `moreSections`). Loi PURE : elle reçoit des faits, jamais un
 * message ni un écran, et l'hôte dit ensuite lesquelles il sait servir.
 *
 * Communes à toutes : un message parti (supprimé, éphémère échu) ou à vue unique ne montre rien de son contenu, son
 * menu se réduit à Supprimer et Infos. Un message flouté ou scellé (chiffré de bout en bout, non ouvert ici) ne rend
 * pas son contenu par une autre porte. Une conversation chiffrée de bout en bout n'a ni traduction ni transcription
 * par le serveur : la feuille le DIT ([saysServerFeaturesAbsent]), elle ne les offre pas.
 */
object MessageMenuEntries {

    enum class Entry { OPEN_LINK, COPY_LINK, VIEW_RESULTS, THREAD, TRANSLATE, SAVE_MEDIA, KEEP_IN_KERNEL, SHARE, TRANSCRIPTION, REACTIONS }

    /** La forme d'une pièce, telle que le menu la compte (un lieu n'en est pas une). */
    enum class Piece { IMAGE, VIDEO, AUDIO, FILE }

    /** Ce que « Partager », dans la feuille d'envoi, emporte hors de Meeshy : le texte du message, ou une de ses pièces. */
    enum class ShareTarget { TEXT, PIECE }

    data class Facts(
        /** Supprimé, ou éphémère échu. */
        val isGone: Boolean = false,
        /** Connu du serveur : ni en vol, ni en échec, ni identifiant client. */
        val isLive: Boolean = true,
        val isNotice: Boolean = false,
        val isViewOnce: Boolean = false,
        val isBlurred: Boolean = false,
        /** Chiffré de bout en bout et non ouvert sur cet appareil. */
        val isSealed: Boolean = false,
        val conversationIsEndToEnd: Boolean = false,
        val hasText: Boolean = false,
        /** Les actions du TYPE, lues sur [MessageActionPolicy.kindActionsOf]. */
        val kindActions: List<MessageActionPolicy.Action> = emptyList(),
        /** Le premier lien du texte, cible d'« Ouvrir » et de « Copier le lien ». */
        val link: String? = null,
        /** Au moins une réponse vivante cite ce message. */
        val hasThread: Boolean = false,
        val pieces: List<Piece> = emptyList(),
        val exits: MessageExitOffer = MessageExitOffer.Unrestricted,
        /**
         * Le Kernel est disponible ET la seule pièce a une adresse en clair sur cet appareil (#24445, iOS `offersKernel`) :
         * sans lui, « Ajouter au Kernel » n'existe pas. Une pièce scellée n'a pas d'adresse, donc pas de verbe.
         */
        val offersKernel: Boolean = false,
        /** Le Kernel est là, le serveur garde des messages, et celui-ci peut l'être ENTIER (#26055, iOS `keepsWholeMessage`). */
        val keepsWholeMessage: Boolean = false,
    ) {
        private val showsNothing: Boolean get() = isGone || isViewOnce

        /** iOS `showsContent` : ni flouté, ni scellé. */
        val showsContent: Boolean get() = !showsNothing && !isBlurred && !isSealed

        val hasTimebasedMedia: Boolean get() = pieces.any { it == Piece.AUDIO || it == Piece.VIDEO }
    }

    fun offers(facts: Facts): Set<Entry> = buildSet {
        if (facts.offersOpenLink()) add(Entry.OPEN_LINK)
        if (facts.offersCopyLink()) add(Entry.COPY_LINK)
        if (facts.offersViewResults()) add(Entry.VIEW_RESULTS)
        if (facts.offersThread()) add(Entry.THREAD)
        if (facts.offersTranslate()) add(Entry.TRANSLATE)
        if (facts.offersSaveMedia()) add(Entry.SAVE_MEDIA)
        if (facts.offersKeepInKernel()) add(Entry.KEEP_IN_KERNEL)
        if (shareTarget(facts) != null) add(Entry.SHARE)
        if (facts.offersTranscription()) add(Entry.TRANSCRIPTION)
        if (facts.offersReactions()) add(Entry.REACTIONS)
    }

    /**
     * Ce que « Partager » emporte, ou `null` quand il ne s'offre pas (#25206 : la feuille d'envoi est sa seule porte). Un
     * texte sans pièce part comme texte ; une photo ou un son SEULS partent comme fichier, une fois accusés ; un fichier ou
     * une vidéo reçus se partagent même à côté d'autres pièces. Plusieurs photos : aucune ne partirait sous le nom de toutes
     * (l'iPhone, lui, envoie la première et la légende).
     * Une pièce chiffrée ne quitte jamais Meeshy : son message ne laisse sortir que son texte (iOS `shareOutPayload`).
     */
    fun shareTarget(facts: Facts): ShareTarget? {
        if (!facts.showsContent || !facts.exits.offers(MessageExit.SHARE)) return null
        val only = facts.pieces.singleOrNull()
        return when {
            facts.pieces.isEmpty() || facts.holdsEncryptedPieces -> ShareTarget.TEXT.takeIf { facts.hasText }
            only == Piece.IMAGE || only == Piece.AUDIO -> ShareTarget.PIECE.takeIf { facts.isLive }
            facts.pieces.any { it == Piece.FILE || it == Piece.VIDEO } -> ShareTarget.PIECE
            else -> null
        }
    }

    private val Facts.holdsEncryptedPieces: Boolean get() = pieces.isNotEmpty() && (conversationIsEndToEnd || exits.isEncrypted)

    /** iOS `moreSections` : « Chiffrée de bout en bout : la traduction et la transcription par le serveur ne sont pas disponibles ». */
    fun saysServerFeaturesAbsent(facts: Facts): Boolean = facts.conversationIsEndToEnd && !facts.isGone && !facts.isViewOnce

    private fun Facts.offersOpenLink(): Boolean =
        showsContent && link != null && MessageActionPolicy.Action.OPEN_LINK in kindActions

    private fun Facts.offersCopyLink(): Boolean =
        showsContent && link != null && MessageActionPolicy.Action.COPY_LINK in kindActions && exits.offers(MessageExit.COPY)

    /** « Voir les résultats » d'un sondage (#21277) : son décompte se lit au serveur, donc sur un message qu'il connaît. */
    private fun Facts.offersViewResults(): Boolean =
        showsContent && isLive && MessageActionPolicy.Action.VIEW_RESULTS in kindActions

    /** La feuille du fil ne s'ouvre que sur un fil vivant : un contrôle existe s'il a un effet. */
    private fun Facts.offersThread(): Boolean = !isGone && !isViewOnce && isLive && hasThread

    /** « Traduire » ouvre la feuille de traduction, d'un texte comme d'un vocal. */
    private fun Facts.offersTranslate(): Boolean =
        showsContent && isLive && !isNotice && (hasText || Piece.AUDIO in pieces) && !conversationIsEndToEnd

    /** iOS : EXACTEMENT une pièce, photo ou vidéo, vers la galerie. */
    private fun Facts.offersSaveMedia(): Boolean {
        val only = pieces.singleOrNull() ?: return false
        return showsContent && isLive && (only == Piece.IMAGE || only == Piece.VIDEO) && exits.offers(MessageExit.SAVE)
    }

    /**
     * « Ajouter au Kernel » (G1 à G3, loi 9) : la garde d'« Enregistrer » — contenu montré, message accusé, loi de sortie
     * ([MessageExitOffer.mayBeKept], qui admet en plus une pièce chiffrée ouverte ici) — pour le message ENTIER quand le
     * serveur en garde (#26055), sinon pour EXACTEMENT une pièce, photo, vidéo, document ou son, et seulement si le Kernel est là.
     */
    private fun Facts.offersKeepInKernel(): Boolean =
        showsContent && isLive && exits.mayBeKept && (keepsWholeMessage || keepsOnePiece())

    private fun Facts.keepsOnePiece(): Boolean = offersKernel && pieces.size == 1

    /** Garder un message entier cède sa place avant tout geste quotidien ; sa seule pièce garde la sienne, après « Enregistrer ». */
    fun kernelYields(facts: Facts): Boolean = facts.keepsWholeMessage && !facts.keepsOnePiece()

    private fun Facts.offersTranscription(): Boolean = showsContent && hasTimebasedMedia && !conversationIsEndToEnd

    private fun Facts.offersReactions(): Boolean = !isGone && !isViewOnce && isLive

    private val LINK = Regex("https?://[^\\s<>\"]+", RegexOption.IGNORE_CASE)

    /** Le premier lien brut du texte (iOS `MessageKindTarget.firstRawLink`). */
    fun firstLink(text: String?): String? = text?.let { LINK.find(it)?.value }
}
