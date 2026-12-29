package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import me.meeshy.sdk.lang.PrismRank
import me.meeshy.sdk.lang.ReaderPrism
import me.meeshy.sdk.lang.displayed
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.reading.ReadingVectors
import me.meeshy.sdk.translation.TranslationDisplay.Setting
import org.junit.Test
import java.time.Instant

/** Les lois de la traduction (#26311, #26313) rejouées sur les vecteurs communs. Sur divergence, le TypeScript a raison. */
class TranslationLawVectorParityTest {

    private fun replay(name: String, atLeast: Int, law: (JsonElement) -> JsonElement) {
        val vectors = ReadingVectors.load("$name.vectors.json")
        assertThat(vectors.size).isAtLeast(atLeast)
        vectors.forEach { ReadingVectors.assertJsonEquals(it.label, it.expected, law(it.body.getValue("input"))) }
    }

    @Test
    fun `l'affichage, l'action et la piste`() = replay("translation-display", atLeast = 75) { raw ->
        val input = raw.jsonObject
        val parsed = displayInput(input)
        val display = TranslationDisplay.resolve(parsed)
        val action = TranslationAction.resolve(
            parsed,
            canRequest = input.flag("canRequest"),
            requests = (input["requests"] as? JsonArray).orEmpty().map { entry(it.jsonObject) },
            isOnline = (input["isOnline"] as? JsonPrimitive)?.booleanOrNull ?: true,
        )
        buildJsonObject {
            put("display", json(display))
            put("action", json(action))
            put("track", JsonPrimitive(display.trackLanguage(input.strings("trackLanguages"))))
        }
    }

    @Test
    fun `la porte d'affichage`() = replay("translation-display-gate", atLeast = 25) { raw ->
        val input = raw.jsonObject
        val ranks = ReaderPrism.displayed(
            readerLanguages = input.strings("readerLanguages"),
            kind = checkNotNull(TranslationDisplay.ContentKind.of(input.text("kind"))),
            settings = settings(input),
            interfaceLanguage = input.text("interfaceLanguage"),
        )
        JsonArray(PrismRank.admissible(ranks, input.text("originalLanguage")).map { JsonPrimitive(it) })
    }

    @Test
    fun `l'offre sous un contenu`() = replay("translation-offer", atLeast = 27) { raw ->
        val input = raw.jsonObject
        val content = input.getValue("content").jsonObject
        val reader = input.getValue("settings").jsonObject
        val offer = TranslationOffer(
            settings = settings(reader),
            interfaceLanguage = reader.text("interfaceLanguage").orEmpty(),
            readerLanguages = reader.strings("readerLanguages"),
            canRequest = input.flag("canRequest"),
            requests = input.getValue("requests").jsonArray.map { entry(it.jsonObject) },
            isOnline = input.flag("isOnline"),
        )
        val original = content.text("originalLanguage")
        val languages = content.strings("languages")
        val chosen = input.text("chosen")
        val kind = checkNotNull(TranslationDisplay.ContentKind.of(content.text("kind")))
        buildJsonObject {
            put("standing", JsonPrimitive(offer.standingChoice(chosen, original, languages)))
            put("action", json(offer.action(kind, original, languages, chosen)))
        }
    }

    @Test
    fun `le registre des demandes`() = replay("translation-request-ledger", atLeast = 37) { raw ->
        val input = raw.jsonObject
        val before = input.getValue("entries").jsonArray.map { storedEntry(it.jsonObject) }
        val ledger = after(TranslationRequestLedger(before.associateBy { it.key }), input["event"] as? JsonObject)
        val content = input.getValue("content").jsonObject
        val kept = ledger.entries.values.sortedBy { it.key }
        buildJsonObject {
            put("entries", JsonArray(kept.map(::json)))
            put("toSend", keys(ledger.unsent))
            put("toAnnounce", keys(ledger.toAnnounce))
            put("forContent", keys(kept.filter { it.contentId == content.text("id") && it.speaksOfText(content.text("editedAt")) }))
        }
    }

