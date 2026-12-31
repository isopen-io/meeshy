package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.entity.MessageEntity
import me.meeshy.core.database.entity.SyncMetaEntity
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.MinimalMessageSeed
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.util.isoToEpochMillis
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class MessageColumnBackfillTest {

    private fun legacyRow(message: ApiMessage, sendState: String? = null) = MessageEntity(
        id = message.id,
        conversationId = message.conversationId,
        seq = null,
        payload = MeeshyApi.json.encodeToString(message),
        createdAt = 10L,
        cachedAt = 20L,
        sendState = sendState,
    )

    private fun message(id: String) = ApiMessage(
        id = id,
        conversationId = "c1",
        senderId = "u1",
        content = "salut",
        messageType = "image",
        pinnedAt = "2026-06-01T11:00:00Z",
        readCount = 2,
    )

    @Test
    fun `les lignes anterieures a la migration recoivent leurs colonnes depuis le payload`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(message("m1")), legacyRow(message("m2"))))

        val processed = MessageColumnBackfill(harness.database, dao).run(batchSize = 1)

        assertThat(processed).isEqualTo(2)
        val row = dao.find("m1")!!
        assertThat(row.senderId).isEqualTo("u1")
        assertThat(row.messageType).isEqualTo("image")
        assertThat(row.pinnedAt).isNotNull()
        assertThat(row.readCount).isEqualTo(2)
        assertThat(row.contentText).isEqualTo("salut")
        assertThat(row.serverId).isEqualTo("m1")
        assertThat(dao.countUnbackfilled()).isEqualTo(0)
    }

    @Test
    fun `le rattrapage est idempotent`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(message("m1"))))
        val backfill = MessageColumnBackfill(harness.database, dao)
        backfill.run()
        val afterFirst = dao.find("m1")

        val second = backfill.run()

        assertThat(second).isEqualTo(0)
        assertThat(dao.find("m1")).isEqualTo(afterFirst)
    }

    @Test
    fun `une ligne optimiste n'a pas d'identifiant serveur`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(message("cid_x"), sendState = "SENDING")))

        MessageColumnBackfill(harness.database, dao).run()

        assertThat(dao.find("cid_x")!!.serverId).isNull()
    }

    @Test
    fun `un payload illisible est marque traite sans boucler`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(message("m1")).copy(payload = "not json")))

        val processed = MessageColumnBackfill(harness.database, dao).run()

        assertThat(processed).isEqualTo(1)
        assertThat(dao.countUnbackfilled()).isEqualTo(0)
    }

    @Test
    fun `le rattrapage garde les colonnes locales`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(message("m1")).copy(retryCount = 4, lastError = "boom", viewOnceOpenedAt = 5L)))

        MessageColumnBackfill(harness.database, dao).run()

        val row = dao.find("m1")!!
        assertThat(row.retryCount).isEqualTo(4)
        assertThat(row.lastError).isEqualTo("boom")
        assertThat(row.viewOnceOpenedAt).isEqualTo(5L)
    }

    private fun openedViewOnce(id: String) = message(id).copy(
        content = "secret",
        isViewOnce = true,
        consumedByMe = true,
        attachments = listOf(me.meeshy.sdk.model.ApiMessageAttachment(id = "a1", fileUrl = "https://cdn/a1.jpg", originalName = "passeport.jpg")),
        encryptedContent = "ciphertext==",
    )

    private suspend fun MessageCollaboratorHarness.decoded(id: String): ApiMessage =
        MeeshyApi.json.decodeFromString(ApiMessage.serializer(), database.messageDao().find(id)!!.payload)

    @Test
    fun `une vue unique heritee ouverte par soi mais jamais scellee est scellee au demarrage`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(openedViewOnce("m1")).copy(columnsBackfilled = true)))

        val sealed = MessageColumnBackfill(harness.database, dao).sealOpenedViewOnces()

        assertThat(sealed).isEqualTo(1)
        val row = dao.find("m1")!!
        assertThat(row.contentText).isNull()
        assertThat(row.encryptedPayload).isNull()
        assertThat(row.viewOnceOpenedAt).isNotNull()
        val message = harness.decoded("m1")
        assertThat(message.content).isEmpty()
        assertThat(message.encryptedContent).isNull()
        assertThat(message.attachments.single().fileUrl).isNull()
        assertThat(message.attachments.single().originalName).isNull()
    }

    @Test
    fun `une vue unique dont seule la colonne d'ouverture est posee est scellee aussi`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(openedViewOnce("m1").copy(consumedByMe = null)).copy(columnsBackfilled = true, viewOnceOpenedAt = 5L)))

        MessageColumnBackfill(harness.database, dao).sealOpenedViewOnces()

        assertThat(harness.decoded("m1").content).isEmpty()
        assertThat(dao.find("m1")!!.viewOnceOpenedAt).isEqualTo(5L)
    }

    @Test
    fun `le scellement au demarrage est idempotent et epargne les messages ordinaires`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(
            listOf(
                legacyRow(openedViewOnce("m1")).copy(columnsBackfilled = true),
                legacyRow(message("m2").copy(consumedByMe = true)).copy(columnsBackfilled = true, viewOnceOpenedAt = 5L),
                legacyRow(message("m3")).copy(columnsBackfilled = true),
            ),
        )
        val backfill = MessageColumnBackfill(harness.database, dao)
        backfill.sealOpenedViewOnces()
        val afterFirst = dao.find("m1")

        val second = backfill.sealOpenedViewOnces()

        assertThat(second).isEqualTo(0)
        assertThat(dao.find("m1")).isEqualTo(afterFirst)
        assertThat(harness.decoded("m2").content).isEqualTo("salut")
        assertThat(harness.decoded("m3").content).isEqualTo("salut")
    }

    @Test
    fun `le passage de demarrage rattrape les colonnes puis scelle`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(legacyRow(openedViewOnce("m1"))))
        val backfill = MessageColumnBackfill(harness.database, dao)

        kotlinx.coroutines.coroutineScope { backfill.launchIn(this).join() }

        assertThat(dao.countUnbackfilled()).isEqualTo(0)
        assertThat(harness.decoded("m1").content).isEmpty()
    }

    /** Ce qu'une version antérieure semait (#26920) : le texte de la bannière à la place de celui du message. */
    private fun bannerSeed(id: String, createdAt: String? = SEEDED_AT, conversationId: String = "c1") = MessageEntityFactory.cached(
        ApiMessage(id = id, conversationId = conversationId, senderId = "u1", content = "Message texte", createdAt = createdAt),
        cachedAt = 20L,
    )

    private fun served(id: String) = bannerSeed(id).let { row ->
        MessageEntityFactory.refreshed(
            row,
            ApiMessage(
                id = id, conversationId = "c1", senderId = "u1", content = "Message texte", createdAt = SEEDED_AT,
                originalLanguage = "fr", sender = ApiMessageSender(userId = "u1", displayName = "Ana"),
            ),
        )
    }

    private suspend fun MessageCollaboratorHarness.watermark(conversationId: String = "c1") =
        database.syncMetaDao().watermark(ThreadSyncKey.of(conversationId))

    @Test
    fun `les lignes semees avec le texte de leur banniere quittent le cache, et elles seules`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        val mine = MessageEntityFactory.local(
            ApiMessage(id = "cid_x", conversationId = "c1", senderId = "me", content = "Message texte", createdAt = SEEDED_AT),
            cachedAt = 20L,
            state = LocalSendState.SENDING,
        )
        val seed = MinimalMessageSeed("m3", "c1", "u1", "Message texte", SEEDED_AT, originalLanguage = "fr")
        dao.upsertAll(listOf(bannerSeed("m1"), served("m2"), MessageEntityFactory.cached(seed.toApiMessage(), 20L), mine))
        val backfill = MessageColumnBackfill(harness.database, dao)

        assertThat(backfill.dropBannerTexts()).isEqualTo(1)
        assertThat(backfill.dropBannerTexts()).isEqualTo(0)

        assertThat(dao.listForConversation("c1").map { it.id }).containsExactly("m2", "m3", "cid_x")
    }

    @Test
    fun `le fil relit depuis la plus ancienne ligne retiree, sans remonter un filigrane deja plus bas`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        val seededAt = isoToEpochMillis(SEEDED_AT)
        listOf("c1" to seededAt + 9_000, "c2" to seededAt - 9_000).forEach { (id, watermark) ->
            harness.database.syncMetaDao().upsert(SyncMetaEntity(ThreadSyncKey.of(id), lastSyncedAt = 1L, contentWatermarkMillis = watermark))
        }
        dao.upsertAll(listOf(bannerSeed("m1", "2026-12-30T13:00:00.000Z"), bannerSeed("m2"), bannerSeed("m3", conversationId = "c2")))

        MessageColumnBackfill(harness.database, dao).dropBannerTexts()

        assertThat(harness.watermark("c1")).isEqualTo(seededAt - 1)
        assertThat(harness.watermark("c2")).isEqualTo(seededAt - 9_000)
    }

    @Test
    fun `sans filigrane, le fil relit depuis ce qui reste detenu, jamais au dela d un trou`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        harness.database.syncMetaDao().upsert(SyncMetaEntity(ThreadSyncKey.of("c1"), lastSyncedAt = 1L))
        dao.upsertAll(listOf(served("m1").copy(createdAt = 1_000L), bannerSeed("m2")))

        MessageColumnBackfill(harness.database, dao).dropBannerTexts()

        assertThat(harness.watermark()).isEqualTo(1_000L)
    }

    @Test
    fun `une ligne sans date part sans faire relire tout l historique`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        harness.database.syncMetaDao().upsert(SyncMetaEntity(ThreadSyncKey.of("c1"), lastSyncedAt = 1L, contentWatermarkMillis = 500L))
        dao.upsertAll(listOf(bannerSeed("m1", createdAt = null)))

        MessageColumnBackfill(harness.database, dao).dropBannerTexts()

        assertThat(dao.find("m1")).isNull()
        assertThat(harness.watermark()).isEqualTo(500L)
    }

    @Test
    fun `le passage de demarrage retire les textes de banniere`() = runHarnessTest { harness ->
        val dao = harness.database.messageDao()
        dao.upsertAll(listOf(bannerSeed("m1")))

        coroutineScope { MessageColumnBackfill(harness.database, dao).launchIn(this).join() }

        assertThat(dao.find("m1")).isNull()
    }

    private companion object {
        const val SEEDED_AT = "2026-12-30T12:43:00.000Z"
    }
}
