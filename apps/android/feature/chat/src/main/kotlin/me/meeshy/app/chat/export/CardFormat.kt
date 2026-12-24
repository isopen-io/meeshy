package me.meeshy.app.chat.export

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import me.meeshy.sdk.model.imagine.CardIdentity
import me.meeshy.sdk.model.imagine.CardKindBadge
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerIdentity

/** Le FORMAT de l'image : `auto` garde la carte adaptative, les quatre autres FIXENT la toile. */
enum class CardAspect(val key: String, val width: Double, val fixedHeight: Double?) {
    AUTO("auto", 1080.0, null),
    STORY("story", 1080.0, 1920.0),
    PORTRAIT("portrait", 1080.0, 1350.0),
    SQUARE("square", 1080.0, 1080.0),
    LANDSCAPE("landscape", 1920.0, 1080.0),
}

/** Où se lit le nom de l'auteur : au-dessus de son texte, ou en signature à la fin. */
enum class CardAuthorPlacement(val key: String) { ABOVE("above"), AFTER("after") }

/** L'inclinaison du message sur la carte — l'en-tête et le filigrane restent droits. */
enum class CardTilt(val key: String, val degrees: Double) {
    NONE("none", 0.0), LEFT("left", -4.0), RIGHT("right", 4.0);

    val radians: Double get() = Math.toRadians(degrees)
}

enum class CardToggle {
    SHOW_CONVERSATION_TITLE, SHOW_DATE, SHOW_TIMES, SHOWS_MEDIA_AUTHOR, SHOWS_TRANSCRIPT, SHOWS_TIMER, SHOW_FORWARDER,
}

/** Le stockage des préférences de présentation — aucun contenu n'y entre. */
interface CardPreferenceStore {
    fun string(key: String): String?
    fun putString(key: String, value: String)
}

/**
 * LE FORMAT D'UNE CARTE D'EXPORT — ce que l'exportateur choisit de MONTRER parmi ce qui existe :
 * template, titre, un traitement de nom par bloc, type, date, heures, format, place des noms, inclinaison, son.
 * Miroir (texte) de `MessageCardFormat.swift`. Relu et VALIDÉ à chaque lecture : une valeur abîmée
 * retombe sur « aucun défaut », jamais sur une exception. Un format d'avant les traitements par bloc se relit par
 * [ImagerIdentity.ofLegacy] ; un traitement illisible tait l'auteur.
 */
