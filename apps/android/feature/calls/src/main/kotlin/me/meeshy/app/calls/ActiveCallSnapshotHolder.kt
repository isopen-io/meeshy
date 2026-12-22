package me.meeshy.app.calls

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import me.meeshy.sdk.model.call.ActiveCallIdentity
import me.meeshy.sdk.model.ongoing.CallActivitySnapshot
import javax.inject.Inject
import javax.inject.Singleton

/** Ce que la notification (et son récepteur) peut demander à l'appel en cours, sans ouvrir l'app. */
interface ActiveCallCommands {
    fun hangUp()
    fun toggleMute()

    /** Décrocher l'appel entrant qui sonne (demande de l'interface téléphonique du système). */
    fun answer() {}

    /** Refuser l'appel entrant qui sonne (demande de l'interface téléphonique du système). */
    fun decline() {}
}

/**
 * Le pont entre l'appel (écran, ViewModel) et sa surface système : la notification
 * « appel en cours » lit [snapshot] et ses boutons rappellent [hangUp] / [toggleMute].
 * Sans appel actif ([attach] jamais appelé ou [detach] fait), les commandes sont sans effet.
 */
@Singleton
class ActiveCallSnapshotHolder @Inject constructor() {

    private val _snapshot = MutableStateFlow<CallActivitySnapshot?>(null)

    /** Le dernier instantané servi par la loi ; `null` = aucun appel à montrer. */
    val snapshot: StateFlow<CallActivitySnapshot?> = _snapshot.asStateFlow()

    private val _identity = MutableStateFlow(ActiveCallIdentity.NONE)

    /**
     * L'appel de CET appareil, lu par la ligne de liste et la bulle du fil (#24244). Contrairement à [snapshot],
     * il existe aussi pendant la sonnerie d'un appel entrant, et pendant la fraction de seconde de sa fin.
     */
    val identity: StateFlow<ActiveCallIdentity> = _identity.asStateFlow()

    private val _microphoneMuted = MutableStateFlow(false)

    /**
     * Le micro coupé, posé AU GESTE même (#17361) : ce que lit la capture de ma parole. [snapshot] ne le dit
     * qu'après l'anti-rebond de 250 ms de la notification, une fenêtre où des segments partiraient encore.
     */
    val microphoneMuted: StateFlow<Boolean> = _microphoneMuted.asStateFlow()

    @Volatile
    private var commands: ActiveCallCommands? = null

    fun publish(snapshot: CallActivitySnapshot?) {
        _snapshot.value = snapshot
    }

    fun publishIdentity(identity: ActiveCallIdentity) {
        _identity.value = identity
    }

    fun setMicrophoneMuted(muted: Boolean) {
        _microphoneMuted.value = muted
    }

    fun attach(commands: ActiveCallCommands) {
        this.commands = commands
    }

    /** Ne retire que ses propres commandes : un appel plus récent garde les siennes. */
    fun detach(commands: ActiveCallCommands) {
        if (this.commands === commands) this.commands = null
    }

    fun hangUp() {
        commands?.hangUp()
    }

    fun toggleMute() {
        commands?.toggleMute()
    }

    fun answer() {
        commands?.answer()
    }

    fun decline() {
        commands?.decline()
    }
}
