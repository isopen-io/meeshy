package me.meeshy.sdk.model.auth

/**
 * La porte que « Continuer » ouvre sur l'écran de connexion (#23997) : UN champ d'identifiant, UN mot de passe
 * facultatif, UN bouton. Miroir de la loi iOS et web — toute évolution touche les trois.
 *
 * - un mot de passe saisi ⇒ [Password] : la connexion par identifiant et mot de passe, inchangée ;
 * - sinon, un identifiant qui est une adresse ⇒ [EmailCode] : le code et le lien partent à cette adresse ;
 * - sinon ⇒ [NeedsPasswordOrEmail] : rien ne part, le champ dit ce qui manque.
 */
public sealed interface LoginDoor {
    public data object Password : LoginDoor

    /** [email] : l'adresse telle qu'elle part, espaces de bord retirés. */
    public data class EmailCode(val email: String) : LoginDoor

    public data object NeedsPasswordOrEmail : LoginDoor

    public companion object {
        public fun resolve(identifier: String, password: String): LoginDoor {
            if (password.isNotEmpty()) return Password
            val email = LoginEmailCandidate.from(identifier)
            return if (email.isNotEmpty()) EmailCode(email) else NeedsPasswordOrEmail
        }

        /** « Continuer » est actif dès que l'identifiant existe : le mot de passe ne le retient jamais. */
        public fun canContinue(identifier: String, isSubmitting: Boolean): Boolean =
            identifier.isNotBlank() && !isSubmitting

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
