package me.meeshy.core.kernel.kept

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import me.meeshy.sdk.model.ApiAttachmentTranscription
import me.meeshy.sdk.model.ApiAttachmentTranslation
import me.meeshy.sdk.model.ApiForwardedFrom
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageReplyPreview
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ApiMessageSenderUser
import me.meeshy.sdk.model.ApiPostReplyTarget
import me.meeshy.sdk.model.ApiTextTranslation
import me.meeshy.sdk.model.MessageSticker
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.TrackedLink
import me.meeshy.sdk.model.poll.PollOptionResult
import me.meeshy.sdk.model.poll.PollReading
import me.meeshy.sdk.model.poll.PollResults
import me.meeshy.sdk.model.sticker.ref.EmojiStickerRef
import me.meeshy.sdk.model.sticker.ref.UserStickerRef
import org.junit.Test

/** #26055 — le message figé par le geste : ce que l'écran montrait, et rien qui n'avait pas le droit de sortir. */
class KernelKeptComposerTest {
    private val now = 1_800_000_000_000L
    private val fil = Json { ignoreUnknownKeys = true }

    private fun message(
        content: String = "Bonjour",
        attachments: List<ApiMessageAttachment> = emptyList(),
        shape: ApiMessage.() -> ApiMessage = { this },
    ) = ApiMessage(
        id = "m1", conversationId = "c1", content = content, originalLanguage = "fr", createdAt = "2026-12-22T09:30:00Z",
        sender = ApiMessageSender(id = "p1", userId = "u1", displayName = "Awa", username = "awa", type = "user"), attachments = attachments,
    ).shape()

    private fun source(
        message: ApiMessage,
        quoted: ApiMessage? = null,
        poll: PollResults? = null,
        languages: List<String> = listOf("fr"),
        onDevice: Set<String> = emptySet(),
    ) = KernelKeptSource(
        message = message, authorName = "Awa", quoted = quoted, poll = poll, readPoll = { PollReading.Offline }, preferredLanguages = languages, conversationTitle = "Famille",
        conversationType = "group", resolve = { if (it.startsWith("/")) "https://media.test$it" else it }, isOnDevice = { it in onDevice }, recheck = { null },
    )

    private fun kept(source: KernelKeptSource) = KernelKeptComposer.compose(source, now).message

    private fun photo(id: String = "a1", url: String = "/p.jpg") =
        ApiMessageAttachment(id = id, originalName = "plage.jpg", mimeType = "image/jpeg", fileUrl = url, width = 40, height = 0, alt = "La plage")

    @Test
    fun `le visage de l'auteur se demande a son adresse, jamais a un fichier de l'appareil`() {
        fun portraitOf(avatar: String?, account: String? = null) = KernelKeptComposer.compose(
            source(message { copy(sender = sender?.copy(avatar = avatar, user = ApiMessageSenderUser(id = "u1", avatar = account))) }), now,
        ).portrait?.url

        assertThat(portraitOf("/awa.jpg")).isEqualTo("https://media.test/awa.jpg")
        assertThat(portraitOf(null, account = "/compte.jpg")).isEqualTo("https://media.test/compte.jpg")
        assertThat(portraitOf(null)).isNull()
        assertThat(portraitOf("file:///data/user/0/secret.jpg")).isNull()
    }

    @Test
    fun `le texte, ses traductions lisibles, son auteur et son origine se gardent`() {
        val kept = kept(
            source(
                message {
                    copy(
                        isEdited = true, editedAt = "2026-12-22T10:00:00.5Z", forwardedFrom = ApiForwardedFrom("x", sender = ApiMessageSender(displayName = "Bo")),
                        translations = listOf(
                            ApiTextTranslation(targetLanguage = "en", translatedContent = "Hello"),
                            ApiTextTranslation(targetLanguage = "es", translatedContent = " "),
                            ApiTextTranslation(targetLanguage = "de", translatedContent = "x9f", isEncrypted = true),
                        ),
                    )
                },
            ),
        )

        assertThat(kept.text).isEqualTo(KernelKeptText("Bonjour", "fr", listOf(KernelKeptTranslation("en", "Hello"))))
        assertThat(kept.author).isEqualTo(KernelKeptAuthor("Awa", userId = "u1", username = "awa"))
        assertThat(kept.ref).isEqualTo(KernelKeptOrigin("c1", "m1", wasE2EE = false, conversationTitle = "Famille", conversationType = "group"))
        assertThat(listOf(kept.sentAt, kept.editedAt, kept.keptAt))
            .containsExactly("2026-12-22T09:30:00.000Z", "2026-12-22T10:00:00.500Z", "2027-01-15T08:00:00.000Z").inOrder()
        assertThat(kept.forward).isEqualTo(KernelKeptForward("Bo"))
    }

