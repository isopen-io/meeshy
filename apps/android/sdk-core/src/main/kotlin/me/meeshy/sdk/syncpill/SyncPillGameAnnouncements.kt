package me.meeshy.sdk.syncpill

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/** Un acte du Jeu qui avance, son libellé déjà composé dans la langue de l'interface ; [id] est unique par avance. */
data class SyncPillGameAnnouncement(val id: String, val label: String)

/**
 * LE PASSAGE DE L'ACTE DU JEU VERS LA PASTILLE (#25340, miroir d'iOS #25336) : l'écran de conversation qui voit l'acte
 * avancer le publie ici, et la pastille globale le dit — il n'y a plus de capsule d'acte séparée.
 */
@Singleton
class SyncPillGameAnnouncements @Inject constructor() {
    private val flow = MutableSharedFlow<SyncPillGameAnnouncement>(extraBufferCapacity = 4)

    val announcements: SharedFlow<SyncPillGameAnnouncement> = flow.asSharedFlow()

    fun announce(announcement: SyncPillGameAnnouncement) {
        flow.tryEmit(announcement)
    }
}