    @Test
    fun `le contenu traduisible`() = replay("translatable-content", atLeast = 20) { raw ->
        val input = raw.jsonObject
        val content = TranslatableContent.of(
            target = TranslationRequest.Target(TranslationRequest.Kind.POST, "p1"),
            place = TranslationPlace.Post("p1"),
            kind = TranslationDisplay.ContentKind.POST,
            text = "texte",
            originalLanguage = input.text("originalLanguage"),
            translations = input.getValue("translations").jsonObject.mapValues { (_, value) -> (value as JsonPrimitive).content },
            isProtected = MessageEffectFlags.hasLifecycle(checkNotNull((input["effectFlags"] as? JsonPrimitive)?.longOrNull)),
        )
        val offer = TranslationOffer(
            settings = TranslationDisplaySettings.Settings(),
            interfaceLanguage = "fr",
            readerLanguages = emptyList(),
            requests = input.getValue("requests").jsonArray.map { entry(it.jsonObject) },
        )
        buildJsonObject {
            put("languages", JsonArray(content.translations.keys.sorted().map { JsonPrimitive(it) }))
            put("displayed", JsonPrimitive(content.displayedLanguage(input.text("chosen"), offer, input.strings("automatic"))))
            put("missing", JsonPrimitive(content.isMissing(checkNotNull(input.text("asked")))))
        }
    }

    @Test
    fun `la marque d'une suite`() = replay("translation-suite", atLeast = 30) { raw ->
        val members = raw.jsonObject.getValue("members").jsonArray.map { it.jsonObject }.map { member ->
            TranslationSuite.Member(checkNotNull(member.text("id")), action(member.getValue("action").jsonObject)) to member.flag("isChosen")
        }
        val mark = TranslationSuite.mark(members.map { (member, _) -> member })
        val asked = (mark?.action as? TranslationAction.Translate)?.language
        val follow = members
            .filter { (member, _) -> mark != null && (mark.about == mark.bearer || member.id == mark.about) }
            .filter { (member, isChosen) -> TranslationSuite.follows(member.action, isChosen, asked) }
        buildJsonObject {
            put(
                "mark",
                mark?.let { JsonObject(mapOf("bearer" to JsonPrimitive(it.bearer), "about" to JsonPrimitive(it.about), "action" to json(it.action))) } ?: JsonNull,
            )
            put("follow", JsonArray(follow.map { (member, _) -> JsonPrimitive(member.id) }))
        }
    }

    @Test
    fun `le moteur`() = replay("translation-engine", atLeast = 15) { raw ->
        val input = raw.jsonObject
        val decision = TranslationEngineDecision.resolve(
            TranslationEngineDecision.Input(
                available = input.flag("available"),
                automatic = input.flag("automatic"),
                encryptionMode = input.text("encryptionMode"),
                isProtected = input.flag("isProtected"),
                isDeleted = input.flag("isDeleted"),
                device = TranslationEngineDecision.DeviceCapability.entries.first { it.wire == input.text("device") },
                isOnline = input.flag("isOnline"),
            ),
        )
        when (decision) {
            TranslationEngineDecision.Available -> obj("use" to "available")
            TranslationEngineDecision.Meeshy -> obj("use" to "meeshy")
            is TranslationEngineDecision.Device ->
                obj("use" to "device", "asksDownload" to decision.asksDownload, "keepsResult" to decision.keepsResult)
            is TranslationEngineDecision.None -> obj("use" to "none", "reason" to decision.reason.wire)
        }
    }

    @Test
    fun `l'état d'une demande`() = replay("translation-request-state", atLeast = 8) { raw ->
        JsonPrimitive(TranslationRequest.State.of(Json.decodeFromJsonElement<List<TranslationRequest.Stage>>(raw)).wire)
    }

