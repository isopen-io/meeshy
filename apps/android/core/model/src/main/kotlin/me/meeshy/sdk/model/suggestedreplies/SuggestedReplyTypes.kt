package me.meeshy.sdk.model.suggestedreplies

/**
 * Les types des réponses suggérées rédigées sur l'appareil, miroir écrit à la main de
 * `packages/shared/types/suggested-replies.ts` (#22901–#22906). Chaque valeur porte son nom de fil ([wire]) : c'est lui que
 * le catalogue généré ([SuggestedReplyCatalog]) et les vecteurs partagés emploient.
 *
 * Aucun de ces types ne rend son TEXTE par `toString()` : ce qui est lu dans le fil ou proposé au lecteur ne doit atteindre
 * ni un journal ni un rapport de plantage, même par un message d'exception qui citerait un objet.
 */
public enum class SuggestedReplyStance(public val wire: String) {
    Positive("positive"),
    Neutral("neutral"),
    Negative("negative"),
    ;

    public companion object {
        public fun fromWire(value: String?): SuggestedReplyStance? = entries.firstOrNull { it.wire == value }
    }
}

public enum class SuggestedReplySituation(public val wire: String) {
    MissedCall("missed-call"),
    Location("location"),
    HowAreYou("how-are-you"),
    TimeQuestion("time-question"),
    PlaceQuestion("place-question"),
    Invitation("invitation"),
    Farewell("farewell"),
    Thanks("thanks"),
    Apology("apology"),
    GoodNews("good-news"),
    BadNews("bad-news"),
    Laughter("laughter"),
    Greeting("greeting"),
    Acknowledgement("acknowledgement"),
    OpenQuestion("open-question"),
    YesNoQuestion("yes-no-question"),
    Media("media"),
    ;

    public companion object {
        public fun fromWire(value: String?): SuggestedReplySituation? = entries.firstOrNull { it.wire == value }
    }
}

public enum class SuggestedReplyItemKind(public val wire: String) {
    Text(wire = "text"),
    Voice(wire = "voice"),
    Image(wire = "image"),
    Video(wire = "video"),
    Sticker(wire = "sticker"),
    Location(wire = "location"),
    MissedCall(wire = "missed-call"),
    File(wire = "file"),
    ;

    public companion object {
        public fun fromWire(value: String?): SuggestedReplyItemKind? = entries.firstOrNull { it.wire == value }
    }
}

/** La nature d'un élément : ordinaire, Flamme minutée, Flamme après lecture, vue unique. */
public enum class SuggestedReplyNature(public val wire: String) {
    Ordinary("ordinary"),
    TimedFlame("timed-flame"),
    AfterReadFlame("after-read-flame"),
    ViewOnce("view-once"),
    ;

    public companion object {
        public fun fromWire(value: String?): SuggestedReplyNature? = entries.firstOrNull { it.wire == value }
    }
}

public enum class SuggestedReplyRole(public val wire: String) {
    Me("me"),
    Other("other"),
    System("system"),
    ;

    public companion object {
        public fun fromWire(value: String?): SuggestedReplyRole? = entries.firstOrNull { it.wire == value }
    }
}

/** Les quatorze raisons de se taire, dans l'ordre où la loi du déclenchement les essaie. */
public enum class SuggestedReplySilenceReason(public val wire: String) {
    Disabled("disabled"),
    ReadOnly("read-only"),
    EmptyThread("empty-thread"),
    LastIsSystem("last-is-system"),
    LastIsMine("last-is-mine"),
    LastUnavailable("last-unavailable"),
    LastUnreadableEndToEnd("last-unreadable-e2ee"),
    LastUnopenedProtected("last-unopened-protected"),
    AnchorNotDisplayed("anchor-not-displayed"),
    ComposerNotEmpty("composer-not-empty"),
    NoLanguage("no-language"),
    SensitiveTopic("sensitive-topic"),
    GroupTooLarge("group-too-large"),
    GroupNotAddressed("group-not-addressed"),
}

/** Une réponse GARANTIE : elle a passé la loi de sortie, ou elle vient du plancher. */
public data class SuggestedReply(val stance: SuggestedReplyStance, val text: String) {
    override fun toString(): String = "SuggestedReply(stance=${stance.wire}, length=${text.length})"
}

/** Une proposition BRUTE d'un moteur : rien n'y est encore garanti. */
public data class SuggestedReplyCandidate(val stance: String?, val text: String?) {
    override fun toString(): String = "SuggestedReplyCandidate(stance=$stance, length=${text?.length})"
}

/**
 * Un élément du fil tel que l'APPLICATION le remet à la loi : son [text] est celui que la projection SERVIE montre au lecteur
 * (message, légende, transcription), jamais un original qu'il ne voit pas. [expiresAt] en millisecondes depuis l'époque.
 */
public data class SuggestedReplyThreadItem(
    val id: String,
    val role: SuggestedReplyRole,
    val speaker: String,
    val text: String? = null,
    val language: String? = null,
    val kind: SuggestedReplyItemKind = SuggestedReplyItemKind.Text,
    val durationSeconds: Double? = null,
    val nature: SuggestedReplyNature = SuggestedReplyNature.Ordinary,
    val blurred: Boolean = false,
    val endToEnd: Boolean = false,
    val deleted: Boolean = false,
    val expiresAt: Long? = null,
    val addressesMe: Boolean = false,
) {
    override fun toString(): String =
        "SuggestedReplyThreadItem(id=$id, role=${role.wire}, kind=${kind.wire}, nature=${nature.wire}, blurred=$blurred, " +
            "endToEnd=$endToEnd, deleted=$deleted, expiresAt=$expiresAt, addressesMe=$addressesMe)"
}

/** Ce que CE lecteur a vu, révélé, ouvert ou déchiffré, pendant cette visite : les seuls témoins qui ouvrent un protégé. */
public data class SuggestedReplyWitness(
    val displayed: Set<String> = emptySet(),
    val revealed: Set<String> = emptySet(),
    val opened: Set<String> = emptySet(),
    val decrypted: Set<String> = emptySet(),
)

public data class SuggestedReplyContextEntry(val speaker: String, val text: String, val language: String?) {
    override fun toString(): String = "SuggestedReplyContextEntry(speaker=$speaker, length=${text.length}, language=$language)"
}

/**
 * Le contexte remis à un moteur : il vit en mémoire et meurt quand l'un des [protectedIds] est re-scellé, re-voilé ou
 * expire, au plus tard à [expiresAt].
 */
public data class SuggestedReplyContext(
    val entries: List<SuggestedReplyContextEntry>,
    val protectedIds: List<String>,
    val expiresAt: Long?,
    /** Deux à cinq de mes réponses courtes, du SEUL fil courant (D11, #26783), du plus récent au plus ancien. */
    val styleExamples: List<String> = emptyList(),
)

public data class SuggestedRepliesPlanInput(
    val items: List<SuggestedReplyThreadItem>,
    val witness: SuggestedReplyWitness,
    val now: Long,
    val readerLanguage: String?,
    val enabled: Boolean,
    val composerEmpty: Boolean,
    val anchorDisplayed: Boolean,
    val readOnly: Boolean,
    val isGroup: Boolean,
    val activeMembers: Int = 0,
)

public sealed interface SuggestedRepliesPlan {
    public data class Silent(val reason: SuggestedReplySilenceReason) : SuggestedRepliesPlan

    public data class Suggest(
        val anchorId: String,
        val replyLanguage: String,
        val situation: SuggestedReplySituation?,
        val floor: List<SuggestedReply>,
        val context: SuggestedReplyContext,
    ) : SuggestedRepliesPlan
}
