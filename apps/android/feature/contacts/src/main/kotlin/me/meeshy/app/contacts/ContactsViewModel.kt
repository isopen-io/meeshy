package me.meeshy.app.contacts

import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import javax.inject.Inject

/**
 * Les onglets du hub téléphone (#21588, miroir de `PeopleTab` iOS) : le journal d'appels et le clavier. Mes amis, mes
 * cercles et mon carnet s'ouvrent depuis la vue Amis (sa section Amis, ses boutons Cercles et Carnet, #22022) ; les
 * personnes bloquées, depuis le menu de la vue Amis et les Réglages.
 */
enum class ContactsTab { Calls, Keypad }

/** Le hub ne garde que la sélection d'onglet ; chaque onglet a son propre modèle. */
data class ContactsUiState(
    val selectedTab: ContactsTab = ContactsTab.Calls,
)

@HiltViewModel
class ContactsViewModel @Inject constructor() : ViewModel() {

    private val _state = MutableStateFlow(ContactsUiState())
    val state: StateFlow<ContactsUiState> = _state.asStateFlow()

    fun selectTab(tab: ContactsTab) = _state.update { it.copy(selectedTab = tab) }
}
