package me.meeshy.app.feed

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.lang.LanguageResolver
import me.meeshy.sdk.model.ApiAuthor
import me.meeshy.sdk.model.ApiMediaCaptionTranslationEntry
import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.ApiPostMedia
import me.meeshy.sdk.model.ApiPostTranslationEntry
import me.meeshy.sdk.model.ApiRepostOf
import me.meeshy.sdk.model.MosaicLayoutMode
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.StoryEffects
import me.meeshy.sdk.translation.AutomaticTranslationRule
import me.meeshy.ui.component.media.MosaicArrangement
import me.meeshy.ui.component.media.MosaicLayout
import org.junit.Rule
import org.junit.Test

class FeedPostBuilderTest {

    @get:Rule
    val automaticTranslation = AutomaticTranslationRule(java.util.Locale.JAPANESE)

    private data class Prefs(
        override val systemLanguage: String? = null,
        override val regionalLanguage: String? = null,
        override val customDestinationLanguage: String? = null,
    ) : LanguageResolver.ContentLanguagePreferences

    private fun post(
        content: String? = "Bonjour",
        author: ApiAuthor? = ApiAuthor(id = "u1", username = "alice", displayName = "Alice"),
        likeCount: Int? = 3,
        isLikedByMe: Boolean? = false,
        bookmarkCount: Int? = 4,
        isBookmarkedByMe: Boolean? = false,
        commentCount: Int? = 2,
        repostCount: Int? = 1,
        media: List<ApiPostMedia>? = null,
        translations: Map<String, ApiPostTranslationEntry>? = null,
        moodEmoji: String? = null,
        viewCount: Int? = null,
        impressionCount: Int? = null,
        location: SharedPlace? = null,
        distanceMeters: Double? = null,
    ) = ApiPost(
        id = "p1",
        content = content,
        author = author,
        likeCount = likeCount,
        isLikedByMe = isLikedByMe,
        bookmarkCount = bookmarkCount,
        isBookmarkedByMe = isBookmarkedByMe,
        commentCount = commentCount,
        repostCount = repostCount,
        media = media,
        translations = translations,
        moodEmoji = moodEmoji,
        originalLanguage = "fr",
        viewCount = viewCount,
        impressionCount = impressionCount,
        location = location,
        distanceMeters = distanceMeters,
    )

    @Test
    fun build_projectsPostLocationWithResolvedLabel() {
        val p = post(location = SharedPlace(latitude = 48.8584, longitude = 2.2945, name = "Tour Eiffel"))

        val result = FeedPostBuilder.build(p, Prefs(), mediaBaseUrl = null)

        assertThat(result.location).isNotNull()
        assertThat(result.location!!.label).isEqualTo("Tour Eiffel")
        assertThat(result.location!!.latitude).isEqualTo(48.8584)
        assertThat(result.location!!.longitude).isEqualTo(2.2945)
    }

    @Test
    fun build_absentLocationProjectsToNull() {
        val result = FeedPostBuilder.build(post(location = null), Prefs(), mediaBaseUrl = null)

        assertThat(result.location).isNull()
    }

    @Test
    fun build_carriesTheThumbHashThroughToTheProjectedImage() {
        val media = ApiPostMedia(
            id = "m1",
            fileUrl = "https://cdn.example/m1.jpg",
            mimeType = "image/jpeg",
            thumbHash = "1QcSHQRnh493V4dIh4eXd3h4kJUI",
        )
        val p = post(media = listOf(media))

        val result = FeedPostBuilder.build(p, Prefs(), mediaBaseUrl = null)

        assertThat(result.images.single().thumbHash).isEqualTo("1QcSHQRnh493V4dIh4eXd3h4kJUI")
    }

    @Test
    fun build_projectsTheMediaAltTextVerbatim() {
        // #6739 — unlike caption, alt carries no Prisme translation pipeline on
        // the wire: it is served as-is.
        val media = ApiPostMedia(
            id = "m1",
            fileUrl = "https://cdn.example/m1.jpg",
            mimeType = "image/jpeg",
            alt = "A red bicycle leaning on a brick wall",
        )
        val p = post(media = listOf(media))

        val result = FeedPostBuilder.build(p, Prefs(), mediaBaseUrl = null)

        assertThat(result.images.single().alt).isEqualTo("A red bicycle leaning on a brick wall")
    }

