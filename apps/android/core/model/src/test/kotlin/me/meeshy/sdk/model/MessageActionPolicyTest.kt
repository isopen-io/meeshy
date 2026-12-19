package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MessageActionPolicy.Action
import org.junit.Test

/** Les critères de la loi des actions dits en clair, en plus du rejeu des vecteurs partagés. */
class MessageActionPolicyTest {

    private val created = 1_792_494_000_000L
    private val hour = 60L * 60 * 1000

    private fun viewer(
        platformRole: String? = "USER",
        conversationRole: String? = "member",
        isDeclaredMinor: Boolean = false,
    ) = ConversationViewerAuthority(
        id = "user-viewer",
        participantId = "part-viewer",
        hasAccount = true,
        isAnonymous = false,
        platformRoleRaw = platformRole,
        conversationRoleRaw = conversationRole,
        isActiveMember = true,
        canSendMessages = true,
        isDeclaredMinor = isDeclaredMinor,
    )

    private fun actions(
        mine: Boolean = false,
        type: String = "group",
        encryptionMode: String? = null,
        viewer: ConversationViewerAuthority = viewer(),
        subject: MessageContentKind.Subject = MessageContentKind.Subject(id = "65f000000000000000000001", content = "Bonjour"),
        now: Long = created + hour,
        deviceTranslation: DeviceTranslationCapability = DeviceTranslationCapability.UNAVAILABLE,
    ) = MessageActionPolicy.actionsFor(
        MessageActionPolicy.Input(
            message = MessageActionPolicy.Message(
                subject = subject,
                senderId = if (mine) "part-viewer" else "part-author",
                authorUserId = if (mine) "user-viewer" else "user-author",
                createdAtMillis = created,
            ),
            conversation = MessageActionPolicy.Conversation(type = type, encryptionMode = encryptionMode),
            viewer = viewer,
            nowMillis = now,
            deviceTranslation = deviceTranslation,
        ),
    )

    @Test
    fun `report follows the TS law, never on his own message, always on someone else`() {
        assertThat(actions(mine = true).verdicts.report).isFalse()
        assertThat(actions(mine = false).verdicts.report).isTrue()
        assertThat(actions(mine = false).groups.more).contains(Action.REPORT)
    }

    @Test
    fun `in E2EE a capable device translates on device and an incapable one is not offered translate`() {
        val capable = actions(encryptionMode = "e2ee", deviceTranslation = DeviceTranslationCapability.AVAILABLE)
        assertThat(capable.verdicts.translate).isEqualTo(MessageActionPolicy.TranslateVerdict.DEVICE)
        val incapable = actions(encryptionMode = "e2ee", deviceTranslation = DeviceTranslationCapability.UNAVAILABLE)
        assertThat(incapable.verdicts.translate).isNull()
        assertThat(incapable.groups.primary + incapable.groups.more).doesNotContain(Action.TRANSLATE)
    }

    @Test
    fun `outside E2EE the device capability changes nothing`() {
        listOf("server", "hybrid", null).forEach { mode ->
            DeviceTranslationCapability.entries.forEach { capability ->
                val result = actions(encryptionMode = mode, deviceTranslation = capability)
                assertThat(result.verdicts.translate).isEqualTo(MessageActionPolicy.TranslateVerdict.SERVED_SWITCH)
            }
        }
    }

    @Test
    fun `in E2EE neither edit nor forward, translation absent without a capable device, server services absent`() {
        val result = actions(mine = true, encryptionMode = "e2ee")
        assertThat(result.verdicts.edit).isNull()
        assertThat(result.verdicts.forward).isFalse()
        assertThat(result.verdicts.translate).isNull()
        assertThat(result.verdicts.sentiment).isNull()
        assertThat(result.verdicts.serverFeatureAbsence)
            .isEqualTo(MessageActionPolicy.ServerFeatureAbsence.E2EE_SERVER_FEATURE_ABSENT)
    }

