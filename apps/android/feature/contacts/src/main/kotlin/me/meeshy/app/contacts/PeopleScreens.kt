package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import me.meeshy.app.contacts.circles.CirclesTab
import me.meeshy.feature.contacts.R
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.chrome.leadingNavigationIcon
import me.meeshy.ui.component.chrome.leadingNavigationLabel
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyTheme

/**
 * La vue Amis en écran (#21317, #22022) : la route du bouton Amis et de « Demandes d'amis » y mène. L'en-tête porte,
 * avant le menu « … » (les personnes bloquées, qui ne sont plus un onglet du hub), deux boutons glyphe : Cercles
 * ([onOpenCircles]) et Carnet ([onOpenPhonebook]), qui remplacent les tuiles « Mon réseau ».
 */
@Composable
fun FriendsScreen(
    onBack: () -> Unit,
    onOpenProfile: (userId: String) -> Unit = {},
    onOpenConversation: (conversationId: String) -> Unit = {},
    onOpenCircles: () -> Unit = {},
    onOpenPhonebook: () -> Unit = {},
    onOpenBlocked: (() -> Unit)? = null,
) {
    PeopleScreenScaffold(
        title = stringResource(R.string.contacts_tab_friends),
        onBack = onBack,
        headerActions = { FriendsHeaderButtons(onOpenCircles = onOpenCircles, onOpenPhonebook = onOpenPhonebook) },
        menu = onOpenBlocked?.let { open -> listOf(PeopleMenuEntry(stringResource(R.string.contacts_blocked_title), open)) }.orEmpty(),
    ) { modifier ->
        Box(modifier = modifier) {
            FriendsTab(onOpenProfile = onOpenProfile, onOpenConversation = onOpenConversation)
        }
    }
}

/** Les deux portes de mon réseau, en boutons glyphe de l'en-tête de la vue Amis (#22022) : mes cercles, mon carnet. */
@Composable
internal fun FriendsHeaderButtons(onOpenCircles: () -> Unit, onOpenPhonebook: () -> Unit) {
    IconButton(onClick = onOpenCircles, modifier = Modifier.testTag(PeopleScreenTags.CIRCLES)) {
        Icon(MeeshyIcons.Groups, contentDescription = stringResource(R.string.contacts_tab_circles))
    }
    IconButton(onClick = onOpenPhonebook, modifier = Modifier.testTag(PeopleScreenTags.PHONEBOOK)) {
        Icon(MeeshyIcons.Dictionary, contentDescription = stringResource(R.string.contacts_network_phonebook))
    }
}

/**
 * « Mes amis » (V2 de la planche des vues complexes) : la liste de mes amis réemployée telle quelle. Les filtres En
 * ligne et Hors ligne ont quitté l'écran (la présence reste sur chaque ligne) ; les filleuls s'ouvrent par le menu
 * quand [onOpenAffiliates] est fourni. Avec [onOpenConversation], chaque ligne porte « écrire » et « caméra » (#22022).
 */
@Composable
fun MyFriendsScreen(
    onBack: () -> Unit,
    onOpenProfile: (userId: String) -> Unit = {},
    onOpenAffiliates: (() -> Unit)? = null,
    onOpenConversation: ((conversationId: String) -> Unit)? = null,
) {
    PeopleScreenScaffold(
        title = stringResource(R.string.contacts_my_friends_title),
        onBack = onBack,
        menu = onOpenAffiliates?.let { open -> listOf(PeopleMenuEntry(stringResource(R.string.contacts_filter_affiliates), open)) }.orEmpty(),
    ) { modifier ->
        Box(modifier = modifier) { ContactsListTab(onOpenProfile = onOpenProfile, onOpenConversation = onOpenConversation) }
    }
}

/**
 * « Mes cercles » (V3) : l'écran des cercles réemployé ; « Trouver des contacts » rend la vue Amis par [onFindContacts].
 * [onOpenProfile] et [onOpenConversation] donnent leurs gestes à l'aperçu d'une personne d'un cercle (vue Amis v3, K1).
 */
@Composable
fun MyCirclesScreen(
    onBack: () -> Unit,
    onFindContacts: () -> Unit,
    onOpenProfile: ((userId: String) -> Unit)? = null,
    onOpenConversation: ((conversationId: String) -> Unit)? = null,
) {
    PeopleScreenScaffold(title = stringResource(R.string.contacts_my_circles_title), onBack = onBack) { modifier ->
        Box(modifier = modifier) {
            CirclesTab(onFindContacts = onFindContacts, onOpenProfile = onOpenProfile, onOpenConversation = onOpenConversation)
        }
    }
}

/** Les personnes bloquées, en feuille (Réglages, menu de la vue Amis) : l'ancien onglet du hub, réemployé. */
@Composable
fun BlockedScreen(onBack: () -> Unit, onOpenProfile: (userId: String) -> Unit = {}) {
    PeopleScreenScaffold(title = stringResource(R.string.contacts_blocked_title), onBack = onBack) { modifier ->
        Box(modifier = modifier) { BlockedTab(onOpenProfile = onOpenProfile) }
    }
}

/** Une entrée du menu d'un écran de personnes : son libellé traduit et son geste. */
internal class PeopleMenuEntry(val label: String, val onClick: () -> Unit)

/**
 * L'habillage commun : fond Meeshy, barre de titre transparente, retour (ou croix en feuille), boutons d'en-tête
 * facultatifs ([headerActions], avant le menu) et menu facultatif.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PeopleScreenScaffold(
    title: String,
    onBack: () -> Unit,
    headerActions: @Composable RowScope.() -> Unit = {},
    menu: List<PeopleMenuEntry> = emptyList(),
    content: @Composable (Modifier) -> Unit,
) {
    MeeshyBackground {
        Scaffold(
            containerColor = Color.Transparent,
            topBar = {
                TopAppBar(
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = Color.Transparent,
                        scrolledContainerColor = Color.Transparent,
                        titleContentColor = MeeshyTheme.tokens.textPrimary,
                        navigationIconContentColor = MeeshyTheme.tokens.textPrimary,
                        actionIconContentColor = MeeshyTheme.tokens.textPrimary,
                    ),
                    title = { Text(title) },
                    navigationIcon = {
                        IconButton(onClick = onBack) {
                            Icon(
                                leadingNavigationIcon(),
                                contentDescription = leadingNavigationLabel(stringResource(R.string.contacts_back)),
                            )
                        }
                    },
                    actions = {
                        headerActions()
                        if (menu.isNotEmpty()) PeopleMenu(menu)
                    },
                )
            },
        ) { padding ->
            content(Modifier.fillMaxSize().padding(padding))
        }
    }
}

@Composable
private fun PeopleMenu(entries: List<PeopleMenuEntry>) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }, modifier = Modifier.testTag(PeopleScreenTags.MENU)) {
            Icon(MeeshyIcons.MoreVert, contentDescription = stringResource(R.string.contacts_more_options))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            entries.forEach { entry ->
                DropdownMenuItem(
                    text = { Text(entry.label) },
                    onClick = {
                        open = false
                        entry.onClick()
                    },
                )
            }
        }
    }
}

/** Les étiquettes de test des écrans de personnes. */
internal object PeopleScreenTags {
    const val MENU: String = "people-screen-menu"
    const val CIRCLES: String = "people-screen-circles"
    const val PHONEBOOK: String = "people-screen-phonebook"
}
