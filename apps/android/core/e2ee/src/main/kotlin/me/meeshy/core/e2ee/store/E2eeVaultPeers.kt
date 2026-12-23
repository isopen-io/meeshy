package me.meeshy.core.e2ee.store

import me.meeshy.core.e2ee.vault.RecordKind
import me.meeshy.core.e2ee.vault.RecordReader

/** Les contacts que CE coffre a connus chiffrés : une session, même archivée, ou une identité épinglée (#20181). */
internal object E2eeVaultPeers {
    private val KINDS = listOf(RecordKind.SESSION, RecordKind.REMOTE_IDENTITY)

    fun accounts(reader: RecordReader): Set<String> =
        KINDS.flatMap { kind -> reader.keys(kind).map { it.substringBeforeLast('.') } }.toSet()

    fun contains(userId: String, reader: RecordReader): Boolean = accounts(reader).any { isSameAccount(it, userId) }
}
