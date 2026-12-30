package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.service.KernelCategory

/**
 * Où en est la porte du coffre pendant une ouverture (#26436), miroir de `KernelVaultDoor` d'iOS : [KernelVault.unlock]
 * la pose à chaque étape qu'il franchit vraiment, l'écran ne la devine pas. Elle ne bouge qu'une fois le code ACCEPTÉ.
 */
public sealed interface KernelVaultDoor {
    public data object Closed : KernelVaultDoor

    /** Le code est parti, la réponse n'est pas là : le coffre reste fermé. */
    public data object Checking : KernelVaultDoor
    public data object Ajar : KernelVaultDoor

    /** Le contenu se lit : la part des dossiers dont la lecture est finie, aboutie ou non. */
    public data class Opening(val progress: Float) : KernelVaultDoor

    /** 0 = fermée, 1 = grande ouverte. */
    public val openness: Float
        get() = when (this) {
            Closed, Checking -> 0f
            Ajar -> AJAR_OPENNESS
            is Opening -> AJAR_OPENNESS + (1 - AJAR_OPENNESS) * progress.coerceIn(0f, 1f)
        }

    public val isAccepted: Boolean get() = openness > 0f

    public companion object {
        public const val AJAR_OPENNESS: Float = 0.18f

        public fun reading(done: Int, total: Int): KernelVaultDoor = Opening(if (total > 0) done.toFloat() / total else 1f)
    }
}

/** La porte et ce qu'elle garde : le coffre (rien de nommé), un dossier de médias, ou un genre gardé à part. Chaque code a la sienne. */
public data class KernelDoorState(
    val door: KernelVaultDoor = KernelVaultDoor.Closed,
    val category: KernelCategory? = null,
    val kept: KernelSeparateFolder? = null,
) {
    public fun above(asked: KernelCategory?, kept: KernelSeparateFolder? = null): KernelVaultDoor =
        if (asked == category && kept == this.kept) door else KernelVaultDoor.Closed
}
