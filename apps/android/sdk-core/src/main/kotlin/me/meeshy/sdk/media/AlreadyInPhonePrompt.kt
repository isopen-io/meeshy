package me.meeshy.sdk.media

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Ce que l'utilisateur voulait enregistrer et que le téléphone avait déjà ; [existingUri] : où cela se trouve, s'il se
 * sait. [saveCopy] est le SEUL chemin qui écrit un doublon : il rend `true` quand la copie est écrite.
 */
public class AlreadyInPhoneRequest(
    public val existingUri: String?,
    public val mimeType: String?,
    public val saveCopy: suspend () -> Boolean,
)

/**
 * La feuille « déjà dans votre téléphone » (#25143), tenue par processus : tout chemin d'enregistrement demandé par
 * l'utilisateur (visionneuse, menu du message) y dépose sa demande, et un seul hôte la montre.
 */
public object AlreadyInPhonePrompt {
    private val state = MutableStateFlow<AlreadyInPhoneRequest?>(null)

    public val pending: StateFlow<AlreadyInPhoneRequest?> = state.asStateFlow()

    public fun show(request: AlreadyInPhoneRequest) {
        state.value = request
    }

    public fun dismiss() {
        state.value = null
    }
}
