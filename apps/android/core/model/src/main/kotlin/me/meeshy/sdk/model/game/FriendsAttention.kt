package me.meeshy.sdk.model.game

import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.relation.CircleAttention
import me.meeshy.sdk.model.relation.CircleSignal

/**
 * **Ce que le bouton Amis porte** (#21586, #21604, #22737) — un chiffre pour ce qui attend dans la vue Amis
 * (demandes, invitation en duo, nouveaux amis suggérés #26118),
 * et, dans la pastille de coin, l'icône de chaque cercle qui m'attend ([circles], du plus élevé au plus bas).
 *
 * Miroir de `friendsAttention` (`packages/shared/utils/friends-attention.ts`) et de `FriendsAttention` iOS
 * (`packages/MeeshySDK/.../Game/FriendsAttention.swift`), rejoué sur les mêmes cas. Le client ne recalcule AUCUNE règle :
 * le compte des demandes vient du cache des relations (une montée de cercle proposée est une demande, elle y est déjà),
 * le duo vient du bloc `game` servi par la passerelle. « Jeu masqué » retire le duo, jamais les demandes. Aucun bloc
 * (cache vide, ancien serveur) : les demandes seules. Le bouton ne porte plus aucune flamme : la flamme est l'icône du
 * Proche, et les séries se lisent dans les lignes d'amis.
 */
public data class FriendsAttention(
    /** Les demandes reçues qui attendent une réponse. */
    val requests: Int,
    /** Une invitation en duo attend MA réponse. */
    val duoInvitation: Boolean,
    /** Un duo est en cours et ma part reste à faire. */
    val play: Boolean,
    /** Les cercles qui m'attendent ([CircleAttention.signals]) ; vide, la pastille de coin ne porte rien. */
    val circles: List<CircleSignal> = emptyList(),
    /** Les personnes proposées depuis la dernière ouverture de la vue Amis (#26118). */
    val newSuggestions: Int = 0,
) {
    /** Le chiffre de la pastille : ce qui attend dans la vue Amis. Les cercles ne s'y ajoutent jamais. */
    val count: Int get() = requests + (if (duoInvitation) 1 else 0) + newSuggestions

    /** La phrase dite : [base] nomme le bouton et ses demandes, puis l'invitation en duo, puis les raisons des cercles. */
    public fun spoken(base: String, invited: String, reasons: List<String> = emptyList()): String =
        base + (if (duoInvitation) invited else "") + reasons.joinToString("")

    public companion object {
        public val None: FriendsAttention = FriendsAttention(requests = 0, duoInvitation = false, play = false)

        /** La loi, sur la seule part du bloc `duo` qu'elle lit. */
        public fun of(pendingRequests: Int, status: DuoBlockStatus, role: DuoActor?, mineDone: Boolean?): FriendsAttention =
            FriendsAttention(
                requests = pendingRequests.coerceAtLeast(0),
                duoInvitation = status == DuoBlockStatus.Invited && role == DuoActor.Invitee,
                play = status == DuoBlockStatus.Active && mineDone == false,
            )

        public fun of(pendingRequests: Int, duo: GameDuoBlock?, gameHidden: Boolean): FriendsAttention {
            if (gameHidden || duo == null) return None.copy(requests = pendingRequests.coerceAtLeast(0))
            return of(pendingRequests, duo.status, duo.role, duo.progress?.mineDone)
        }

        /** Le jour (`AAAA-MM-JJ`) de la proposition la plus récente : ce que l'ouverture de la vue Amis retient. */
        public fun newestSuggestionDay(suggestions: List<FriendSuggestion>): String? =
            suggestions.mapNotNull { it.suggestedOn }.maxOrNull()

        /**
         * Combien de personnes ont été proposées depuis [seenDay]. Vue Amis jamais ouverte : seules les plus récentes
         * comptent, pour qu'une file déjà longue ne s'annonce pas d'un bloc. Une personne sans jour ne s'annonce pas.
         */
        public fun newSuggestionCount(suggestions: List<FriendSuggestion>, seenDay: String?): Int {
            val newest = newestSuggestionDay(suggestions) ?: return 0
            return suggestions.count { person ->
                val day = person.suggestedOn
                day != null && if (seenDay == null) day == newest else day > seenDay
            }
        }
    }
}
