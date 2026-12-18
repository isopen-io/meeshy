package me.meeshy.sdk.model.composer

import java.text.Normalizer
import java.util.Locale
import me.meeshy.sdk.model.EmojiCatalog

/**
 * Une dizaine d'emojis tirés du texte en cours (#22483, loi 9 de `docs/product/barre-de-saisie-vue-finale.md`) — miroir
 * d'iOS `ComposerTextEmojis` (Android #24430).
 *
 * Les mots les plus récents passent en premier : c'est le dernier mot tapé ou dicté qui intéresse. Chaque mot se cherche
 * dans la table des concepts courants ([ComposerEmojiKeywords], sept langues), puis dans les NOMS Unicode des emojis
 * ([UnicodeEmojiNames], anglais). Ceux du texte passent EN TÊTE, puis la rangée habituelle (récents, puis défauts)
 * suit : le contexte s'ajoute, il ne remplace jamais (décision 8 du 2026-12-07).
 */
public object ComposerTextEmojis {

    public const val LIMIT: Int = 10

    /** La bande : au plus [LIMIT] emojis du texte, puis au plus [LIMIT] habituels. */
    public const val BAND_LIMIT: Int = 2 * LIMIT

    /** Un mot très générique (« heart », « face ») sortirait des dizaines d'emojis : chaque mot n'en apporte que quelques-uns. */
    public const val PER_WORD: Int = 3

    /** La rangée de tous les jours qui complète les récents : la bande reste une rangée d'une dizaine (écran 2). */
    public val EVERYDAY: List<String> = listOf("👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "😍", "👀", "✨", "💯")

    private val COMBINING_MARKS = Regex("\\p{Mn}+")
    private val WORD_SEPARATORS = Regex("[^\\p{L}\\p{M}]+")
    private val MARK_TYPES: Set<Int> = setOf(
        Character.NON_SPACING_MARK.toInt(),
        Character.COMBINING_SPACING_MARK.toInt(),
        Character.ENCLOSING_MARK.toInt(),
    )
    private const val MIN_WORD = 2

    /** La bande, depuis une lecture déjà faite : les emojis du texte EN TÊTE, puis la rangée habituelle. */
    public fun suggestions(reading: ComposerTextReading, recents: List<String>, defaults: List<String>): List<String> {
        val usual = unique(recents + defaults).take(LIMIT)
        return unique(reading.emojis + usual).take(BAND_LIMIT)
    }

    /**
     * La rangée ne paraît pas au repos (retour porteur du 2026-12-18, iOS #24540) : elle vient quand on touche l'icône
     * emoji ([railOpen]) ou quand un mot du texte appelle un emoji, et alors elle porte aussi les habituels.
     */
    public fun band(reading: ComposerTextReading, railOpen: Boolean, recents: List<String>, defaults: List<String>): List<String> =
        if (railOpen || reading.emojis.isNotEmpty()) suggestions(reading, recents, defaults) else emptyList()

    /** Chaque mot du texte qui appelle des emojis, le dernier d'abord, tel qu'il est écrit. */
    public fun cues(text: String): List<ComposerTextCue> = cuesFromEnd(text).toList()

    /**
     * Les mots qui appellent des emojis, le dernier d'abord, jusqu'à ce que [LIMIT] emojis distincts soient trouvés :
     * seuls ceux-là servent, la suite du texte n'est pas cherchée. Une frappe dans un long texte ne relit que sa fin.
     */
    public fun leadingCues(text: String): List<ComposerTextCue> {
        val found = LinkedHashSet<String>()
        return cuesFromEnd(text).takeWhile { found.size < LIMIT }.onEach { found += it.emojis }.toList()
    }

    private fun cuesFromEnd(text: String): Sequence<ComposerTextCue> =
        wordsFromEnd(text).mapNotNull { word -> matches(fold(word)).takeIf { it.isNotEmpty() }?.let { ComposerTextCue(word, it) } }

    public fun unique(emojis: List<String>): List<String> = emojis.distinct()

    /** Les mots du texte, en minuscules et sans accents. */
    public fun words(text: String): List<String> = splitWords(fold(text))

    public fun matches(word: String): List<String> {
        val curated = ComposerEmojiKeywords.index[word] ?: ComposerEmojiKeywords.index[singular(word)].orEmpty()
        val names = UnicodeEmojiNames.indexIfReady()
        val named = names?.let { it[word] ?: it[singular(word)] }.orEmpty()
        return (curated + named.filterNot { it in curated }).take(PER_WORD)
    }

    /** Le pluriel régulier des langues latines : « gateaux » → « gateau », « fleurs » → « fleur ». */
    public fun singular(word: String): String =
        if (word.length > 3 && (word.last() == 's' || word.last() == 'x')) word.dropLast(1) else word

    private fun splitWords(text: String): List<String> = text.split(WORD_SEPARATORS).filter { it.length >= MIN_WORD }

    /** Les mots de [text], du dernier au premier, découpés à la demande : on s'arrête quand on veut. */
    private fun wordsFromEnd(text: String): Sequence<String> = sequence {
        var end = text.length
        while (end > 0) {
            end = skipBackward(text, end) { !isWordCodePoint(it) }
            val start = skipBackward(text, end, ::isWordCodePoint)
            if (end - start >= MIN_WORD) yield(text.substring(start, end))
            end = start
        }
    }

    private inline fun skipBackward(text: String, from: Int, keep: (Int) -> Boolean): Int {
        var index = from
        while (index > 0) {
            val codePoint = text.codePointBefore(index)
            if (!keep(codePoint)) break
            index -= Character.charCount(codePoint)
        }
        return index
    }

    /** Une lettre, ou une marque combinante qui reste avec sa lettre (voyelles courtes arabes, accent décomposé). */
    private fun isWordCodePoint(codePoint: Int): Boolean = Character.isLetter(codePoint) || Character.getType(codePoint) in MARK_TYPES

    private fun fold(text: String): String =
        COMBINING_MARKS.replace(Normalizer.normalize(text, Normalizer.Form.NFD), "").lowercase(Locale.ROOT)
}

/**
 * Les emojis désignés par un mot de leur nom Unicode (« BIRTHDAY CAKE » → birthday, cake), construits une fois, à la
 * première frappe. iOS lit les scalaires à présentation emoji de six plages ; Android lit, dans les mêmes plages, les
 * emojis d'un seul point de code du catalogue du sélecteur — la bande ne propose jamais ce que la grille ne montre pas.
 */
public object UnicodeEmojiNames {

