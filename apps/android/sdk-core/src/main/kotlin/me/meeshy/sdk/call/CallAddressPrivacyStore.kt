package me.meeshy.sdk.call

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import me.meeshy.sdk.model.call.CallAddressPrivacy
import me.meeshy.sdk.model.call.CallIceTransport

/**
 * « Masquer mon adresse IP dans les appels » (#22325, iOS `CallAddressPrivacySetting`) : réglage de l'APPAREIL, coupé
 * par défaut. Chaque pair d'appel (appel, maillage, aperçu) y lit son transport à l'ouverture.
 */
interface CallAddressPrivacyStoring {
    val hidesAddress: StateFlow<Boolean>

    fun setHidesAddress(hides: Boolean)

    fun transport(): CallIceTransport = CallAddressPrivacy.transport(hidesAddress.value)
}

/** [CallAddressPrivacyStoring] volatile — tests et aperçus. */
class InMemoryCallAddressPrivacyStore(initial: Boolean = false) : CallAddressPrivacyStoring {
    private val state = MutableStateFlow(initial)
    override val hidesAddress: StateFlow<Boolean> = state.asStateFlow()

    override fun setHidesAddress(hides: Boolean) {
        state.value = hides
    }
}

/**
 * Le réglage durable, adossé à un Preferences [DataStore]. Le choix est lisible aussitôt après l'écriture (la valeur
 * en mémoire précède le disque) : l'appel qui suit le basculement du réglage le respecte.
 *
 * La première lecture attend le fichier : un pair ne s'ouvre jamais sur « toutes les routes » parce que le choix
 * n'était pas encore lu. Chaque écriture pose la valeur COURANTE, pas celle de sa bascule : deux bascules rapides dont
 * les écritures se croisent laissent sur le disque le dernier choix. Un fichier illisible rend le défaut (coupé).
 */
class DataStoreCallAddressPrivacyStore(
    private val dataStore: DataStore<Preferences>,
    private val scope: CoroutineScope,
) : CallAddressPrivacyStoring {
    private val key = booleanPreferencesKey(CallAddressPrivacy.PREFERENCE_KEY)
    private val state by lazy {
        MutableStateFlow(runBlocking { dataStore.data.catch { emit(emptyPreferences()) }.first()[key] } ?: false)
    }

    override val hidesAddress: StateFlow<Boolean> get() = state.asStateFlow()

    override fun setHidesAddress(hides: Boolean) {
        state.value = hides
        scope.launch { persist() }
    }

    private suspend fun persist() {
        try {
            dataStore.edit { it[key] = state.value }
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (_: Exception) {
            // Disque plein ou fichier illisible : le choix reste actif pour la session, comme celui de la localisation.
        }
    }
}
