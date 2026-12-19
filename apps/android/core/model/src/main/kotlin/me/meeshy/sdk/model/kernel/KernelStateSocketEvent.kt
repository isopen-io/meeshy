package me.meeshy.sdk.model.kernel

import kotlinx.serialization.Serializable

/**
 * `kernel:state` — le coffre My Kernel a été verrouillé, détruit, créé ou son code changé, sur un
 * appareil de MON compte (`user:<moi>` seulement). Miroir de `KernelStateEventData`
 * (`packages/shared/types/socketio-events/kernel.ts`) et de `KernelStateEvent` (SDK Swift).
 *
 * Il ne porte AUCUN secret : l'appareil qui le reçoit efface ses clés en mémoire, puis relit
 * `GET /me/kernel`. [origin] est le jeton opaque de l'appareil qui a agi — lui seul y reconnaît
 * son propre écho ; absent, tout appareil verrouille.
 */
@Serializable
data class KernelStateSocketEvent(
    val reason: String,
    val epoch: Long = 0,
    val at: String = "",
    val origin: String? = null,
)
