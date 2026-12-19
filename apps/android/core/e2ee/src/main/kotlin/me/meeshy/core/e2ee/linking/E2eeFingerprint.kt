package me.meeshy.core.e2ee.linking

import java.util.Base64
import me.meeshy.sdk.model.e2ee.SafetyNumberText
import org.signal.libsignal.protocol.IdentityKey
import org.signal.libsignal.protocol.fingerprint.Fingerprint
import org.signal.libsignal.protocol.fingerprint.NumericFingerprintGenerator

/**
 * L'empreinte libsignal entre deux identités (le « numéro de sécurité »), miroir de `E2EEFingerprint` (iOS) :
 * `NumericFingerprintGenerator`, version 2, 5 200 itérations — les valeurs de Signal. Les deux côtés affichent les MÊMES
 * 60 chiffres ; le code scannable de l'un ne correspond qu'à celui de l'autre.
 */
public object E2eeFingerprint {
    public const val VERSION: Int = 2
    public const val ITERATIONS: Int = 5200

    /**
     * L'identifiant stable d'un appareil de MON compte (spec § 3.5). Le préfixe sépare ce domaine de celui des numéros de
     * sécurité d'un contact (#12520) : une empreinte calculée pour l'un ne vaut jamais pour l'autre.
     */
    public fun ownDeviceIdentifier(userId: String, deviceId: Int): ByteArray =
        "meeshy-own-device:v1:${userId.lowercase()}.$deviceId".toByteArray(Charsets.UTF_8)

    /**
     * L'identifiant stable d'un appareil dans le numéro de sécurité d'un CONTACT (#12520) : `meeshy-safety-number:v1:<compte en
     * minuscules>.<numéro d'appareil>`, en UTF-8. Un autre domaine que [ownDeviceIdentifier].
     */
    public fun safetyNumberIdentifier(userId: String, deviceId: Int): ByteArray =
        SafetyNumberText.identifier(userId, deviceId).toByteArray(Charsets.UTF_8)

    public fun between(localIdentifier: ByteArray, localKey: IdentityKey, remoteIdentifier: ByteArray, remoteKey: IdentityKey): Fingerprint =
        NumericFingerprintGenerator(ITERATIONS).createFor(VERSION, localIdentifier, localKey, remoteIdentifier, remoteKey)
}

/**
 * Ce que porte le QR d'appairage, miroir de `E2EEPairingPayload` (iOS) : du TEXTE, que tout lecteur rend tel quel —
 * `meeshy-device-link:v1:<base64url sans remplissage de l'encodage scannable>`.
 */
public object E2eePairingPayload {
    private const val PREFIX = "meeshy-device-link:v1:"

    public fun encode(scannable: ByteArray): String = PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(scannable)

    /** `null` pour tout ce qui n'est pas un code d'appairage de cette version. */
    public fun decode(text: String): ByteArray? {
        if (!text.startsWith(PREFIX)) return null
        return try {
            Base64.getUrlDecoder().decode(text.removePrefix(PREFIX))
        } catch (_: IllegalArgumentException) {
            null
        }
    }
}