    @Test
    fun build_projectsNullAltWhenTheAuthorWroteNone() {
        val media = ApiPostMedia(id = "m1", fileUrl = "https://cdn.example/m1.jpg", mimeType = "image/jpeg")
        val p = post(media = listOf(media))

        val result = FeedPostBuilder.build(p, Prefs(), mediaBaseUrl = null)

        assertThat(result.images.single().alt).isNull()
    }

    @Test
    fun build_resolvesTheMediaCaptionThroughThePrisme() {
        // #6280 — DISTINCT of the post's own content: same-string test data is
        // deliberate, the two must never be confused (see /CLAUDE.md, media
        // caption translation lot).
        val media = ApiPostMedia(
            id = "m1",
            fileUrl = "https://cdn.example/m1.jpg",
            mimeType = "image/jpeg",
            caption = "Bonjour",
            captionLanguage = "fr",
            captionTranslations = mapOf(
                "en" to ApiMediaCaptionTranslationEntry(text = "Hello"),
            ),
        )
        val p = post(media = listOf(media))

        val result = FeedPostBuilder.build(p, Prefs(systemLanguage = "en"), mediaBaseUrl = null)

        assertThat(result.images.single().caption).isEqualTo("Hello")
    }

    @Test
    fun build_projectsTheRawCaptionWhenNoPreferredTranslationMatches() {
        val media = ApiPostMedia(
            id = "m1",
            fileUrl = "https://cdn.example/m1.jpg",
            mimeType = "image/jpeg",
            caption = "Bonjour",
            captionLanguage = "fr",
        )
        val p = post(media = listOf(media))

        val result = FeedPostBuilder.build(p, Prefs(systemLanguage = "en"), mediaBaseUrl = null)

        assertThat(result.images.single().caption).isEqualTo("Bonjour")
    }

    @Test
    fun build_projectsNullCaptionWhenTheMediaHasNone() {
        val media = ApiPostMedia(id = "m1", fileUrl = "https://cdn.example/m1.jpg", mimeType = "image/jpeg")
        val p = post(media = listOf(media))

        val result = FeedPostBuilder.build(p, Prefs(), mediaBaseUrl = null)

        assertThat(result.images.single().caption).isNull()
    }