    @Test
    fun `l'annonce`() = replay("translation-announcement", atLeast = 8) { raw ->
        val input = raw.jsonObject
        TranslationAnnouncement.of(
            state = TranslationRequest.State.entries.first { it.wire == input.text("state") },
            failure = input.text("failure")?.let(TranslationRequest.Failure::of),
            isAutomatic = input.flag("isAutomatic"),
            isVisible = input.flag("isVisible"),
            isProtected = input.flag("isProtected"),
            wasAnnounced = input.flag("wasAnnounced"),
        )?.let { obj("tone" to it.tone.wire, "opens" to it.opens.wire, "failure" to it.failure?.wire) } ?: JsonNull
    }

    @Test
    fun `la question de langue à l'envoi`() = replay("compose-language-question", atLeast = 15) { raw ->
        val input = raw.jsonObject
        JsonPrimitive(
            ComposeLanguageQuestion.resolve(
                text = input.text("text").orEmpty(),
                declared = input.text("declared").orEmpty(),
                isDeclaredByHand = input.flag("isDeclaredByHand"),
                wasAnswered = input.flag("wasAnswered"),
                detected = (input["detected"] as? JsonObject)?.let {
                    ComposeLanguageQuestion.Detection(it.text("language").orEmpty(), (it.getValue("confidence") as JsonPrimitive).doubleOrNull ?: 0.0)
                },
            ),
        )
    }

    @Test
    fun `la langue qu'une conversation retient`() = replay("compose-language-memory", atLeast = 17) { raw ->
        val input = raw.jsonObject
        val remembered = input.text("remembered")
        val resolved = ComposeLanguageMemory.resolve(
            chosen = input.text("chosen"),
            draft = input.text("draft"),
            remembered = remembered,
            interfaceLanguage = input.text("interfaceLanguage"),
        )
        obj(
            "language" to resolved.language,
            "source" to resolved.source.wire,
            "remembered" to ComposeLanguageMemory.remember(input.text("text").orEmpty(), sent = resolved.language, remembered = remembered),
        )
    }

    @Test
    fun `la feuille`() = replay("translation-sheet", atLeast = 48) { raw ->
        val input = raw.jsonObject
        val sheet = TranslationSheetLaw.resolve(
            TranslationSheetLaw.Input(
                originalLanguage = input.text("originalLanguage"),
                displayedLanguage = input.text("displayedLanguage"),
                availableLanguages = input.strings("availableLanguages"),
                requests = input.getValue("requests").jsonArray.map { it.jsonObject }.map { request ->
                    TranslationSheetLaw.Request(
                        targetLanguage = request.text("targetLanguage").orEmpty(),
                        state = TranslationRequest.State.entries.first { it.wire == request.text("state") },
                        stages = Json.decodeFromJsonElement(request.getValue("stages")),
                        failure = request.text("failure")?.let(TranslationRequest.Failure::of),
                    )
                },
                interfaceLanguage = input.text("interfaceLanguage").orEmpty(),
                profileLanguages = input.strings("profileLanguages"),
                supportedLanguages = input.strings("supportedLanguages"),
                engine = engine(input.getValue("engine").jsonObject),
                transcript = TranslationSheetLaw.Transcript.entries.first { it.wire == input.text("transcript") },
                setting = (input["setting"] as? JsonObject)?.let(::settingContext),
            ),
        )
        buildJsonObject {
            put("setting", sheet.setting?.let(::settingRow) ?: JsonNull)
            put("original", sheet.original?.let(::json) ?: JsonNull)
            put("available", JsonArray(sheet.available.map(::json)))
            put("running", JsonArray(sheet.running.map(::json)))
            put("suggested", JsonArray(sheet.suggested.map(::json)))
            put("others", JsonArray(sheet.others.map(::json)))
            put("privacy", JsonPrimitive(sheet.privacy?.wire))
            put("refusal", JsonPrimitive(sheet.refusal?.wire))
            put("canTranscribe", JsonPrimitive(sheet.canTranscribe))
            put("canReport", JsonPrimitive(sheet.canReport))
        }
    }

    private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.flag(key: String): Boolean = (this[key] as? JsonPrimitive)?.booleanOrNull ?: false
    private fun JsonObject.strings(key: String): List<String> = (this[key] as? JsonArray).orEmpty().mapNotNull { (it as JsonPrimitive).contentOrNull }

