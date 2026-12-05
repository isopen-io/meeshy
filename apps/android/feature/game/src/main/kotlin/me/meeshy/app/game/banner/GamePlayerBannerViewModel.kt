package me.meeshy.app.game.banner

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import java.util.UUID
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
import me.meeshy.sdk.game.GameGestureRepository
import me.meeshy.sdk.game.GameRealtimeApplier
import me.meeshy.sdk.game.GameWriteOutcome
import me.meeshy.sdk.model.game.GameBannerMoment
import me.meeshy.sdk.model.game.ChestClaimResponse
import me.meeshy.sdk.model.game.ChestStatus
import me.meeshy.sdk.model.game.GameBlock
import me.meeshy.sdk.model.game.GameOptimistic
import me.meeshy.sdk.model.game.GamePlayerBanner
import me.meeshy.sdk.model.game.GamePlayerBannerBackdrop
import me.meeshy.sdk.model.game.GamePlayerBannerSheen
import me.meeshy.sdk.model.game.GamePlayerBannerPresence
import me.meeshy.sdk.model.game.GameRefusalLaw
import me.meeshy.sdk.model.game.GameState
import me.meeshy.sdk.session.SessionRepository

/** Ce que l'hôte du bandeau lit : le bandeau, s'il a quelque chose à dire, et si sa présence le tient. */
data class GamePlayerBannerUiState(
    val banner: GamePlayerBanner? = null,
    val lingering: Boolean = true,
    /** Compte les ouvertures et les rappels : la minuterie de l'hôte repart quand il change. */
    val generation: Int = 0,
    val hidden: Boolean = false,
    /** Le gain de l'Offrande ouverte sur le bandeau (#21717), dit quelques secondes à la place de la pièce ; `null` sinon. */
    val offeringReward: Int? = null,
    /** Compte les niveaux franchis sous les yeux du joueur : l'hôte fait passer le reflet sur l'anneau quand il change. */
    val sheen: Int = 0,
    /** La bannière de profil du joueur, posée en translucide sous les informations (#9536, #21585) ; `null` sinon. */
    val backdrop: String? = null,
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
 * - L'Offrande prête s'ouvre SUR le bandeau ([openOffering], #21717) : capturer, appliquer en local, envoyer, restaurer
 *   sur un refus ; le gain servi se pose à la place de la pièce.
 * - Un niveau franchi fait passer le reflet sur l'anneau ([GamePlayerBannerSheen]) ; la bannière de profil du joueur se
 *   pose dessous en translucide ([GamePlayerBannerBackdrop]) — #21585.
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
    private val claimChest: suspend (requestId: String) -> GameWriteOutcome<ChestClaimResponse>,
    private val newRequestId: () -> String,
    profileBanner: Flow<String?> = flowOf(null),
) : ViewModel() {

    @Inject
    constructor(
        engagement: EngagementProgressRepository,
        applier: GameRealtimeApplier,
        prefs: GameDevicePrefsStore,
        gestures: GameGestureRepository,
        session: SessionRepository,
    ) : this(
        cachedGame = engagement.observeCachedGame(),
        servedGame = applier.applied.map { it.block },
        revalidate = { engagement.refresh() },
        prefs = prefs,
        now = System::currentTimeMillis,
        claimChest = gestures::claimChest,
        newRequestId = { UUID.randomUUID().toString() },
        profileBanner = session.currentUser.map { it?.banner },
    )

    private val presence = MutableStateFlow(GamePlayerBannerPresence.launched(now()))
    private val game = MutableStateFlow<GameBlock?>(null)
    private val offeringReward = MutableStateFlow<Int?>(null)
    private val sheen = MutableStateFlow(0)

    /** UN identifiant par intention (#5743) : un second toucher après une coupure rejoue la même demande. */
    private var offeringRequestId: String? = null
    private var openingOffering = false

    private val hidden: StateFlow<Boolean> = prefs.prefs
        .map { it.hidden }
        .distinctUntilChanged()
        .stateIn(viewModelScope, SharingStarted.Eagerly, prefs.current().hidden)

    private val surface: Flow<Pair<Int, String?>> =
        combine(sheen, profileBanner.map(GamePlayerBannerBackdrop::of)) { passes, backdrop -> passes to backdrop }

    val state: StateFlow<GamePlayerBannerUiState> = combine(game, presence, hidden, offeringReward, surface) { block, held, isHidden, reward, (passes, backdrop) ->
        GamePlayerBannerUiState(
            banner = block?.takeIf { !isHidden }?.let(GamePlayerBanner::make),
            lingering = held.lingering,
            generation = held.generation,
            hidden = isHidden,
            offeringReward = reward?.takeIf { !isHidden },
            sheen = passes,
            backdrop = backdrop?.takeIf { !isHidden },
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

    /**
     * Le geste de la fiche du Rêve, sans la quitter (iOS `PlayerBannerStore.openOffering`) : l'Offrande quitte le bandeau
     * tout de suite, le gain servi se pose, un refus la rend prête, et la relecture rend la vérité. Deux touchers rapides
     * n'envoient qu'une demande ; une Offrande qui n'est plus prête, ou un jeu masqué, n'en envoie aucune.
     */
    fun openOffering() {
        val before = game.value
        if (openingOffering || hidden.value || before == null || before.chest.status != ChestStatus.Ready) return
        openingOffering = true
        ownGesture(GameOptimistic.afterChestOpening(GameState(before, meesh = null)).game)
        val requestId = offeringRequestId ?: newRequestId().also { offeringRequestId = it }
        viewModelScope.launch {
            try {
                when (val outcome = claimChest(requestId)) {
                    is GameWriteOutcome.Done -> {
                        offeringRequestId = null
                        val response = outcome.value
                        val opened = GameState(game.value ?: before, meesh = null)
                        val served = response.score?.let { GameOptimistic.withChestReward(opened, response.reward, it, response.starFragments) }
                        ownGesture(served?.game ?: opened.game)
                        offeringReward.value = response.reward.points
                    }
                    is GameWriteOutcome.Refused -> {
                        if (GameRefusalLaw.releasesId(outcome.code)) offeringRequestId = null
                        ownGesture(before)
                    }
                }
            } finally {
                openingOffering = false
            }
            refreshSilently()
        }
    }

    /** Le gain a été dit : la place revient au bandeau ordinaire. */
    fun clearOfferingReward() {
        offeringReward.value = null
    }

    /** Une lecture : le bandeau la montre, et ce qui vient d'y naître le rappelle. `null` (compte vidé, jeu masqué) l'efface. */
    private fun adopt(block: GameBlock?) {
        if (openingOffering) return
        show(block)
        presence.update { it.read(GameBannerMoment.of(block, hidden = hidden.value), now()) }
    }

    /** Un état que le bandeau a produit lui-même : il le montre, sans se rappeler pour son propre geste. */
    private fun ownGesture(block: GameBlock) {
        show(block)
        presence.update { it.copy(moment = GameBannerMoment.of(block, hidden = hidden.value)) }
    }

    /** Le bloc que le bandeau montre désormais ; un niveau franchi sous les yeux du joueur fait passer le reflet. */
    private fun show(block: GameBlock?) {
        val before = game.value?.let(GamePlayerBanner::make)
        game.value = block
        if (!hidden.value && GamePlayerBannerSheen.plays(before, block?.let(GamePlayerBanner::make))) sheen.update { it + 1 }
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
