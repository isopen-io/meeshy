package me.meeshy.core.kernel.vault

import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptReading
import me.meeshy.core.kernel.service.KernelKeptRow

/** Lit une ligne gardée sous la clé de son dossier, commun ou à part. */
internal class KernelKeptReader(private val vault: KernelVault) {

    fun entry(row: KernelKeptRow, folder: String, key: ByteArray, preferredLanguages: List<String>): KernelKeptEntry {
        val summary = when (val reading = reading(row, folder, key)) {
            is KernelKeptReading.Message -> summary(reading.message, preferredLanguages)
            is KernelKeptReading.Link -> KernelKeptSummary.Link(reading.link)
            KernelKeptReading.Newer -> KernelKeptSummary.Newer
            KernelKeptReading.Unreadable -> KernelKeptSummary.Unreadable
        }
        return KernelKeptEntry(row.id, KernelPhases.epochMs(row.createdAt), summary, row.clientItemId, row.isDeposit)
    }

    /** Une clé, un manifeste ou un corps refusés : illisible. La passerelle n'y peut rien changer sans que cela se voie. */
    fun reading(row: KernelKeptRow, folder: String, key: ByteArray): KernelKeptReading = try {
        vault.deposits.itemKey(row, folder, key)
            .use { KernelKept.read(KernelCrypto.openManifestJson(row.encryptedManifest, it), row.partCount) }
    } catch (_: KernelCryptoException) {
        KernelKeptReading.Unreadable
    }

    private fun summary(message: KernelKeptMessage, preferredLanguages: List<String>) = KernelKeptSummary.Message(
        author = message.author.displayName,
        sentAtEpochMs = KernelPhases.epochMs(message.sentAt),
        messageType = message.messageType,
        excerpt = message.text?.served(preferredLanguages)?.takeIf { it.isNotBlank() }?.let(::excerpt),
        pieceCount = message.pieces.size,
        conversationId = message.ref.conversationId,
        conversationTitle = message.ref.conversationTitle,
    )

    /** Sans couper un caractère en deux. */
    private fun excerpt(text: String): String =
        if (text.codePointCount(0, text.length) <= EXCERPT_LENGTH) text else text.substring(0, text.offsetByCodePoints(0, EXCERPT_LENGTH))

    private companion object {
        const val EXCERPT_LENGTH = 200
    }
}
