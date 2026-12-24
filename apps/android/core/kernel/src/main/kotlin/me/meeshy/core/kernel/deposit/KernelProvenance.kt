package me.meeshy.core.kernel.deposit

import me.meeshy.core.kernel.service.KernelDepositStarted
import me.meeshy.core.kernel.service.KernelSealedDeposit

/**
 * Par où un élément a commencé à partir (#25158, § 9.1) : posée quand le premier appel part, avant sa réponse. Elle vit et
 * meurt avec la clé de l'élément, en mémoire.
 */
internal sealed interface KernelProvenance {
    data object None : KernelProvenance
    data object Session : KernelProvenance

    /** [sealed] se renvoie tel quel : un autre sceau ferait de la reprise un second ajout. */
    class Deposit(val sealed: KernelSealedDeposit) : KernelProvenance {
        @Volatile
        var started: KernelDepositStarted? = null

        /** La validation est partie sans réponse : la passerelle garde peut-être déjà l'élément. */
        @Volatile
        var mayBeKept = false
    }
}
