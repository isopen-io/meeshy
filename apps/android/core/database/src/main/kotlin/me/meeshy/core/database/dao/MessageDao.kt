package me.meeshy.core.database.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow
import me.meeshy.core.database.entity.MessageEntity

@Dao
public interface MessageDao {

    /**
     * Observes a conversation's messages, oldest first. Ordering will move to
     * the server `seq` once the gateway provides it (ADR-021); until then it is
     * `createdAt`.
     */
    @Query("SELECT * FROM messages WHERE conversationId = :conversationId ORDER BY createdAt ASC")
    public fun observeForConversation(conversationId: String): Flow<List<MessageEntity>>

    @Query("SELECT * FROM messages WHERE id = :id")
    public suspend fun find(id: String): MessageEntity?

    /** Les lignes du fil dont la charge nomme [postId] : candidates à une citation retirée (#13296). */
    @Query("SELECT * FROM messages WHERE conversationId = :conversationId AND payload LIKE '%' || :postId || '%'")
    public suspend fun mentioning(conversationId: String, postId: String): List<MessageEntity>

    /**
     * Les lignes qui PEUVENT porter [userId] : son propre message (colonne `senderId`) ou une charge qui le nomme
     * (citation, transfert). Un pré-filtre SQL qui sur-sélectionne — l'id peut figurer dans une URL — ; la loi se
     * lit sur la charge décodée. [userId] est apparié littéralement : échapper `\`, `%` et `_` par `\` d'abord.
     */
    @Query("SELECT * FROM messages WHERE senderId = :rawUserId OR payload LIKE '%' || :userId || '%' ESCAPE '\\'")
    public suspend fun involving(rawUserId: String, userId: String): List<MessageEntity>

    /**
     * #13792 — parmi les [window] lignes les plus RÉCENTES du fil, celles qui PEUVENT dire le bout en bout (drapeau chiffré,
     * ou « e2ee » dans la charge : mode du message, d'une pièce, avis d'activation, lignes non encore rétro-remplies
     * comprises). Le filtre de texte ne court que sur la fenêtre, jamais sur tout l'historique : la sous-requête ne trie que
     * des identifiants, par l'index `(conversationId, createdAt)`. Un pré-filtre : la loi se lit sur la charge décodée
     * (`EndToEndRegimeMemory.cachedThreadSeals`). Les avis de désactivation n'y sont pas lus : comme iOS et le web, aucun
     * avis ne rouvre (#12949, #13821), et un serveur compromis ne peut pas rouvrir le clair par un avis.
     */
    @Query(
        "SELECT * FROM messages WHERE id IN (" +
            "SELECT id FROM messages WHERE conversationId = :conversationId ORDER BY createdAt DESC LIMIT :window) " +
            "AND (isEncrypted = 1 OR payload LIKE '%e2ee%' OR payload LIKE '%\"isEncrypted\":true%')",
    )
    public suspend fun endToEndCandidates(conversationId: String, window: Int): List<MessageEntity>

