package me.meeshy.sdk.model.e2ee

import java.util.Base64

/**
 * Le TEXTE du numéro de sécurité d'un appareil de contact, v1 (#12520, #24451), miroir de `E2EESafetyNumberPayload` et de
 * `E2EEFingerprint.safetyNumberIdentifier` (iOS). Paramètres et vecteurs communs aux trois clients :
 * `packages/shared/fixtures/e2ee-safety-number/`. Rien ici ne calcule une empreinte : c'est `NumericFingerprintGenerator`
 * de libsignal, dans `:core:e2ee`.
 */
object SafetyNumberText {
    const val FAMILY: String = "meeshy-safety-number:"
    const val PREFIX: String = FAMILY + "v1:"

    /**
     * L'identifiant stable d'un appareil dans un numéro de sécurité : compte en minuscules, numéro d'appareil décimal. Le
     * préfixe sépare ce domaine de l'appairage de mes propres appareils (`meeshy-own-device:v1:`, #12976).
     */
    fun identifier(userId: String, deviceId: Int): String = "$PREFIX${userId.lowercase()}.$deviceId"

    /** Ce que porte le QR : le préfixe, puis le base64url SANS remplissage de l'encodage scannable de libsignal. */
    fun encode(scannable: ByteArray): String = PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(scannable)

    /** Lu dans l'ordre des règles 1 à 3 : la famille, puis la version, puis un corps écrit dans le seul alphabet base64url. */
    fun read(text: String): SafetyNumberReading {
        if (!text.startsWith(FAMILY)) return SafetyNumberReading.Unreadable
        if (!text.startsWith(PREFIX)) return SafetyNumberReading.UnsupportedVersion
        val body = text.substring(PREFIX.length)
        if (body.isEmpty() || !body.all(::isBase64Url)) return SafetyNumberReading.Unreadable
        val decoded = try {
            Base64.getUrlDecoder().decode(body)
        } catch (_: IllegalArgumentException) {
            return SafetyNumberReading.Unreadable
        }
        return if (decoded.isEmpty()) SafetyNumberReading.Unreadable else SafetyNumberReading.Scannable(decoded)
    }

    private fun isBase64Url(char: Char): Boolean = char in 'A'..'Z' || char in 'a'..'z' || char in '0'..'9' || char == '-' || char == '_'
}

/** Ce qu'un texte lu contient, avant toute comparaison. */
sealed interface SafetyNumberReading {
    /** Les octets que libsignal compare (`ScannableFingerprint`). */
    class Scannable(val bytes: ByteArray) : SafetyNumberReading
    data object UnsupportedVersion : SafetyNumberReading
    data object Unreadable : SafetyNumberReading
}

/** Ce que dit un code lu, comparé au numéro attendu. Seul [MATCH] vérifie. [wire] : le mot du fichier de vecteurs. */
enum class SafetyNumberVerdict(val wire: String) {
    /** Le code est celui que l'appareil du contact montre pour cet appareil-ci. */
    MATCH("match"),

    /** Un numéro de sécurité lisible, mais pas celui-là. */
    MISMATCH("mismatch"),

    /** Un numéro de sécurité d'une version que cette app ne sait pas comparer. */
    UNSUPPORTED_VERSION("unsupported-version"),

    /** Pas un numéro de sécurité. */
    UNREADABLE("unreadable"),
    ;

    companion object {
        /**
         * Le verdict d'un texte lu : les règles 1 à 3 tranchent sans [compare] ; la règle 4 lui remet les octets lus, et
         * c'est libsignal qui répond.
         */
        fun of(text: String, compare: (ByteArray) -> SafetyNumberVerdict): SafetyNumberVerdict = when (val read = SafetyNumberText.read(text)) {
            SafetyNumberReading.Unreadable -> UNREADABLE
            SafetyNumberReading.UnsupportedVersion -> UNSUPPORTED_VERSION
            is SafetyNumberReading.Scannable -> compare(read.bytes)
        }

        /** Le verdict d'un code devant PLUSIEURS appareils du contact : un seul qui correspond suffit ; sans appareil, rien n'est identique. */
        fun strongest(verdicts: List<SafetyNumberVerdict>): SafetyNumberVerdict = entries.firstOrNull { it in verdicts } ?: MISMATCH
    }
}

/**
 * Le numéro de sécurité entre ce téléphone et UN appareil du contact, miroir de `E2EESafetyNumber` (iOS).
 *
 * @param identityKey la clé d'identité sur laquelle le numéro est calculé (celle du coffre), en base64
 * @param displayable les 60 chiffres, les mêmes sur l'écran du contact
 * @param qrPayload le texte du QR que CE téléphone montre
 * @param verifiedAt l'heure LOCALE de la comparaison par QR ; `null` sans comparaison, ou si la clé a changé depuis
 */
