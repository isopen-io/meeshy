package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import java.text.Collator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import me.meeshy.feature.chat.R
import me.meeshy.sdk.friend.ComposerFriendsSource
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.composer.ComposerPanelQuery
import me.meeshy.sdk.model.composer.ComposerPanelSearchOutcome
import me.meeshy.sdk.model.friend.profileName
import me.meeshy.sdk.model.friend.resolvedName
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.net.NetworkResult
import me.meeshy.ui.component.avatar.LocalAvatarCircleStore
import me.meeshy.ui.component.circles.titleRes
import me.meeshy.ui.component.composer.ComposerDrawerTab
import me.meeshy.ui.component.composer.LocalComposerFriends
import me.meeshy.ui.component.kit.MeeshyAddPanelFilters
import me.meeshy.ui.component.kit.MeeshyAddPanelSearch
import me.meeshy.ui.component.kit.MeeshyChip

/** Les puces de l'onglet Contact (#26246, iOS `ComposerContactsFilter`) : Amis · Contacts · un cercle par cercle où j'ai quelqu'un. */
internal sealed interface ComposerContactsFilter {
    data object Friends : ComposerContactsFilter
    data object Contacts : ComposerContactsFilter
    data class Circle(val level: RelationLevel) : ComposerContactsFilter

    /** Tous les résultats d'une recherche, sans puce : ce qu'ouvre « Chercher partout ». */
    data object Everywhere : ComposerContactsFilter

    val chipId: String
        get() = when (this) {
            Friends -> "friends"
            Contacts -> "contacts"
            is Circle -> "circle:${level.wire}"
            Everywhere -> "everywhere"
        }

    companion object {
        fun available(friendsOffered: Boolean, circles: List<RelationLevel>): List<ComposerContactsFilter> =
            if (friendsOffered) listOf(Friends, Contacts) + circles.map(::Circle) else listOf(Contacts)

        /** Du plus proche au plus large. « Ami » n'en est pas : Amis les montre déjà tous. */
        fun circles(levels: List<RelationLevel?>): List<RelationLevel> =
            (levels.filterNotNull().toSet() - setOf(RelationLevel.FRIEND, RelationLevel.PUBLIC)).sortedDescending()

        fun shown(chosen: ComposerContactsFilter?, available: List<ComposerContactsFilter>): ComposerContactsFilter =
            chosen?.takeIf { it in available } ?: available.firstOrNull() ?: Contacts
    }
}

/** Un ami tel que la liste le montre ; [folded] : ce qu'il offre à la recherche. */
internal class ComposerFriendEntry(val user: FriendRequestUser) {
    val name: String = user.resolvedName.ifBlank { user.username }
    val folded: String = ComposerPanelQuery.haystack(name, user.profileName, user.username)
}

/** Où en est la lecture des amis : en cours, confirmée par le serveur, ou échouée. */
internal enum class ComposerFriendsRead { PENDING, CONFIRMED, FAILED, OFFLINE }

/**
 * Ce que l'onglet Contact sait et montre (#26246) : mes amis, mes cercles, le carnet une fois ouvert à l'app, la puce choisie et
 * la recherche qui s'y ajoute. Il vit avec la barre, au-dessus de la page : les puces du panneau en dépendent.
 */