    private fun setting(raw: JsonElement?): Setting = when {
        raw == null || raw is JsonNull -> Setting.UNSET
        raw is JsonPrimitive && raw.isString -> Setting.of(raw.content)
        else -> Setting.UNREADABLE
    }

    /** Une entrée du registre telle que la marque la lit ; la cible, la version et les dates sont de remplissage. */
    private fun entry(raw: JsonObject): TranslationRequestLedger.Entry {
        val read = raw.getValue("request").jsonObject
        val filler = "1970-01-01T00:00:00.000Z"
        return TranslationRequestLedger.Entry(
            request = TranslationRequest(
                target = TranslationRequest.Target(TranslationRequest.Kind.MESSAGE, "m1"),
                targetLanguage = checkNotNull(read.text("targetLanguage")),
                contentVersion = TranslationRequestLedger.LOCAL_VERSION,
                engine = checkNotNull(TranslationEngine.of(read.text("engine"))),
                stages = Json.decodeFromJsonElement(read.getValue("stages")),
                state = TranslationRequest.State.entries.first { it.wire == read.text("state") },
                failure = read.text("failure")?.let(TranslationRequest.Failure::of),
                requestedAt = filler,
                updatedAt = filler,
            ),
            isUnsent = checkNotNull((raw["isUnsent"] as? JsonPrimitive)?.booleanOrNull),
        )
    }

    private fun action(raw: JsonObject): TranslationAction = when (raw.text("action")) {
        "none" -> TranslationAction.None
        "show-original" -> TranslationAction.ShowOriginal
        else -> TranslationAction.Translate(
            language = checkNotNull(raw.text("language")),
            state = TranslationAction.State.entries.first { it.wire == raw.text("state") },
            stage = raw.text("stage")?.let { wire -> TranslationRequest.StageKind.entries.first { it.wire == wire } },
            progress = (raw["progress"] as? JsonPrimitive)?.doubleOrNull,
        )
    }

    private fun after(ledger: TranslationRequestLedger, event: JsonObject?): TranslationRequestLedger {
        if (event == null) return ledger
        val key = event.text("key").orEmpty()
        fun now(): Long = Instant.parse(checkNotNull(event.text("now"))).toEpochMilli()
        return when (event.text("kind")) {
            "begin" -> ledger.begin(
                target = Json.decodeFromJsonElement(event.getValue("target")),
                language = checkNotNull(event.text("language")),
                place = place(event["place"]),
                engine = checkNotNull(TranslationEngine.of(event.text("engine"))),
                mayReachServer = event.flag("mayReachServer"),
                nowMillis = now(),
            )
            "receive" -> ledger.receive(request(event.getValue("request").jsonObject))
            "settle" -> ledger.settle(key, event.text("failure")?.let(TranslationRequest.Failure::of), now())
            "refuse" -> ledger.settle(key, translationFailureOf(event.text("code")), now())
            "announce" -> ledger.markAnnounced(key)
            "expire" -> ledger.expire(now())
            else -> error("événement inconnu : $event")
        }
    }

    private fun storedEntry(raw: JsonObject) = TranslationRequestLedger.Entry(
        request = request(raw.getValue("request").jsonObject),
        place = place(raw["place"]),
        isAnnounced = raw.flag("isAnnounced"),
        isUnsent = raw.flag("isUnsent"),
    )

    private fun request(raw: JsonObject) = TranslationRequest(
        target = Json.decodeFromJsonElement(raw.getValue("target")),
        sourceLanguage = raw.text("sourceLanguage"),
        targetLanguage = checkNotNull(raw.text("targetLanguage")),
        contentVersion = checkNotNull(raw.text("contentVersion")),
        engine = checkNotNull(TranslationEngine.of(raw.text("engine"))),
        stages = Json.decodeFromJsonElement(raw.getValue("stages")),
        state = TranslationRequest.State.entries.first { it.wire == raw.text("state") },
        failure = raw.text("failure")?.let(TranslationRequest.Failure::of),
        requestedAt = checkNotNull(raw.text("requestedAt")),
        updatedAt = checkNotNull(raw.text("updatedAt")),
    )

