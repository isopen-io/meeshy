package me.meeshy.sdk.model.friend

import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ConversationEngagementSnapshot
import me.meeshy.sdk.model.PresenceLastSeen
import me.meeshy.sdk.model.PresenceLabels
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.interlocutor
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.RelationLink

/** Un élément de la ligne de détail d'un ami (vue Amis v2, A6), dans l'ordre où il se lit. */
public sealed interface FriendRowDetailPart {
    /** Le type de lien : glyphe et nom du niveau (Sang, Proche, Ami, Connaissance). */
    public data class Link(val level: RelationLevel) : FriendRowDetailPart

    /** La distance que la passerelle sert pour un Sang qui la partage (« à 3,2 km »). */
    public data object Distance : FriendRowDetailPart

    /** « Vu il y a … » : seulement quand la personne n'est pas en ligne, et seulement si l'instant est servi. */
    public data class LastSeen(val since: PresenceLastSeen) : FriendRowDetailPart
}

/**
 * LA LIGNE D'UN AMI (vue Amis v2, #22466) — ce qu'elle montre, décidé ici et testé sans Compose. Un élément ne s'affiche
 * QUE si sa donnée est servie : donnée absente, élément absent, jamais deviné.
 *
 * - Plus de texte « En ligne » (A7) : le point vert le dit ; la phrase TalkBack le garde.
 * - Ligne de détail (A6) : type de lien · distance (un Sang qui la partage) · « Vu il y a … » hors ligne. « Hors ligne »
 *   se lit ici « pas en ligne » (pas de point vert) : un ami absent (point orange) dit depuis quand, comme la maquette.
 */
public object FriendRowLaw {

    /** Le niveau qui se nomme sur la ligne : de Connaissance à Sang. En deçà (Communauté, Public), rien. */
    public fun shownLink(level: RelationLevel?): RelationLevel? = level?.takeIf { it >= RelationLevel.ACQUAINTANCE }

    /**
     * La distance s'écrit quand elle est servie, pour un Sang : la passerelle ne la sert qu'à lui ; un niveau CONNU qui
     * n'est plus Sang (lien baissé, effacement pas encore reçu) la retire, un niveau encore inconnu ne la cache pas.
     */
    public fun showsDistance(hasServedDistance: Boolean, level: RelationLevel?): Boolean =
        hasServedDistance && (level == null || level == RelationLevel.BLOOD)

    /** « Vu il y a … » : jamais en ligne, jamais sans instant servi, jamais pour une activité de moins d'une minute. */
    public fun lastSeen(presence: PresenceState?, lastActiveAt: String?, nowMillis: Long): PresenceLastSeen? {
        if (presence == PresenceState.ONLINE) return null
        val at = isoToEpochMillisOrNull(lastActiveAt) ?: return null
        return PresenceLabels.lastSeen(at, nowMillis).takeUnless { it == PresenceLastSeen.Online }
    }

    /** La ligne de détail, dans l'ordre : lien · distance · vu il y a. Vide quand rien n'est servi. */
    public fun detail(
        level: RelationLevel?,
        hasServedDistance: Boolean,
        presence: PresenceState?,
        lastActiveAt: String?,
        nowMillis: Long,
    ): List<FriendRowDetailPart> = listOfNotNull(
        shownLink(level)?.let(FriendRowDetailPart::Link),
        FriendRowDetailPart.Distance.takeIf { showsDistance(hasServedDistance, level) },
        lastSeen(presence, lastActiveAt, nowMillis)?.let(FriendRowDetailPart::LastSeen),
    )

    /**
     * Le libellé TalkBack de la ligne (A9), dans l'ordre de la maquette : nom, cercle, présence (et depuis quand), flamme,
     * distance, batterie, écoute — seulement ce qui est affiché. Chaque morceau arrive déjà traduit ; un morceau absent ou
     * blanc ne se dit pas.
     */
    public fun speech(
        name: String,
        circle: String? = null,
        presence: String? = null,
        lastSeen: String? = null,
        flame: String? = null,
        distance: String? = null,
        battery: String? = null,
        listening: String? = null,
    ): String = listOf(name, circle, presence, lastSeen, flame, distance, battery, listening)
        .mapNotNull { part -> part?.trim()?.takeIf { it.isNotEmpty() } }
        .joinToString(SPEECH_SEPARATOR)

    public const val SPEECH_SEPARATOR: String = ", "
}

