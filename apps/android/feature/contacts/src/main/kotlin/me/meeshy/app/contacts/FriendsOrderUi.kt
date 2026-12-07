package me.meeshy.app.contacts

import android.content.Context
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.friend.FriendsFilter
import me.meeshy.sdk.model.friend.FriendsFilterChip
import me.meeshy.sdk.model.friend.FriendsFilters
import me.meeshy.sdk.model.friend.FriendsListLayout
import me.meeshy.sdk.model.friend.FriendsOrder
import me.meeshy.sdk.model.friend.FriendsOrderChoice
import me.meeshy.sdk.model.friend.FriendsOrderFacts
import me.meeshy.sdk.model.friend.FriendsOrderKey
import me.meeshy.sdk.model.friend.orderFacts
import me.meeshy.sdk.model.friend.servedPresence
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.LocalPresenceStore
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.component.kit.MeeshyBadgeCount
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowLayout
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

/** Les étiquettes de test du classement et des filtres de mes amis. */
internal object FriendsOrderTags {
    /** La rangée qui ne porte que « Classer » (sans rail de sections résolu). */
    const val ROW: String = "friends-order-row"
    const val MENU: String = "friends-order-menu"

    /** Une entrée du menu, suivie de la clé de son tri (`friends-order-entry-alphabet`). */
    const val ENTRY: String = "friends-order-entry-"
    const val REVERSE: String = "friends-order-reverse"
    const val FILTERS: String = "friends-filters"
}

/**
 * LE TRI DE MES AMIS, GARDÉ SUR L'APPAREIL (vue Amis v3, L3, #22741) : la clé et le sens choisis au menu « Classer »
 * reviennent à l'ouverture suivante, dans la vue Amis comme dans « Mes amis ». Rien de sensible. Une clé qu'on ne
 * reconnaît pas ne retient rien : la liste revient à l'alphabet.
 */
internal class FriendsOrderPreferences(
    private val read: (String) -> String?,
    private val write: (String, String) -> Unit,
) {
    var choice: FriendsOrderChoice?
        get() = FriendsOrderChoice.stored(read(KEY), read(REVERSED)?.toBooleanStrictOrNull())
        set(value) {
            if (value == null) return
            write(KEY, value.key.wire)
            write(REVERSED, value.reversed.toString())
        }

    companion object {
        const val KEY: String = "friendsOrder.key"
        const val REVERSED: String = "friendsOrder.reversed"
        private const val PREFS = "meeshy.friendsOrder"

        fun of(context: Context): FriendsOrderPreferences {
            val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            return FriendsOrderPreferences(
                read = { key -> prefs.getString(key, null) },
                write = { key, value -> prefs.edit().putString(key, value).apply() },
            )
        }
    }
}

/** Le tri gardé sur l'appareil, et le geste qui le change : lu une fois, écrit à chaque choix. */
internal class FriendsOrderHolder(val stored: FriendsOrderChoice?, val onChange: (FriendsOrderChoice) -> Unit)

@Composable
internal fun rememberFriendsOrder(): FriendsOrderHolder {
    val context = LocalContext.current
    val preferences = remember(context) { FriendsOrderPreferences.of(context) }
    var stored by remember(preferences) { mutableStateOf(preferences.choice) }
    return FriendsOrderHolder(stored) { choice ->
        preferences.choice = choice
        stored = choice
    }
}

/**
 * MES AMIS TELS QU'ILS SE LISTENT (vue Amis v3, L1–L4 et M1) : le tri en vigueur et ceux que le menu offre, les puces de
 * filtre et le filtre en vigueur, et la liste posée ([FriendsListLayout]). Tout vient des lois pures ; ce qu'elles
 * lisent (cercle, série, présence, dernière activité) est déjà dans la liste et ses signaux : aucune requête par ligne.
 */
internal class FriendsListing(
    val choice: FriendsOrderChoice,
    val available: List<FriendsOrderKey>,
    /** Les puces de filtre à montrer ; vide : la rangée ne se pose pas. */
    val chips: List<FriendsFilterChip>,
    val filter: FriendsFilter,
    val layout: FriendsListLayout<FriendRequestUser>,
)

/**
 * [headed] : la section Amis est seule à l'écran (les en-têtes et les filtres n'existent qu'alors). [leading] : les
 * éléments de la liste paresseuse avant le premier ami. Pendant une recherche l'ordre remis reste, sans filtre.
 * [nowMillis] : l'horloge de l'écran ; la présence et la dernière activité se relisent à chacun de ses battements.
 */
