package me.meeshy.core.kernel.scenes

/** La passerelle ne connaît pas encore `/me/media-library` : ce n'est pas une panne, ses puces sont absentes (#22603). */
public data object SceneLibraryAbsent : Exception()

/**
 * « Ce serveur ne sert pas mes publications », retenu pour ne pas le redemander ni montrer de puces vides (#22603, part
 * Scènes de `GatewayCapabilityMemory` d'iOS). Un serveur inconnu les montre ; une panne n'apprend rien.
 */
public interface SceneLibraryMemory {
    public fun isAbsent(): Boolean

    public fun learn(absent: Boolean)
}

/** Volatile, pour les témoins. */
public class InMemorySceneLibraryMemory(initial: Boolean = false) : SceneLibraryMemory {
    @Volatile private var absent = initial

    override fun isAbsent(): Boolean = absent

    override fun learn(absent: Boolean) {
        this.absent = absent
    }
}
