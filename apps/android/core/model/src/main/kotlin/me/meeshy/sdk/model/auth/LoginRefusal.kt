package me.meeshy.sdk.model.auth

import java.time.Instant
import java.time.ZoneId
import java.time.chrono.IsoChronology
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/**
 * Un refus de connexion qui AIDE la personne légitime (décision porteur #25369 : garder l'aide).
 * Miroir de `LoginRefusal` (SDK iOS) et de `LoginRefusalText.retryInstant` (MeeshyUI).
 *
 * - [Locked] : le compte est verrouillé après trop d'essais (423 `USER_LOCKED`, #4138) ; la fin du
 *   verrou quand la passerelle la sert (`lockedUntil`), `null` sinon (#25978).
 * - [PasswordNotSet] : le compte n'a pas de mot de passe (401 `PASSWORD_NOT_SET`, #6424) ; son
 *   entrée est le lien de connexion par e-mail, et le mot de passe saisi n'est pas « faux » (#25979).
 */
public sealed interface LoginRefusal {
    public data class Locked(val untilEpochMillis: Long?) : LoginRefusal
    public data object PasswordNotSet : LoginRefusal

    public companion object {
        private const val LOCKED_CODE = "USER_LOCKED"
        private const val PASSWORD_NOT_SET_CODE = "PASSWORD_NOT_SET"
        private const val LOCKED_STATUS = 423

        /** Le refus qui aide, ou `null` : tout autre échec garde sa lecture ([CredentialRefusal]). */
        public fun classify(code: String?, httpStatus: Int?, lockedUntilEpochMillis: Long?): LoginRefusal? {
            val normalized = code?.trim()?.uppercase()
            return when {
                normalized == PASSWORD_NOT_SET_CODE -> PasswordNotSet
                normalized == LOCKED_CODE || httpStatus == LOCKED_STATUS -> Locked(lockedUntilEpochMillis)
                else -> null
            }
        }

        /**
         * L'instant à partir duquel réessayer, dans la langue de l'interface : l'heure seule le jour même, la date et
         * l'heure au-delà ; `null` sans fin servie ou pour un verrou déjà levé (le texte d'aide reste alors). Toujours
         * grégorien, comme [me.meeshy.sdk.model.ShareLinkDateFormat].
         */
        public fun retryInstant(
            untilEpochMillis: Long?,
            nowEpochMillis: Long,
            locale: Locale = Locale.getDefault(),
            zone: ZoneId = ZoneId.systemDefault(),
        ): String? {
            if (untilEpochMillis == null || untilEpochMillis <= nowEpochMillis) return null
            val until = Instant.ofEpochMilli(untilEpochMillis).atZone(zone)
            val sameDay = until.toLocalDate() == Instant.ofEpochMilli(nowEpochMillis).atZone(zone).toLocalDate()
            val base = if (sameDay) {
                DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT)
            } else {
                DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
            }
            return base.withChronology(IsoChronology.INSTANCE).withLocale(locale).format(until)
        }
    }
}
