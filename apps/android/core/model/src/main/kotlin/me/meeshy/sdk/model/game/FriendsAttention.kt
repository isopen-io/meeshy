package me.meeshy.sdk.model.game

/**
 * **Ce que la pastille du bouton Amis porte** (#21586, #21604) — un chiffre pour ce qui attend une réponse dans la vue
 * Amis, une flamme sans chiffre pour le jeu entre amis.
 *
 * Miroir de `friendsAttention` (`packages/shared/utils/friends-attention.ts`) et de `FriendsAttention` iOS
 * (`packages/MeeshySDK/.../Game/FriendsAttention.swift`), rejoué sur les mêmes cas. Le client ne recalcule AUCUNE règle :
 * le compte des demandes vient du cache des relations (une montée de cercle proposée est une demande, elle y est déjà),
 * le duo vient du bloc `game` servi par la passerelle. « Jeu masqué » retire le duo, jamais les demandes. Aucun bloc
 * (cache vide, ancien serveur) : les demandes seules.
 */
public data class FriendsAttention(
    /** Les demandes reçues qui attendent une réponse. */
    val requests: Int,
    /** Une invitation en duo attend MA réponse. */
    val duoInvitation: Boolean,
    /** Un duo est en cours et ma part reste à faire. */
    val play: Boolean,
    /**
     * Une flamme d'amitié reste à tenir aujourd'hui (vue Amis v2, D2) : une série de conversation directe avec un ami
     * court encore et personne ne l'a entretenue aujourd'hui (`FriendStreaks.isDueToday`, règle déduite de la donnée
     * servie). Android seul la porte pour l'instant : les miroirs web et iOS la rejoignent par leurs lots.
     */
    val streakDue: Boolean = false,
) {
    /** Le chiffre de la pastille : ce qui attend une réponse. La flamme ne s'y ajoute jamais. */
    val count: Int get() = requests + if (duoInvitation) 1 else 0

    /** La flamme ambre sans chiffre (D2) : seulement quand rien n'attend de réponse et qu'une flamme est à tenir. */
    val showsStreakFlame: Boolean get() = streakDue && count == 0

    /**
     * La phrase dite : [base] nomme le bouton et ses demandes, chaque signal du duo s'y ajoute à la suite, puis la flamme
     * à tenir quand elle se montre.
     */
    public fun spoken(base: String, invited: String, playing: String, streak: String = ""): String =
        base + (if (duoInvitation) invited else "") + (if (play) playing else "") + (if (showsStreakFlame) streak else "")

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
    }
}
