package me.meeshy.sdk.model.friend

/** Ce que vaut l'adresse tapée dans la carte « Inviter par e-mail ». */
enum class EmailAddressVerdict {
    /** Rien de tapé (ou que des espaces) : ni aide ni envoi. */
    EMPTY,

    /** Partie locale, `@`, domaine avec point, sans espace : l'envoi est permis. */
    VALID,

    /** Tapée mais pas encore une adresse. */
    INCOMPLETE,

    /** L'adresse du compte courant : on ne s'invite pas soi-même. */
    OWN_ADDRESS,
}

/** Ce que vaut le numéro tapé dans la carte « Inviter par SMS ». */
enum class PhoneNumberVerdict { EMPTY, VALID, INCOMPLETE }

/**
 * LES VÉRIFICATIONS AVANT D'INVITER, pures : l'écran désactive Envoyer et affiche l'aide d'après elles, le
 * ViewModel refuse d'envoyer d'après elles. Les deux valeurs sont lues ROGNÉES.
 */
object InviteAddressRules {

    /** Le moins de chiffres qu'un numéro joignable porte (indicatif local compris). */
    const val MIN_PHONE_DIGITS: Int = 6

    private val phoneSeparators: Set<Char> = setOf('+', ' ', '-', '(', ')')

    fun email(raw: String, ownEmail: String? = null): EmailAddressVerdict {
        val email = raw.trim()
        if (email.isEmpty()) return EmailAddressVerdict.EMPTY
        if (!isWellFormedEmail(email)) return EmailAddressVerdict.INCOMPLETE
        val own = ownEmail?.trim().orEmpty()
        if (own.isNotEmpty() && own.equals(email, ignoreCase = true)) return EmailAddressVerdict.OWN_ADDRESS
        return EmailAddressVerdict.VALID
    }

    /** Une seule `@`, une partie locale, un domaine fait d'au moins deux étiquettes non vides ; aucun blanc. */
    fun isWellFormedEmail(trimmed: String): Boolean {
        if (trimmed.any { it.isWhitespace() }) return false
        val at = trimmed.indexOf('@')
        if (at <= 0 || at != trimmed.lastIndexOf('@')) return false
        val labels = trimmed.substring(at + 1).split('.')
        return labels.size >= 2 && labels.all { it.isNotEmpty() }
    }

    /** L'aide s'affiche pour une adresse refusée, une fois une `@` tapée ou le champ quitté. */
    fun showsEmailHelp(raw: String, ownEmail: String?, focusLeft: Boolean): Boolean {
        val verdict = email(raw, ownEmail)
        if (verdict == EmailAddressVerdict.EMPTY || verdict == EmailAddressVerdict.VALID) return false
        return focusLeft || raw.contains('@')
    }

    fun phone(raw: String): PhoneNumberVerdict {
        val phone = raw.trim()
        if (phone.isEmpty()) return PhoneNumberVerdict.EMPTY
        if (!phone.all { it.isAsciiDigit() || it in phoneSeparators }) return PhoneNumberVerdict.INCOMPLETE
        return if (phone.count { it.isAsciiDigit() } >= MIN_PHONE_DIGITS) PhoneNumberVerdict.VALID else PhoneNumberVerdict.INCOMPLETE
    }

    /** L'aide s'affiche pour un numéro refusé, une fois le champ quitté ou dès qu'un caractère interdit est tapé. */
    fun showsPhoneHelp(raw: String, focusLeft: Boolean): Boolean {
        if (phone(raw) != PhoneNumberVerdict.INCOMPLETE) return false
        return focusLeft || raw.trim().any { !it.isAsciiDigit() && it !in phoneSeparators }
    }

    private fun Char.isAsciiDigit(): Boolean = this in '0'..'9'
}
