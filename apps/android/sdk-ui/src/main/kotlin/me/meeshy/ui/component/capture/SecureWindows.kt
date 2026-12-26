package me.meeshy.ui.component.capture

import android.view.Window
import android.view.WindowManager
import java.util.WeakHashMap

/**
 * **Une fenêtre reste hors des captures tant que quelqu'un le demande** (`FLAG_SECURE`). Android ne protège qu'une fenêtre
 * entière, et plusieurs demandes s'y chevauchent : un message qui disparaît, le Kernel ouvert dans le panneau d'ajout, une de
 * ses pièces dans la zone de saisie (#26549). Le drapeau suit leur compte ([SecureHolds]), jamais la dernière venue.
 */
object SecureWindows {
    private val holds = WeakHashMap<Window, SecureHolds>()

    /** Protège [window] jusqu'à l'appel de ce que rend cette fonction, une seule fois ; sans fenêtre, ne fait rien. */
    fun protect(window: Window?): () -> Unit {
        if (window == null) return {}
        val shared = synchronized(holds) { holds.getOrPut(window) { SecureHolds() } }
        val secure = WindowManager.LayoutParams.FLAG_SECURE
        if (shared.acquire(alreadySecure = (window.attributes.flags and secure) != 0)) window.addFlags(secure)
        return { if (shared.release()) window.clearFlags(secure) }
    }
}