    @Test
    fun `un invite ne laisse ni compte ni pseudo`() {
        val guest = kept(source(message { copy(sender = ApiMessageSender(userId = "u9", username = "ano_9", type = "anonymous")) })).author
        assertThat(guest).isEqualTo(KernelKeptAuthor("Awa", isGuest = true))
    }

    @Test
    fun `un lien suivi redevient l'adresse d'origine, un jeton inconnu reste ecrit`() {
        val kept = kept(
            source(
                message("Va sur m+abc ou https://meeshy.me/l/abc puis m+zzz") {
                    copy(trackingLinks = listOf(TrackedLink(url = "https://exemple.org/a?b=1", token = "abc")))
                },
            ),
        )
        assertThat(kept.text?.content).isEqualTo("Va sur https://exemple.org/a?b=1 ou https://exemple.org/a?b=1 puis m+zzz")
        assertThat(KernelKeptLinks.tracks("m+zzz")).isTrue()
        assertThat(KernelKeptLinks.tracks("https://exemple.org")).isFalse()
    }

    @Test
    fun `une photo se garde avec son nom, son adresse et sa description, un lieu jamais comme fichier`() {
        val pin = ApiMessageAttachment(id = "a2", mimeType = "application/x-location", fileUrl = "/pin", latitude = 48.8, longitude = 2.3)
        val composed = KernelKeptComposer.compose(source(message(attachments = listOf(photo(), pin))), now)

        val piece = composed.message.pieces.single()
        assertThat(piece.role).isEqualTo(KernelKeptPiece.ORIGINAL)
        assertThat(listOf(piece.name, piece.width, piece.height, piece.alt)).containsExactly("plage.jpg", 40L, null, KernelKeptCaption("La plage")).inOrder()
        assertThat(composed.files.map { it.url to it.mimeType }).containsExactly("https://media.test/p.jpg" to "image/jpeg")
        assertThat(composed.message.place).isEqualTo(KernelKeptPlace(48.8, 2.3))
    }

    /** La photo telle que la passerelle la sert : sa description garde sa langue et ses traductions, une entrée à moitié écrite s'écarte. */
    @Test
    fun `la description d'une piece se garde avec sa langue et ses traductions, et se relit dans la mienne`() {
        val served = fil.decodeFromString<ApiMessageAttachment>(
            """{"id":"a1","mimeType":"image/jpeg","fileUrl":"/p.jpg","alt":"La plage","altLanguage":"fr",
                "altTranslations":{"es":{"text":"La playa","translationModel":"nllb"},"en":{"text":"The beach"},"de":{"text":null},"it":{"text":" "}}}""",
        )

        val alt = kept(source(message(attachments = listOf(served)))).pieces.single().alt!!

        assertThat(alt).isEqualTo(KernelKeptCaption("La plage", "fr", listOf(KernelKeptTranslation("en", "The beach"), KernelKeptTranslation("es", "La playa"))))
        assertThat(alt.served(listOf("en"))).isEqualTo("The beach")
        assertThat(alt.served(listOf("fr", "en"))).isEqualTo("La plage")
    }

    @Test
    fun `des traductions de description illisibles ne coutent ni la piece ni sa description`() {
        val served = fil.decodeFromString<ApiMessageAttachment>(
            """{"id":"a1","mimeType":"image/jpeg","fileUrl":"/p.jpg","alt":"La plage","altLanguage":7,"altTranslations":"?"}""",
        )

        assertThat(kept(source(message(attachments = listOf(served)))).pieces.single().alt).isEqualTo(KernelKeptCaption("La plage"))
    }

    @Test
    fun `une adresse que le serveur ne devrait pas servir n'est jamais lue`() {
        val local = photo(url = "content://media/external/images/7")
        assertThat(KernelKeptComposer.compose(source(message(attachments = listOf(local))), now).files.single().url).isEmpty()
    }

