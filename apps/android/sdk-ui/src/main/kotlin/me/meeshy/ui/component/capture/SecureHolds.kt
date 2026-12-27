package me.meeshy.ui.component.capture

/**
 * Le COMPTE des protections demandées sur une fenêtre : le drapeau ne se pose qu'à la première et ne se retire qu'à la
 * dernière. Sans lui, l'écran qui sort retirerait la protection de celui qui entre (A → B, puis le `onDispose` de A). Une
 * fenêtre qui portait déjà le drapeau avant la première demande le garde.
 */
class SecureHolds {
    private var count = 0
    private var foundSecure = false

    /** Rend vrai quand le drapeau est à poser : première demande, sur une fenêtre qui ne le portait pas. */
    fun acquire(alreadySecure: Boolean = false): Boolean = synchronized(this) {
        if (++count > 1) return@synchronized false
        foundSecure = alreadySecure
        !alreadySecure
    }

    /** Rend vrai quand le drapeau est à retirer : c'était la dernière demande, et il avait été posé pour elles. */
    fun release(): Boolean = synchronized(this) {
        if (count == 0) return@synchronized false
        --count == 0 && !foundSecure
    }
}
