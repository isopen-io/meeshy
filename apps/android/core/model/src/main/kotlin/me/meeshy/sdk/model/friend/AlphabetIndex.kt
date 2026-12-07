package me.meeshy.sdk.model.friend

import java.text.Collator
import java.text.Normalizer
import java.util.Locale

/** Un groupe d'une liste rangée par lettre : sa lettre, et ses entrées dans l'ordre de la langue. */
public data class AlphabetGroup<T>(val letter: String, val items: List<T>)

/**
 * L'INDEX ALPHABÉTIQUE D'UNE LISTE DE PERSONNES (vue Amis v2, C1–C5) — iso `AlphabetIndex.swift` (iOS) et
 * `alpha-index.ts` (web). Tout se décide ici, sans Compose.
 *
 * - La liste se range par lettre, dans l'ordre de la langue, accents et casse repliés (« Émile » sous E), les nombres lus
 *   comme des nombres ; ce qui ne commence pas par une lettre latine (chiffre, signe, émoji, autre écriture) se range
 *   sous « # », en dernier.
 * - Le rail porte A…Z puis « # » ; une lettre sans entrée reste touchable et mène à la suivante qui en a.
 * - Le rail ne se pose pas pendant une recherche, ni sur une liste trop courte pour défiler ([MINIMUM_ENTRIES]).
 */
public object AlphabetIndex {
    /** La lettre de ce qui ne commence pas par une lettre latine. */
    public const val OTHER: String = "#"

    /** Les lettres du rail, dans l'ordre : A…Z, puis « # ». */
    public val LETTERS: List<String> = ('A'..'Z').map(Char::toString) + OTHER

    /**
     * Le seuil du rail : en deçà, la liste tient à peu près sur un écran de téléphone (une ligne d'ami fait 64 à 76 dp ;
     * sous l'en-tête, la recherche et les puces, un écran de 800 dp en montre une dizaine) et ne défile pas assez pour
     * qu'un index serve. Le même seuil qu'iOS et le web.
     */
    public const val MINIMUM_ENTRIES: Int = 12

    private val LATIN: Set<String> = LETTERS.dropLast(1).toSet()

    /** Les lettres latines qu'aucune décomposition Unicode ne ramène à leur base. */
    private val UNDECOMPOSED: Map<Char, Char> = mapOf(
        'Ø' to 'O', 'ø' to 'O', 'Œ' to 'O', 'œ' to 'O', 'Æ' to 'A', 'æ' to 'A',
        'Ł' to 'L', 'ł' to 'L', 'Đ' to 'D', 'đ' to 'D', 'ß' to 'S',
    )

    private val MARKS = Regex("\\p{M}+")

    /** La lettre d'un nom : sa première lettre sans accent ni casse (« Émile » → E, « Ça » → C) ; « # » sinon. */
    public fun letterOf(name: String): String {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return OTHER
        val first = trimmed.substring(0, trimmed.offsetByCodePoints(0, 1))
        val single = first.singleOrNull()
        val base = single?.let(UNDECOMPOSED::get)?.toString()
            ?: Normalizer.normalize(first, Normalizer.Form.NFD).replace(MARKS, "")
        val head = base.take(1).uppercase(Locale.ROOT)
        return if (head in LATIN) head else OTHER
    }

    /**
     * Les groupes de la liste, dans l'ordre du rail ; un groupe vide n'existe pas. Dans un groupe, l'ordre de la langue
     * ([locale]), accents et casse repliés, nombres lus comme des nombres ; deux noms égaux gardent l'ordre servi.
     */
    public fun <T> groups(items: List<T>, locale: Locale = Locale.getDefault(), name: (T) -> String): List<AlphabetGroup<T>> {
        val order = naturalOrder(locale)
        val sorted = items.map { it to name(it) }.sortedWith { a, b -> order.compare(a.second, b.second) }
        val buckets = sorted.groupBy({ letterOf(it.second) }, { it.first })
        return LETTERS.mapNotNull { letter -> buckets[letter]?.let { AlphabetGroup(letter, it) } }
    }