    @Test
    fun `un vocal garde sa transcription, et la piste traduite seulement si elle est deja sur l'appareil`() {
        val voice = ApiMessageAttachment(
            id = "a1", mimeType = "audio/mp4", fileUrl = "/v.m4a", duration = 4_000, transcription = ApiAttachmentTranscription(text = "Salut", language = "fr"),
            translations = mapOf("en" to ApiAttachmentTranslation(transcription = "Hi", url = "/v-en.mp3", durationMs = 3_500, format = "mp3")),
        )
        val source = message("", listOf(photo(), voice))
        val absent = KernelKeptComposer.compose(source(source, languages = listOf("en")), now)
        assertThat(absent.message.pieces).hasSize(2)
        assertThat(absent.message.pieces.last().transcript).isEqualTo(KernelKeptCaption("Salut", "fr", listOf(KernelKeptTranslation("en", "Hi"))))

        val here = KernelKeptComposer.compose(source(source, languages = listOf("en"), onDevice = setOf("https://media.test/v-en.mp3")), now)
        val track = here.message.pieces.last()
        assertThat(listOf(track.role, track.of, track.language, track.durationMs)).containsExactly(KernelKeptPiece.TRANSLATED_AUDIO, 1, "en", 3_500L).inOrder()
        assertThat(here.files).hasSize(3)

        val original = KernelKeptComposer.compose(source(source, languages = listOf("fr", "en"), onDevice = setOf("https://media.test/v-en.mp3")), now)
        assertThat(original.message.pieces).hasSize(2)
    }

    @Test
    fun `une citation garde son auteur et son texte, sauf si elle n'a pas le droit de sortir`() {
        val quoted = ApiMessageReplyPreview(id = "q", content = "On part ?", senderDisplayName = "Bo", isViewOnce = false, isBlurred = false, effectFlags = 0)
        fun quote(reply: ApiMessageReplyPreview, real: ApiMessage? = null) = kept(source(message { copy(replyTo = reply) }, quoted = real)).quote

        assertThat(quote(quoted)).isEqualTo(KernelKeptQuote("message", author = "Bo", text = "On part ?"))
        val withheld = KernelKeptQuote("message", withheld = true)
        assertThat(quote(quoted.copy(isBlurred = true))).isEqualTo(withheld)
        assertThat(quote(quoted.copy(deletedAt = "2026-12-22T09:00:00Z"))).isEqualTo(withheld)
        assertThat(quote(quoted.copy(isViewOnce = null, isBlurred = null, effectFlags = null))).isEqualTo(withheld)

        val real = ApiMessage(id = "q", conversationId = "c1", content = "On part ?", createdAt = "2026-12-22T09:00:00Z")
        assertThat(quote(quoted, real)?.sentAt).isEqualTo("2026-12-22T09:00:00.000Z")
        assertThat(quote(quoted, real.copy(isViewOnce = true))).isEqualTo(withheld)
        assertThat(quote(quoted, real.copy(ephemeralDuration = 30))).isEqualTo(withheld)
    }

    @Test
    fun `une reponse a une story ou a une humeur le dit sans la copier`() {
        fun quote(target: ApiPostReplyTarget) = kept(source(message { copy(postReplyTo = target) })).quote
        assertThat(quote(ApiPostReplyTarget("s", previewText = "LEGENDE"))).isEqualTo(KernelKeptQuote("story"))
        assertThat(quote(ApiPostReplyTarget("s", moodEmoji = "\uD83D\uDE0A"))).isEqualTo(KernelKeptQuote("mood", emoji = "\uD83D\uDE0A"))
    }

    @Test
    fun `un sondage garde les comptes et mon choix, jamais qui a vote`() {
        val poll = PollResults(
            pollId = "p", messageId = "m1", conversationId = "c1", question = "Quand ?", multipleChoice = false, anonymous = false, closesAt = "2026-12-23T00:00:00Z",
            totalVoters = 3, options = listOf(PollOptionResult("o1", "Lundi", 2, listOf("VOTANT")), PollOptionResult("o2", "Mardi", 1)), myOptionIds = listOf("o2"),
        )
        val kept = kept(source(message(), poll = poll))
        assertThat(kept.poll).isEqualTo(
            KernelKeptPoll(
                "Quand ?", listOf(KernelKeptPoll.Option("Lundi", 2, mine = false), KernelKeptPoll.Option("Mardi", 1, mine = true)),
                closedAt = "2026-12-23T00:00:00.000Z",
            ),
        )
        assertThat(kept.toJson().toString()).doesNotContain("VOTANT")
        assertThat(kept(source(message(), poll = poll.copy(closesAt = null))).poll?.closedAt).isNull()
    }