    /**
     * Le dernier message ACQUITTÉ du fil : celui qu'un résumé de lecture non nommé (passerelle d'avant #7433)
     * décrit. Un envoi en vol (`sendState` posé, pas d'id serveur) ou supprimé n'est jamais ce message-là.
     */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId AND sendState IS NULL " +
            "AND serverId IS NOT NULL AND deletedAt IS NULL ORDER BY createdAt DESC LIMIT 1",
    )
    public suspend fun latestAcknowledged(conversationId: String): MessageEntity?

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId")
    public suspend fun listForConversation(conversationId: String): List<MessageEntity>

    /**
     * The newest [limit] rows for a conversation, most-recent first — a
     * cache-only "peek" read (hard-press preview card) that never loads a
     * conversation's full history into memory.
     */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId " +
            "ORDER BY createdAt DESC LIMIT :limit",
    )
    public suspend fun recentForConversation(conversationId: String, limit: Int): List<MessageEntity>

    /**
     * Observes a conversation's most recent [limit] rows, newest first — the
     * bounded counterpart to [observeForConversation] (#5189). The nominal
     * chat screen only needs a growing window of recent history: an
     * unbounded observe re-decodes the WHOLE conversation from SQLite on
     * every write (a reaction, a translation arriving, a read receipt),
     * however far back that history goes. Callers restore ascending order
     * themselves ([kotlin.collections.List.asReversed], the same convention
     * [recentForConversation]'s callers already use). [observeForConversation]
     * remains for legitimate full-history consumers.
     */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId " +
            "ORDER BY createdAt DESC LIMIT :limit",
    )
    public fun observeRecentForConversation(conversationId: String, limit: Int): Flow<List<MessageEntity>>

    /**
     * INSERT IGNORE : n'écrit que les lignes dont l'identifiant est absent et ne remplace JAMAIS une ligne existante
     * (préchargement d'un push : jamais d'écrasement d'un payload riche). Rend le rowid de chaque ligne, `-1` pour une
     * ligne ignorée.
     */
    @Insert(onConflict = OnConflictStrategy.IGNORE)
    public suspend fun insertIfAbsent(rows: List<MessageEntity>): List<Long>

    @Upsert
    public suspend fun upsertAll(rows: List<MessageEntity>)

    @Query("SELECT * FROM messages WHERE id IN (:ids)")
    public suspend fun findAll(ids: List<String>): List<MessageEntity>

    /**
     * Les messages servis de TOUTES les conversations qui peuvent porter un fichier (#23090), les plus récents d'abord, page
     * après page. Le tri se fait sur le type écrit dans la charge : une rafale de photos ne se décode pas pour rien, et ne
     * cache jamais un document plus ancien. L'appelant juge chaque pièce.
     */
    @Query(
        "SELECT * FROM messages WHERE deletedAt IS NULL AND serverId IS NOT NULL AND (" +
            "payload LIKE '%\"mimeType\":\"application/%' OR payload LIKE '%\"mimeType\":\"text/%' " +
            "OR payload LIKE '%\"mimeType\":\"font/%' OR payload LIKE '%\"mimeType\":\"model/%' " +
            "OR payload LIKE '%\"mimeType\":\"message/%' OR payload LIKE '%\"audioKind\":\"file\"%') " +
            "ORDER BY createdAt DESC, id DESC LIMIT :limit OFFSET :offset",
    )
    public suspend fun fileCandidates(limit: Int, offset: Int): List<MessageEntity>

    /** Combien de ces messages (par l'une de leurs deux clés) ont une ligne ; réémis quand la table bouge (#14618). */
    @Query("SELECT COUNT(*) FROM messages WHERE id IN (:messageIds) OR serverId IN (:messageIds)")
    public fun observeKnownCount(messageIds: List<String>): Flow<Int>

    /** Third level of the id lookup: a row whose primary key is still the local id but whose server id is known. */
    @Query("SELECT * FROM messages WHERE serverId = :serverId LIMIT 1")
    public suspend fun findByServerId(serverId: String): MessageEntity?

    /** The same lookup for a page of served pieces: what this device already knows of their messages (#23090). */
    @Query("SELECT * FROM messages WHERE serverId IN (:serverIds)")
    public suspend fun findByServerIds(serverIds: List<String>): List<MessageEntity>

    /** Rows written before the queryable columns existed, oldest first, for the Kotlin backfill. */
    @Query("SELECT * FROM messages WHERE columnsBackfilled = 0 ORDER BY createdAt ASC LIMIT :limit")
    public suspend fun unbackfilled(limit: Int): List<MessageEntity>

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId AND pinnedAt IS NOT NULL ORDER BY pinnedAt DESC")
    public suspend fun pinned(conversationId: String): List<MessageEntity>

    /** Ephemeral rows whose deadline has passed — what the retention sweep removes. */
    @Query("SELECT * FROM messages WHERE expiresAt IS NOT NULL AND expiresAt <= :nowMillis")
    public suspend fun expiredBefore(nowMillis: Long): List<MessageEntity>

    /**
     * La première échéance après [afterMillis], toutes conversations confondues, `null` sans aucune (#26334). Lue par l'index
     * `expiresAt` : chaque écriture de la table la réévalue pour le prix d'une recherche.
     */
    @Query("SELECT MIN(expiresAt) FROM messages WHERE expiresAt > :afterMillis")
    public fun observeNextDeadline(afterMillis: Long): Flow<Long?>

    /** Les [limit] derniers messages du fil encore LÀ à [nowMillis], le plus récent d'abord : ni partis, ni en échec d'envoi. */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId AND deletedAt IS NULL " +
            "AND (expiresAt IS NULL OR expiresAt > :nowMillis) AND (sendState IS NULL OR sendState != 'FAILED') " +
            "ORDER BY createdAt DESC LIMIT :limit",
    )
    public suspend fun latestLiving(conversationId: String, nowMillis: Long, limit: Int): List<MessageEntity>

    /**
     * The rows that may hold a view-once THIS reader opened: the opening column is set, or the payload says
     * `consumedByMe` (rows written before the column was derived on every write). The caller decides from the decoded
     * payload; a row stays a candidate after it is sealed, so the pass that reads this must be idempotent.
     */
    @Query("SELECT * FROM messages WHERE viewOnceOpenedAt IS NOT NULL OR payload LIKE '%\"consumedByMe\":true%'")
    public suspend fun openedViewOnceCandidates(): List<MessageEntity>

    /** The reader opened a view-once message: permanent, and invisible to a REST refresh. */
    @Query(
        "UPDATE messages SET viewOnceOpenedAt = :openedAt, changeVersion = changeVersion + 1 " +
            "WHERE id = :id AND viewOnceOpenedAt IS NULL",
    )
    public suspend fun markViewOnceOpened(id: String, openedAt: Long)

    @Query(
        "UPDATE messages SET sendState = :sendState, retryCount = :retryCount, lastError = :lastError, " +
            "changeVersion = changeVersion + 1 WHERE id = :id",
    )
    public suspend fun recordSendAttempt(id: String, sendState: String?, retryCount: Int, lastError: String?)

    @Query("SELECT COUNT(*) FROM messages WHERE columnsBackfilled = 0")
    public suspend fun countUnbackfilled(): Int

    /**
     * #18915 — prunes the server rows a recent-window page no longer serves, inside the span the caller HELD
     * before its request only: [fromMillis] (the page's oldest row) through [throughMillis] (the newest server
     * row held before the request), both included. An empty page prunes nothing (#22313: the reader's history
     * floor withholds live messages, and no longer served is not deleted). Older paginated history
     * lies outside the page; a row newer than what was held arrived while the page was in flight (socket, send
     * acknowledgement) — neither can be declared deleted by its absence. Optimistic local rows (`sendState`
     * non-null) are never pruned: the server does not know them yet.
     */
    @Query(
        "DELETE FROM messages WHERE conversationId = :conversationId AND sendState IS NULL " +
            "AND createdAt >= :fromMillis AND createdAt <= :throughMillis AND id NOT IN (:ids)",
    )
    public suspend fun deleteMissingBetween(conversationId: String, fromMillis: Long, throughMillis: Long, ids: List<String>)

    /** The rows [deleteMissingBetween] would prune, read in the same transaction before it (#14655). */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId AND sendState IS NULL " +
            "AND createdAt >= :fromMillis AND createdAt <= :throughMillis AND id NOT IN (:ids)",
    )
    public suspend fun missingBetween(
        conversationId: String,
        fromMillis: Long,
        throughMillis: Long,
        ids: List<String>,
    ): List<MessageEntity>

    /**
     * The rows of a window anchored on an old message (#14670), newest first: [fromMillis] to
     * [throughMillis], both included. The anchored counterpart of [observeRecentForConversation].
     */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId " +
            "AND createdAt >= :fromMillis AND createdAt <= :throughMillis ORDER BY createdAt DESC",
    )
    public fun observeRangeForConversation(
        conversationId: String,
        fromMillis: Long,
        throughMillis: Long,
    ): Flow<List<MessageEntity>>

    /** Les [limit] lignes strictement plus anciennes que [createdAt], la plus récente d'abord : le côté ancien d'un saut. */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId AND createdAt < :createdAt " +
            "ORDER BY createdAt DESC LIMIT :limit",
    )
    public suspend fun olderThan(conversationId: String, createdAt: Long, limit: Int): List<MessageEntity>

    /** Les [limit] lignes strictement plus récentes que [createdAt], la plus ancienne d'abord : le côté récent d'un saut. */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId AND createdAt > :createdAt " +
            "ORDER BY createdAt ASC LIMIT :limit",
    )
    public suspend fun newerThan(conversationId: String, createdAt: Long, limit: Int): List<MessageEntity>

    /** Les lignes d'une recherche, la plus récente d'abord : le mode `Search(ids)` de la fenêtre. */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId AND id IN (:ids) ORDER BY createdAt DESC",
    )
    public fun observeByIds(conversationId: String, ids: List<String>): Flow<List<MessageEntity>>

    /**
     * Oldest server-acked row among the newest [limit] — the `before` cursor of the RECENT window
     * (#14670). The cache may hold an older island (a jump to an old message): paging from the
     * cache's global oldest would leap over the gap between the two.
     */
    @Query(
        "SELECT * FROM (SELECT * FROM messages WHERE conversationId = :conversationId " +
            "ORDER BY createdAt DESC LIMIT :limit) WHERE sendState IS NULL ORDER BY createdAt ASC LIMIT 1",
    )
    public suspend fun oldestSyncedAmongRecent(conversationId: String, limit: Int): MessageEntity?

    /** Oldest server-acked row at or after [fromMillis] — the `before` cursor of an anchored window. */
    @Query(
        "SELECT * FROM messages WHERE conversationId = :conversationId " +
            "AND sendState IS NULL AND createdAt >= :fromMillis ORDER BY createdAt ASC LIMIT 1",
    )
    public suspend fun oldestSyncedSince(conversationId: String, fromMillis: Long): MessageEntity?

    /**
     * The high-water mark for a conversation's SERVER-CONFIRMED messages — MAX
     * `createdAt` among rows with no pending `sendState` (#5206). An optimistic,
     * not-yet-acked row's `createdAt` is CLIENT-assigned, never a value the
     * forward-watermark gap backfill (`GET .../messages?after=`) may safely
     * resume from — same exclusion [deleteMissingBetween] already applies.
     * Read BEFORE a recent-window request: the sweep's start for a cache written
     * before the contiguity watermark existed, and the bound beyond which no
     * validator is sent (#19046 F12). What a page may prune is decided by
     * identity ([syncedIds]), never by this instant (#19046 F3). `null` when the
     * conversation has no synced messages yet.
     */
    @Query(
        "SELECT MAX(createdAt) FROM messages WHERE conversationId = :conversationId " +
            "AND sendState IS NULL",
    )
    public suspend fun newestSyncedCreatedAt(conversationId: String): Long?

    /**
     * #19046 (F3) — the keys of the server rows a conversation holds, read by a revalidation BEFORE its request: what its
     * page may declare gone is decided by identity, never by comparing server instants.
     */
    @Query("SELECT id FROM messages WHERE conversationId = :conversationId AND sendState IS NULL")
    public suspend fun syncedIds(conversationId: String): List<String>

    /** #19046 — the server rows at or after [fromMillis]: what a recent-window page can cover, from its oldest message. */
    @Query("SELECT * FROM messages WHERE conversationId = :conversationId AND sendState IS NULL AND createdAt >= :fromMillis")
    public suspend fun syncedSince(conversationId: String, fromMillis: Long): List<MessageEntity>

    /**
     * #18915 — the versions of the [limit] newest rows of a conversation, optimistic bubbles included, read by a
     * revalidation BEFORE its request: a row some other write moved while the page was in flight keeps what that
     * page, built before, may not undo.
     */
    @Query(
        "SELECT id, changeVersion, createdAt FROM messages WHERE conversationId = :conversationId " +
            "ORDER BY createdAt DESC LIMIT :limit",
    )
    public suspend fun recentVersions(conversationId: String, limit: Int): List<MessageRowVersion>

    /** The ids of the local send bubbles in [sendState] (`SENDING` / `FAILED`) — the boot reconciliation's input. */
    @Query("SELECT id FROM messages WHERE sendState = :sendState")
    public suspend fun idsInSendState(sendState: String): List<String>

    /** Réveille les observateurs d'un message dont seule une ligne dédiée (traduction, transcription) a changé. */
    @Query("UPDATE messages SET changeVersion = changeVersion + 1 WHERE id = :id")
    public suspend fun bumpChangeVersion(id: String)

    @Query("UPDATE messages SET sendState = :sendState, changeVersion = changeVersion + 1 WHERE id = :id")
    public suspend fun updateSendState(id: String, sendState: String?)

    @Query("DELETE FROM messages WHERE id IN (:ids)")
    public suspend fun deleteByIds(ids: List<String>)

    @Query("DELETE FROM messages WHERE conversationId = :conversationId")
    public suspend fun clearConversation(conversationId: String)

    @Query("DELETE FROM messages")
    public suspend fun clear()

    /** Purge du cache : une page de charges, toutes lignes confondues (l'attribution des médias les relit). */
    @Query("SELECT payload FROM messages ORDER BY id LIMIT :limit OFFSET :offset")
    public suspend fun payloadPage(limit: Int, offset: Int): List<String>

    /** Octets réels des charges que la purge peut retirer : jamais une ligne optimiste ni une vue unique ouverte. */
    @Query("SELECT COALESCE(SUM(LENGTH(CAST(payload AS BLOB))), 0) FROM messages WHERE sendState IS NULL AND viewOnceOpenedAt IS NULL")
    public suspend fun purgeablePayloadBytes(): Long

    @Query("DELETE FROM messages WHERE sendState IS NULL AND viewOnceOpenedAt IS NULL")
    public suspend fun clearPurgeable()

    /** Les clés des lignes que [clearPurgeable] va retirer : leurs lignes filles partent avec elles (#19440). */
    @Query("SELECT id, serverId, conversationId FROM messages WHERE sendState IS NULL AND viewOnceOpenedAt IS NULL")
    public suspend fun purgeableKeys(): List<MessageKeys>

    /** Rétention — les lignes confirmées par le serveur plus vieilles que [cutoff] (une ligne optimiste n'est jamais purgée). */
    @Query("SELECT id, serverId, conversationId FROM messages WHERE sendState IS NULL AND createdAt < :cutoff LIMIT :limit")
    public suspend fun retentionKeysOlderThan(cutoff: Long, limit: Int): List<MessageKeys>

    /** Rétention — les éphémères confirmés dont l'échéance est passée. */
    @Query("SELECT id, serverId, conversationId FROM messages WHERE sendState IS NULL AND expiresAt IS NOT NULL AND expiresAt <= :nowMillis LIMIT :limit")
    public suspend fun retentionKeysExpired(nowMillis: Long, limit: Int): List<MessageKeys>

    /** Rétention — toutes les clés d'un fil, pour purger une conversation entière sans orphelin. */
    @Query("SELECT id, serverId, conversationId FROM messages WHERE conversationId = :conversationId")
    public suspend fun retentionKeysForConversation(conversationId: String): List<MessageKeys>

    /** Rétention — les fils qui dépassent [cap] lignes confirmées. */
    @Query("SELECT conversationId FROM messages WHERE sendState IS NULL GROUP BY conversationId HAVING COUNT(*) > :cap")
    public suspend fun conversationsOverCap(cap: Int): List<String>

    /** Rétention — les lignes confirmées au-delà des [keep] plus récentes d'un fil. */
    @Query(
        "SELECT id, serverId, conversationId FROM messages WHERE conversationId = :conversationId AND sendState IS NULL " +
            "ORDER BY createdAt DESC LIMIT -1 OFFSET :keep",
    )
    public suspend fun retentionKeysBeyondNewest(conversationId: String, keep: Int): List<MessageKeys>
}