@Composable
internal fun rememberFriendsListing(
    friends: List<FriendRequestUser>,
    stored: FriendsOrderChoice?,
    filterKey: String?,
    headed: Boolean,
    isSearching: Boolean,
    leading: Int,
    nowMillis: Long,
): FriendsListing {
    val signals = LocalFriendRowSignals.current
    val presence = LocalPresenceStore.current
    val locale = LocalConfiguration.current.locales[0]
    return remember(friends, signals, presence, stored, filterKey, headed, isSearching, leading, locale, nowMillis) {
        val known = HashMap<String, FriendsOrderFacts>(friends.size)
        val facts: (FriendRequestUser) -> FriendsOrderFacts = { friend ->
            known.getOrPut(friend.id) {
                val read = friend.orderFacts(signals, nowMillis)
                // « En ligne » est l'état que la ligne AFFICHE : la carte vivante des présences quand elle existe (le point
                // vert de la ligne en vient), ce que la ligne a servi sinon.
                if (presence == null) {
                    read
                } else {
                    read.copy(online = presence.currentStateOf(friend.id, friend.servedPresence()) == PresenceState.ONLINE)
                }
            }
        }
        val available = FriendsOrder.available(friends, facts)
        val choice = FriendsOrder.resolve(stored, available)
        val chips = if (FriendsFilters.showsRow(headed, isSearching)) {
            FriendsFilters.chips(friends, circle = { facts(it).circle }, online = { facts(it).online })
        } else {
            emptyList()
        }
        val filter = FriendsFilters.resolve(FriendsFilter.of(filterKey), chips)
        FriendsListing(
            choice = choice,
            available = available,
            chips = chips,
            filter = filter,
            layout = FriendsListLayout.of(friends, choice, filter, headed, isSearching, leading, locale, facts),
        )
    }
}

/** Le nom d'un tri, au menu et sur la puce « Classer ». */
@Composable
internal fun friendsOrderLabel(key: FriendsOrderKey): String = stringResource(
    when (key) {
        FriendsOrderKey.ALPHABET -> R.string.contacts_order_alphabet
        FriendsOrderKey.STREAK -> R.string.contacts_order_streak
        FriendsOrderKey.LEVEL -> R.string.contacts_order_level
        FriendsOrderKey.RANK -> R.string.contacts_order_rank
        FriendsOrderKey.SENIORITY -> R.string.contacts_order_seniority
        FriendsOrderKey.CIRCLE -> R.string.contacts_order_circle
        FriendsOrderKey.ACTIVITY -> R.string.contacts_order_activity
    },
)

/** Le nom d'un cercle au pluriel : sa puce de filtre et son en-tête sous le tri par cercle (« Sang », « Proches »…). */
@Composable
internal fun circleGroupTitle(level: RelationLevel): String = when (level) {
    RelationLevel.CLOSE -> stringResource(R.string.contacts_filter_close)
    RelationLevel.FRIEND -> stringResource(R.string.contacts_tab_friends)
    RelationLevel.ACQUAINTANCE -> stringResource(R.string.contacts_filter_acquaintances)
    else -> levelTitle(level, null)
}

/** La puce « Classer » : le glyphe de tri et le tri courant ; elle se lit « Classer : <tri courant> » (L5). */
@Composable
internal fun <T> friendsOrderChip(id: T, choice: FriendsOrderChoice): MeeshyChip<T> {
    val current = friendsOrderLabel(choice.key)
    return MeeshyChip(
        id = id,
        title = current,
        icon = MeeshyIcons.SwapVertical,
        kind = MeeshyChipKind.Menu,
        accessibilityLabel = stringResource(R.string.contacts_order_chip_a11y, current),
    )
}

/**
 * LE MENU « CLASSER » (L1, L3, L5) : les tris dont la donnée est servie pour au moins un ami, le tri en vigueur coché et
 * annoncé comme tel, puis « Inverser l'ordre », qui dit s'il est actif. Choisir un autre tri repart dans son sens
 * naturel ; rechoisir le tri en vigueur ne change rien.
 */