    @Test
    fun `un sticker de pack se garde par sa reference, le sien garde son image`() {
        val emoji = EmojiStickerRef.ofGlyph("\uD83D\uDE0A")!!
        val shared = kept(source(message(attachments = listOf(photo())) { copy(sticker = MessageSticker(emoji = "\uD83D\uDE0A", ref = emoji.toJson())) }))
        assertThat(shared.sticker).isEqualTo(KernelKeptSticker(emoji, "\uD83D\uDE0A"))
        assertThat(shared.pieces).isEmpty()

        val mine = UserStickerRef.of("65f0c0c0c0c0c0c0c0c0c0c065f0c0c0", "Chat")!!
        assertThat(kept(source(message(attachments = listOf(photo())) { copy(sticker = MessageSticker(ref = mine.toJson())) })).pieces).hasSize(1)
    }

    @Test
    fun `les faits se lisent dans la fiche locale, fermes dans le doute`() {
        fun refusal(message: ApiMessage?, isSent: Boolean = true, hasAccess: Boolean = true) =
            KernelKeptGate.refusal(KernelKeptFacts.reading(message, isSent, hasAccess, now))

        assertThat(refusal(message())).isNull()
        assertThat(refusal(null)).isEqualTo(KernelKeptRefusal.GONE)
        assertThat(refusal(message(), hasAccess = false)).isEqualTo(KernelKeptRefusal.GONE)
        assertThat(refusal(message { copy(deletedAt = "2026-12-22T09:31:00Z") })).isEqualTo(KernelKeptRefusal.GONE)
        assertThat(refusal(message { copy(expiresAt = "2026-12-22T09:31:00Z") })).isEqualTo(KernelKeptRefusal.GONE)
        assertThat(refusal(message { copy(ephemeralDuration = 60) })).isEqualTo(KernelKeptRefusal.PROTECTED)
        assertThat(refusal(message(attachments = listOf(photo().copy(isViewOnce = true))))).isEqualTo(KernelKeptRefusal.PROTECTED)
        assertThat(refusal(message(attachments = listOf(photo().copy(isBlurred = true))))).isEqualTo(KernelKeptRefusal.PROTECTED)
        val live = SharedPlace(1.0, 2.0)
        assertThat(refusal(message { copy(location = live, metadata = JsonObject(mapOf("liveLocation" to JsonObject(mapOf("id" to JsonPrimitive("l")))))) }))
            .isEqualTo(KernelKeptRefusal.LIVE_PLACE)
        assertThat(refusal(message { copy(location = live) })).isEqualTo(KernelKeptRefusal.LIVE_PLACE)
        assertThat(refusal(message { copy(location = live, locationKind = "live") })).isEqualTo(KernelKeptRefusal.LIVE_PLACE)
        assertThat(refusal(message { copy(location = live, locationKind = "fixed") })).isNull()
        assertThat(refusal(message { copy(messageSource = "system") })).isEqualTo(KernelKeptRefusal.NOT_A_PERSON)
        assertThat(refusal(message(), isSent = false)).isEqualTo(KernelKeptRefusal.NOT_SENT)
        assertThat(refusal(message { copy(isEncrypted = true) })).isEqualTo(KernelKeptRefusal.UNDECRYPTED)
        assertThat(refusal(message(attachments = listOf(photo().copy(openedOnDevice = true))))).isEqualTo(KernelKeptRefusal.UNDECRYPTED)
        assertThat(refusal(message { copy(messageType = "hologram") })).isEqualTo(KernelKeptRefusal.UNKNOWN_TYPE)
    }

    @Test
    fun `la fiche relue avant la validation ne porte plus le clair, le reste la ferme`() {
        val stored = message { copy(isEncrypted = true, encryptionMode = "e2ee", content = "[Encrypted]") }
        assertThat(KernelKeptGate.recheck(stored, hasAccess = true, now)).isNull()
        assertThat(KernelKeptGate.recheck(stored.copy(deletedAt = "2026-12-22T09:31:00Z"), hasAccess = true, now)).isEqualTo(KernelKeptRefusal.GONE)
        assertThat(KernelKeptGate.recheck(null, hasAccess = true, now)).isEqualTo(KernelKeptRefusal.GONE)
    }
}