/** Les deux identifiants sous lesquels les tables filles peuvent référencer un message, et son fil (#19050). */
public data class MessageKeys(val id: String, val serverId: String?, val conversationId: String)

/** Une ligne telle qu'une revalidation la photographie avant sa requête : sa clé, sa version, sa date (#18915). */
public data class MessageRowVersion(val id: String, val changeVersion: Long, val createdAt: Long)

/**
 * Upserts server-truth rows without erasing what only this device knows (retry counter, last
 * error, opened view-once, change version). Call it inside the transaction that writes the page.
 * The message ingestion pipeline (`MessageIngestPipeline`) goes further and skips unchanged rows.
 */
public suspend fun MessageDao.upsertKeepingLocal(rows: List<MessageEntity>) {
    if (rows.isEmpty()) return
    val previous = rows.map { it.id }.chunked(ID_CHUNK).flatMap { findAll(it) }.associateBy { it.id }
    upsertAll(rows.map { it.carryingLocalColumnsOf(previous[it.id]) })
}

/**
 * Whether this row stores exactly what [other] stores, ignoring the bookkeeping that every write
 * moves (`cachedAt`, `changeVersion`) — the test that decides whether an upsert is a real change.
 */
public fun MessageEntity.sameStoredContentAs(other: MessageEntity): Boolean =
    copy(cachedAt = other.cachedAt, changeVersion = other.changeVersion) == other

private const val ID_CHUNK = 500
