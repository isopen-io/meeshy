package me.meeshy.sdk.model.rail

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class SectionRailTest {

    private fun section(key: String, size: Int, counted: Boolean = true) = RailSection(key, size, counted)

    private val three = listOf(section("to-answer", 2), section("suggestions", 5, counted = false), section("pending", 1))

    @Test
    fun `three non empty sections pose the rail with every section in list order and All active`() {
        val state = SectionRail.resolve(three, RailChoice.All, isSearching = false)

        assertThat(state.showsRail).isTrue()
        assertThat(state.sections.map { it.key }).containsExactly("to-answer", "suggestions", "pending").inOrder()
        assertThat(state.active).isEqualTo(RailChoice.All)
        assertThat(state.showsHeadContent).isTrue()
    }

    @Test
    fun `a section without a count gives a chip without a count`() {
        val state = SectionRail.resolve(three, RailChoice.All, isSearching = false)

        assertThat(state.sections.map { it.count }).containsExactly(2, null, 1).inOrder()
    }

    @Test
    fun `an empty section has no chip`() {
        val sections = three + section("new", 0)

        val state = SectionRail.resolve(sections, RailChoice.All, isSearching = false)

        assertThat(state.sections.map { it.key }).doesNotContain("new")
    }

    @Test
    fun `fewer than three non empty sections pose no rail and show everything as under All`() {
        val sections = listOf(section("to-answer", 2), section("suggestions", 0), section("pending", 1))

        val state = SectionRail.resolve(sections, RailChoice.Section("pending"), isSearching = false)

        assertThat(state.showsRail).isFalse()
        assertThat(state.active).isEqualTo(RailChoice.All)
        assertThat(state.shows("to-answer")).isTrue()
        assertThat(state.shows("pending")).isTrue()
        assertThat(state.showsHeadContent).isTrue()
    }

    @Test
    fun `a chip shows only its section and hides what belongs to no section`() {
        val state = SectionRail.resolve(three, RailChoice.Section("suggestions"), isSearching = false)

        assertThat(state.active).isEqualTo(RailChoice.Section("suggestions"))
        assertThat(state.shows("suggestions")).isTrue()
        assertThat(state.shows("to-answer")).isFalse()
        assertThat(state.shows("pending")).isFalse()
        assertThat(state.showsHeadContent).isFalse()
    }

    @Test
    fun `the active chip whose section empties hands back to All`() {
        val emptied = listOf(section("to-answer", 0), section("suggestions", 5), section("pending", 1), section("new", 3))

        val state = SectionRail.resolve(emptied, RailChoice.Section("to-answer"), isSearching = false)

        assertThat(state.showsRail).isTrue()
        assertThat(state.active).isEqualTo(RailChoice.All)
        assertThat(SectionRail.settle(emptied, RailChoice.Section("to-answer"), isSearching = false)).isEqualTo(RailChoice.All)
    }

    @Test
    fun `a search hides the rail but keeps the selection for when it is cleared`() {
        val searching = SectionRail.resolve(three, RailChoice.Section("pending"), isSearching = true)

        assertThat(searching.showsRail).isFalse()
        assertThat(SectionRail.settle(three, RailChoice.Section("pending"), isSearching = true))
            .isEqualTo(RailChoice.Section("pending"))
        assertThat(SectionRail.resolve(three, RailChoice.Section("pending"), isSearching = false).active)
            .isEqualTo(RailChoice.Section("pending"))
    }

    @Test
    fun `a kept selection survives while its section stays filled`() {
        assertThat(SectionRail.settle(three, RailChoice.Section("pending"), isSearching = false))
            .isEqualTo(RailChoice.Section("pending"))
    }

    @Test
    fun `a selection naming a section the list does not have hands back to All`() {
        val state = SectionRail.resolve(three, RailChoice.Section("unknown"), isSearching = false)

        assertThat(state.active).isEqualTo(RailChoice.All)
    }

    @Test
    fun `a chip shows its tally when it differs from its rows`() {
        val friends = RailSection("friends", size = 5, tally = 3)

        assertThat(friends.count).isEqualTo(3)
        assertThat(friends.isEmpty).isFalse()
        assertThat(RailSection("friends", size = 2, counted = false, tally = 0).count).isNull()
    }

    @Test
    fun `the opening chip waits while its section is empty, then is posed once it has its chip`() {
        val loading = listOf(section("to-answer", 2), section("friends", 0), section("suggestions", 5, counted = false))
        val loaded = listOf(section("to-answer", 2), section("friends", 4), section("suggestions", 5, counted = false))

        assertThat(SectionRail.opening(loading, "friends", isSearching = false)).isNull()
        assertThat(SectionRail.opening(loaded, "friends", isSearching = false)).isEqualTo(RailChoice.Section("friends"))
    }

    @Test
    fun `the opening chip waits during a search and while the rail is not posed`() {
        val loaded = listOf(section("to-answer", 2), section("friends", 4), section("suggestions", 5, counted = false))
        val noRail = listOf(section("to-answer", 0), section("friends", 4), section("suggestions", 5, counted = false))

        assertThat(SectionRail.opening(loaded, "friends", isSearching = true)).isNull()
        assertThat(SectionRail.opening(noRail, "friends", isSearching = false)).isNull()
    }
}
