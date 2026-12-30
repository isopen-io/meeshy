package me.meeshy.sdk.lock

import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Ce que le Kernel doit montrer, une fois son code accepté. */
sealed interface KernelOpening {
    /** Sa puce « Chats ». */
    data object Chats : KernelOpening

    /** Un chat qu'il range : il s'ouvre sans son propre code. */
    data class Chat(val conversationId: String) : KernelOpening {
        override fun toString(): String = "Chat"
    }
}

/**
 * Demander le Kernel depuis la liste ou depuis un chat qu'il range (#26785, miroir de `KernelOpenPresenter` d'iOS). La
 * demande est un état : une activité recréée la retrouve. Elle ne sert qu'une fois, et ne vit qu'en mémoire.
 */
@Singleton
class KernelDoor @Inject constructor() {
    private val mutableRequested = MutableStateFlow<KernelOpening?>(null)

    /** Ce que l'application doit présenter. */
    val requested: StateFlow<KernelOpening?> = mutableRequested.asStateFlow()

    private val mutableAwaited = MutableStateFlow<KernelOpening?>(null)

    /** Ce que le Kernel, présenté, doit encore montrer. */
    val awaited: StateFlow<KernelOpening?> = mutableAwaited.asStateFlow()

    fun open(opening: KernelOpening) {
        mutableAwaited.value = opening
        mutableRequested.value = opening
    }

    fun presented(opening: KernelOpening) {
        mutableRequested.compareAndSet(opening, null)
    }

    /** [opening] est servie, ou abandonnée avec l'écran du Kernel ; une demande plus récente reste. */
    fun forget(opening: KernelOpening) {
        mutableAwaited.compareAndSet(opening, null)
        mutableRequested.compareAndSet(opening, null)
    }
}
