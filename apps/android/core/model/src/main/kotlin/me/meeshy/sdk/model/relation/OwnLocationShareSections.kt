package me.meeshy.sdk.model.relation

import java.text.Normalizer
import me.meeshy.sdk.model.rail.RailChoice
import me.meeshy.sdk.model.rail.RailSection
import me.meeshy.sdk.model.rail.SectionRail
import me.meeshy.sdk.model.rail.SectionRailState

public enum class OwnLocationShareSection {
    RECENTS,
    BLOOD,
    CLOSE,
    FRIENDS,
    ACQUAINTANCES,
    ;

    public companion object {
        public fun of(circle: RelationLevel?): OwnLocationShareSection? = when (circle) {
            RelationLevel.BLOOD -> BLOOD
            RelationLevel.CLOSE -> CLOSE
            RelationLevel.FRIEND -> FRIENDS
            RelationLevel.ACQUAINTANCE -> ACQUAINTANCES
            RelationLevel.COMMUNITY, RelationLevel.PUBLIC, null -> null
        }
    }
}

public data class OwnLocationShareBoard(
    val rail: SectionRailState<OwnLocationShareSection>,
    val rows: List<OwnLocationCandidate>,
    val isSearching: Boolean,
)

public object OwnLocationShareSections {
    private val diacritics = Regex("\\p{Mn}+")

    private val byCircleThenName: Comparator<OwnLocationCandidate> =
        compareByDescending<OwnLocationCandidate> { it.circle?.ordinal ?: -1 }
            .thenBy { fold(it.name) }
            .thenBy { it.userId }

    public fun board(
        candidates: List<OwnLocationCandidate>,
        recents: List<String>,
        selected: RailChoice<OwnLocationShareSection>,
        query: String,
    ): OwnLocationShareBoard {
        val everyone = candidates.distinctBy { it.userId }.sortedWith(byCircleThenName)
        val needle = fold(query.trim().removePrefix("@"))
        val isSearching = needle.isNotEmpty()
        val recent = recentOf(everyone, recents)
        val rail = SectionRail.resolve(sections(everyone, recent), selected, isSearching)
        val rows = if (isSearching) everyone.filter { matches(it, needle) } else shownUnder(rail.active, everyone, recent)
        return OwnLocationShareBoard(rail, rows, isSearching)
    }

    private fun shownUnder(
        active: RailChoice<OwnLocationShareSection>,
        everyone: List<OwnLocationCandidate>,
        recent: List<OwnLocationCandidate>,
    ): List<OwnLocationCandidate> = when (active) {
        RailChoice.All -> everyone
        is RailChoice.Section ->
            if (active.key == OwnLocationShareSection.RECENTS) recent else everyone.filter { OwnLocationShareSection.of(it.circle) == active.key }
    }

    private fun sections(
        everyone: List<OwnLocationCandidate>,
        recent: List<OwnLocationCandidate>,
    ): List<RailSection<OwnLocationShareSection>> {
        val byCircle = everyone.groupingBy { OwnLocationShareSection.of(it.circle) }.eachCount()
        return OwnLocationShareSection.entries.map { section ->
            val size = if (section == OwnLocationShareSection.RECENTS) recent.size else byCircle[section] ?: 0
            RailSection(key = section, size = size, counted = false)
        }
    }

    private fun recentOf(everyone: List<OwnLocationCandidate>, recents: List<String>): List<OwnLocationCandidate> {
        val known = everyone.associateBy { it.userId }
        return recents.distinct().mapNotNull { known[it] }
    }

    private fun matches(candidate: OwnLocationCandidate, needle: String): Boolean =
        fold(candidate.name).contains(needle) || candidate.username?.let { fold(it).contains(needle) } == true

    private fun fold(text: String): String =
        Normalizer.normalize(text, Normalizer.Form.NFD).replace(diacritics, "").lowercase()
}

public object OwnLocationShareRecents {
    public const val LIMIT: Int = 8
    private const val SEPARATOR = ","

    public fun recorded(previous: List<String>, shared: List<String>): List<String> =
        (shared + previous).filter { it.isNotBlank() }.distinct().take(LIMIT)

    public fun toStorage(ids: List<String>): String = recorded(ids, emptyList()).joinToString(SEPARATOR)

    public fun fromStorage(raw: String?): List<String> =
        recorded(raw.orEmpty().split(SEPARATOR).map { it.trim() }, emptyList())
}
