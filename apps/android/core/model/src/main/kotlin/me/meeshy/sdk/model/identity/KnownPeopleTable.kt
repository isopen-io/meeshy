package me.meeshy.sdk.model.identity

/**
 * La table des personnes connues (#23241, miroir de la `Table` de `KnownPeopleCache` iOS), valeur immuable : bornée à
 * [capacity], elle redescend d'un dixième sous sa capacité quand elle déborde, en gardant les personnes vues le plus
 * récemment. Le magasin qui la tient la persiste et la publie ; elle ne fait que décider.
 */
class KnownPeopleTable private constructor(
    private val people: Map<String, Entry>,
    private val clock: Long,
    val capacity: Int,
) {
    private data class Entry(val person: KnownPerson, val seen: Long)

    val size: Int get() = people.size

    /** Les personnes, de la plus anciennement vue à la plus récente : l'ordre de la persistance. */
    val snapshot: List<KnownPerson> get() = people.values.sortedBy { it.seen }.map { it.person }

    fun person(id: String): KnownPerson? = people[id]?.person

    fun remembering(observed: List<KnownPerson>): KnownPeopleTable {
        val kept = observed.filter { it.id.isNotEmpty() }
        if (kept.isEmpty()) return this
        val next = kept.foldIndexed(people) { rank, acc, person ->
            acc + (person.id to Entry(person.mergedOver(acc[person.id]?.person), clock + rank + 1))
        }
        return KnownPeopleTable(next, clock + kept.size, capacity).evictedIfFull()
    }

    /** Les personnes lues sur le disque passent APRÈS celles déjà apprises : elles sont plus anciennes. */
    fun restoring(stored: List<KnownPerson>): KnownPeopleTable {
        val fresh = stored.withIndex().filter { (_, person) -> person.id.isNotEmpty() && person.id !in people }
        if (fresh.isEmpty()) return this
        val restored = fresh.associate { (rank, person) -> person.id to Entry(person, (rank - stored.size).toLong()) }
        return KnownPeopleTable(restored + people, clock, capacity).evictedIfFull()
    }

    /** Les identifiants à demander : inconnus, connus sans version, ou d'une autre version. Une fois chacun, dans l'ordre. */
    fun idsNeedingIdentity(refs: List<IdentityRef>): List<String> =
        refs.asSequence()
            .filter { it.id.isNotEmpty() && people[it.id]?.person?.identityVersion != it.identityVersion }
            .map { it.id }
            .distinct()
            .toList()

    private fun evictedIfFull(): KnownPeopleTable {
        if (people.size <= capacity) return this
        val keep = capacity - capacity / 10
        val survivors = people.entries.sortedByDescending { it.value.seen }.take(keep).associate { it.key to it.value }
        return KnownPeopleTable(survivors, clock, capacity)
    }

    companion object {
        const val DEFAULT_CAPACITY: Int = 4_000

        fun empty(capacity: Int = DEFAULT_CAPACITY): KnownPeopleTable = KnownPeopleTable(emptyMap(), 0, maxOf(1, capacity))
    }
}
