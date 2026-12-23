package me.meeshy.sdk.model.auth

/**
 * La porte que le bouton de la connexion ouvre, et qu'il DIT (#23997, #25911) : UN champ d'identifiant, UN mot de
 * passe facultatif, UN bouton. Miroir de la loi iOS et web — toute évolution touche les trois.
 *
 * - un mot de passe assez long ⇒ [Password] : la connexion par identifiant et mot de passe ;
 * - aucun mot de passe et une adresse ⇒ [EmailCode] : le code et le lien partent à cette adresse ;
 * - sinon ⇒ [NeedsPasswordOrEmail] : rien ne part, le bouton attend.
 */
public sealed interface LoginDoor {
    public data object Password : LoginDoor

    /** [email] : l'adresse telle qu'elle part, espaces de bord retirés. */
    public data class EmailCode(val email: String) : LoginDoor

    public data object NeedsPasswordOrEmail : LoginDoor

    public companion object {
        /** « Me connecter » s'allume deux caractères avant le minimum du serveur (décision porteur 2026-12-22). */
        public const val PASSWORD_UNLOCK_LENGTH: Int = SignupForm.PASSWORD_MIN_LENGTH - 2

        public fun acceptsPassword(password: String): Boolean = password.length >= PASSWORD_UNLOCK_LENGTH

        public fun resolve(identifier: String, password: String): LoginDoor {
            if (acceptsPassword(password)) return Password
            if (password.isNotEmpty()) return NeedsPasswordOrEmail
            val email = LoginEmailCandidate.from(identifier)
            return if (email.isNotEmpty()) EmailCode(email) else NeedsPasswordOrEmail
        }

        /** Le bouton est actif quand un identifiant est saisi et qu'une porte s'ouvre vraiment. */
        public fun canContinue(identifier: String, password: String, isSubmitting: Boolean): Boolean =
            identifier.isNotBlank() && !isSubmitting && resolve(identifier, password) != NeedsPasswordOrEmail

        /**
         * « Mot de passe oublié ? » ne paraît qu'après un refus du mot de passe par la passerelle : ni une panne
         * de réseau ni une erreur technique ne disent que le mot de passe est faux.
         */
        public fun offersForgotPassword(refusal: CredentialRefusal): Boolean = when (refusal) {
            CredentialRefusal.REJECTED, CredentialRefusal.TOO_MANY_ATTEMPTS -> true
            CredentialRefusal.OFFLINE,
            CredentialRefusal.INVALID_CODE,
            CredentialRefusal.EXPIRED_CODE,
            CredentialRefusal.UNEXPECTED,
            -> false
        }
    }
}