@Composable
internal fun FriendsOrderMenu(
    expanded: Boolean,
    choice: FriendsOrderChoice,
    available: List<FriendsOrderKey>,
    onChange: (FriendsOrderChoice) -> Unit,
    onDismiss: () -> Unit,
) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss, modifier = Modifier.testTag(FriendsOrderTags.MENU)) {
        available.forEach { key ->
            val active = key == choice.key
            DropdownMenuItem(
                text = { Text(friendsOrderLabel(key)) },
                onClick = {
                    onDismiss()
                    if (!active) onChange(FriendsOrderChoice(key))
                },
                modifier = Modifier.testTag(FriendsOrderTags.ENTRY + key.wire).semantics { selected = active },
                trailingIcon = if (active) {
                    { Icon(imageVector = MeeshyIcons.Check, contentDescription = null) }
                } else {
                    null
                },
            )
        }
        HorizontalDivider()
        DropdownMenuItem(
            text = { Text(stringResource(R.string.contacts_order_reverse)) },
            onClick = {
                onDismiss()
                onChange(choice.copy(reversed = !choice.reversed))
            },
            modifier = Modifier
                .testTag(FriendsOrderTags.REVERSE)
                .semantics { toggleableState = ToggleableState(choice.reversed) },
            trailingIcon = if (choice.reversed) {
                { Icon(imageVector = MeeshyIcons.Check, contentDescription = null) }
            } else {
                null
            },
        )
    }
}

/**
 * La rangée « Classer » seule (L1) : quand aucun rail de sections ne se pose (« Mes amis », ou la vue Amis sous trois
 * sections), le bouton « Classer » tient la première place d'une rangée à lui. Le menu s'ancre à la rangée.
 */
@Composable
internal fun FriendsOrderRow(listing: FriendsListing, onChange: (FriendsOrderChoice) -> Unit, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    Box(modifier = modifier.fillMaxWidth()) {
        MeeshyChipRow(
            chips = listOf(friendsOrderChip(id = ORDER_CHIP, choice = listing.choice)),
            selection = emptySet(),
            label = stringResource(R.string.contacts_order_label),
            onChange = { _, _ -> },
            modifier = Modifier.fillMaxWidth().testTag(FriendsOrderTags.ROW),
            mode = MeeshyChipRowMode.Single,
            layout = MeeshyChipRowLayout.Scroll,
            surface = MeeshyChipRowSurface.Theme,
            inset = MeeshySpacing.lg,
            onAction = { open = true },
        )
        FriendsOrderMenu(open, listing.choice, listing.available, onChange) { open = false }
    }
}

private const val ORDER_CHIP = "order"

/**
 * LA RANGÉE DE FILTRES (M1) : « Tous », puis chaque cercle qui compte des amis et « En ligne », chacun avec son nombre ;
 * une puce vide ne paraît pas. Le filtre retient, le tri range : les deux se combinent.
 */
@Composable
internal fun FriendsFilterRow(listing: FriendsListing, onSelect: (FriendsFilter) -> Unit, modifier: Modifier = Modifier) {
    if (listing.chips.isEmpty()) return
    val chips = ArrayList<MeeshyChip<String>>(listing.chips.size)
    for (chip in listing.chips) {
        val name = friendsFilterTitle(chip.filter)
        val count = chip.count
        val shown = count?.let { MeeshyBadgeCount.text(it) }
        chips.add(
            MeeshyChip(
                id = chip.filter.key,
                title = if (shown == null) name else stringResource(R.string.contacts_rail_chip_count, name, shown),
                accessibilityLabel = count?.let { stringResource(R.string.contacts_rail_chip_a11y, name, MeeshyBadgeCount.spoken(it)) },
            ),
        )
    }
    MeeshyChipRow(
        chips = chips,
        selection = setOf(listing.filter.key),
        label = stringResource(R.string.contacts_filters_label),
        onChange = { _, tapped -> onSelect(FriendsFilter.of(tapped)) },
        modifier = modifier.fillMaxWidth().testTag(FriendsOrderTags.FILTERS),
        mode = MeeshyChipRowMode.Single,
        layout = MeeshyChipRowLayout.Scroll,
        surface = MeeshyChipRowSurface.Theme,
        inset = MeeshySpacing.lg,
    )
}

@Composable
private fun friendsFilterTitle(filter: FriendsFilter): String = when (filter) {
    FriendsFilter.All -> stringResource(R.string.contacts_filter_all)
    is FriendsFilter.Circle -> circleGroupTitle(filter.level)
    FriendsFilter.Online -> stringResource(R.string.contacts_filter_online)
}
