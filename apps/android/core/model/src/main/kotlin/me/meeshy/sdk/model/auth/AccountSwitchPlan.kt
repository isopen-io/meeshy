package me.meeshy.sdk.model.auth

/**
 * Ce que toucher un compte enregistré demande (#21245, miroir de `AuthManager.switchAccount` iOS) : son environnement
 * s'applique TOUJOURS d'abord — sa session, ou son mot de passe, ne part que vers le serveur qui l'a émise.
 *
 * Sur Android, le client réseau, le socket et les adresses des médias sont dérivés une fois par processus du serveur
 * persisté : [changesServer] dit qu'un nouveau processus est nécessaire pour les aligner.
 */
sealed interface AccountSwitchPlan {
    val origin: String
    val changesServer: Boolean
    val asksPassword: Boolean

    /** Une session gardée : elle reprend sans aucune saisie. */
    data class Resume(override val origin: String, override val changesServer: Boolean) : AccountSwitchPlan {
        override val asksPassword: Boolean get() = false
    }

    /** Aucune session gardée : la connexion s'ouvre sur ce compte, face au serveur de son environnement. */
    data class Password(override val origin: String, override val changesServer: Boolean) : AccountSwitchPlan {
        override val asksPassword: Boolean get() = true
    }

    companion object {
        fun of(account: SavedAccount, keepsASession: Boolean, runningOrigin: String): AccountSwitchPlan {
            val origin = account.serverOrigin?.trimEnd('/') ?: runningOrigin.trimEnd('/')
            val changesServer = !SessionOriginGuard.mayReach(origin, runningOrigin)
            return if (keepsASession) Resume(origin, changesServer) else Password(origin, changesServer)
        }
    }
}

/** Un jeton ne part jamais vers un autre environnement que celui qui l'a émis (#21245). */
object SessionOriginGuard {
    /** [recordedOrigin] absent : écrit avant que les jetons ne portent leur origine, il garde son comportement d'alors. */
    fun mayReach(recordedOrigin: String?, currentOrigin: String): Boolean =
        recordedOrigin == null || recordedOrigin.trimEnd('/') == currentOrigin.trimEnd('/')
}
