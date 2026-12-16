package me.meeshy.app.auth

internal enum class SignupLegalLink { Terms, Privacy }

internal data class SignupLegalSegment(val text: String, val link: SignupLegalLink?)

internal object SignupLegalNotice {

    private const val TERMS_SLOT = "%1\$s"
    private const val PRIVACY_SLOT = "%2\$s"

    private data class Slot(val start: Int, val length: Int, val segment: SignupLegalSegment)

    fun segments(format: String, terms: String, privacy: String): List<SignupLegalSegment> {
        val slots = listOf(
            TERMS_SLOT to SignupLegalSegment(terms, SignupLegalLink.Terms),
            PRIVACY_SLOT to SignupLegalSegment(privacy, SignupLegalLink.Privacy),
        )
            .mapNotNull { (marker, segment) ->
                format.indexOf(marker).takeIf { it >= 0 }?.let { Slot(start = it, length = marker.length, segment = segment) }
            }
            .sortedBy { it.start }
        val initial: Pair<Int, List<SignupLegalSegment>> = 0 to emptyList()
        val (cursor, built) = slots.fold(initial) { (from, done), slot ->
            (slot.start + slot.length) to (done + SignupLegalSegment(format.substring(from, slot.start), null) + slot.segment)
        }
        return (built + SignupLegalSegment(format.substring(cursor), null)).filter { it.text.isNotEmpty() }
    }
}
