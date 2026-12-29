package me.meeshy.sdk.model.sync

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import me.meeshy.sdk.model.ApiConversation

/**
 * Le cadre que `GET /sync` rend sous `data` (`services/gateway/src/routes/sync/index.ts`) — miroir de
 * `SyncDelta` (iOS). Tout champ est optionnel : une passerelle plus ancienne ou plus récente ne casse
 * pas le décodage, un champ inconnu est ignoré par `MeeshyApi.json`.
 */
@Serializable
data class SyncResponse(
    /** L'horloge SERVEUR du tour : le point de reprise (`since`) du suivant, jamais celle de l'appareil. */
    val checkpoint: String? = null,
    val checkpointSeq: Long? = null,
    /** Le trou dépasse ce que le serveur sait rejouer : le delta ne prouve rien, on escalade. */
    val hasGap: Boolean = false,
    val hasMore: Boolean = false,
    val collections: Map<String, SyncConversationPage> = emptyMap(),
    /** Les fenêtres des fils changés, demandées par `windows=N` ; absentes d'une passerelle plus ancienne. */
    @Serializable(with = SyncThreadWindowsSerializer::class)
    val windows: Map<String, SyncThreadWindow> = emptyMap(),
) {
    val conversations: SyncConversationPage?
        get() = collections[CONVERSATIONS]

    companion object {
        const val CONVERSATIONS: String = "conversations"
    }
}

/**
 * La page de conversations d'un delta. La ligne riche (`conversationRow=list`, #26660) est CELLE de `GET /conversations` ;
 * la passerelle dit qu'elle l'a servie par `row: "list"`. Sans ce mot — une passerelle plus ancienne — la page est faite des
 * lignes maigres de toujours. Une page est donc l'une OU l'autre : [listed] ou [rows], jamais un mélange.
 */
@Serializable(with = SyncConversationPageSerializer::class)
data class SyncConversationPage(
    val rows: List<SyncConversationRow> = emptyList(),
    val listed: List<ApiConversation> = emptyList(),
    val deleted: List<SyncTombstone> = emptyList(),
    val nextCursor: String? = null,
    val truncated: Boolean = false,
) {
    companion object {
        /** La valeur de `conversationRow` qui demande la ligne riche, et de `row` qui dit qu'elle est servie. */
        const val LIST_ROW: String = "list"
    }
}

internal object SyncConversationPageSerializer : KSerializer<SyncConversationPage> {
    private val thin = SyncCollectionPage.serializer(SyncConversationRow.serializer())
    private val rich = SyncCollectionPage.serializer(ApiConversation.serializer())

    override val descriptor: SerialDescriptor get() = thin.descriptor

    override fun deserialize(decoder: Decoder): SyncConversationPage {
        val input = decoder as? JsonDecoder ?: throw SerializationException("Une page de synchro ne se lit que du JSON")
        val body = input.decodeJsonElement()
        val row = ((body as? JsonObject)?.get("row") as? JsonPrimitive)?.contentOrNull
        if (row == SyncConversationPage.LIST_ROW) {
            val page = input.json.decodeFromJsonElement(rich, body)
            return SyncConversationPage(emptyList(), page.rows, page.deleted, page.nextCursor, page.truncated)
        }
        val page = input.json.decodeFromJsonElement(thin, body)
        return SyncConversationPage(page.rows, emptyList(), page.deleted, page.nextCursor, page.truncated)
    }

    override fun serialize(encoder: Encoder, value: SyncConversationPage) =
        throw SerializationException("Une page de synchro se lit, elle ne s'écrit pas")
}

/** UNE collection du delta : ajoutées, modifiées, disparues, et l'ancre de la page suivante. */
@Serializable
data class SyncCollectionPage<Row>(
    val added: List<Row> = emptyList(),
    val modified: List<Row> = emptyList(),
    val deleted: List<SyncTombstone> = emptyList(),
    /** L'ancre de la PAGE SUIVANTE, relayée verbatim en `cursor`. */
    val nextCursor: String? = null,
    /** La fenêtre a coupé cette collection (budget d'octets serveur) : la page est complète, la collection non. */
    val truncated: Boolean = false,
) {
    val rows: List<Row> get() = added + modified
}

/** Une disparition : seul `id` compte au client (pour une conversation, `id == conversationId`). */
@Serializable
data class SyncTombstone(
    val id: String,
    val conversationId: String? = null,
    val deletedAt: String? = null,
)

/**
 * Une conversation telle que `/sync` la SERT (`syncConversationSelect`) : ~21 colonnes, ni aperçu, ni
 * non-lus, ni préférences, ni rôle courant. Tous les champs sont nullables — c'est ce qui permet de
 * savoir ce qui a réellement été servi quand `?fields=` rétrécit la ligne.
 */
@Serializable
data class SyncConversationRow(
    val id: String,
    val identifier: String? = null,
    val type: String? = null,
    val title: String? = null,
    val description: String? = null,
    val avatar: String? = null,
    val banner: String? = null,
    val communityId: String? = null,
    val isActive: Boolean? = null,
    val closedAt: String? = null,
    val memberCount: Int? = null,
    val lastMessageAt: String? = null,
    val defaultWriteRole: String? = null,
    val isAnnouncementChannel: Boolean? = null,
    val slowModeSeconds: Int? = null,
    val encryptionMode: String? = null,
    val encryptionProtocol: String? = null,
    val autoTranslateEnabled: Boolean? = null,
    val createdAt: String? = null,
    val updatedAt: String? = null,
    /** L'AUTRE participant d'un direct seulement (jamais le roster), sans aucune présence. */
    val participants: List<SyncPeerRow> = emptyList(),
)

@Serializable
data class SyncPeerRow(
    val id: String,
    val userId: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
    val user: SyncPeerUser? = null,
)

@Serializable
data class SyncPeerUser(
    val id: String? = null,
    val username: String? = null,
    val displayName: String? = null,
    val avatar: String? = null,
)