/**
 * LA FLAMME D'AMITIÉ (A4, D2) — la série de la conversation DIRECTE avec un ami, lue du cache des conversations (aucune
 * requête par ligne). La passerelle sert `streakDays` et `day` (`viewerEngagement`) ; le socket peut en pousser un plus
 * récent au magasin ([held]). Rien n'est calculé ici, hormis la relecture au jour civil du lecteur (`forDay`).
 */
public object FriendStreaks {

    /**
     * La série de chaque ami, par identifiant : pour chaque direct du cache, l'instantané le plus récent (servi par la
     * liste ou tenu par le magasin) ramené à [today] ; deux directs avec la même personne (le chiffré et le lisible)
     * donnent la plus longue série. Un instantané sans aucun point n'a rien à dire.
     */
    public fun byFriend(
        conversations: List<ApiConversation>,
        readerId: String?,
        today: String,
        held: Map<String, ConversationEngagementSnapshot> = emptyMap(),
    ): Map<String, ConversationEngagementSnapshot> {
        val out = HashMap<String, ConversationEngagementSnapshot>()
        for (conversation in conversations) {
            val peer = conversation.interlocutor(readerId)?.userId ?: continue
            val snapshot = freshest(conversation.id, conversation.viewerEngagement, held[conversation.id])
                ?.takeIf { it.totalPoints > 0 }
                ?.forDay(today)
                ?: continue
            val kept = out[peer]
            if (kept == null || ranksAbove(snapshot, kept)) out[peer] = snapshot
        }
        return out
    }

    /** Le nombre de jours que la flamme affiche, ou `null` : aucune série en cours (`HeaderFlameVisibility`). */
    public fun shownDays(snapshot: ConversationEngagementSnapshot?): Int? = snapshot?.streakDays?.takeIf { it > 0 }

    /**
     * Une flamme À TENIR aujourd'hui (D2) : la série court encore (son dernier geste date d'hier) mais personne ne l'a
     * entretenue aujourd'hui. RÈGLE DÉDUITE de la donnée servie, documentée : `streakDays > 0` une fois relue au jour du
     * lecteur, et `day` différent de [today]. [snapshot] est déjà relu au jour ([byFriend]).
     */
    public fun isDueToday(snapshot: ConversationEngagementSnapshot?, today: String): Boolean =
        snapshot != null && snapshot.streakDays > 0 && snapshot.day != today

    /** Au moins une flamme d'amitié à tenir aujourd'hui, parmi les séries de mes amis. */
    public fun anyDueToday(byFriend: Map<String, ConversationEngagementSnapshot>, friendIds: Set<String>, today: String): Boolean =
        byFriend.any { (id, snapshot) -> id in friendIds && isDueToday(snapshot, today) }

    private fun freshest(
        conversationId: String,
        served: ConversationEngagementSnapshot?,
        held: ConversationEngagementSnapshot?,
    ): ConversationEngagementSnapshot? {
        val offered = served?.takeIf { it.conversationId == conversationId }
        val stored = held?.takeIf { it.conversationId == conversationId }
        return when {
            offered != null && stored != null -> if (offered.isFresherThan(stored)) offered else stored
            else -> offered ?: stored
        }
    }

    private fun ranksAbove(candidate: ConversationEngagementSnapshot, kept: ConversationEngagementSnapshot): Boolean =
        candidate.streakDays > kept.streakDays ||
            (candidate.streakDays == kept.streakDays && candidate.isFresherThan(kept))
}

/**
 * Ce que l'écran des amis sait de chaque ami EN PLUS de la personne servie (vue Amis v2) : le niveau de cercle (le cache
 * des liens, `GET /relations`) et la série de notre conversation directe ([FriendStreaks.byFriend]). Lu une fois pour
 * toute la liste, jamais par ligne. Vide (cache froid, aperçu, test) : la ligne se rend sans pastille ni flamme.
 */
public data class FriendRowSignals(
    val levels: Map<String, RelationLevel> = emptyMap(),
    val streaks: Map<String, ConversationEngagementSnapshot> = emptyMap(),
) {
    public fun levelOf(userId: String): RelationLevel? = levels[userId]

    /** Les jours de flamme à montrer à côté du nom (A4), ou `null` : aucune série en cours. */
    public fun flameDays(userId: String): Int? = FriendStreaks.shownDays(streaks[userId])

    public companion object {
        public val None: FriendRowSignals = FriendRowSignals()

        /** Le niveau EFFECTIF de chaque lien, par personne. */
        public fun levelsOf(links: List<RelationLink>): Map<String, RelationLevel> =
            links.associate { it.userId to it.effectiveLevel }
    }
}