    private fun place(raw: JsonElement?): TranslationPlace? = (raw as? JsonObject)?.let {
        when (it.text("kind")) {
            "message" -> TranslationPlace.Message(checkNotNull(it.text("conversationId")), checkNotNull(it.text("messageId")))
            "post" -> TranslationPlace.Post(checkNotNull(it.text("postId")), it.text("commentId"))
            "story" -> TranslationPlace.Story(checkNotNull(it.text("storyId")), it.text("commentId"))
            else -> error("lieu inconnu : $it")
        }
    }

    private fun keys(entries: List<TranslationRequestLedger.Entry>) = JsonArray(entries.map { it.key }.sorted().map { JsonPrimitive(it) })

    private fun engine(raw: JsonObject): TranslationEngineDecision = when (raw.text("use")) {
        "available" -> TranslationEngineDecision.Available
        "device" -> TranslationEngineDecision.Device(raw.flag("asksDownload"), raw.flag("keepsResult"))
        "none" -> TranslationEngineDecision.None(TranslationEngineDecision.Refusal.entries.first { it.wire == raw.text("reason") })
        else -> TranslationEngineDecision.Meeshy
    }

    private fun settings(raw: JsonObject) = TranslationDisplaySettings.Settings(
        account = setting(raw["accountDisplay"]),
        conversation = setting(raw["conversationDisplay"]),
        rules = rules(raw["defaultRules"]),
    )

    private fun rules(raw: JsonElement?): List<TranslationDisplay.DefaultRule> =
        (raw as? JsonArray).orEmpty().map { it.jsonObject }.map { rule ->
            TranslationDisplay.DefaultRule(
                source = rule.text("source").orEmpty(),
                target = rule.text("target").orEmpty(),
                kind = TranslationDisplay.ContentKind.of(rule.text("kind")),
                engine = TranslationEngine.of(rule.text("engine")),
            )
        }

    private fun displayInput(input: JsonObject) = TranslationDisplay.Input(
        kind = checkNotNull(TranslationDisplay.ContentKind.of(input.text("kind"))),
        originalLanguage = input.text("originalLanguage"),
        translations = (input["translations"] as? JsonObject).orEmpty().mapValues { (_, value) ->
            val raw = value.jsonObject
            TranslationDisplay.Stored(raw.text("text").orEmpty(), TranslationEngine.of(raw.text("engine")), raw.text("sourceVersion"))
        },
        interfaceLanguage = input.text("interfaceLanguage"),
        readerLanguages = input.strings("readerLanguages"),
        choice = (input["choice"] as? JsonObject)?.let { raw ->
            if (raw.text("kind") == "original") TranslationDisplay.Choice.Original else TranslationDisplay.Choice.Language(raw.text("language").orEmpty())
        },
        conversationDisplay = setting(input["conversationDisplay"]),
        accountDisplay = setting(input["accountDisplay"]),
        defaultRules = rules(input["defaultRules"]),
        contentVersion = input.text("contentVersion"),
    )

    private fun json(display: TranslationDisplay): JsonObject = when (display) {
        is TranslationDisplay.Original -> obj("version" to "original", "reason" to display.reason.wire, "awaiting" to display.awaiting)
        is TranslationDisplay.Translation ->
            obj("version" to "translation", "reason" to display.reason.wire, "language" to display.language, "text" to display.text)
    }

    private fun json(action: TranslationAction): JsonObject = when (action) {
        TranslationAction.None -> obj("action" to "none")
        TranslationAction.ShowOriginal -> obj("action" to "show-original")
        is TranslationAction.Translate -> buildJsonObject {
            put("action", JsonPrimitive("translate"))
            put("language", JsonPrimitive(action.language))
            put("state", JsonPrimitive(action.state.wire))
            action.stage?.let { put("stage", JsonPrimitive(it.wire)) }
            action.progress?.let { put("progress", JsonPrimitive(it)) }
        }
    }

