package me.meeshy.sdk.conversation

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * « L'application revient au premier plan » ou « le quitte » : émis par la coque (`ProcessLifecycleOwner`
 * ON_START, ON_STOP), lu par les écrans qui rejouent un travail à ce moment-là (préchargement des
 * messages de la liste) ou qui referment ce qu'un autre ne doit pas trouver ouvert (chats protégés,
 * #26785). Les features ne dépendent pas de `lifecycle-process`.
 */
@Singleton
class AppForegroundSignal @Inject constructor() {
    private val mutableEntered = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val entered: SharedFlow<Unit> = mutableEntered.asSharedFlow()

    private val mutableLeft = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val left: SharedFlow<Unit> = mutableLeft.asSharedFlow()

    fun notifyEntered() {
        mutableEntered.tryEmit(Unit)
    }

    fun notifyLeft() {
        mutableLeft.tryEmit(Unit)
    }
}