data class SafetyNumber(
    val deviceId: Int,
    val identityKey: String,
    val displayable: String,
    val qrPayload: String,
    val verifiedAt: Long?,
) {
    val isVerified: Boolean get() = verifiedAt != null

    /** Les 60 chiffres en 12 groupes de 5, comme Signal et l'app iOS les montrent. */
    val groups: List<String> get() = displayable.filter(Char::isDigit).chunked(GROUP)

    private companion object {
        const val GROUP = 5
    }
}

/** Où en est la vérification d'un CONTACT, tous ses appareils confondus. */
enum class PeerVerificationStanding {
    /** Aucun appareil de ce contact n'a encore de session ici : rien à comparer. */
    UNAVAILABLE,
    UNVERIFIED,

    /** Au moins un appareil vérifié, au moins un qui ne l'est pas : un appareil ajouté depuis, ou une clé remplacée. */
    PARTIALLY_VERIFIED,
    VERIFIED,
    ;

    companion object {
        fun of(numbers: List<SafetyNumber>): PeerVerificationStanding {
            if (numbers.isEmpty()) return UNAVAILABLE
            val verified = numbers.count { it.isVerified }
            return when (verified) {
                numbers.size -> VERIFIED
                0 -> UNVERIFIED
                else -> PARTIALLY_VERIFIED
            }
        }
    }
}

/** Le résultat d'un code lu : le verdict et, s'il correspond, l'appareil du contact qu'il vient de vérifier. */
data class SafetyNumberScan(val verdict: SafetyNumberVerdict, val deviceId: Int?)

/** Ce que l'écran dit après la lecture d'un code. Seul [VERIFIED] vient d'une comparaison réussie. */
enum class SafetyNumberScanNotice {
    VERIFIED,

    /** Un numéro de sécurité lisible, mais pas celui de ce contact pour ce téléphone. */
    DIFFERENT,
    UNSUPPORTED_VERSION,
    UNREADABLE,

    /** Le coffre n'a pas répondu : rien n'a été comparé. */
    FAILED,
    ;

    /** Le lecteur se referme après ce résultat : il n'y a plus rien à lire. Après tout autre, il attend un autre code. */
    val endsReading: Boolean get() = this == VERIFIED

    companion object {
        fun of(scan: SafetyNumberScan?): SafetyNumberScanNotice = when (scan?.verdict) {
            SafetyNumberVerdict.MATCH -> VERIFIED
            SafetyNumberVerdict.MISMATCH -> DIFFERENT
            SafetyNumberVerdict.UNSUPPORTED_VERSION -> UNSUPPORTED_VERSION
            SafetyNumberVerdict.UNREADABLE -> UNREADABLE
            null -> FAILED
        }
    }
}

enum class SafetyNumberLoad { LOADING, LOADED, UNAVAILABLE }

/**
 * Ce que l'écran du numéro de sécurité montre, miroir de `SafetyNumberVerificationModel` (iOS). Rien n'y est dit « vérifié »
 * sans un code lu qui correspond : [standing] ne lit que les numéros que le COFFRE a rendus ([read]), jamais le résultat
 * d'une lecture ([compared]).
 */
data class SafetyNumberScreen(
    val numbers: List<SafetyNumber> = emptyList(),
    val load: SafetyNumberLoad = SafetyNumberLoad.LOADING,
    val notice: SafetyNumberScanNotice? = null,
    val isComparing: Boolean = false,
) {
    val standing: PeerVerificationStanding get() = PeerVerificationStanding.of(numbers)

    /** Le contact a plusieurs appareils : chacun a son numéro, on dit lequel. */
    val namesDevices: Boolean get() = numbers.size > 1

    /** Un code lu pendant qu'un autre est comparé, ou qu'un résultat est à l'écran, n'est pas lu. */
    val acceptsScan: Boolean get() = load == SafetyNumberLoad.LOADED && notice == null && !isComparing

    /** Ce que le coffre rend ; `null` (il n'a pas répondu) ou aucun appareil : rien à comparer. */
    fun read(served: List<SafetyNumber>?): SafetyNumberScreen =
        if (served.isNullOrEmpty()) copy(numbers = emptyList(), load = SafetyNumberLoad.UNAVAILABLE)
        else copy(numbers = served, load = SafetyNumberLoad.LOADED)

    fun comparing(): SafetyNumberScreen = copy(isComparing = true)

    fun compared(scan: SafetyNumberScan?): SafetyNumberScreen = copy(isComparing = false, notice = SafetyNumberScanNotice.of(scan))

    fun noticeRead(): SafetyNumberScreen = copy(notice = null)
}
