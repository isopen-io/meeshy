package me.meeshy.sdk.model.relation

/** Une personne que la feuille de partage de ma position propose. */
public data class OwnLocationCandidate(
    val userId: String,
    val name: String,
    val circle: RelationLevel?,
    val avatarUrl: String?,
    val username: String? = null,
)

/**
 * QUI LA FEUILLE DE PARTAGE PROPOSE (iso `UnifiedMapShareCandidates`, #21559) : qui a déjà quelqu'un à proposer le garde ;
 * sinon mes cercles, d'Ami au Sang, du plus proche au plus lointain, nommés par l'annuaire — jamais une feuille sans
 * personne à choisir. Une personne que l'annuaire ne nomme pas n'est pas proposée.
 */
public object OwnLocationShareCandidates {
    public val FLOOR: RelationLevel = RelationLevel.FRIEND

    public fun make(
        recipients: List<OwnLocationCandidate>,
        links: List<RelationLink>,
        directory: Map<String, CirclePerson>,
    ): List<OwnLocationCandidate> {
        if (recipients.isNotEmpty()) return recipients
        return links
            .filter { it.effectiveLevel >= FLOOR }
            .mapNotNull { link ->
                directory[link.userId]?.let { OwnLocationCandidate(link.userId, it.name, link.effectiveLevel, it.avatarUrl, it.username) }
            }
            .sortedWith(compareByDescending<OwnLocationCandidate> { it.circle }.thenBy { it.name.lowercase() })
    }

    /** Qui me voit, comme candidats : la feuille règle le partage avec eux ; « Quelqu'un » n'est que le dernier recours. */
    public fun ofViewers(viewers: List<OwnLocationViewer>, someone: String): List<OwnLocationCandidate> =
        viewers.map { OwnLocationCandidate(it.userId, it.name ?: someone, it.circle, it.avatarUrl, it.username) }

    /** Les identifiants de mes cercles d'Ami au Sang, que l'annuaire doit nommer. */
    public fun circleIds(links: List<RelationLink>): List<String> = links.filter { it.effectiveLevel >= FLOOR }.map { it.userId }
}

/** Une personne qui voit ma position : son nom (`null` si l'annuaire ne la connaît pas), ce qu'elle voit, jusqu'à quand. */
public data class OwnLocationViewer(
    val userId: String,
    val name: String?,
    val avatarUrl: String?,
    val precision: SharedLocationPrecision,
    val untilMillis: Long,
    val circle: RelationLevel?,
    val username: String? = null,
)

/**
 * « QUI ME VOIT » (iso `UnifiedMapViewerRecipients`, #21560) : chaque destinataire de mon partage en cours, nommé par
 * l'annuaire de mes cercles, avec la précision qu'il voit, son échéance et son cercle. Une échéance passée n'y est plus.
 */
public object OwnLocationViewers {
    public fun of(
        roster: SharedLocationRoster,
        nowMillis: Long,
        directory: Map<String, CirclePerson>,
        links: List<RelationLink>,
    ): List<OwnLocationViewer> {
        val live = roster.pruned(nowMillis)
        val circles = links.associate { it.userId.lowercase() to it.effectiveLevel }
        return live.recipients.mapNotNull { recipient ->
            val entry = live.entry(recipient.userId) ?: return@mapNotNull null
            val person = directory[recipient.userId] ?: directory.entries.firstOrNull { it.key.lowercase() == recipient.userId }?.value
            OwnLocationViewer(
                userId = recipient.userId,
                name = person?.name,
                avatarUrl = person?.avatarUrl,
                precision = entry.precision,
                untilMillis = entry.untilMillis,
                circle = circles[recipient.userId],
                username = person?.username,
            )
        }
    }
}