    @Test
    fun `at rest on the server, edit is offered to the author and to a platform moderator, the gateway reseals it`() {
        listOf("server", "hybrid", "Server").forEach { mode ->
            val result = actions(mine = true, encryptionMode = mode)
            assertThat(result.verdicts.edit).isNotNull()
            assertThat(result.groups.primary + result.groups.more).contains(Action.EDIT)
        }
        val atRestRow = MessageContentKind.Subject(id = "65f000000000000000000001", content = "Bonjour", isEncrypted = true, encryptionMode = "hybrid")
        assertThat(actions(mine = true, subject = atRestRow).verdicts.edit).isNotNull()
        val moderator = viewer(platformRole = "MODERATOR")
        assertThat(actions(mine = false, viewer = moderator, encryptionMode = "server").verdicts.edit)
            .isEqualTo(MessageActionPolicy.EditVerdict(asModerator = true, windowEndsAtMillis = null))
    }

    @Test
    fun `a row served sealed or sealed end to end is never editable, even in an at rest conversation`() {
        val servedSealed = MessageContentKind.Subject(id = "65f000000000000000000001", content = "", isEncrypted = true, encryptionMode = "server")
        assertThat(actions(mine = true, encryptionMode = "server", subject = servedSealed).verdicts.edit).isNull()
        val e2eeRow = MessageContentKind.Subject(id = "65f000000000000000000001", content = "Bonjour", isEncrypted = true, encryptionMode = "e2ee")
        assertThat(actions(mine = true, encryptionMode = "server", subject = e2eeRow).verdicts.edit).isNull()
    }

    @Test
    fun `the 24 hour edit window includes its bounds and carries windowEndsAt`() {
        val window = MessageActionPolicy.EDIT_WINDOW_MILLIS
        val atBound = actions(mine = true, now = created + window).verdicts.edit
        assertThat(atBound).isEqualTo(MessageActionPolicy.EditVerdict(asModerator = false, windowEndsAtMillis = created + window))
        assertThat(actions(mine = true, now = created + window + 1).verdicts.edit).isNull()
    }

    @Test
    fun `a platform moderator member edits someone else message as moderator, without window`() {
        val edit = actions(mine = false, viewer = viewer(platformRole = "MODERATOR"), now = created + 30 * hour).verdicts.edit
        assertThat(edit).isEqualTo(MessageActionPolicy.EditVerdict(asModerator = true, windowEndsAtMillis = null))
        assertThat(actions(mine = false, viewer = viewer(platformRole = "moderator")).verdicts.edit).isNull()
    }

    @Test
    fun `a direct has no conversation authority, the creator removes nothing`() {
        val result = actions(type = "direct", viewer = viewer(conversationRole = "creator"))
        assertThat(result.verdicts.remove).isNull()
        assertThat(result.groups.moderation).isEmpty()
    }

    @Test
    fun `the author deletes for everyone without window and a moderator removes with a reason`() {
        assertThat(actions(mine = true, now = created + 1_000 * hour).verdicts.deleteForEveryone).isTrue()
        val removal = actions(viewer = viewer(conversationRole = "moderator"))
        assertThat(removal.verdicts.deleteForEveryone).isFalse()
        assertThat(removal.verdicts.remove).isEqualTo(MessageActionPolicy.RemoveVerdict.WithReason)
    }

    @Test
    fun `reply comes first and the primary group is capped at six`() {
        val link = MessageContentKind.Subject(id = "65f000000000000000000001", content = "voir https://meeshy.me")
        val result = actions(mine = true, subject = link)
        assertThat(result.groups.primary.first()).isEqualTo(Action.REPLY)
        assertThat(result.groups.primary.size).isAtMost(MessageActionPolicy.MAX_PRIMARY_ACTIONS)
    }

    @Test
    fun `a minor in Global reacts but neither replies nor edits nor pins`() {
        val result = actions(mine = true, type = "global", viewer = viewer(isDeclaredMinor = true))
        assertThat(result.verdicts.canReact).isTrue()
        assertThat(result.verdicts.canReply).isFalse()
        assertThat(result.verdicts.edit).isNull()
        assertThat(result.verdicts.pin).isNull()
    }

    @Test
    fun `the law is deterministic, the same input gives the same output`() {
        assertThat(actions(mine = true)).isEqualTo(actions(mine = true))
    }
}
