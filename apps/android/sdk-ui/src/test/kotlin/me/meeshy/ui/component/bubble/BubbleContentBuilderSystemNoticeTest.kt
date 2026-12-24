package me.meeshy.ui.component.bubble

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ThreadNoticeKind
import org.junit.Test

class BubbleContentBuilderSystemNoticeTest {

    private class Prefs(override val systemLanguage: String?) : LanguageResolver.ContentLanguagePreferences {
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun notice(metadata: String, source: String? = "system", content: String = "repli"): ApiMessage =
        ApiMessage(
            id = "m1",
            conversationId = "c1",
            senderId = "p1",
            content = content,
            originalLanguage = "fr",
            messageSource = source,
            metadata = Json.parseToJsonElement(metadata) as JsonObject,
        )

    private fun build(message: ApiMessage, language: String = "fr", zone: String = "Europe/Paris") =
        BubbleContentBuilder.build(
            message = message,
            currentUserId = "me",
            preferences = Prefs(language),
            readerLanguage = language,
            readerTimeZoneId = zone,
        )

    private val capture = """{"kind":"content-capture","actor":{"participantId":"p1","displayName":"Alice","isAnonymous":false},
        "capturedMessageId":"m0","nature":"timed-flame","outcome":"announced","captureKind":"screenshot",
        "sentAt":"2026-10-07T12:05:00Z"}"""

    @Test
    fun `a capture notice is a system line composed in the reader language and zone`() {
        val content = build(notice(capture))
        assertThat(content.isSystem).isTrue()
        assertThat(content.text).isEqualTo("Alice a capturé l’éphémère du 07/10/2026 à 14:05")
        assertThat(build(notice(capture), language = "en", zone = "UTC").text).contains("12:05")
    }

    @Test
    fun `a false capture shape falls back on the stored text`() {
        val wrong = capture.replace("\"announced\"", "\"blocked\"")
        assertThat(build(notice(wrong)).text).isEqualTo("repli")
    }

    private fun callAction(action: String, callId: String = "call-1") =
        """{"kind":"call-action","actor":{"participantId":"p1","displayName":"Karim"},"action":"$action","callId":"$callId"}"""

    @Test
    fun `a call action notice is a system line composed in the reader language (#24124)`() {
        val content = build(notice(callAction("screenshot")))
        assertThat(content.isSystem).isTrue()
        assertThat(content.text).isEqualTo("Karim a fait une capture d’écran de l’appel")
        assertThat(build(notice(callAction("screen-recording")), language = "en").text)
            .isEqualTo("Karim started a screen recording of the call")
        assertThat(build(notice(callAction("screen-share")), language = "de").text).isEqualTo("Karim hat den Bildschirm geteilt")
    }

    @Test
    fun `an unknown call action or an empty call id falls back on the stored text`() {
        assertThat(build(notice(callAction("screen-photo"))).text).isEqualTo("repli")
        assertThat(build(notice(callAction("screenshot", callId = ""))).text).isEqualTo("repli")
        assertThat(build(notice(callAction("screenshot"), source = null)).text).isEqualTo("repli")
    }

    private val awa = """"actor":{"participantId":"p1","displayName":"Awa","isAnonymous":false}"""

    @Test
    fun `a trace is a line of the thread, said in the reader language with its count (#26335)`() {
        val peek = notice("""{"kind":"conversation-trace",$awa,"action":"peek","count":3}""")

        val content = build(peek)
        assertThat(content.threadNotice).isEqualTo(ThreadNoticeKind.PEEK)
        assertThat(content.isTrace).isTrue()
        assertThat(content.isSystem).isTrue()
        assertThat(content.text).isEqualTo("Awa a épié la conversation · 3 fois")
        assertThat(build(peek, language = "en").text).isEqualTo("Awa peeked at the conversation · 3 times")
    }

    @Test
    fun `a common setting is a line of the thread too, and not a trace (#26334, #26356)`() {
        val lifetime = build(notice("""{"kind":"message-lifetime",$awa,"seconds":null}"""))
        val background = build(notice("""{"kind":"conversation-background",$awa,"change":"set"}"""))

        assertThat(lifetime.threadNotice).isEqualTo(ThreadNoticeKind.LIFETIME)
        assertThat(lifetime.isTrace).isFalse()
        assertThat(lifetime.text).isEqualTo("Awa a désactivé la durée de vie des messages")
        assertThat(background.threadNotice).isEqualTo(ThreadNoticeKind.BACKGROUND)
        assertThat(background.text).isEqualTo("Awa a changé le fond")
    }

    @Test
    fun `an unreadable trace keeps the stored text, without the look of a trace`() {
        val unknown = build(notice("""{"kind":"conversation-trace",$awa,"action":"inconnu"}"""))

        assertThat(unknown.threadNotice).isNull()
        assertThat(unknown.text).isEqualTo("repli")
    }

    @Test
    fun `an arrivals line caps the names and offers to say hi`() {
        val line = notice(
            """{"kind":"members-arrived","count":14,"windowStartedAt":"t",
               "arrivals":[{"participantId":"a","displayName":"Aïcha"},{"participantId":"b","displayName":"Tom"}]}""",
        )
        val content = build(line)
        assertThat(content.text).isEqualTo("Aïcha, Tom et 12 autres viennent d’arriver — dis-leur salut")
        assertThat(content.isArrivalsNotice).isTrue()
    }

    @Test
    fun `a join notice carries its presentation with the no account badge`() {
        val join = notice(
            """{"kind":"member-joined","participantId":"p1","displayName":"Zoé","isAnonymous":true,"viaShareLink":true}""",
        )
        val content = build(join)
        assertThat(content.joinNotice?.showsNoAccountBadge).isTrue()
        assertThat(content.text).isEqualTo("repli")
    }

    @Test
    fun `a notice shaped metadata on a regular message never becomes a notice`() {
        val content = build(notice(capture, source = null))
        assertThat(content.isSystem).isFalse()
        assertThat(content.text).isEqualTo("repli")
        assertThat(content.joinNotice).isNull()
    }

    @Test
    fun `a join notice carries the participant to open and its entry rules`() {
        val content = build(
            notice(
                """{"kind":"member-joined","participantId":"p7","displayName":"Zoé","username":"zoe",
                   "linkRules":{"canSendMessages":true,"canSendFiles":false,"canSendImages":true}}""",
            ),
        )
        val join = content.joinNotice!!
        assertThat(join.participantId).isEqualTo("p7")
        assertThat(join.opensProfile).isTrue()
        assertThat(join.rules?.canSendFiles).isFalse()
        assertThat(join.handle).isEqualTo("@zoe")
    }

    @Test
    fun `a system message without rich metadata is a plain system line on its stored text`() {
        val content = build(notice("""{"foo":"bar"}""", content = "Le groupe a changé de nom"))
        assertThat(content.isSystem).isTrue()
        assertThat(content.joinNotice).isNull()
        assertThat(content.isArrivalsNotice).isFalse()
        assertThat(content.text).isEqualTo("Le groupe a changé de nom")
    }
}
