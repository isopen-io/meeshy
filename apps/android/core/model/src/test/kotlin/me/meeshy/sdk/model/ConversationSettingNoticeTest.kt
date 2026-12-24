package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.preview.LastMessageSystemEvent
import me.meeshy.sdk.model.preview.PreviewParam
import org.junit.Test

/**
 * Les deux avis de réglage du fil : la durée de vie des messages (#26334) et le fond commun (#26356). Miroir de
 * `parseConversationNotice` (`packages/shared/utils/conversation-notice.ts`) et des clés `system.lifetime.*` et
 * `system.background.*` de `conversation-preview-strings.ts`.
 */
class ConversationSettingNoticeTest {

    private fun parse(json: String) = ConversationSettingNotice.parse(Json.parseToJsonElement(json))

    private fun lifetime(seconds: Long?) = ConversationSettingNotice.Lifetime(ConversationSettingNotice.Actor("p-1", "Awa"), seconds)

    private fun background(change: ConversationSettingNotice.Background.Change) =
        ConversationSettingNotice.Background(ConversationSettingNotice.Actor("p-1", "Awa"), change)

    private fun said(notice: ConversationSettingNotice, language: String?) =
        ConversationSettingNoticeText.of(notice, language).replace('\u00A0', ' ')

    @Test
    fun `un avis de duree se lit, desactivation comprise`() {
        assertThat(parse("""{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":"Awa"},"seconds":43200}"""))
            .isEqualTo(lifetime(43_200))
        assertThat(parse("""{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":"Awa"},"seconds":null}"""))
            .isEqualTo(lifetime(null))
    }

    @Test
    fun `un avis de fond se lit, pose ou retire`() {
        assertThat(parse("""{"kind":"conversation-background","actor":{"participantId":"p-1","displayName":"Awa"},"change":"set"}"""))
            .isEqualTo(background(ConversationSettingNotice.Background.Change.SET))
        assertThat(parse("""{"kind":"conversation-background","actor":{"participantId":"p-1","displayName":"Awa"},"change":"reset"}"""))
            .isEqualTo(background(ConversationSettingNotice.Background.Change.RESET))
    }

    @Test
    fun `une forme fausse ne fait pas un avis, le fil garde le contenu de repli`() {
        listOf(
            "null",
            "\"message-lifetime\"",
            "[]",
            """{"kind":"member-left","actor":{"participantId":"p-1","displayName":"Awa"}}""",
            """{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":"Awa"}}""",
            """{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":"Awa"},"seconds":0}""",
            """{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":"Awa"},"seconds":61}""",
            """{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":"Awa"},"seconds":"3600"}""",
            """{"kind":"message-lifetime","actor":{"participantId":"","displayName":"Awa"},"seconds":3600}""",
            """{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":""},"seconds":3600}""",
            """{"kind":"message-lifetime","actor":{"participantId":"p-1","displayName":7},"seconds":3600}""",
            """{"kind":"conversation-background","actor":{"participantId":"p-1","displayName":"Awa"},"change":"blur"}""",
            """{"kind":"conversation-background","actor":{"participantId":"p-1","displayName":"Awa"}}""",
        ).forEach { assertWithMessage(it).that(parse(it)).isNull() }
        assertThat(ConversationSettingNotice.parse(null)).isNull()
    }

    @Test
    fun `la duree reglee se dit dans les sept langues`() {
        val said = mapOf(
            "fr" to "Awa a réglé la durée de vie sur 7 jours",
            "en" to "Awa set the message lifetime to 7 days",
            "es" to "Awa fijó la duración de los mensajes en 7 días",
            "pt" to "Awa definiu a duração das mensagens para 7 dias",
            "de" to "Awa hat die Lebensdauer der Nachrichten auf 7 Tage gesetzt",
            "it" to "Awa ha impostato la durata dei messaggi su 7 giorni",
            "ar" to "Awa ضبط مدة بقاء الرسائل على 7 أيام",
        )
        said.forEach { (language, expected) -> assertWithMessage(language).that(said(lifetime(604_800), language)).isEqualTo(expected) }
    }

    @Test
    fun `la duree desactivee se dit dans les sept langues`() {
        val said = mapOf(
            "fr" to "Awa a désactivé la durée de vie des messages",
            "en" to "Awa turned off the message lifetime",
            "es" to "Awa desactivó la duración de los mensajes",
            "pt" to "Awa desativou a duração das mensagens",
            "de" to "Awa hat die Lebensdauer der Nachrichten deaktiviert",
            "it" to "Awa ha disattivato la durata dei messaggi",
            "ar" to "Awa أوقف مدة بقاء الرسائل",
        )
        said.forEach { (language, expected) -> assertWithMessage(language).that(said(lifetime(null), language)).isEqualTo(expected) }
    }

