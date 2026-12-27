package me.meeshy.core.kernel.kept

/** Pourquoi un message ne se garde pas ; l'écran le dit dans la langue de la personne. */
public enum class KernelKeptRefusal {
    /** Supprimé, expiré, ou conversation devenue inaccessible : « Ce message n'est plus disponible ». */
    GONE,
    /** Éphémère, à vue unique ou flouté, lui ou une de ses pièces. */
    PROTECTED,
    /** Position en direct, même terminée. */
    LIVE_PLACE,
    /** Avis système, appel, arrivée, capture, annonce ou publicité : personne ne l'a écrit. */
    NOT_A_PERSON,
    /** Pas encore envoyé. */
    NOT_SENT,
    /** Jamais déchiffré sur cet appareil. */
    UNDECRYPTED,
    /** Type inconnu de cette version : « Mets Meeshy à jour pour garder ce message ». */
    UNKNOWN_TYPE,
}

/**
 * Ce que l'app sait du message, lu dans son état LOCAL : demander ce message au serveur dirait lequel on garde.
 * Aucun fait n'a de valeur par défaut : celui que l'app oublie empêche de compiler, il ne laisse rien passer.
 */
public data class KernelKeptFacts(
    val messageType: String,
    val messageSource: String,
    val isDeleted: Boolean,
    val hasExpired: Boolean,
    val hasAccess: Boolean,
    val isEphemeral: Boolean,
    val isViewOnce: Boolean,
    val isBlurred: Boolean,
    /** Une des pièces est à vue unique, floutée ou éphémère. */
    val hasProtectedPiece: Boolean,
    val hasLivePlace: Boolean,
    val isSent: Boolean,
    val isDecrypted: Boolean,
) {
    public companion object
}

/** Le portillon d'une garde, lu DEUX fois : au geste, puis juste avant la validation. Fermé dans le doute. */
public object KernelKeptGate {
    private val people = setOf("user", "agent")
    private val types = setOf("text", "image", "file", "audio", "video", "location", "poll", "sticker")

    /** `null` : le message peut se garder. */
    public fun refusal(facts: KernelKeptFacts): KernelKeptRefusal? = when {
        facts.isDeleted || facts.hasExpired || !facts.hasAccess -> KernelKeptRefusal.GONE
        facts.isEphemeral || facts.isViewOnce || facts.isBlurred || facts.hasProtectedPiece -> KernelKeptRefusal.PROTECTED
        facts.hasLivePlace -> KernelKeptRefusal.LIVE_PLACE
        facts.messageType.lowercase() == "system" || facts.messageSource.lowercase() !in people -> KernelKeptRefusal.NOT_A_PERSON
        !facts.isSent -> KernelKeptRefusal.NOT_SENT
        !facts.isDecrypted -> KernelKeptRefusal.UNDECRYPTED
        facts.messageType.lowercase() !in types -> KernelKeptRefusal.UNKNOWN_TYPE
        else -> null
    }
}
