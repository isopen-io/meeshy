package me.meeshy.sdk.model.relation

/** Ce que le bandeau d'un talkie reçu offre (#18821, iso `TalkieBannerAction` iOS). */
public enum class TalkieBannerAction {
    /** « Couper » : la voix reçue se tait ICI. */
    MUTE,

    /** « Parler », à maintenir : répondre sans ouvrir la fiche ni la conversation. */
    TALK,
}

/**
 * LE BANDEAU DU TALKIE REÇU (#18821, iso `TalkieBannerLaw` de #18820) — qui il montre, ce qu'il offre, et à qui l'on
 * répond. Rien de grisé : ce qui n'agit pas n'est pas montré.
 */
public object TalkieBannerLaw {
    /** La voix qui sonne ; sinon celui à qui l'on répond encore ; sinon rien. */
    public fun speaker(active: TalkieSpeaker?, replyingTo: TalkieSpeaker?): TalkieSpeaker? = active ?: replyingTo

    /** « Couper » tant que la voix sonne ; « Parler » seulement si l'émission vers ce correspondant est ouverte. */
    public fun actions(speakerIsLive: Boolean, offered: Boolean): List<TalkieBannerAction> =
        listOfNotNull(TalkieBannerAction.MUTE.takeIf { speakerIsLive }, TalkieBannerAction.TALK.takeIf { offered })

    /**
     * Celui à qui le bandeau répond pendant que je maintiens « Parler », ou après : on répond à la voix qui sonne, et le
     * bandeau reste tant que ma réponse part. Répondre ne coupe pas la voix reçue (#26825, iso #20579) : dans des
     * écouteurs on s'entend à deux, et sur le téléphone c'est [TalkieMicSessionLaw] qui la fait taire, elle seule.
     */
    public fun replyingTo(pressed: Boolean, live: TalkieSpeaker?, current: TalkieSpeaker?, sending: Boolean): TalkieSpeaker? {
        if (!pressed) return if (sending) current else null
        return live ?: current
    }
}