    private val STOP_WORDS: Set<String> = setOf(
        "with", "and", "the", "of", "in", "on", "for", "sign", "symbol", "mark", "black", "white",
        "small", "large", "medium", "face", "smiling", "squared", "circled", "heavy", "light", "button",
        "variation", "selector", "type", "modifier", "regional", "indicator", "letter", "combining",
    )

    private val RANGES: List<IntRange> = listOf(
        0x2600..0x27BF, 0x1F300..0x1F5FF, 0x1F600..0x1F64F, 0x1F680..0x1F6FF, 0x1F900..0x1F9FF, 0x1FA70..0x1FAFF,
    )

    /** Construite une fois ; la barre la prépare hors du fil principal, et une frappe qui la devance attend cette construction. */
    public val index: Map<String, List<String>> by lazy {
        buildIndex().also { built = true }
    }

    @Volatile
    private var built: Boolean = false

    /** La table si elle est construite, sinon null : une lecture de texte ne la construit jamais sur le fil appelant. */
    public fun indexIfReady(): Map<String, List<String>>? = if (built) index else null

    private fun buildIndex(): Map<String, List<String>> =
        EmojiCatalog.searchableCategories
            .flatMap { it.emojis }
            .distinct()
            .filter { it.codePointCount(0, it.length) == 1 && RANGES.any { range -> it.codePointAt(0) in range } }
            .sortedBy { it.codePointAt(0) }
            .flatMap { emoji -> nameWords(emoji.codePointAt(0)).map { word -> word to emoji } }
            .groupBy(keySelector = { it.first }, valueTransform = { it.second })

    private fun nameWords(codePoint: Int): List<String> =
        (runCatching { Character.getName(codePoint) }.getOrNull() ?: "")
            .lowercase(Locale.ROOT)
            .split(' ')
            .filter { it.length >= 3 && it !in STOP_WORDS }
}

/** Un mot du texte, tel qu'écrit, et les emojis qu'il appelle. */
public data class ComposerTextCue(val word: String, val emojis: List<String>)

/**
 * Le texte lu UNE fois (décision 14 du 2026-12-07) : les mots qui appellent des emojis, depuis la fin et jusqu'à la
 * dizaine qui sert ([ComposerTextEmojis.leadingCues]), et cette dizaine d'emojis. La bande et le sticker suggéré lisent
 * la même lecture ; la barre la garde tant que le texte ne change pas.
 */
public data class ComposerTextReading(
    val text: String,
    val isBlank: Boolean,
    val cues: List<ComposerTextCue>,
    val emojis: List<String>,
) {
    public companion object {
        public fun of(text: String): ComposerTextReading {
            val blank = text.isBlank()
            val cues = if (blank) emptyList() else ComposerTextEmojis.leadingCues(text)
            return ComposerTextReading(text, blank, cues, ComposerTextEmojis.unique(cues.flatMap { it.emojis }).take(ComposerTextEmojis.LIMIT))
        }
    }
}

/** La dernière lecture, gardée par la barre : une frappe lit le texte une fois, quel que soit le nombre de lecteurs. */
public class ComposerTextReadingMemo {
    public var computations: Int = 0
        private set
    private var last: ComposerTextReading? = null

    private var lastNamesReady: Boolean = false

    public fun reading(text: String, namesReady: Boolean = false): ComposerTextReading {
        last?.takeIf { it.text == text && lastNamesReady == namesReady }?.let { return it }
        computations += 1
        lastNamesReady = namesReady
        return ComposerTextReading.of(text).also { last = it }
    }
}