    /** Les lettres qui ont des entrées, dans l'ordre du rail. */
    public fun <T> filled(groups: List<AlphabetGroup<T>>): List<String> = groups.map { it.letter }

    /** Le rail se pose : pas pendant une recherche, ni sur une liste trop courte pour défiler. */
    public fun showsRail(entries: Int, isSearching: Boolean): Boolean = !isSearching && entries >= MINIMUM_ENTRIES

    /**
     * Où mène une lettre du rail : elle-même si elle a des entrées, sinon la suivante qui en a ; après la dernière
     * lettre remplie, la dernière qui en a. `null` : la liste est vide, ou la lettre n'est pas du rail.
     */
    public fun target(letter: String, filled: List<String>): String? {
        val start = LETTERS.indexOf(letter)
        if (filled.isEmpty() || start < 0) return null
        val present = filled.toSet()
        return LETTERS.drop(start).firstOrNull { it in present } ?: LETTERS.take(start).lastOrNull { it in present }
    }

    /** La lettre sous le doigt, sur un rail de [height] ; au-delà de ses bords, la première ou la dernière. */
    public fun letterAt(y: Float, height: Float): String {
        if (height <= 0f) return LETTERS.first()
        return LETTERS[(y / height * LETTERS.size).toInt().coerceIn(0, LETTERS.lastIndex)]
    }

    /** Le centre vertical d'une lettre sur un rail de [height]. */
    public fun centerOf(letter: String, height: Float): Float {
        val index = LETTERS.indexOf(letter).coerceAtLeast(0)
        return (index + 0.5f) * height / LETTERS.size
    }

    /**
     * TalkBack monte ou descend d'une lettre remplie à sa voisine ; sans lettre courante (ou une lettre vide), la première
     * en montant, la dernière en descendant. Au bord, la lettre reste. `null` : la liste est vide.
     */
    public fun step(current: String?, offset: Int, filled: List<String>): String? {
        val present = filled.toSet()
        val ordered = LETTERS.filter { it in present }
        if (ordered.isEmpty()) return null
        val index = current?.let(ordered::indexOf) ?: -1
        if (index < 0) return if (offset >= 0) ordered.first() else ordered.last()
        return ordered[(index + offset).coerceIn(0, ordered.lastIndex)]
    }

    /**
     * La place de chaque en-tête de lettre dans une liste paresseuse où les groupes suivent [leading] éléments, chaque
     * groupe tenant son en-tête puis ses entrées : c'est là que le rail fait défiler la liste.
     */
    public fun <T> headerIndices(groups: List<AlphabetGroup<T>>, leading: Int): Map<String, Int> {
        var next = leading
        return groups.associate { group ->
            val at = next
            next += 1 + group.items.size
            group.letter to at
        }
    }

    /** L'ordre de la langue, au niveau primaire (accents et casse ignorés), les suites de chiffres comparées en nombres. */
    internal fun naturalOrder(locale: Locale): Comparator<String> {
        val collator = Collator.getInstance(locale).apply { strength = Collator.PRIMARY }
        return Comparator { a, b -> compareNatural(chunks(a), chunks(b), collator) }
    }

    private fun compareNatural(left: List<String>, right: List<String>, collator: Collator): Int {
        for (i in 0 until minOf(left.size, right.size)) {
            val a = left[i]
            val b = right[i]
            val order = if (a.first().isDigit() && b.first().isDigit()) compareNumbers(a, b) else collator.compare(a, b)
            if (order != 0) return order
        }
        return left.size.compareTo(right.size)
    }

    private fun compareNumbers(a: String, b: String): Int {
        val x = a.trimStart('0')
        val y = b.trimStart('0')
        return if (x.length != y.length) x.length.compareTo(y.length) else x.compareTo(y)
    }

    private fun chunks(text: String): List<String> {
        if (text.isEmpty()) return listOf("")
        val out = mutableListOf<String>()
        val current = StringBuilder()
        var digits = text.first().isDigit()
        for (char in text) {
            if (char.isDigit() != digits) {
                out += current.toString()
                current.clear()
                digits = char.isDigit()
            }
            current.append(char)
        }
        out += current.toString()
        return out
    }
}
