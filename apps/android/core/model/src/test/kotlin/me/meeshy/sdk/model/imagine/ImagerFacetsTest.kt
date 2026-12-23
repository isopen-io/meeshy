package me.meeshy.sdk.model.imagine

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Ce que l'ancien plateau à onglets garantissait, tenu par la loi des sections et des facettes (#25967). */
class ImagerFacetsTest {

    private val plain = ImagerFacts(names = true)

    private fun facets(facts: ImagerFacts) = ImagerFacets.sections(facts).flatMap { it.facets }

    @Test
    fun `media and language settings need their content`() {
        assertThat(facets(plain.copy(visuals = 1, framable = 1, languages = 2)))
            .containsAtLeast(ImagerFacet.MEDIA_PLACE, ImagerFacet.FRAMING, ImagerFacet.LANGUAGE)
        assertThat(ImagerFacets.sections(plain).map { it.section }).doesNotContain(ImagerSection.MEDIA)
        assertThat(facets(plain)).doesNotContain(ImagerFacet.LANGUAGE)
    }

    @Test
    fun `touching a part opens the facet that sets it`() {
        val facts = plain.copy(quote = true, header = true, visuals = 1, framable = 1, audio = 1, link = true)
        assertThat(ImagerFacets.facetOf(ImagerTouch.HEADER, facts)).isEqualTo(ImagerFacet.HEADER)
        assertThat(ImagerFacets.facetOf(ImagerTouch.TRANSCRIPT, facts)).isEqualTo(ImagerFacet.SOUND)
        assertThat(ImagerFacets.facetOf(ImagerTouch.BACKGROUND, facts)).isEqualTo(ImagerFacet.PALETTE)
        assertThat(ImagerFacets.facetOf(ImagerTouch.REPLY, facts)).isEqualTo(ImagerFacet.TYPEFACE)
        assertThat(ImagerFacets.facetOf(ImagerTouch.CONNECTOR, facts)).isEqualTo(ImagerFacet.CONNECTOR)
        assertThat(ImagerFacets.facetOf(ImagerTouch.LINK, facts)).isEqualTo(ImagerFacet.LINK_FORM)
    }

    @Test
    fun `the header direction exists only with a header to orient`() {
        assertThat(facets(plain)).doesNotContain(ImagerFacet.HEADER)
        assertThat(facets(plain.copy(header = true))).contains(ImagerFacet.HEADER)
    }

    @Test
    fun `the signature exists only with a name line`() {
        assertThat(facets(plain.copy(names = false))).doesNotContain(ImagerFacet.SIGNATURE)
        assertThat(facets(plain)).contains(ImagerFacet.SIGNATURE)
    }

    @Test
    fun `arrangements exist from two visuals and never on a backdrop`() {
        assertThat(facets(plain.copy(visuals = 1, audio = 1))).doesNotContain(ImagerFacet.ARRANGEMENT)
        assertThat(facets(plain.copy(visuals = 2))).contains(ImagerFacet.ARRANGEMENT)
        assertThat(facets(plain.copy(visuals = 2, mediaPlace = CardMediaPlace.BACKDROP))).doesNotContain(ImagerFacet.ARRANGEMENT)
        assertThat(facets(plain.copy(audio = 1))).contains(ImagerFacet.MEDIA_PLACE)
        assertThat(facets(plain)).doesNotContain(ImagerFacet.MEDIA_PLACE)
    }

    @Test
    fun `a withdrawn visual can always be put back`() {
        val one = facets(plain.copy(visuals = 1, withdrawn = 1, framable = 1))
        assertThat(one).contains(ImagerFacet.PICK)
        assertThat(one).doesNotContain(ImagerFacet.ARRANGEMENT)
        assertThat(facets(plain.copy(visuals = 1, framable = 1))).doesNotContain(ImagerFacet.PICK)
    }

    @Test
    fun `the last element of the body is the one that cannot be hidden`() {
        val present = listOf(ImagerPart.QUOTE, ImagerPart.TEXT, ImagerPart.MEDIA)
        assertThat(ImagerParts.isLast(present, listOf(ImagerPart.TEXT), ImagerPart.MEDIA)).isTrue()
        assertThat(ImagerParts.isLast(present, emptyList(), ImagerPart.MEDIA)).isFalse()
        assertThat(ImagerParts.isLast(present, listOf(ImagerPart.TEXT), ImagerPart.QUOTE)).isFalse()
    }
}
