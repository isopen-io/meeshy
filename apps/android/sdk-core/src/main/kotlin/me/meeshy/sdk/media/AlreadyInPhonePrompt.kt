package me.meeshy.sdk.media

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Ce que l'utilisateur voulait enregistrer et que le téléphone avait déjà : [count] médias. [existingUri] : où le seul se
 * trouve, s'il se sait. [saveCopy] est le SEUL chemin qui écrit un doublon : il rend `true` quand toutes les copies le sont.
 */
public class AlreadyInPhoneRequest(
    public val existingUri: String?,
    public val mimeType: String?,
    public val count: Int = 1,
    public val saveCopy: suspend () -> Boolean,
) {
    public companion object {
        /** Une seule question pour tout un lot : en poser une par média ne montrerait que la dernière. `null` : rien à demander. */
        public fun together(requests: List<AlreadyInPhoneRequest>): AlreadyInPhoneRequest? = when (requests.size) {
            0 -> null
            1 -> requests.single()
            else -> AlreadyInPhoneRequest(existingUri = null, mimeType = null, count = requests.sumOf { it.count }) {
                requests.map { it.saveCopy() }.all { it }
            }
        }
    }
}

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
