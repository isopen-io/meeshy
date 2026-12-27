package me.meeshy.core.kernel.kept

import kotlinx.coroutines.withTimeoutOrNull

/** Ce qui attend au bout de « Voir dans la conversation » (#26055, miroir de `KernelChatsDoor.Answer` d'iOS). */
public enum class KernelChatsAnswer {
    REACHABLE,

    /** La conversation est là, le message n'y est plus. */
    MESSAGE_GONE,
    GONE,

    /** Une panne n'est jamais dite « disparu » : elle se retente. */
    UNREACHABLE,
}

/** Ce que le serveur dit d'une conversation. */
public enum class KernelChatsConversation {
    OPEN,
    GONE,
    UNKNOWN,
    ;

    public companion object {
        private val GONE_STATUSES = setOf(403, 404, 410)
        private val GONE_CODES = setOf("CONVERSATION_NOT_FOUND", "CONVERSATION_CLOSED", "CONVERSATION_ACCESS_DENIED")

        /** Supprimée pour tous, une conversation est encore servie, inactive. */
        public fun served(isActive: Boolean?): KernelChatsConversation = if (isActive == false) GONE else OPEN

        /**
         * La passerelle répond de même si elle n'existe plus ou n'est plus à nous ; une plus ancienne disait l'accès refusé.
         * Sans SON code, un refus vient d'un intermédiaire, ou parle d'autre chose : il ne prouve rien.
         */
        public fun refused(status: Int?, code: String?): KernelChatsConversation =
            if (status in GONE_STATUSES && code in GONE_CODES) GONE else UNKNOWN
    }
}

/** Ce que le serveur dit d'un message, dans la page qui l'entoure. */
public enum class KernelChatsHeld {
    HELD,

    /** La conversation est servie sans lui. */
    MISSING,

    /** La page est refusée : la conversation n'est plus là, ou plus à nous. Le cache, lui, pouvait la dire active. */
    CONVERSATION_GONE,

    /** Hors ligne ou trop lent : on n'en affirme rien. */
    UNKNOWN,
}

public interface KernelChatsSource {
    /** Le cache tient cette conversation et la dit active : le serveur n'a pas à trancher. */
    public suspend fun isKnown(conversationId: String): Boolean

    public suspend fun ask(conversationId: String): KernelChatsConversation

    /** Le serveur sert-il encore ce message ? */
    public suspend fun holds(origin: KernelKeptOrigin): KernelChatsHeld

    public object None : KernelChatsSource {
        override suspend fun isKnown(conversationId: String): Boolean = false

        override suspend fun ask(conversationId: String): KernelChatsConversation = KernelChatsConversation.UNKNOWN

        override suspend fun holds(origin: KernelKeptOrigin): KernelChatsHeld = KernelChatsHeld.UNKNOWN
    }
}

/** D'un message gardé à sa conversation : on ne quitte le Kernel qu'une fois sûr qu'elle existe encore. */
public class KernelChatsDoor(private val source: KernelChatsSource) {
    public suspend fun answer(origin: KernelKeptOrigin): KernelChatsAnswer {
        if (!source.isKnown(origin.conversationId)) {
            when (source.ask(origin.conversationId)) {
                KernelChatsConversation.OPEN -> Unit
                KernelChatsConversation.GONE -> return KernelChatsAnswer.GONE
                KernelChatsConversation.UNKNOWN -> return KernelChatsAnswer.UNREACHABLE
            }
        }
        return when (withTimeoutOrNull(PATIENCE_MS) { source.holds(origin) }) {
            KernelChatsHeld.MISSING -> KernelChatsAnswer.MESSAGE_GONE
            KernelChatsHeld.CONVERSATION_GONE -> KernelChatsAnswer.GONE
            KernelChatsHeld.HELD, KernelChatsHeld.UNKNOWN, null -> KernelChatsAnswer.REACHABLE
        }
    }

    public companion object {
        public const val PATIENCE_MS: Long = 4_000
    }
}
