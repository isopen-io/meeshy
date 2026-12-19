package me.meeshy.core.kernel

import java.util.Base64

/** base64url sans bourrage — le format des messages OPAQUE et des clés scellées, sur les trois clients. */
public object KernelBase64Url {
    public fun encode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    /** `null` pour tout texte qui n'est pas du base64url (avec ou sans bourrage). */
    public fun decode(text: String): ByteArray? = try {
        Base64.getUrlDecoder().decode(text)
    } catch (_: IllegalArgumentException) {
        null
    }
}
