package me.meeshy.app.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.preferences.CategorySyncRepository
import me.meeshy.sdk.preferences.UserPreferencesManager

/**
 * Le bloc Messages des Réglages : « Réponses suggérées » (D4 #22886, #22911), le champ `message.suggestedRepliesEnabled`
 * des préférences de la personne. Le choix s'écrit par [UserPreferencesManager] (appliqué et gardé sur l'appareil à
 * l'instant, puis mis en file vers la passerelle) et la conversation ouverte le lit au même endroit. À l'ouverture, le
 * bloc est relu depuis la passerelle, un autre appareil a pu le changer ; une écriture en attente n'est jamais écrasée.
 */
@HiltViewModel
class MessageSettingsViewModel @Inject constructor(
    private val preferences: UserPreferencesManager,
    private val categorySync: CategorySyncRepository,
) : ViewModel() {

    val suggestedReplies: StateFlow<Boolean> = preferences.message
        .map { it.suggestedRepliesEnabled }
        .stateIn(viewModelScope, SharingStarted.Eagerly, preferences.message.value.suggestedRepliesEnabled)

    init {
        viewModelScope.launch { categorySync.refreshBlock(PreferenceCategory.MESSAGE) }
    }

    fun setSuggestedReplies(enabled: Boolean) {
        if (preferences.message.value.suggestedRepliesEnabled == enabled) return
        viewModelScope.launch { preferences.updateMessage { it.copy(suggestedRepliesEnabled = enabled) } }
    }
}