    @Test
    fun build_resolvesPrismeContentAndTranslationFlag() {
        val p = post(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val result = FeedPostBuilder.build(p, Prefs(systemLanguage = "en"), mediaBaseUrl = null)
        assertThat(result.content).isEqualTo("Hello")
        assertThat(result.isTranslated).isTrue()
    }

    @Test
    fun build_keepsOriginalWhenNoPreferredTranslation() {
        val p = post(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val result = FeedPostBuilder.build(p, Prefs(systemLanguage = "de"), mediaBaseUrl = null)
        assertThat(result.content).isEqualTo("Bonjour")
        assertThat(result.isTranslated).isFalse()
    }

    @Test
    fun build_translatedPostCarriesLanguageStripAnchoringOriginalAndPreferred() {
        val p = post(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val result = FeedPostBuilder.build(p, Prefs(systemLanguage = "en"), mediaBaseUrl = null)
        assertThat(result.isTranslated).isTrue()
        assertThat(result.languageStrip.map { it.code }).containsExactly("fr", "en").inOrder()
        assertThat(result.languageStrip.first { it.code == "fr" }.isOriginal).isTrue()
        assertThat(result.languageStrip.first { it.code == "en" }.isActive).isTrue()
    }

    @Test
    fun build_untranslatedPostHasEmptyLanguageStrip() {
        // No preferred-language translation → Prisme shows the original → no strip to explore.
        val p = post(translations = mapOf("es" to ApiPostTranslationEntry(text = "Hola")))
        val result = FeedPostBuilder.build(p, Prefs(systemLanguage = "de"), mediaBaseUrl = null)
        assertThat(result.isTranslated).isFalse()
        assertThat(result.languageStrip).isEmpty()
    }

    @Test
    fun build_likeStateComesFromIsLikedByMeNotCount() {
        // A post liked by others (count 3) but not by me must NOT show as liked.
        val p = post(likeCount = 3, isLikedByMe = false)
        assertThat(FeedPostBuilder.build(p, Prefs(), null).isLiked).isFalse()
        assertThat(FeedPostBuilder.build(p, Prefs(), null).likeCount).isEqualTo(3)

        val mine = post(likeCount = 1, isLikedByMe = true)
        assertThat(FeedPostBuilder.build(mine, Prefs(), null).isLiked).isTrue()
    }

    @Test
    fun build_authorNamePrefersDisplayNameThenUsername() {
        assertThat(FeedPostBuilder.build(post(), Prefs(), null).authorName).isEqualTo("Alice")
        val noDisplay = post(author = ApiAuthor(id = "u1", username = "bob", displayName = null))
        assertThat(FeedPostBuilder.build(noDisplay, Prefs(), null).authorName).isEqualTo("bob")
        val anon = post(author = null)
        assertThat(FeedPostBuilder.build(anon, Prefs(), null).authorName).isNull()
    }

    @Test
    fun build_filtersToImageMediaAndResolvesRelativeUrls() {
        val media = listOf(
            ApiPostMedia(id = "m1", mimeType = "image/jpeg", fileUrl = "/uploads/a.jpg", order = 1),
            ApiPostMedia(id = "m2", mimeType = "video/mp4", fileUrl = "/uploads/b.mp4", order = 2),
            ApiPostMedia(id = "m3", mimeType = "image/png", fileUrl = "https://cdn/c.png", order = 0),
        )
        val result = FeedPostBuilder.build(post(media = media), Prefs(), mediaBaseUrl = "https://gate.meeshy.me/")
        // images only, ordered by `order`, relative resolved, absolute kept.
        assertThat(result.images.map { it.url }).containsExactly(
            "https://cdn/c.png",
            "https://gate.meeshy.me/uploads/a.jpg",
        ).inOrder()
    }

    @Test
    fun build_carriesCountsAndMood() {
        val result = FeedPostBuilder.build(post(moodEmoji = "🔥"), Prefs(), null)
        assertThat(result.commentCount).isEqualTo(2)
        assertThat(result.repostCount).isEqualTo(1)
        assertThat(result.moodEmoji).isEqualTo("🔥")
    }

    @Test
    fun build_nullCountsBecomeZero() {
        val p = post(likeCount = null, commentCount = null, repostCount = null, bookmarkCount = null)
        val result = FeedPostBuilder.build(p, Prefs(), null)
        assertThat(result.likeCount).isEqualTo(0)
        assertThat(result.commentCount).isEqualTo(0)
        assertThat(result.repostCount).isEqualTo(0)
        assertThat(result.bookmarkCount).isEqualTo(0)
    }

    @Test
    fun build_bookmarkStateComesFromIsBookmarkedByMe() {
        // A post bookmarked by others (count 4) but not by me must NOT show as bookmarked.
        val notMine = post(bookmarkCount = 4, isBookmarkedByMe = false)
        assertThat(FeedPostBuilder.build(notMine, Prefs(), null).isBookmarked).isFalse()
        assertThat(FeedPostBuilder.build(notMine, Prefs(), null).bookmarkCount).isEqualTo(4)

        val mine = post(bookmarkCount = 1, isBookmarkedByMe = true)
        assertThat(FeedPostBuilder.build(mine, Prefs(), null).isBookmarked).isTrue()
    }

    // --- Prisme language switch (per-post active-language override) ---

    private fun bilingualPost() = post(
        translations = mapOf(
            "en" to ApiPostTranslationEntry(text = "Hello"),
            "es" to ApiPostTranslationEntry(text = "Hola"),
        ),
    )

    // System=en, regional=es → default resolution picks en (first configured with
    // content); both en and es are configured content languages carried by the post.
    private val bilingualPrefs = Prefs(systemLanguage = "en", regionalLanguage = "es")

    @Test
    fun build_nullOverrideUsesDefaultPrismeResolution() {
        val result = FeedPostBuilder.build(bilingualPost(), bilingualPrefs, null, activeLanguageCode = null)
        assertThat(result.content).isEqualTo("Hello")
        assertThat(result.languageStrip.first { it.code == "en" }.isActive).isTrue()
        assertThat(result.languageStrip.first { it.code == "es" }.isActive).isFalse()
    }

    @Test
    fun build_overrideSwitchesContentAndStripToAnotherConfiguredLanguage() {
        val result = FeedPostBuilder.build(bilingualPost(), bilingualPrefs, null, activeLanguageCode = "es")
        assertThat(result.content).isEqualTo("Hola")
        assertThat(result.languageStrip.first { it.code == "es" }.isActive).isTrue()
        assertThat(result.languageStrip.first { it.code == "en" }.isActive).isFalse()
    }

    @Test
    fun build_overrideToOriginalShowsOriginalAndHighlightsOriginalChip() {
        val result = FeedPostBuilder.build(bilingualPost(), bilingualPrefs, null, activeLanguageCode = "fr")
        assertThat(result.content).isEqualTo("Bonjour")
        val original = result.languageStrip.first { it.code == "fr" }
        assertThat(original.isOriginal).isTrue()
        assertThat(original.isActive).isTrue()
        assertThat(result.languageStrip.first { it.code == "en" }.isActive).isFalse()
    }

    @Test
    fun build_overrideToLanguageWithoutContentFallsBackToDefault() {
        // "de" has no translation and is not configured → override ignored, default stands.
        val result = FeedPostBuilder.build(bilingualPost(), bilingualPrefs, null, activeLanguageCode = "de")
        assertThat(result.content).isEqualTo("Hello")
        assertThat(result.languageStrip.first { it.code == "en" }.isActive).isTrue()
    }

    @Test
    fun build_overrideMatchesCaseInsensitivelyAndTrims() {
        val result = FeedPostBuilder.build(bilingualPost(), bilingualPrefs, null, activeLanguageCode = "  ES ")
        assertThat(result.content).isEqualTo("Hola")
        assertThat(result.languageStrip.first { it.code == "es" }.isActive).isTrue()
    }

    @Test
    fun build_configuredLanguageWithoutContentSurfacesAsATranslatableChip() {
        // Translated to en only; a bilingual (en/es) viewer sees es as a request-on-demand chip.
        val enOnly = post(translations = mapOf("en" to ApiPostTranslationEntry(text = "Hello")))
        val result = FeedPostBuilder.build(enOnly, bilingualPrefs, null, activeLanguageCode = null)

        assertThat(result.languageStrip.map { it.code }).containsExactly("fr", "en", "es").inOrder()
        val es = result.languageStrip.first { it.code == "es" }
        assertThat(es.isTranslatable).isTrue()
        assertThat(es.isActive).isFalse()
        assertThat(es.isOriginal).isFalse()
        assertThat(result.languageStrip.first { it.code == "en" }.isActive).isTrue()
    }

    @Test
    fun resolveActiveCode_overrideWithContentWins() {
        val code = FeedPostBuilder.resolveActiveCode(bilingualPost(), bilingualPrefs, override = "es")
        assertThat(code).isEqualTo("es")
    }

    @Test
    fun resolveActiveCode_overrideWithoutContentFallsBackToPreferred() {
        val code = FeedPostBuilder.resolveActiveCode(bilingualPost(), bilingualPrefs, override = "de")
        assertThat(code).isEqualTo("en")
    }

    @Test
    fun resolveActiveCode_nullOverrideFallsBackToPreferred() {
        val code = FeedPostBuilder.resolveActiveCode(bilingualPost(), bilingualPrefs, override = null)
        assertThat(code).isEqualTo("en")
    }

    @Test
    fun resolveActiveCode_nullOverrideWithNoPreferredTranslationFallsBackToOriginal() {
        // Prefs target a language the post does not carry → no preferred translation.
        val code = FeedPostBuilder.resolveActiveCode(bilingualPost(), Prefs(systemLanguage = "de"), override = null)
        assertThat(code).isEqualTo("fr")
    }

    // --- Repost embed wiring (a reposted/quoted post rendered inside the card) ---

    @Test
    fun build_plainPostHasNoRepostEmbed() {
        assertThat(FeedPostBuilder.build(post(), Prefs(), null).repostEmbed).isNull()
    }

    @Test
    fun build_repostPostCarriesEmbedProjectedFromRepostOf() {
        val p = post().copy(
            repostOf = ApiRepostOf(
                id = "orig-1",
                type = "POST",
                content = "Hola",
                author = ApiAuthor(id = "u9", username = "orig", displayName = "Origen"),
            ),
        )
        val embed = FeedPostBuilder.build(p, Prefs(), null).repostEmbed
        assertThat(embed).isNotNull()
        assertThat(embed?.id).isEqualTo("orig-1")
        assertThat(embed?.authorName).isEqualTo("Origen")
        assertThat(embed?.content).isEqualTo("Hola")
    }

    // --- Author-only reach stats (view count / impression count / isAuthor / username) ---

    @Test
    fun build_coercesNullViewAndImpressionCountsToZero() {
        val result = FeedPostBuilder.build(post(viewCount = null, impressionCount = null), Prefs(), null)
        assertThat(result.viewCount).isEqualTo(0)
        assertThat(result.impressionCount).isEqualTo(0)
    }

    @Test
    fun build_carriesViewAndImpressionCountsThrough() {
        val result = FeedPostBuilder.build(post(viewCount = 1_200, impressionCount = 3_400), Prefs(), null)
        assertThat(result.viewCount).isEqualTo(1_200)
        assertThat(result.impressionCount).isEqualTo(3_400)
    }

    @Test
    fun build_exposesTheRawAuthorUsername() {
        val result = FeedPostBuilder.build(post(), Prefs(), null)
        assertThat(result.authorUsername).isEqualTo("alice")
    }

    @Test
    fun build_isAuthorWhenAuthorIdMatchesCurrentUser() {
        val result = FeedPostBuilder.build(post(), Prefs(), null, currentUserId = "u1")
        assertThat(result.isAuthor).isTrue()
    }

    @Test
    fun build_isNotAuthorWhenAuthorIdDiffersOrCurrentUserIsUnknown() {
        assertThat(FeedPostBuilder.build(post(), Prefs(), null, currentUserId = "someone-else").isAuthor).isFalse()
        assertThat(FeedPostBuilder.build(post(), Prefs(), null, currentUserId = null).isAuthor).isFalse()
        val noAuthor = post(author = null)
        assertThat(FeedPostBuilder.build(noAuthor, Prefs(), null, currentUserId = "u1").isAuthor).isFalse()
    }

    // --- Nearby distance (only carried by GET /social/posts?scope=nearby) ---

    @Test
    fun build_distanceMetersPassesThroughUnchangedWhenThePostCarriesOne() {
        val result = FeedPostBuilder.build(post(distanceMeters = 250.0), Prefs(), null)
        assertThat(result.distanceMeters).isEqualTo(250.0)
    }

    @Test
    fun build_distanceMetersDefaultsToNullWhenThePostCarriesNone() {
        val result = FeedPostBuilder.build(post(), Prefs(), null)
        assertThat(result.distanceMeters).isNull()
    }

    // --- The author's layout (#6514) ---

    private fun photos(count: Int): List<ApiPostMedia> = (1..count).map { n ->
        ApiPostMedia(id = "m$n", fileUrl = "https://cdn.example/m$n.jpg", mimeType = "image/jpeg", order = n)
    }

    private fun round3(value: Float): Float = Math.round(value * 1000f) / 1000f

    @Test
    fun build_aThreePhotoPostInHeroIsLaidOutAsHeroWithTheSwiftDimensions() {
        val p = post(media = photos(3)).copy(storyEffects = StoryEffects(layout = MosaicLayoutMode.HERO))

        val result = FeedPostBuilder.build(p, Prefs(), mediaBaseUrl = null)
        val arrangement = MosaicLayout.arrange(result.images.size, result.layout)

        assertThat(result.layout).isEqualTo(MosaicLayoutMode.HERO)
        assertThat(arrangement).isInstanceOf(MosaicArrangement.Tiled::class.java)
        val tiled = arrangement as MosaicArrangement.Tiled
        assertThat(tiled.aspectRatio).isEqualTo(0.82f)
        assertThat(tiled.tiles.map { listOf(it.index.toFloat(), round3(it.x), round3(it.y), round3(it.width), round3(it.height)) })
            .containsExactly(
                listOf(0f, 0f, 0f, 0.62f, 1f),
                listOf(1f, 0.634f, 0f, 0.366f, 0.493f),
                listOf(2f, 0.634f, 0.507f, 0.366f, 0.493f),
            ).inOrder()
    }

    @Test
    fun build_theLayoutTravelsFromTheServedCanvasDocument() {
        val served = kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString(
            ApiPost.serializer(),
            """{ "id": "p1", "storyEffects": { "v": 3, "layout": "sine", "scenes": [] } }""",
        )

        assertThat(FeedPostBuilder.build(served, Prefs(), mediaBaseUrl = null).layout)
            .isEqualTo(MosaicLayoutMode.SINE)
    }

    @Test
    fun build_aPostWithoutAnAuthorLayoutFallsBackToTheCarousel() {
        val result = FeedPostBuilder.build(post(media = photos(3)), Prefs(), mediaBaseUrl = null)

        assertThat(result.layout).isEqualTo(MosaicLayoutMode.CAROUSEL)
        assertThat(MosaicLayout.arrange(result.images.size, result.layout))
            .isEqualTo(MosaicArrangement.Paged(pageCount = 3))
    }
}
