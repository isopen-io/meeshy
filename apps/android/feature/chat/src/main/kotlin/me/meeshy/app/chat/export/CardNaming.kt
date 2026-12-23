package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.CardIdentity
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.sdk.model.imagine.CardNameMask
import me.meeshy.sdk.model.imagine.CardPaintedName
import me.meeshy.sdk.model.imagine.ImagerIdentity
import me.meeshy.sdk.model.imagine.ImagerKind

/** Des caractères d'une ligne peinte que [kind] recouvre, de [from] (compris) à [to] (exclu). */
data class CardTextMask(val kind: CardNameMask, val from: Int, val to: Int)

/**
 * **DU CONTENU À CE QUE LE PEINTRE REÇOIT** (#25964, `docs/product/imager-vue-finale.md` § 7) : chaque auteur passe par
 * [ImagerIdentity] sous le traitement de SON bloc. Au-delà de ce fichier, un nom tu n'existe plus : ni sur la carte, ni dans le
 * crédit d'un média, ni dans un titre qui le répéterait.
 */
internal class CardNaming(
    private val subject: CardSubject,
    private val format: CardFormat,
    private val anonymousLabel: String,
    whole: CardSubject = subject,
) {

    /** Les noms et pseudos que l'un des blocs tait. */
    private val withheld: Set<String> = buildSet {
        fun withhold(name: String?, handle: String?, identity: CardIdentity) {
            if (!identity.revealsAuthor) addAll(listOfNotNull(folded(name), folded(handle)))
        }
        if (!whole.reply.heading) withhold(whole.reply.author, whole.reply.handle, format.replyIdentity)
        whole.reply.thread.forEach { withhold(it.author, it.handle, format.identityOf(it.quoted)) }
        whole.quoted?.let { withhold(it.author, it.handle, format.quotedIdentity) }
        whole.media.mapNotNull { it.author }.forEach { withhold(it.name, it.handle, format.identityOf(it.quoted)) }
    }

    fun quoted(): CardPart? = subject.quoted?.let { named(it, format.quotedIdentity) }

    fun reply(): CardPart {
        val part = subject.reply
        if (!part.heading) return named(part, format.replyIdentity)
        val lines = part.thread.mapNotNull(::named)
        val heading = title(part.author) ?: part.fallbackHeading.orEmpty()
        return CardPart(
            author = if (format.replyIdentity == CardIdentity.HIDDEN) "" else heading,
            text = if (part.thread.isEmpty()) part.text else lines.joinToString("\n") { it.text },
            thread = lines, heading = true,
        )
    }

    /** Un titre qui n'est autre que le nom d'un auteur tu — celui d'une conversation à deux — ne se peint pas. */
    fun title(title: String?): String? = title?.takeUnless { it.isBlank() || folded(it) in withheld }

    /** Le nom sous chaque visuel, par identifiant de média. */
    fun credits(): Map<String, CardPaintedName> {
        if (!format.showsMediaAuthor) return emptyMap()
        return subject.media.mapNotNull { media ->
            media.author?.let { painted(it.name, it.handle, format.identityOf(it.quoted)) }?.let { media.id to it }
        }.toMap()
    }

    private fun named(part: CardPart, identity: CardIdentity): CardPart {
        val name = painted(part.author, part.handle, identity)
        return CardPart(name?.text.orEmpty(), part.text, mask = name?.mask)
    }

    private fun named(line: CardThreadLine): CardThreadLine? {
        val name = line.author?.let { painted(it, line.handle, format.identityOf(line.quoted)) }
        if (name == null && line.words.isBlank()) return null
        return CardThreadLine(line.words, line.level, author = name?.text, mask = name?.mask, quoted = line.quoted)
    }

    private fun painted(name: String, handle: String?, identity: CardIdentity) = ImagerIdentity.painted(name, handle, identity, anonymousLabel)

    private fun folded(name: String?): String? = CardText.nonBlank(name)?.trimStart('@')?.lowercase()?.ifEmpty { null }
}

/** La pastille du type : son glyphe, son mot, ou les deux ; [label] `null` : l'icône seule. */
data class CardKindInput(val kind: CardKind, val icon: Boolean, val label: String?) {
    companion object {
        fun of(kind: CardKind?, format: CardFormat, labelOf: (CardKind) -> String): CardKindInput? =
            ImagerKind.painted(kind, format.kindBadge)?.let { CardKindInput(it.kind, it.icon, if (it.label) labelOf(it.kind) else null) }
    }
}
