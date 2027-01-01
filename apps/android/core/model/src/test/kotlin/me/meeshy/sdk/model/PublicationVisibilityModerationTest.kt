package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PublicationVisibilityModeration.Reason
import me.meeshy.sdk.model.StoryVisibility.ACQUAINTANCES
import me.meeshy.sdk.model.StoryVisibility.BLOOD
import me.meeshy.sdk.model.StoryVisibility.CLOSE
import me.meeshy.sdk.model.StoryVisibility.COMMUNITY
import me.meeshy.sdk.model.StoryVisibility.FRIENDS
import me.meeshy.sdk.model.StoryVisibility.PRIVATE
import me.meeshy.sdk.model.StoryVisibility.PUBLIC
import org.junit.Test

class PublicationVisibilityModerationTest {

    private val law = PublicationVisibilityModeration

    @Test
    fun `only the levels the server accepts from the served visibility are offered, never the current one`() {
        val narrowed = listOf(CLOSE, BLOOD, PRIVATE)
        val expected = mapOf(
            "PUBLIC" to listOf(ACQUAINTANCES, FRIENDS, CLOSE, BLOOD, COMMUNITY, PRIVATE),
            "ACQUAINTANCES" to narrowed,
            "FRIENDS" to narrowed,
            "CLOSE" to listOf(BLOOD, PRIVATE),
            "BLOOD" to listOf(PRIVATE),
            "COMMUNITY" to listOf(PRIVATE),
            "EXCEPT" to listOf(PRIVATE),
            "ONLY" to listOf(PRIVATE),
            "PRIVATE" to emptyList(),
        )
        expected.forEach { (served, levels) -> assertThat(law.offered(served)).containsExactlyElementsIn(levels).inOrder() }
        assertThat(law.offered("public")).contains(PRIVATE)
        assertThat(law.offered("PUBLIC")).doesNotContain(PUBLIC)
    }

    @Test
    fun `an unknown or absent visibility offers nothing`() {
        listOf(null, "", "GALAXY").forEach { assertThat(law.offered(it)).isEmpty() }
    }

    @Test
    fun `the change is offered to the moderation alone, never on its own publication`() {
        listOf("MODERATOR", "admin", "BIGBOSS").forEach { role ->
            assertThat(law.mayChange(isAuthor = false, viewerRole = role, served = "PUBLIC")).isTrue()
            assertThat(law.mayChange(isAuthor = true, viewerRole = role, served = "PUBLIC")).isFalse()
            assertThat(law.mayChange(isAuthor = false, viewerRole = role, served = "PRIVATE")).isFalse()
        }
        listOf("USER", "ANALYST", "AUDIT", null).forEach {
            assertThat(law.mayChange(isAuthor = false, viewerRole = it, served = "PUBLIC")).isFalse()
        }
    }

    private val tooShort = listOf(" ab ", "x".repeat(501))

    @Test
    fun `a moderator must give a reason, and the author is always told`() {
        (tooShort + listOf("", "   ")).forEach { assertThat(law.reason(it, "MODERATOR")).isEqualTo(Reason.Refused) }
        assertThat(law.reasonIsOptional("MODERATOR")).isFalse()
        assertThat(law.reason("  spam ", "MODERATOR")).isEqualTo(Reason.Accepted("spam", notifiesAuthor = true))
    }

    @Test
    fun `an admin may leave the reason empty, and the author is told either way`() {
        tooShort.forEach { assertThat(law.reason(it, "admin")).isEqualTo(Reason.Refused) }
        assertThat(law.reason("   ", "ADMIN")).isEqualTo(Reason.Accepted(null, notifiesAuthor = true))
        assertThat(law.reason(" spam ", "ADMIN")).isEqualTo(Reason.Accepted("spam", notifiesAuthor = true))
    }

    @Test
    fun `a bigboss may leave the reason empty, and only a reason tells the author`() {
        tooShort.forEach { assertThat(law.reason(it, "bigboss")).isEqualTo(Reason.Refused) }
        assertThat(law.reason("   ", "BIGBOSS")).isEqualTo(Reason.Accepted(null, notifiesAuthor = false))
        assertThat(law.reason(" spam ", "BIGBOSS")).isEqualTo(Reason.Accepted("spam", notifiesAuthor = true))
    }
}
