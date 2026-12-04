package me.meeshy.app.game.banner

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.engagement.EngagementProgressRepository
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.game.GameRealtimeApplier
import me.meeshy.sdk.model.game.GameBannerMoment
import me.meeshy.sdk.model.game.GameBlock
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBannerPresence

/** Ce que l'hôte du bandeau lit : le bandeau, s'il a quelque chose à dire, et si sa présence le tient. */
data class GamePlayerBannerUiState(
    val banner: GamePlayerBanner? = null,
    val lingering: Boolean = true,
    /** Compte les ouvertures et les rappels : la minuterie de l'hôte repart quand il change. */
    val generation: Int = 0,
    val hidden: Boolean = false,
) {
    /** Le bandeau a de quoi se montrer, et l'ouverture ou un rappel le tient ; l'hôte y ajoute la place libre. */
    val wantsToShow: Boolean get() = banner != null && lingering && !hidden
}

/**
 * **Le bandeau du joueur, vivant** (#18230, #21581) — le magasin que `PlayerBannerStore` iOS
 * (`apps/ios/Meeshy/Features/Game/PlayerBannerHost.swift`) tient pour son emplacement du haut.
 *
 * - CACHE D'ABORD : le bloc `game` se lit au disque de la progression ([EngagementProgressRepository.observeCachedGame],
 *   la clé de « Ma Légende »), sans réseau ; Progression, la frappe ou la revalidation du menu l'écrivent, le bandeau le
 *   suit. Un cache vide ne peint rien.
 * - `game:updated` ([GameRealtimeApplier.applied]) : l'état changé ailleurs arrive sans requête.
 * - Quand il paraît, revient et s'en va : [GamePlayerBannerPresence], la loi pure ; ce magasin lui donne l'instant.
 *   Ce qui naît entre deux lectures (acte, Offrande prête, Flamme à risque) le rappelle cinq secondes.
 * - « Jeu masqué » : ni bandeau, ni lecture, ni rappel.
 *
 * Il vit au niveau de l'activité (la racine le pose une fois) : changer d'onglet ou ouvrir un fil ne le recrée pas.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@HiltViewModel
class GamePlayerBannerViewModel internal constructor(
    cachedGame: Flow<GameBlock?>,
    servedGame: Flow<GameBlock>,
    private val revalidate: suspend () -> Unit,
    prefs: GameDevicePrefsStore,
    private val now: () -> Long,
) : ViewModel() {

    @Inject
    constructor(
        engagement: EngagementProgressRepository,
        applier: GameRealtimeApplier,
        prefs: GameDevicePrefsStore,
    ) : this(
        cachedGame = engagement.observeCachedGame(),
        servedGame = applier.applied.map { it.block },
        revalidate = { engagement.refresh() },
        prefs = prefs,
        now = System::currentTimeMillis,
    )

    private val presence = MutableStateFlow(GamePlayerBannerPresence.launched(now()))
    private val game = MutableStateFlow<GameBlock?>(null)

    private val hidden: StateFlow<Boolean> = prefs.prefs
        .map { it.hidden }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.Eagerly, prefs.current().hidden)

    val state: StateFlow<GamePlayerBannerUiState> = combine(game, presence, hidden) { block, held, isHidden ->
        GamePlayerBannerUiState(
            banner = block?.takeIf { !isHidden }?.let(GamePlayerBanner::make),
            lingering = held.lingering,
            generation = held.generation,
            hidden = isHidden,
        )
    }.distinctUntilChanged().stateIn(viewModelScope, SharingStarted.Eagerly, GamePlayerBannerUiState(hidden = hidden.value))

    init {
        viewModelScope.launch {
            hidden.flatMapLatest { isHidden -> if (isHidden) flowOf(null) else merge(cachedGame, servedGame) }
                .collect(::adopt)
        }
    }

    /** Ce qu'il reste au bandeau avant de s'en aller ; l'hôte dort ce temps-là, puis appelle [closeIfDue]. */
    fun remainingMs(): Long = presence.value.remainingMs(now())

    /** La minuterie a sonné : si l'ouverture et le rappel sont terminés, le bandeau n'a plus lieu d'être. */
    fun closeIfDue() = presence.update { it.closedIfDue(now()) }

    /** Le bandeau revient quelques secondes (#17366) — jamais sous « Jeu masqué ». */
    fun recall() = presence.update { it.recalled(now(), hidden = hidden.value) }

    /** L'app passe à l'arrière-plan. */
    fun appWentAway() = presence.update { it.wentAway(now()) }

    /** L'app revient : après une vraie absence le bandeau se rouvre, et le jeu se relit en silence. */
    fun appCameBack() {
        val before = presence.value
        presence.update { it.cameBack(now()) }
        if (presence.value.generation != before.generation && !hidden.value) refreshSilently()
    }

    /** Une lecture : le bandeau la montre, et ce qui vient d'y naître le rappelle. `null` (compte vidé, jeu masqué) l'efface. */
    private fun adopt(block: GameBlock?) {
        game.value = block
        presence.update { it.read(GameBannerMoment.of(block, hidden = hidden.value), now()) }
    }

    /** Une relecture qui échoue ne retire RIEN : le bandeau garde ce qu'il montre. */
    private fun refreshSilently() {
        viewModelScope.launch {
            try {
                revalidate()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                Unit
            }
        }
    }
}
