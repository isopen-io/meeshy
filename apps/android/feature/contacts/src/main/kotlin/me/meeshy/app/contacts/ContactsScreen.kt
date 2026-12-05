package me.meeshy.app.contacts

import androidx.annotation.StringRes
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import me.meeshy.feature.contacts.R
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.chrome.leadingNavigationIcon
import me.meeshy.ui.component.chrome.leadingNavigationLabel
import me.meeshy.ui.theme.MeeshyTheme

/**
 * Le hub téléphone (#21588, miroir de `ContactsHubView` iOS) : deux onglets, Appels et Clavier. Le journal d'appels
 * vit dans `:feature:calls` : `:app` le passe en [callsContent], une feature n'en importe pas une autre. [onCall]
 * lance l'appel qu'un résultat du clavier propose.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ContactsScreen(
    onBack: () -> Unit,
    callsContent: @Composable (Modifier) -> Unit,
    onCall: (conversationId: String, name: String, video: Boolean) -> Unit,
    initialTab: ContactsTab? = null,
    onOpenProfile: (userId: String) -> Unit = {},
    viewModel: ContactsViewModel = hiltViewModel(),
) {
    val state by viewModel.state.collectAsStateWithLifecycle()
    // Ouverture ciblée : sélectionner l'onglet demandé UNE fois à l'entrée, sans voler la main à la navigation interne.
    LaunchedEffect(initialTab) {
        initialTab?.let(viewModel::selectTab)
    }
    val tabs = ContactsTab.entries
    val selectedIndex = tabs.indexOf(state.selectedTab)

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
                    ),
                    title = { Text(stringResource(state.selectedTab.labelRes)) },
                    navigationIcon = {
                        IconButton(onClick = onBack) {
                            Icon(
                                leadingNavigationIcon(),
                                contentDescription = leadingNavigationLabel(stringResource(R.string.contacts_back)),
                            )
                        }
                    },
                )
            },
        ) { padding ->
            Column(modifier = Modifier.fillMaxSize().padding(padding)) {
                TabRow(selectedTabIndex = selectedIndex, containerColor = Color.Transparent) {
                    tabs.forEachIndexed { index, tab ->
                        Tab(
                            selected = index == selectedIndex,
                            onClick = { viewModel.selectTab(tab) },
                            text = { Text(stringResource(tab.labelRes), maxLines = 1, softWrap = false) },
                        )
                    }
                }
                when (state.selectedTab) {
                    ContactsTab.Calls -> callsContent(Modifier.fillMaxSize())
                    ContactsTab.Keypad -> KeypadTab(onOpenProfile = onOpenProfile, onCall = onCall)
                }
            }
        }
    }
}

@get:StringRes
private val ContactsTab.labelRes: Int
    get() = when (this) {
        ContactsTab.Calls -> R.string.contacts_tab_calls
        ContactsTab.Keypad -> R.string.contacts_tab_keypad
    }
