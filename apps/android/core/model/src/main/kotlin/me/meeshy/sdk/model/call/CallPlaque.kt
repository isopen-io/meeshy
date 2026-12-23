package me.meeshy.sdk.model.call

/**
 * #24220 — LA PLAQUE (miroir de `CallPlaque` et `CallPlaqueQueue`, iOS #24192) : ce que l'appel dit ou demande, à un
 * seul endroit, la barre du bas. Une annonce (« Zoé a coupé votre micro ») part seule après quelques secondes ; une
 * demande (« Autoriser ? ») attend sa réponse ; une attente n'offre qu'« Annuler ». L'identifiant dédoublonne : la
 * même plaque reposée remplace ses mots, sans file en plus.
 *
 * Une loi pure, sans horloge ni écran : le [CallPlaqueQueue] ordonne, l'hôte dessine et tient le délai.
 */
sealed interface CallPlaqueKind {
    data object Announcement : CallPlaqueKind

    data class Request(val accept: String, val decline: String) : CallPlaqueKind

    /** Une attente qu'on peut seulement annuler (« En attente de l'accord de tous… »). */
    data class Waiting(val cancel: String) : CallPlaqueKind
}

/** Le glyphe qui précède les mots (iOS `CallPlaque.symbol`) ; la couleur et le glyphe ne disent jamais seuls le sens. */
enum class CallPlaqueSymbol { Record }

data class CallPlaque(
    val id: String,
    val text: String,
    val kind: CallPlaqueKind = CallPlaqueKind.Announcement,
    /** Un échec de MON geste : annoncé en alerte à TalkBack et teinté en erreur ; le reste se dit en statut. */
    val urgent: Boolean = false,
    val symbol: CallPlaqueSymbol? = null,
) {
    val isRequest: Boolean get() = kind != CallPlaqueKind.Announcement

    /** Une question (« Autoriser ? ») garde la pilule à l'écran, chrome rangé compris : rien ne se cache à qui doit répondre. */
    val holdsThePill: Boolean get() = kind is CallPlaqueKind.Request

    /** Une annonce part seule ; une demande ou une attente jamais. */
    val autoDismissAfterMillis: Long? get() = if (isRequest) null else ANNOUNCEMENT_MILLIS

    companion object {
        const val ANNOUNCEMENT_MILLIS = 4_000L
    }
}

/** Une plaque à la fois : la première de la file. Une demande passe devant les annonces qui attendent, jamais devant la plaque déjà montrée. */
data class CallPlaqueQueue(private val items: List<CallPlaque> = emptyList()) {
    val current: CallPlaque? get() = items.firstOrNull()

    val count: Int get() = items.size

    /** #24230 — la première question de la file, montrée ou en attente derrière la plaque montrée : elle garde la pilule. */
    val question: CallPlaque? get() = items.firstOrNull { it.holdsThePill }

    fun enqueuing(plaque: CallPlaque): CallPlaqueQueue {
        val known = items.indexOfFirst { it.id == plaque.id }
        if (known >= 0) return CallPlaqueQueue(items.mapIndexed { index, item -> if (index == known) plaque else item })
        if (!plaque.isRequest || items.isEmpty()) return CallPlaqueQueue(items + plaque)
        val firstWaitingAnnouncement = items.indices.drop(1).firstOrNull { !items[it].isRequest } ?: items.size
        return CallPlaqueQueue(items.take(firstWaitingAnnouncement) + plaque + items.drop(firstWaitingAnnouncement))
    }

    fun dismissing(id: String): CallPlaqueQueue =
        if (items.none { it.id == id }) this else CallPlaqueQueue(items.filterNot { it.id == id })

    fun ids(): List<String> = items.map { it.id }
}
