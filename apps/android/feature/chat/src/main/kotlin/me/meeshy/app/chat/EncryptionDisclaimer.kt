package me.meeshy.app.chat

import me.meeshy.sdk.model.EndToEndRegime

/**
 * Whether the end-to-end-encryption notice should sit at the top of the message list.
 *
 * The notice says that nobody outside the conversation can read it. It therefore appears
 * only when [EndToEndRegime.isEndToEnd] holds: `server` and `hybrid` are readable by the
 * gateway, and an unknown mode promises nothing (#26890).
 *
 * It shows once the reader has reached the very start of history ([shouldShow] with
 * `hasOlderMessages` false), and never while the cold-start skeleton is up.
 */
object EncryptionDisclaimer {

    fun shouldShow(
        encryptionMode: String?,
        hasOlderMessages: Boolean,
        isLoadingInitial: Boolean,
    ): Boolean = EndToEndRegime.isEndToEnd(encryptionMode) && !hasOlderMessages && !isLoadingInitial
}