    @Test
    fun `le fond pose ou retire se dit dans les sept langues`() {
        val said = mapOf(
            "fr" to ("Awa a changé le fond" to "Awa a rétabli le fond d’origine"),
            "en" to ("Awa changed the background" to "Awa restored the original background"),
            "es" to ("Awa cambió el fondo" to "Awa restableció el fondo original"),
            "pt" to ("Awa mudou o fundo" to "Awa restaurou o fundo original"),
            "de" to ("Awa hat den Hintergrund geändert" to "Awa hat den ursprünglichen Hintergrund wiederhergestellt"),
            "it" to ("Awa ha cambiato lo sfondo" to "Awa ha ripristinato lo sfondo originale"),
            "ar" to ("غيّر Awa الخلفية" to "أعاد Awa الخلفية الأصلية"),
        )
        said.forEach { (language, expected) ->
            assertWithMessage(language).that(said(background(ConversationSettingNotice.Background.Change.SET), language)).isEqualTo(expected.first)
            assertWithMessage(language).that(said(background(ConversationSettingNotice.Background.Change.RESET), language)).isEqualTo(expected.second)
        }
    }

    @Test
    fun `une langue hors catalogue se dit en francais, une langue regionale garde la sienne`() {
        assertThat(said(lifetime(3_600), "nl")).isEqualTo("Awa a réglé la durée de vie sur 1 h")
        assertThat(said(lifetime(3_600), "pt-BR")).isEqualTo("Awa definiu a duração das mensagens para 1 h")
    }

    @Test
    fun `un nom qui ressemble a un gabarit reste un nom`() {
        val notice = ConversationSettingNotice.Lifetime(ConversationSettingNotice.Actor("p-1", "{duration} \u202E{actor}"), 3_600)
        assertThat(said(notice, "fr")).isEqualTo("{duration} {actor} a réglé la durée de vie sur 1 h")
    }

    @Test
    fun `la ligne de liste relit le meme avis depuis sa cle et ses parametres`() {
        fun event(key: String, vararg params: Pair<String, PreviewParam>) = LastMessageSystemEvent(key, params.toMap())
        val actor = "actor" to PreviewParam.Text("Awa")
        assertThat(ConversationSettingNoticeText.ofRow(event("system.message-lifetime", actor, "seconds" to PreviewParam.Number(43_200.0)), "fr")?.replace('\u00A0', ' '))
            .isEqualTo("Awa a réglé la durée de vie sur 12 h")
        assertThat(ConversationSettingNoticeText.ofRow(event("system.message-lifetime", actor, "seconds" to PreviewParam.Number(0.0)), "fr"))
            .isEqualTo("Awa a désactivé la durée de vie des messages")
        assertThat(ConversationSettingNoticeText.ofRow(event("system.conversation-background", actor, "state" to PreviewParam.Text("set")), "en"))
            .isEqualTo("Awa changed the background")
        assertThat(ConversationSettingNoticeText.ofRow(event("system.conversation-background", actor, "state" to PreviewParam.Text("reset")), "en"))
            .isEqualTo("Awa restored the original background")
    }

    @Test
    fun `une duree arrivee en texte par le temps reel se lit comme un nombre`() {
        fun row(seconds: String) =
            LastMessageSystemEvent("system.message-lifetime", mapOf("actor" to PreviewParam.Text("Awa"), "seconds" to PreviewParam.Text(seconds)))
        assertThat(ConversationSettingNoticeText.ofRow(row("43200"), "fr")?.replace('\u00A0', ' ')).isEqualTo("Awa a réglé la durée de vie sur 12 h")
        assertThat(ConversationSettingNoticeText.ofRow(row("0"), "fr")).isEqualTo("Awa a désactivé la durée de vie des messages")
        assertThat(ConversationSettingNoticeText.ofRow(row("bientôt"), "fr")).isNull()
    }

    @Test
    fun `une ligne de liste d une autre famille ou sans nom garde son propre texte`() {
        assertThat(ConversationSettingNoticeText.ofRow(null, "fr")).isNull()
        assertThat(ConversationSettingNoticeText.ofRow(LastMessageSystemEvent("system.member-left", mapOf("actor" to PreviewParam.Text("Awa"))), "fr")).isNull()
        assertThat(ConversationSettingNoticeText.ofRow(LastMessageSystemEvent("system.message-lifetime", mapOf("seconds" to PreviewParam.Number(60.0))), "fr")).isNull()
        assertThat(ConversationSettingNoticeText.ofRow(LastMessageSystemEvent("system.conversation-background", mapOf("actor" to PreviewParam.Text("Awa"))), "fr")).isNull()
    }
}
