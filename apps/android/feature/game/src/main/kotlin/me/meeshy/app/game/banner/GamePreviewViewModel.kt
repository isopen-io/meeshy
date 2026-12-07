package me.meeshy.app.game.banner

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.meeshy.sdk.game.GameDevicePrefsStore
import me.meeshy.sdk.game.UserGameRepository
import me.meeshy.sdk.model.friend.FriendPreviewGame
import me.meeshy.sdk.model.game.UserGameProfileResponse
import me.meeshy.sdk.session.AccountFence
import me.meeshy.sdk.session.AccountTicket

/** Ce qui nourrit le bloc jeu d'une carte de personne — isolé pour que les tests le pilotent à la main. */
internal class GamePreviewSources(
    val cached: suspend (userId: String) -> UserGameProfileResponse?,
    val load: suspend (userId: String) -> UserGameProfileResponse?,
    val hidden: Flow<Boolean>,
    val hiddenNow: () -> Boolean,
    val ticket: () -> AccountTicket,
    val isCurrent: (AccountTicket) -> Boolean,
)

/**
 * **Le jeu d'une personne, lu pour sa carte d'aperçu** (vue Amis v3, K3, #22741) — même discipline que
 * [GameBannerBadgeViewModel] : le cache d'abord, puis `GET /users/:userId/game`, qui REMPLACE tout (un refus efface le
 * bloc) ; rien sous « Jeu masqué » ; une lecture appartient au compte qui l'a faite. UNE lecture par carte ouverte,
 * jamais une par ligne de liste. Ce qui se peint est décidé par la loi pure [FriendPreviewGame.of].
 */
@HiltViewModel
class GamePreviewViewModel internal constructor(private val sources: GamePreviewSources) : ViewModel() {

    @Inject
    constructor(repository: UserGameRepository, prefs: GameDevicePrefsStore, fence: AccountFence) : this(
        GamePreviewSources(
            cached = { repository.cached(it) },
            load = { repository.load(it) },
            hidden = prefs.prefs.map { it.hidden },
            hiddenNow = { prefs.current().hidden },
            ticket = { fence.ticket() },
            isCurrent = { fence.isCurrent(it) },
        ),
    )

    private data class Reads(val ticket: AccountTicket, val games: Map<String, UserGameProfileResponse?> = emptyMap())

    private val reads = MutableStateFlow(Reads(sources.ticket()))
    private val loading = mutableSetOf<Pair<AccountTicket, String>>()
    private val hidden: StateFlow<Boolean> =
        sources.hidden.distinctUntilChanged().stateIn(viewModelScope, SharingStarted.Eagerly, sources.hiddenNow())

    /** Le bloc à peindre pour [userId] : rien sous « Jeu masqué », rien tant que le serveur n'a rien servi à montrer. */
    fun observe(userId: String): Flow<FriendPreviewGame?> =
        combine(reads, hidden) { read, isHidden ->
            FriendPreviewGame.of(read.games[userId]?.takeIf { sources.isCurrent(read.ticket) }, userId, isHidden)
        }.distinctUntilChanged()

    /** Lit la personne : le disque, puis le réseau. Une lecture déjà en cours pour elle n'est pas doublée. */
    fun ensureLoaded(userId: String) {
        if (userId.isBlank() || hidden.value) return
        val ticket = sources.ticket()
        reads.update { if (it.ticket == ticket) it else Reads(ticket) }
        val request = ticket to userId
        if (!loading.add(request)) return
        viewModelScope.launch {
            try {
                if (reads.value.games[userId] == null) sources.cached(userId)?.let { record(ticket, userId, it) }
                record(ticket, userId, sources.load(userId))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Une lecture qui échoue laisse ce qui est peint : jamais un bloc inventé.
            } finally {
                loading.remove(request)
            }
        }
    }

    private fun record(ticket: AccountTicket, userId: String, game: UserGameProfileResponse?) {
        if (!sources.isCurrent(ticket)) return
        reads.update { if (it.ticket == ticket) it.copy(games = it.games + (userId to game)) else it }
    }
}