@Stable
internal class ComposerContactsState(
    val searches: ComposerPanelSearches,
    private val source: ComposerFriendsSource?,
    private val levels: () -> AvatarCircleLevels,
) {
    private var chosen by mutableStateOf<ComposerContactsFilter?>(null)
    var friends by mutableStateOf<List<ComposerFriendEntry>?>(null)
        private set
    var friendsRead by mutableStateOf(ComposerFriendsRead.PENDING)
        private set
    var phonebook by mutableStateOf<List<AddressBookRow>?>(null)

    /** Le carnet est ouvert à l'app ; une recherche le lit alors, mais n'en demande jamais l'accès. */
    var phonebookGranted by mutableStateOf(false)

    val friendsOffered: Boolean get() = source?.offered == true

    private val circles by derivedStateOf {
        ComposerContactsFilter.circles(friends.orEmpty().map { levels().level(it.user.id) })
    }
    val available: List<ComposerContactsFilter> by derivedStateOf { ComposerContactsFilter.available(friendsOffered, circles) }
    val shown: ComposerContactsFilter by derivedStateOf {
        if (searches.isEverywhere(TAB)) ComposerContactsFilter.Everywhere else ComposerContactsFilter.shown(chosen, available)
    }
    private val query by derivedStateOf { ComposerPanelQuery(searches.text(TAB)) }

    val isSearching: Boolean get() = !query.isEmpty
    val wantsPhonebook: Boolean get() = isSearching || shown == ComposerContactsFilter.Contacts

    private val matchingFriends by derivedStateOf { friends.orEmpty().filter { query.matches(it.folded) } }

    /** Les amis que la puce et la recherche gardent. */
    val friendsFound: List<ComposerFriendEntry> by derivedStateOf {
        val circle = shown as? ComposerContactsFilter.Circle
        if (circle == null) matchingFriends else matchingFriends.filter { levels().level(it.user.id) == circle.level }
    }
    val contactsFound: List<AddressBookRow> by derivedStateOf { phonebook.orEmpty().filter { query.matches(it.folded) } }

    val outcome: ComposerPanelSearchOutcome by derivedStateOf {
        val filter = shown
        val inTab = matchingFriends.size + contactsFound.size
        val inFilter = when (filter) {
            ComposerContactsFilter.Everywhere -> inTab
            ComposerContactsFilter.Contacts -> contactsFound.size
            ComposerContactsFilter.Friends, is ComposerContactsFilter.Circle -> friendsFound.size
        }
        val reading = (friendsOffered && friendsRead == ComposerFriendsRead.PENDING) || (phonebookGranted && phonebook == null)
        ComposerPanelSearchOutcome.of(isSearching, inFilter, reading) { inTab }
    }

    /** Le champ paraît dès que l'onglet a quelqu'un à chercher, puis reste tant que le panneau est ouvert. */
    private var searchServed = false
    val servesSearch: Boolean
        get() {
            if (!friends.isNullOrEmpty() || !phonebook.isNullOrEmpty()) searchServed = true
            return searchServed
        }

    fun choose(chipId: String) {
        chosen = available.firstOrNull { it.chipId == chipId } ?: return
        searches.leaveEverywhere(TAB)
    }

    fun searchEverywhere() = searches.searchEverywhere(TAB)

    fun clearSearch() = searches.clear(TAB)

    suspend fun loadFriends() {
        val served = source?.takeIf { it.offered } ?: return
        if (friendsRead != ComposerFriendsRead.PENDING) return
        if (friends == null) served.cached()?.let { friends = entries(it) }
        friendsRead = when (val read = served.refresh()) {
            is NetworkResult.Success -> {
                friends = entries(read.data)
                ComposerFriendsRead.CONFIRMED
            }
            is NetworkResult.Failure -> if (read.error.httpStatus == null) ComposerFriendsRead.OFFLINE else ComposerFriendsRead.FAILED
        }
    }

    /** Le panneau s'est refermé : ni puce, ni texte, et les listes se relisent à la prochaine ouverture. */
    fun reset() {
        chosen = null
        phonebook = null
        searchServed = false
        friendsRead = ComposerFriendsRead.PENDING
    }

    private suspend fun entries(users: List<FriendRequestUser>): List<ComposerFriendEntry> = withContext(Dispatchers.Default) {
        val order = Collator.getInstance()
        users.map(::ComposerFriendEntry).filter { it.name.isNotBlank() }.sortedWith { a, b -> order.compare(a.name, b.name) }
    }

    private companion object {
        val TAB = ComposerDrawerTab.Contact
    }
}

private val NO_LEVELS: StateFlow<AvatarCircleLevels> = MutableStateFlow(AvatarCircleLevels.NONE)

@Composable
internal fun rememberComposerContacts(searches: ComposerPanelSearches): ComposerContactsState {
    val source = LocalComposerFriends.current
    val served by (LocalAvatarCircleStore.current?.levels ?: NO_LEVELS).collectAsStateWithLifecycle()
    val levels = rememberUpdatedState(served)
    val context = LocalContext.current
    return remember(searches, source) {
        ComposerContactsState(searches, source) { levels.value }.apply { phonebookGranted = context.readsAddressBook() }
    }
}

@Composable
internal fun ComposerContactsFilter.label(): String = when (this) {
    ComposerContactsFilter.Friends -> stringResource(R.string.composer_contacts_filter_friends)
    ComposerContactsFilter.Contacts -> stringResource(R.string.composer_contacts_filter_contacts)
    is ComposerContactsFilter.Circle -> stringResource(level.titleRes())
    ComposerContactsFilter.Everywhere -> ""
}

/** La recherche de l'onglet ; `null` tant qu'il n'a personne à montrer. */
@Composable
internal fun ComposerContactsState.search(): MeeshyAddPanelSearch? =
    if (servesSearch) searches.field(ComposerDrawerTab.Contact, stringResource(R.string.composer_contacts_search)) else null

/** Les puces de l'onglet ; une seule n'offre aucun choix, elle ne se montre pas. */
@Composable
internal fun ComposerContactsState.filters(): MeeshyAddPanelFilters? {
    if (available.size < 2) return null
    return MeeshyAddPanelFilters(
        chips = available.map { MeeshyChip(id = it.chipId, title = it.label()) },
        selection = setOf(shown.chipId),
        label = stringResource(R.string.composer_contacts_filter_row),
        onChange = { _, tapped -> choose(tapped) },
    )
}