    private fun json(entry: TranslationRequestLedger.Entry): JsonObject = buildJsonObject {
        put("request", json(entry.request))
        put("place", entry.place?.let(::json) ?: JsonNull)
        put("isAnnounced", JsonPrimitive(entry.isAnnounced))
        put("isUnsent", JsonPrimitive(entry.isUnsent))
    }

    private fun json(request: TranslationRequest): JsonObject = buildJsonObject {
        put("target", present("kind" to request.target.kind.wire, "id" to request.target.id, "part" to request.target.part))
        put("sourceLanguage", JsonPrimitive(request.sourceLanguage))
        put("targetLanguage", JsonPrimitive(request.targetLanguage))
        put("contentVersion", JsonPrimitive(request.contentVersion))
        put("engine", JsonPrimitive(request.engine.wire))
        put("stages", JsonArray(request.stages.map { present("kind" to it.kind.wire, "state" to it.state.wire, "progress" to it.progress, "failure" to it.failure?.wire) }))
        put("state", JsonPrimitive(request.state.wire))
        put("failure", JsonPrimitive(request.failure?.wire))
        put("requestedAt", JsonPrimitive(instantText(request.requestedAt)))
        put("updatedAt", JsonPrimitive(instantText(request.updatedAt)))
    }

    private fun json(place: TranslationPlace): JsonObject = when (place) {
        is TranslationPlace.Message -> present("kind" to "message", "conversationId" to place.conversationId, "messageId" to place.messageId)
        is TranslationPlace.Post -> present("kind" to "post", "postId" to place.postId, "commentId" to place.commentId)
        is TranslationPlace.Story -> present("kind" to "story", "storyId" to place.storyId, "commentId" to place.commentId)
    }

    /** Un champ sans valeur ne s'écrit pas. */
    private fun present(vararg entries: Pair<String, Any?>): JsonObject = JsonObject(obj(*entries).filterValues { it != JsonNull })

    /** Les instants des vecteurs tombent sur la seconde ; le fil les écrit avec trois décimales. */
    private fun instantText(raw: String): String = Instant.parse(raw).toString().removeSuffix("Z") + ".000Z"

    private fun json(row: TranslationSheetLaw.Row): JsonObject = obj(
        "language" to row.language,
        "state" to row.state.wire,
        "isDisplayed" to row.isDisplayed,
        "progress" to row.progress,
        "stage" to row.stage?.wire,
        "failure" to row.failure?.wire,
        "canRetry" to row.canRetry,
    )

    private fun obj(vararg entries: Pair<String, Any?>): JsonObject = JsonObject(
        entries.associate { (key, value) ->
            key to when (value) {
                null -> JsonNull
                is Boolean -> JsonPrimitive(value)
                is Number -> JsonPrimitive(value)
                else -> JsonPrimitive(value.toString())
            }
        },
    )

    /** Ce que l'hôte remet pour la rangée de réglage ; un réglage absent ou nul n'a pas été posé. */
    private fun settingContext(raw: JsonObject): TranslationSheetLaw.SettingContext {
        val accountDisplay = setting(raw["accountDisplay"])
        val hasAccount = raw.flag("hasAccount")
        return if (raw.text("scope") == "conversation") {
            TranslationSheetLaw.SettingContext.Conversation(setting(raw["conversationDisplay"]), accountDisplay, hasAccount)
        } else {
            TranslationSheetLaw.SettingContext.Account(accountDisplay, hasAccount)
        }
    }

    private fun settingRow(row: TranslationSheetLaw.Setting): JsonObject = when (row) {
        is TranslationSheetLaw.Setting.Conversation -> obj("scope" to "conversation", "isOn" to row.isOn, "writes" to row.writes)
        is TranslationSheetLaw.Setting.Account ->
            obj("scope" to "account", "isOn" to row.isOn, "language" to row.language, "writes" to row.writes)
    }
}
