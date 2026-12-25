package me.meeshy.sdk.model.conversationsettings

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.ApiConversationPreferences
import me.meeshy.sdk.model.appearance.ConversationAppearance
import me.meeshy.sdk.model.appearance.ConversationBackground
import me.meeshy.sdk.model.appearance.SharedConversationBackground
import org.junit.Test

/** Un réglage commun à tous les membres : ce qu'il change dans la ligne, ce qu'il envoie, et ce que son refus défait. */
class ConversationSettingEditTest {

    private val solid = ConversationBackground.Solid("#112233")

    private fun conversation(
        lifetime: Int? = 3_600,
        shared: JsonElement? = null,
        preferences: ApiConversationPreferences? = null,
    ) = ApiConversation(
        id = "c1",
        type = "group",
        title = "Équipe",
        messageLifetimeSeconds = lifetime,
        sharedBackground = shared,
        preferences = preferences,
    )

    private fun body(edit: ConversationSettingEdit): String = Json.encodeToString(edit.body())

    @Test
    fun `chaque reglage envoie son seul champ, et un retrait part en nul explicite`() {
        assertThat(body(ConversationSettingEdit.Lifetime(43_200))).isEqualTo("""{"messageLifetimeSeconds":43200}""")
        assertThat(body(ConversationSettingEdit.Lifetime(null))).isEqualTo("""{"messageLifetimeSeconds":null}""")
        assertThat(body(ConversationSettingEdit.SharedBackground(solid)))
            .isEqualTo("""{"sharedBackground":{"v":1,"background":{"kind":"solid","color":"#112233"}}}""")
        assertThat(body(ConversationSettingEdit.SharedBackground(null))).isEqualTo("""{"sharedBackground":null}""")
        assertThat(body(ConversationSettingEdit.WriteRole(ConversationWriteRole.ADMINS))).isEqualTo("""{"defaultWriteRole":"admin"}""")
        assertThat(body(ConversationSettingEdit.WriteRole(ConversationWriteRole.EVERYONE))).isEqualTo("""{"defaultWriteRole":"everyone"}""")
        assertThat(body(ConversationSettingEdit.Announcement(true))).isEqualTo("""{"isAnnouncementChannel":true}""")
        assertThat(body(ConversationSettingEdit.SlowMode(30))).isEqualTo("""{"slowModeSeconds":30}""")
        assertThat(body(ConversationSettingEdit.Title("Voyage"))).isEqualTo("""{"title":"Voyage"}""")
        assertThat(body(ConversationSettingEdit.Description("Lisbonne"))).isEqualTo("""{"description":"Lisbonne"}""")
        assertThat(body(ConversationSettingEdit.Avatar("https://m/a.jpg"))).isEqualTo("""{"avatar":"https://m/a.jpg"}""")
        assertThat(body(ConversationSettingEdit.Banner(null))).isEqualTo("""{"banner":null}""")
    }

    @Test
    fun `le geste se voit aussitot dans la ligne`() {
        assertThat(ConversationSettingEdit.Lifetime(null).applyTo(conversation()).messageLifetimeSeconds).isNull()
        assertThat(ConversationSettingEdit.Title("Voyage").applyTo(conversation()).title).isEqualTo("Voyage")
        assertThat(ConversationSettingEdit.SlowMode(60).applyTo(conversation()).slowModeSeconds).isEqualTo(60)
        assertThat(ConversationSettingEdit.WriteRole(ConversationWriteRole.MODERATORS).applyTo(conversation()).defaultWriteRole).isEqualTo("moderator")
    }

    @Test
    fun `un fond commun remplace mon fond et garde mon accent`() {
        val mine = ConversationAppearance(background = ConversationBackground.Design("aurora", "a1"), accent = "coral")
        val before = conversation(preferences = ApiConversationPreferences(isPinned = true, appearance = mine.toWire()))

        val after = ConversationSettingEdit.SharedBackground(solid).applyTo(before)

        assertThat(SharedConversationBackground.read(after.sharedBackground)).isEqualTo(solid)
        val appearance = ConversationAppearance.read(after.resolvedPreferences?.appearance)
        assertThat(appearance.background).isEqualTo(ConversationBackground.Signature)
        assertThat(appearance.accent).isEqualTo("coral")
        assertThat(after.resolvedPreferences?.isPinned).isTrue()
    }

    @Test
    fun `retirer le fond commun retire aussi le mien`() {
        val mine = ConversationAppearance(background = solid)
        val before = conversation(
            shared = SharedConversationBackground.toWire(ConversationBackground.Solid("#445566")),
            preferences = ApiConversationPreferences(appearance = mine.toWire()),
        )

        val after = ConversationSettingEdit.SharedBackground(null).applyTo(before)

        assertThat(after.sharedBackground).isNull()
        assertThat(ConversationAppearance.read(after.resolvedPreferences?.appearance).background).isEqualTo(ConversationBackground.Signature)
    }

    @Test
    fun `sans fond personnel, le fond commun n invente aucune preference`() {
        val after = ConversationSettingEdit.SharedBackground(solid).applyTo(conversation())

        assertThat(after.preferences).isNull()
    }

    @Test
    fun `un refus remet le reglage d avant et rien d autre`() {
        val before = conversation(lifetime = 3_600)
        val shown = ConversationSettingEdit.Lifetime(43_200).applyTo(before).copy(title = "Renommé entre-temps", unreadCount = 4)

        val restored = ConversationSettingEdit.Lifetime(43_200).revert(shown, before)

        assertThat(restored.messageLifetimeSeconds).isEqualTo(3_600)
        assertThat(restored.title).isEqualTo("Renommé entre-temps")
        assertThat(restored.unreadCount).isEqualTo(4)
    }

    @Test
    fun `un refus ne defait pas ce qu un autre a pose depuis`() {
        val before = conversation(lifetime = 3_600)
        val changedElsewhere = before.copy(messageLifetimeSeconds = 604_800)

        assertThat(ConversationSettingEdit.Lifetime(43_200).revert(changedElsewhere, before)).isEqualTo(changedElsewhere)
    }

    @Test
    fun `le fond commun refuse rend aussi mon fond`() {
        val mine = ConversationAppearance(background = ConversationBackground.Design("aurora", "a1")).toWire()
        val before = conversation(preferences = ApiConversationPreferences(appearance = mine))
        val edit = ConversationSettingEdit.SharedBackground(solid)

        val restored = edit.revert(edit.applyTo(before), before)

        assertThat(restored.sharedBackground).isNull()
        assertThat(restored.resolvedPreferences?.appearance).isEqualTo(mine)
    }

    @Test
    fun `deux gestes sur le meme reglage partagent leur nom, deux reglages non`() {
        assertThat(ConversationSettingEdit.Lifetime(60).field).isEqualTo(ConversationSettingEdit.Lifetime(null).field)
        assertThat(ConversationSettingEdit.Lifetime(60).field).isNotEqualTo(ConversationSettingEdit.SlowMode(60).field)
    }
}
