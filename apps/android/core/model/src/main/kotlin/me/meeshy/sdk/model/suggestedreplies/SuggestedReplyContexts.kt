package me.meeshy.sdk.model.suggestedreplies

import kotlin.math.floor

/**
 * La loi du contexte (#22901), miroir de `packages/shared/utils/suggested-replies/context.ts`.
 *
 * Un contenu protégé (éphémère, vue unique, flouté, chiffré de bout en bout) n'entre que si CE lecteur l'a affiché, ouvert,
 * révélé ou déchiffré ; il n'entre jamais s'il est supprimé ou expiré, ni marqué à sa place (décision D3 : exclusion
 * totale). La fenêtre part du plus récent : au plus [SuggestedReplyCatalog.CONTEXT_RECEIVED] messages reçus et
 * [SuggestedReplyCatalog.CONTEXT_ENTRIES] entrées, chaque texte coupé à [SuggestedReplyCatalog.CONTEXT_WORDS] mots.
 * L'auteur devient `Me`, les autres `A`, `B`… dans l'ordre d'apparition.
 *
 * Les exemples de ton (D11, #26783) viennent du SEUL fil reçu ici : mes messages texte, admis, de un à
 * [SuggestedReplyCatalog.STYLE_WORDS] mots, sans doublon, du plus récent au plus ancien, au plus
 * [SuggestedReplyCatalog.STYLE_EXAMPLES], et aucun en dessous de [SuggestedReplyCatalog.STYLE_EXAMPLES_MIN]. Un contenu qui
 * meurt ne sert jamais d'ancre ; un message chiffré déchiffré ici en sert, et rejoint les protégés.
 */
public object SuggestedReplyContexts {

    private val MARKERS: Map<SuggestedReplyItemKind, String> = mapOf(
        SuggestedReplyItemKind.Image to "[photo]",
        SuggestedReplyItemKind.Video to "[video]",
        SuggestedReplyItemKind.Sticker to "[sticker]",
        SuggestedReplyItemKind.Location to "[location]",
        SuggestedReplyItemKind.MissedCall to "[missed call]",
        SuggestedReplyItemKind.File to "[file]",
    )

    public fun isProtected(item: SuggestedReplyThreadItem): Boolean =
        item.nature != SuggestedReplyNature.Ordinary || item.blurred || item.endToEnd

    public fun isExpired(item: SuggestedReplyThreadItem, now: Long): Boolean {
        val deadline = item.expiresAt ?: return false
        return deadline <= now
    }

    public fun isAdmitted(item: SuggestedReplyThreadItem, witness: SuggestedReplyWitness, now: Long): Boolean = when {
        item.role == SuggestedReplyRole.System || item.deleted || isExpired(item, now) -> false
        item.endToEnd && item.id !in witness.decrypted -> false
        item.nature == SuggestedReplyNature.ViewOnce && item.id !in witness.opened -> false
        item.nature.isFlame && item.id !in witness.displayed -> false
        item.blurred && item.id !in witness.revealed -> false
        else -> true
    }

    public fun renderEntryText(item: SuggestedReplyThreadItem): String? {
        val text = capWords(SuggestedReplyText.jsTrim(item.text.orEmpty()))
        if (item.kind == SuggestedReplyItemKind.Text) return text.ifEmpty { null }
        val marker = if (item.kind == SuggestedReplyItemKind.Voice) {
            duration(item.durationSeconds)?.let { "[voice $it]" } ?: "[voice]"
        } else {
            MARKERS.getValue(item.kind)
        }
        return if (text.isNotEmpty()) "$marker \"$text\"" else marker
    }

    public fun build(items: List<SuggestedReplyThreadItem>, witness: SuggestedReplyWitness, now: Long): SuggestedReplyContext {
        val window = ArrayDeque<Pair<SuggestedReplyThreadItem, String>>()
        var received = 0
        for (item in items.asReversed()) {
            if (received >= SuggestedReplyCatalog.CONTEXT_RECEIVED || window.size >= SuggestedReplyCatalog.CONTEXT_ENTRIES) break
            if (!isAdmitted(item, witness, now)) continue
            val text = renderEntryText(item) ?: continue
            window.addFirst(item to text)
            if (item.role == SuggestedReplyRole.Other) received += 1
        }
        val labels = mutableMapOf<String, String>()
        val entries = window.map { (item, text) ->
            val speaker = if (item.role == SuggestedReplyRole.Me) ME else labels.getOrPut(item.speaker) { label(labels.size) }
            SuggestedReplyContextEntry(speaker = speaker, text = text, language = item.language)
        }
        val examples = styleExamples(items, witness, now)
        val windowProtected = window.map { it.first }.filter { isProtected(it) }.map { it.id }
        val examplesProtected = examples.map { it.first }
            .filter { isProtected(it) && it.id !in windowProtected }
            .map { it.id }
        return SuggestedReplyContext(
            entries = entries,
            protectedIds = windowProtected + examplesProtected,
            expiresAt = window.mapNotNull { it.first.expiresAt }.minOrNull(),
            styleExamples = examples.map { it.second },
        )
    }

    private fun styleExampleText(item: SuggestedReplyThreadItem, witness: SuggestedReplyWitness, now: Long): String? {
        if (item.role != SuggestedReplyRole.Me || item.kind != SuggestedReplyItemKind.Text) return null
        if (item.nature != SuggestedReplyNature.Ordinary || item.blurred || item.expiresAt != null) return null
        if (!isAdmitted(item, witness, now)) return null
        val words = SuggestedReplyText.words(item.text.orEmpty())
        if (words.isEmpty() || words.size > SuggestedReplyCatalog.STYLE_WORDS) return null
        return words.joinToString(" ")
    }

    private fun styleExamples(
        items: List<SuggestedReplyThreadItem>,
        witness: SuggestedReplyWitness,
        now: Long,
    ): List<Pair<SuggestedReplyThreadItem, String>> {
        val picked = mutableListOf<Pair<SuggestedReplyThreadItem, String>>()
        for (item in items.asReversed()) {
            if (picked.size >= SuggestedReplyCatalog.STYLE_EXAMPLES) break
            val text = styleExampleText(item, witness, now) ?: continue
            if (picked.none { it.second == text }) picked.add(item to text)
        }
        return if (picked.size >= SuggestedReplyCatalog.STYLE_EXAMPLES_MIN) picked else emptyList()
    }

    private const val ME = "Me"

    private val SuggestedReplyNature.isFlame: Boolean
        get() = this == SuggestedReplyNature.TimedFlame || this == SuggestedReplyNature.AfterReadFlame

    private fun capWords(text: String): String {
        val words = SuggestedReplyText.words(text)
        if (words.size <= SuggestedReplyCatalog.CONTEXT_WORDS) return words.joinToString(" ")
        return words.take(SuggestedReplyCatalog.CONTEXT_WORDS).joinToString(" ") + "…"
    }

    private fun duration(seconds: Double?): String? {
        if (seconds == null || !seconds.isFinite() || seconds < 0) return null
        val whole = floor(seconds).toLong()
        return "${whole / 60}:${(whole % 60).toString().padStart(2, '0')}"
    }

    private fun label(index: Int): String = if (index < 26) ('A' + index).toString() else "S${index + 1}"
}