data class CardFormat(
    val template: CardTemplateId,
    val showConversationTitle: Boolean = false,
    val showDate: Boolean = false,
    val showTimes: Boolean = false,
    /** Comment se nomme l'auteur de la réponse, et celui de la citation ([ImagerIdentity]). */
    val replyIdentity: CardIdentity = CardIdentity.DEFAULT,
    val quotedIdentity: CardIdentity = CardIdentity.DEFAULT,
    val kindBadge: CardKindBadge = CardKindBadge.DEFAULT,
    val aspect: CardAspect = CardAspect.AUTO,
    val authorPlacement: CardAuthorPlacement = CardAuthorPlacement.ABOVE,
    val tilt: CardTilt = CardTilt.NONE,
    /** La maquette dont ce format est habillé ([CardModels]) — `null` : une combinaison libre. */
    val model: String? = null,
    val decor: CardDecor = CardDecor.NONE,
    val headerOrientation: CardHeaderOrientation = CardHeaderOrientation.HORIZONTAL,
    val mediaPlace: CardMediaPlace = CardMediaPlace.ABOVE,
    val mediaArrangement: CardMediaArrangement = CardMediaArrangement.MOSAIC,
    /** La forme VOULUE d'une adresse ; celle qui se peint dépend de son aperçu ([CardLinkForm.painted]). */
    val linkForm: CardLinkForm = CardLinkForm.DEFAULT,
    val linkPlace: CardLinkPlace = CardLinkPlace.DEFAULT,
    val showsMediaAuthor: Boolean = false,
    val soundStyle: CardSoundStyle = CardSoundStyle.WAVE,
    val showsTranscript: Boolean = true,
    val showsTimer: Boolean = true,
    /** `null` : la police du template. */
    val transcriptTypeface: CardTypefaceId? = null,
    /** « Transféré par @pseudo · date », au pied de la carte (#26305) — éteint par défaut. */
    val showForwarder: Boolean = false,
) {
    operator fun get(toggle: CardToggle): Boolean = when (toggle) {
        CardToggle.SHOW_CONVERSATION_TITLE -> showConversationTitle
        CardToggle.SHOW_DATE -> showDate
        CardToggle.SHOW_TIMES -> showTimes
        CardToggle.SHOWS_MEDIA_AUTHOR -> showsMediaAuthor
        CardToggle.SHOWS_TRANSCRIPT -> showsTranscript
        CardToggle.SHOWS_TIMER -> showsTimer
        CardToggle.SHOW_FORWARDER -> showForwarder
    }

    fun with(toggle: CardToggle, value: Boolean): CardFormat = when (toggle) {
        CardToggle.SHOW_CONVERSATION_TITLE -> copy(showConversationTitle = value)
        CardToggle.SHOW_DATE -> copy(showDate = value)
        CardToggle.SHOW_TIMES -> copy(showTimes = value)
        CardToggle.SHOWS_MEDIA_AUTHOR -> copy(showsMediaAuthor = value)
        CardToggle.SHOWS_TRANSCRIPT -> copy(showsTranscript = value)
        CardToggle.SHOWS_TIMER -> copy(showsTimer = value)
        CardToggle.SHOW_FORWARDER -> copy(showForwarder = value)
    }

    /** À côté des éléments du corps : le titre s'il existe, la date, les heures, et qui transfère quand son pseudo est connu. */
    fun elementToggles(hasConversationTitle: Boolean, hasForwarder: Boolean = false): List<CardToggle> = buildList {
        if (hasConversationTitle) add(CardToggle.SHOW_CONVERSATION_TITLE)
        add(CardToggle.SHOW_DATE)
        add(CardToggle.SHOW_TIMES)
        if (hasForwarder) add(CardToggle.SHOW_FORWARDER)
    }

    /** Avec le lecteur d'un son : sa transcription quand il en a une, son minuteur. */
    fun soundToggles(hasTranscript: Boolean): List<CardToggle> =
        listOfNotNull(CardToggle.SHOWS_TRANSCRIPT.takeIf { hasTranscript }, CardToggle.SHOWS_TIMER)

    /** Avec le nom de l'auteur de la réponse : celui de chaque visuel, quand la carte les connaît. */
    fun nameToggles(hasMediaAuthors: Boolean): List<CardToggle> = listOfNotNull(CardToggle.SHOWS_MEDIA_AUTHOR.takeIf { hasMediaAuthors })

    fun identityOf(quoted: Boolean): CardIdentity = if (quoted) quotedIdentity else replyIdentity

    fun withIdentity(quoted: Boolean, identity: CardIdentity): CardFormat =
        if (quoted) copy(quotedIdentity = identity) else copy(replyIdentity = identity)

    /** Un template hors des liaisons de la maquette l'en fait sortir : la carte n'est plus « Bulles » avec un filet. */
    fun dressed(next: CardTemplateId): CardFormat =
        copy(template = next, model = model.takeIf { CardModels.model(it)?.accepts(next.link) == true })

    /** Au hasard : la maquette choisie garde sa liaison, seule chose qui la définit. */
    fun shuffled(drawn: CardTemplateId): CardFormat = dressed(drawn.with(link = CardModels.model(model)?.link ?: drawn.link))

    val serialized: String
        get() = buildJsonObject {
            put("template", template.rawValue)
            put("showConversationTitle", showConversationTitle)
            put("showDate", showDate)
            put("showTimes", showTimes)
            put("replyIdentity", replyIdentity.id)
            put("quotedIdentity", quotedIdentity.id)
            put("kindBadge", kindBadge.id)
            put("aspect", aspect.key)
            put("authorPlacement", authorPlacement.key)
            put("tilt", tilt.key)
            put("headerOrientation", headerOrientation.key)
            put("mediaLayout", mediaPlace.id)
            put("mediaArrangement", mediaArrangement.id)
            put("linkForm", linkForm.id)
            put("linkPlace", linkPlace.id)
            put("showsMediaAuthor", showsMediaAuthor)
            put("audioStyle", soundStyle.id)
            put("showsTranscript", showsTranscript)
            put("showsTimer", showsTimer)
            transcriptTypeface?.let { put("transcriptTypeface", it.key) }
            model?.let { put("model", it) }
            if (showForwarder) put("showForwarder", true)
            if (!decor.isNone) {
                put("alignment", decor.alignment.key)
                put("frame", decor.frame.key)
                put("ornament", decor.ornament.key)
            }
        }.toString()

    companion object {
        const val STORAGE_KEY = "meeshy.export.message-card.default-format"

        val initial = CardFormat(template = CardTemplates.defaultId)

        fun parse(raw: String?): CardFormat? {
            if (raw.isNullOrBlank()) return null
            val stored = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return null
            fun flag(key: String): Boolean? = (stored[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
            fun text(key: String): String? = (stored[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
            val template = CardTemplateId.parse(text("template")) ?: return null
            val naming = if ("replyIdentity" in stored || "quotedIdentity" in stored) {
                fun identity(key: String) = CardIdentity.of(text(key)) ?: CardIdentity.ANONYMOUS
                identity("replyIdentity") to identity("quotedIdentity")
            } else {
                val shown = flag("showAuthors") ?: return null
                val handles = flag("useHandles") ?: false
                val replyAnonymous = flag("anonymizeReply") ?: return null
                val quotedAnonymous = flag("anonymizeQuoted") ?: return null
                ImagerIdentity.ofLegacy(shown, replyAnonymous, handles) to ImagerIdentity.ofLegacy(shown, quotedAnonymous, handles)
            }
            return CardFormat(
                template = template,
                showConversationTitle = flag("showConversationTitle") ?: return null,
                showDate = flag("showDate") ?: return null,
                showTimes = flag("showTimes") ?: false,
                replyIdentity = naming.first,
                quotedIdentity = naming.second,
                kindBadge = CardKindBadge.of(text("kindBadge")) ?: CardKindBadge.DEFAULT,
                aspect = CardAspect.entries.firstOrNull { it.key == text("aspect") } ?: CardAspect.AUTO,
                authorPlacement = CardAuthorPlacement.entries.firstOrNull { it.key == text("authorPlacement") } ?: CardAuthorPlacement.ABOVE,
                tilt = CardTilt.entries.firstOrNull { it.key == text("tilt") } ?: CardTilt.NONE,
                model = text("model")?.takeIf(CardModels::isValidId),
                decor = CardDecor(
                    alignment = CardDecor.Alignment.entries.firstOrNull { it.key == text("alignment") } ?: CardDecor.Alignment.START,
                    frame = CardDecor.Frame.entries.firstOrNull { it.key == text("frame") } ?: CardDecor.Frame.NONE,
                    ornament = CardDecor.Ornament.entries.firstOrNull { it.key == text("ornament") } ?: CardDecor.Ornament.NONE,
                ),
                headerOrientation = CardHeaderOrientation.entries.firstOrNull { it.key == text("headerOrientation") } ?: CardHeaderOrientation.HORIZONTAL,
                mediaPlace = CardMediaPlace.of(text("mediaLayout")) ?: CardMediaPlace.ABOVE,
                mediaArrangement = CardMediaArrangement.of(text("mediaArrangement")) ?: CardMediaArrangement.MOSAIC,
                linkForm = CardLinkForm.of(text("linkForm")) ?: CardLinkForm.DEFAULT,
                linkPlace = CardLinkPlace.of(text("linkPlace")) ?: CardLinkPlace.DEFAULT,
                showsMediaAuthor = flag("showsMediaAuthor") ?: false,
                soundStyle = CardSoundStyle.entries.firstOrNull { it.id == text("audioStyle") } ?: CardSoundStyle.WAVE,
                showsTranscript = flag("showsTranscript") ?: true,
                showsTimer = flag("showsTimer") ?: true,
                transcriptTypeface = CardTypefaceId.entries.firstOrNull { it.key == text("transcriptTypeface") },
                showForwarder = flag("showForwarder") ?: false,
            )
        }

        fun readDefault(store: CardPreferenceStore): CardFormat? = parse(store.string(STORAGE_KEY))

        fun writeDefault(format: CardFormat, store: CardPreferenceStore) = store.putString(STORAGE_KEY, format.serialized)
    }
}

/** LE COMPTEUR D'USAGE DES TEMPLATES — chaque carte ENREGISTRÉE compte une fois pour son template. */
object CardUsage {
    const val STORAGE_KEY = "meeshy.export.message-card.usage"

    fun read(store: CardPreferenceStore): Map<CardTemplateId, Int> {
        val raw = store.string(STORAGE_KEY) ?: return emptyMap()
        val entries = runCatching { Json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return emptyMap()
        return entries.mapNotNull { (key, value) ->
            val count = (value as? JsonPrimitive)?.intOrNull ?: return@mapNotNull null
            CardTemplateId.parse(key)?.takeIf { count > 0 }?.let { it to count }
        }.toMap()
    }

    fun record(id: CardTemplateId, store: CardPreferenceStore) {
        val entries = read(store).mapKeys { it.key.rawValue }.toSortedMap()
        entries[id.rawValue] = (entries[id.rawValue] ?: 0) + 1
        store.putString(STORAGE_KEY, buildJsonObject { entries.forEach { (key, count) -> put(key, count) } }.toString())
    }

    /** Les [count] templates à montrer d'abord : les plus utilisés, puis la vitrine. */
    fun popular(usage: Map<CardTemplateId, Int>, count: Int): List<CardTemplateId> {
        val used = usage.entries.sortedWith(compareByDescending<Map.Entry<CardTemplateId, Int>> { it.value }.thenBy { it.key.rawValue }).map { it.key }
        return (used + CardTemplates.featured).distinct().take(count)
    }
}
