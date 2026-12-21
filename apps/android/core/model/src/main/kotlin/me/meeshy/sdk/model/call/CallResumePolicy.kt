package me.meeshy.sdk.model.call

/** Ce que la passerelle apprend quand CET appareil renonce à un appel (#9111) — iOS `CallTeardownSignal`. */
enum class CallTeardownSignal { END, LEAVE, NONE }

/** Pourquoi l'appareil renonce — iOS `CallTeardownCause`. */
enum class CallTeardownCause {
    /** Une panne locale (SDP, chien de garde de connexion, erreur serveur). */
    FAILURE,

    /** La reprise d'un appel en cours a échoué : la grâce du serveur décide, on peut encore revenir. */
    RESUME_FAILURE,

    /** Le système a réinitialisé la pile téléphonique. */
    SYSTEM_RESET,

    /** Le plafond de reconnexion ICE est atteint. */
    RECONNECT_CEILING,
}

/** Où en est l'appel local, pour la seule question de la cession à un autre appareil. */
enum class CallResumeStage { RINGING_INCOMING, CONNECTING, CONNECTED, OTHER }

/**
 * La loi de reprise d'un appel que le serveur tient encore (#9111, #24466) — miroir pur de iOS
 * `CallResumePolicy` : aucune plateforme, aucune horloge, testable en JVM.
 */
object CallResumePolicy {

    /**
     * `call:end` termine l'appel pour TOUT LE MONDE : il ne part que d'un appel jamais décroché. Un appel
     * décroché qu'on perd n'est pas fini — la passerelle tient la place du partant pendant [CallRules.REJOIN_GRACE_MS] ;
     * on QUITTE (`call:leave`) ou on se tait, jamais plus.
     */
    fun teardownSignal(cause: CallTeardownCause, wasAnswered: Boolean, isGroup: Boolean): CallTeardownSignal {
        if (!wasAnswered) return CallTeardownSignal.END
        return when (cause) {
            CallTeardownCause.FAILURE -> CallTeardownSignal.LEAVE
            CallTeardownCause.RESUME_FAILURE, CallTeardownCause.SYSTEM_RESET -> CallTeardownSignal.NONE
            CallTeardownCause.RECONNECT_CEILING -> if (isGroup) CallTeardownSignal.LEAVE else CallTeardownSignal.NONE
        }
    }

    /**
     * Une erreur reçue pendant une reprise qui ne la condamne pas : la ligne du revenant a pu être quittée par la
     * grâce (`NOT_A_PARTICIPANT`), ou deux `call:join` se croiser (`CALL_STATE_CONFLICT`). `CALL_ENDED` reste terminal.
     */
    fun isTransientDuringResume(code: String?, isResuming: Boolean): Boolean =
        isResuming && (code == "NOT_A_PARTICIPANT" || code == "CALL_STATE_CONFLICT")

    /** Jamais moins que la grâce du serveur plus un battement : sinon on raccroche un appel qu'il tient encore. */
    const val MINIMUM_RECONNECT_WINDOW_MS: Long = CallRules.REJOIN_GRACE_MS + CallRules.HEARTBEAT_INTERVAL_MS

    /** Le budget de liaison : celui de l'appel ordinaire, relevé à [MINIMUM_RECONNECT_WINDOW_MS] pour une reprise. */
    fun connectingBudgetMs(isResuming: Boolean, regularMs: Long): Long =
        if (isResuming) maxOf(regularMs, MINIMUM_RECONNECT_WINDOW_MS) else regularMs

    /**
     * Un autre appareil du compte a décroché (`call:already-answered`) : celui-ci s'efface tant qu'il n'a pas de
     * liaison établie — qu'il sonne encore, ou qu'il ait décroché aussi et perdu la course.
     */
    fun yieldsToAnotherDevice(stage: CallResumeStage): Boolean =
        stage == CallResumeStage.RINGING_INCOMING || stage == CallResumeStage.CONNECTING

    /** À la relance : l'appel que le serveur garde à l'utilisateur (sa ligne est vivante) et où quelqu'un l'attend. */
    fun shouldResumeOnLaunch(session: ActiveCallSession?, currentUserId: String): Boolean {
        if (session == null || currentUserId.isEmpty()) return false
        return session.isStillIn(currentUserId) && session.hasOtherActiveParticipant(currentUserId)
    }
}
