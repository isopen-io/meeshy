package me.meeshy.sdk.model.game

/**
 * **Le bandeau du joueur est-il là, et pour combien de temps ?** (#9536, #17366, #21093) — la décision que
 * `PlayerBannerStore` iOS (`lingering`, `openingRemaining`, `recall()`, `closeOpeningIfDue()`, `appCameBack()`) et l'hôte
 * du bandeau web prennent, posée en loi PURE : aucune horloge, aucun minuteur. L'hôte lui donne l'instant et les
 * lectures du bloc servi ([read]), dort [remainingMs], puis demande [closedIfDue].
 *
 * - L'ouverture de l'app le tient [GamePlayerBannerOpening.LINGERS_MS] ; une vraie absence le rouvre ([cameBack]).
 * - Ensuite, ce qui vient de naître entre deux lectures ([GameBannerRecall]) le rappelle [GameBannerRecall.DURATION_MS] ;
 *   tirer la liste aussi ([recalled]). Pendant l'ouverture, un rappel ne raccourcit rien.
 * - « Jeu masqué » : l'hôte lit un moment `null` ([GameBannerMoment.of]) et passe `hidden` au rappel — rien ne revient.
 *
 * [generation] compte les ouvertures et les rappels : la minuterie de l'hôte repart quand il change.
 */
public data class GamePlayerBannerPresence(
    val opening: GamePlayerBannerOpening,
    val lingering: Boolean = true,
    /** La fin du rappel en cours ; `null` hors rappel. */
    val recallUntilMs: Long? = null,
    val generation: Int = 0,
    /** La dernière lecture du bloc servi, d'où naît le rappel suivant ; `null` avant la première, ou sous « Jeu masqué ». */
    val moment: GameBannerMoment? = null,
) {

    /** Ce qu'il reste au bandeau avant de s'en aller : l'ouverture, ou le rappel s'il dure plus longtemps. */
    public fun remainingMs(nowMs: Long): Long =
        maxOf(opening.remainingMs(nowMs), recallUntilMs?.let { (it - nowMs).coerceAtLeast(0L) } ?: 0L)

    /** La minuterie a sonné : si l'ouverture et le rappel sont bien terminés, le bandeau n'a plus lieu d'être. */
    public fun closedIfDue(nowMs: Long): GamePlayerBannerPresence {
        if (!lingering || opening.isOpen(nowMs) || (recallUntilMs ?: Long.MIN_VALUE) > nowMs) return this
        return copy(lingering = false, recallUntilMs = null)
    }

    /** Le bandeau revient quelques secondes ; un second rappel relance les secondes. */
    public fun recalled(nowMs: Long, hidden: Boolean): GamePlayerBannerPresence {
        if (hidden || (lingering && opening.isOpen(nowMs))) return this
        return copy(lingering = true, recallUntilMs = nowMs + GameBannerRecall.DURATION_MS, generation = generation + 1)
    }

    /** Une lecture du bloc servi : ce qui vient d'y naître rappelle le bandeau. */
    public fun read(next: GameBannerMoment?, nowMs: Long): GamePlayerBannerPresence {
        val reason = GameBannerRecall.reason(moment, next)
        val adopted = copy(moment = next)
        return if (reason == null) adopted else adopted.recalled(nowMs, hidden = false)
    }

    /** L'app passe à l'arrière-plan. */
    public fun wentAway(nowMs: Long): GamePlayerBannerPresence = copy(opening = opening.wentAway(nowMs))

    /**
     * L'app revient : après une vraie absence, le bandeau se rouvre ; sinon rien ne se rouvre, et s'il a fait son temps
     * pendant l'absence, il s'en va tout de suite (la minuterie de l'hôte ne compte pas le temps où l'appareil dort).
     */
    public fun cameBack(nowMs: Long): GamePlayerBannerPresence {
        if (opening.reopensOnReturn(nowMs)) {
            return copy(opening = opening.cameBack(nowMs), lingering = true, recallUntilMs = null, generation = generation + 1)
        }
        return copy(opening = opening.cameBack(nowMs)).closedIfDue(nowMs)
    }

    public companion object {
        /** Le bandeau tel que l'app le trouve à son démarrage : ouvert, sans lecture. */
        public fun launched(nowMs: Long): GamePlayerBannerPresence =
            GamePlayerBannerPresence(opening = GamePlayerBannerOpening(openedAtMs = nowMs))
    }
}

/**
 * **Où et quand le bandeau du haut est celui du joueur** — miroir de `PlayerBannerPlacement.shows` iOS : l'appel prime,
 * puis l'audio ; le bandeau n'a la place que quand ni l'un ni l'autre ne la prend ([free]), sur un écran principal
 * ([hosted]), jeu visible, et tant que l'ouverture ou un rappel le tient ([lingering]).
 */
public object GamePlayerBannerPlacement {
    public fun shows(hosted: Boolean, free: Boolean, hidden: Boolean, lingering: Boolean): Boolean =
        hosted && free && !hidden && lingering
}
