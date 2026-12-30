package me.meeshy.core.kernel.vault

import java.security.MessageDigest
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.KernelCrypto
import me.meeshy.core.kernel.KernelCryptoException
import me.meeshy.core.kernel.deposit.KernelDepositKeyScope
import me.meeshy.core.kernel.service.KernelKeptMove
import me.meeshy.core.kernel.service.KernelKeptRow
import me.meeshy.core.kernel.service.KernelKeptServiceProviding

/** Un dossier gardé et sa clé, que l'appelant efface. */
internal class KernelKeptPlace(val folder: String, val key: ByteArray)

/** [ids] : ceux qui sont dans l'autre dossier. [left] : ceux qui restent ; l'écran les montre, aucun ne se perd en silence. */
internal data class KernelKeptMoved(val ids: List<String>, val left: List<KernelKeptEntry>)

/**
 * Range des éléments gardés d'un dossier à un autre (#26896), miroir de `KernelKeptMoving` (MeeshySDK). Seule l'enveloppe de la
 * DEK change : ni le manifeste ni le contenu ne se rechiffrent.
 */
internal class KernelKeptMoving(
    private val service: KernelKeptServiceProviding,
    private val reader: KernelKeptReader,
    private val crypto: CoroutineDispatcher,
    /** Lève une exception si l'on est sorti du Kernel : plus rien ne part. */
    private val stayInside: () -> Unit,
) {
    /**
     * Lit tout [from], puis déplace vers [to] ce que [belongs] désigne. Rien ne part avant que tout soit lu : une ligne qui
     * change de dossier pendant la lecture décalerait la page suivante.
     */
    suspend fun move(from: KernelKeptPlace, to: KernelKeptPlace, session: String, belongs: (KernelKeptEntry) -> Boolean): KernelKeptMoved {
        val moves = LinkedHashMap<String, KernelKeptMove>()
        val left = LinkedHashMap<String, KernelKeptEntry>()
        val seen = HashSet<String>()
        var cursor: String? = null
        do {
            stayInside()
            val page = service.keptItems(from.folder, cursor, session)
            withContext(crypto) {
                page.items.forEach { row ->
                    val entry = reader.entry(row, from.folder, from.key, emptyList())
                    left[row.id] = entry
                    if (belongs(entry)) rewrapped(row, from.key, to.key)?.let { moves[row.id] = it }
                }
            }
            cursor = page.nextCursor
            if (cursor != null && !seen.add(cursor)) throw KernelKeptCursorRepeated()
        } while (cursor != null)
        val ids = moves.values.chunked(KernelKeptServiceProviding.MOVE_BATCH).flatMap { batch ->
            stayInside()
            service.moveKeptItems(batch, from.folder, to.folder, session)
        }
        return KernelKeptMoved(ids, (left - ids.toSet()).values.toList())
    }

    /**
     * `null` : un ajout sans code pas encore remis sous la clé du dossier, ou une clé refusée. L'ancienne enveloppe ne revient pas :
     * la nouvelle s'ouvre ici avant de partir.
     */
    private fun rewrapped(row: KernelKeptRow, from: ByteArray, to: ByteArray): KernelKeptMove? {
        if (row.depositSeal != null || row.wrappedDek.isEmpty()) return null
        return try {
            opened(row, row.wrappedDek, from).use { dek ->
                val wrapped = wrapped(row, dek, to)
                KernelKeptMove(row.id, wrapped).takeIf { opened(row, wrapped, to).use { MessageDigest.isEqual(it, dek) } }
            }
        } catch (_: KernelCryptoException) {
            null
        }
    }

    /** La marque d'origine reste : un ajout sans code ne passe jamais pour un ajout fait avec le code. */
    private fun opened(row: KernelKeptRow, wrapped: String, key: ByteArray): ByteArray =
        if (row.isDeposit) KernelCrypto.openBound(wrapped, key, KernelDepositKeyScope.convertedWrapAad(row.clientItemId))
        else KernelCrypto.unwrapItemKey(wrapped, key, row.clientItemId)

    private fun wrapped(row: KernelKeptRow, dek: ByteArray, key: ByteArray): String =
        if (row.isDeposit) KernelCrypto.sealBound(dek, key, KernelDepositKeyScope.convertedWrapAad(row.clientItemId))
        else KernelCrypto.wrapItemKey(dek, key, row.clientItemId)
}
