package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.MeeshyImageVariant
import me.meeshy.ui.component.bubble.BubbleBlurRevealSpec
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleImage
import me.meeshy.ui.component.viewer.ImageViewerAuthor
import org.junit.Test

class ConversationMediaGalleryTest {

    private fun img(id: String, url: String, thumbnailUrl: String? = null, alt: String? = null) =
        BubbleImage(attachmentId = id, url = url, thumbnailUrl = thumbnailUrl, alt = alt)

    private fun bubble(
        id: String,
        images: List<BubbleImage> = emptyList(),
        isDeleted: Boolean = false,
        text: String = "",
        senderName: String? = null,
        createdAtIso: String? = null,
        isOutgoing: Boolean = false,
        authorId: String? = null,
        avatarUrl: String? = null,
        isViewOnce: Boolean = false,
        isViewOnceOpenedByMe: Boolean = false,
        isBlurred: Boolean = false,
        exitOffer: me.meeshy.sdk.model.MessageExitOffer = me.meeshy.sdk.model.MessageExitOffer.Unrestricted,
    ) = BubbleContent(
        messageId = id,
        text = text,
        isOutgoing = isOutgoing,
        isTranslated = false,
        originalText = null,
        senderName = senderName,
        senderAvatarUrl = avatarUrl,
        senderProfile = authorId?.let { me.meeshy.sdk.model.profile.ProfileSheetUser(userId = it, username = "u") },
        showSenderName = false,
        isEdited = false,
        isDeleted = isDeleted,
        createdAtIso = createdAtIso,
        images = images,
        isViewOnce = isViewOnce,
        isViewOnceOpenedByMe = isViewOnceOpenedByMe,
        isBlurred = isBlurred,
        exitOffer = exitOffer,
        blurReveal = if (isViewOnce || isBlurred) BubbleBlurRevealSpec(isViewOnce = isViewOnce) else null,
    )

    @Test
    fun no_messages_produce_an_empty_gallery() {
        val gallery = ConversationMediaGallery.of(emptyList(), messageId = "m1", imageIndex = 0)

        assertThat(gallery.isEmpty).isTrue()
        assertThat(gallery.imageUrls).isEmpty()
        assertThat(gallery.startIndex).isEqualTo(0)
    }

    @Test
    fun messages_with_no_images_produce_an_empty_gallery() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1"), bubble("m2")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.isEmpty).isTrue()
    }

    @Test
    fun a_page_opens_the_original_and_lists_the_forms_that_cover_the_wait_sharpest_first() {
        val variants = listOf(640, 1920, 1080).map { MeeshyImageVariant(width = it, height = it, url = "v/$it.webp", size = it) }
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1", thumbnailUrl = "t1").copy(variants = variants), img("a2", "u2", thumbnailUrl = "t2")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2").inOrder()
        assertThat(gallery.previewUrls)
            .containsExactly(listOf("v/1920.webp", "v/1080.webp", "v/640.webp"), emptyList<String>()).inOrder()
    }

    @Test
    fun a_single_image_opens_at_index_zero() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1")
        assertThat(gallery.startIndex).isEqualTo(0)
    }

    @Test
    fun tapping_a_later_image_within_one_message_starts_there() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1"), img("a2", "u2"), img("a3", "u3")))),
            messageId = "m1",
            imageIndex = 1,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2", "u3").inOrder()
        assertThat(gallery.startIndex).isEqualTo(1)
    }

    @Test
    fun the_gallery_spans_every_message_in_conversation_order() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"), img("a2", "u2"))),
                bubble("m2", listOf(img("a3", "u3"))),
                bubble("m3", listOf(img("a4", "u4"), img("a5", "u5"))),
            ),
            messageId = "m3",
            imageIndex = 1,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2", "u3", "u4", "u5").inOrder()
        // 2 (m1) + 1 (m2) + 1 (index within m3) = 4
        assertThat(gallery.startIndex).isEqualTo(4)
    }

    @Test
    fun messages_without_images_are_skipped_without_shifting_the_start() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2"),
                bubble("m3", listOf(img("a2", "u2"))),
            ),
            messageId = "m3",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2").inOrder()
        assertThat(gallery.startIndex).isEqualTo(1)
    }

    @Test
    fun an_out_of_range_image_index_clamps_to_the_last_image_of_the_message() {
        // A trailing message adds images AFTER m1, so a naive `size + imageIndex`
        // would overshoot into m2's range instead of staying inside m1.
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"), img("a2", "u2"))),
                bubble("m2", listOf(img("a3", "u3"), img("a4", "u4"))),
            ),
            messageId = "m1",
            imageIndex = 9,
        )

        assertThat(gallery.startIndex).isEqualTo(1)
    }

    @Test
    fun a_negative_image_index_clamps_to_the_first_image_of_the_message() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "u2"), img("a3", "u3"))),
            ),
            messageId = "m2",
            imageIndex = -3,
        )

        // m2's first image is flat index 1
        assertThat(gallery.startIndex).isEqualTo(1)
    }

    @Test
    fun an_unknown_message_id_still_shows_the_whole_conversation_from_the_start() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "u2"))),
            ),
            messageId = "does-not-exist",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2").inOrder()
        assertThat(gallery.startIndex).isEqualTo(0)
    }

    @Test
    fun a_deleted_message_contributes_no_images_to_the_gallery() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "u2")), isDeleted = true),
                bubble("m3", listOf(img("a3", "u3"))),
            ),
            messageId = "m3",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u3").inOrder()
        assertThat(gallery.startIndex).isEqualTo(1)
    }

    @Test
    fun tapping_a_deleted_message_falls_back_to_the_start() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "u2")), isDeleted = true),
            ),
            messageId = "m2",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1")
        assertThat(gallery.startIndex).isEqualTo(0)
    }

    @Test
    fun a_matched_message_with_no_images_falls_back_to_the_start() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2"),
                bubble("m3", listOf(img("a2", "u2"))),
            ),
            messageId = "m2",
            imageIndex = 0,
        )

        assertThat(gallery.startIndex).isEqualTo(0)
        assertThat(gallery.imageUrls).containsExactly("u1", "u2").inOrder()
    }

    @Test
    fun a_messages_text_becomes_its_images_page_caption() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), text = "Sunset over the bay")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.captions).containsExactly("Sunset over the bay")
    }

    @Test
    fun a_blank_message_text_produces_no_caption() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), text = "")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.captions).containsExactly(null as String?)
    }

    @Test
    fun a_whitespace_only_message_text_produces_no_caption() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), text = "   \n\t ")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.captions).containsExactly(null as String?)
    }

    @Test
    fun a_caption_is_trimmed_of_surrounding_whitespace() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), text = "  hello  ")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.captions).containsExactly("hello")
    }

    @Test
    fun every_image_of_a_multi_image_message_shares_that_messages_caption() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1"), img("a2", "u2"), img("a3", "u3")), text = "Trip")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.captions).containsExactly("Trip", "Trip", "Trip").inOrder()
    }

    @Test
    fun captions_align_positionally_with_image_urls_across_messages() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"), img("a2", "u2")), text = "first"),
                bubble("m2", listOf(img("a3", "u3")), text = ""),
                bubble("m3", listOf(img("a4", "u4")), text = "third"),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2", "u3", "u4").inOrder()
        assertThat(gallery.captions).containsExactly("first", "first", null, "third").inOrder()
    }

    @Test
    fun a_deleted_message_contributes_no_caption() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1")), text = "kept"),
                bubble("m2", listOf(img("a2", "u2")), isDeleted = true, text = "gone"),
                bubble("m3", listOf(img("a3", "u3")), text = "also kept"),
            ),
            messageId = "m3",
            imageIndex = 0,
        )

        assertThat(gallery.captions).containsExactly("kept", "also kept").inOrder()
    }

    @Test
    fun the_captions_list_is_always_the_same_length_as_the_image_urls() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"), img("a2", "u2")), text = "a"),
                bubble("m2", listOf(img("a3", "u3"))),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.captions).hasSize(gallery.imageUrls.size)
    }

    @Test
    fun an_empty_gallery_has_no_captions() {
        val gallery = ConversationMediaGallery.of(emptyList(), messageId = "m1", imageIndex = 0)

        assertThat(gallery.captions).isEmpty()
    }

    @Test
    fun a_messages_sender_becomes_its_images_page_author() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), senderName = "Alice")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).containsExactly("Alice")
    }

    @Test
    fun a_blank_sender_name_produces_no_author() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), senderName = "")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).containsExactly(null as String?)
    }

    @Test
    fun a_whitespace_only_sender_name_produces_no_author() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), senderName = "  \t ")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).containsExactly(null as String?)
    }

    @Test
    fun an_author_name_is_trimmed_of_surrounding_whitespace() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), senderName = "  Bob  ")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).containsExactly("Bob")
    }

    @Test
    fun every_image_of_a_multi_image_message_shares_that_messages_author() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble(
                    "m1",
                    listOf(img("a1", "u1"), img("a2", "u2"), img("a3", "u3")),
                    senderName = "Carol",
                ),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).containsExactly("Carol", "Carol", "Carol").inOrder()
    }

    @Test
    fun a_messages_created_at_becomes_its_images_page_timestamp() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1")), createdAtIso = "2026-07-14T10:00:00Z"),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.createdAtIsos).containsExactly("2026-07-14T10:00:00Z")
    }

    @Test
    fun a_blank_created_at_produces_no_timestamp() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), createdAtIso = "")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.createdAtIsos).containsExactly(null as String?)
    }

    @Test
    fun a_created_at_is_trimmed_of_surrounding_whitespace() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1")), createdAtIso = "  2026-07-14T10:00:00Z  "),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.createdAtIsos).containsExactly("2026-07-14T10:00:00Z")
    }

    @Test
    fun author_and_timestamp_align_positionally_with_image_urls_across_messages() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble(
                    "m1",
                    listOf(img("a1", "u1"), img("a2", "u2")),
                    senderName = "Alice",
                    createdAtIso = "2026-07-14T09:00:00Z",
                ),
                bubble("m2", listOf(img("a3", "u3"))),
                bubble(
                    "m3",
                    listOf(img("a4", "u4")),
                    senderName = "Bob",
                    createdAtIso = "2026-07-14T11:00:00Z",
                ),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2", "u3", "u4").inOrder()
        assertThat(gallery.senderNames).containsExactly("Alice", "Alice", null, "Bob").inOrder()
        assertThat(gallery.createdAtIsos)
            .containsExactly(
                "2026-07-14T09:00:00Z",
                "2026-07-14T09:00:00Z",
                null,
                "2026-07-14T11:00:00Z",
            )
            .inOrder()
    }

    @Test
    fun a_deleted_message_contributes_no_author_or_timestamp() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble(
                    "m1",
                    listOf(img("a1", "u1")),
                    senderName = "Alice",
                    createdAtIso = "2026-07-14T09:00:00Z",
                ),
                bubble(
                    "m2",
                    listOf(img("a2", "u2")),
                    isDeleted = true,
                    senderName = "Ghost",
                    createdAtIso = "2026-07-14T10:00:00Z",
                ),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).containsExactly("Alice")
        assertThat(gallery.createdAtIsos).containsExactly("2026-07-14T09:00:00Z")
    }

    @Test
    fun the_author_and_timestamp_lists_are_always_as_long_as_the_image_urls() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble(
                    "m1",
                    listOf(img("a1", "u1"), img("a2", "u2")),
                    senderName = "Alice",
                    createdAtIso = "2026-07-14T09:00:00Z",
                ),
                bubble("m2", listOf(img("a3", "u3"))),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.senderNames).hasSize(gallery.imageUrls.size)
        assertThat(gallery.createdAtIsos).hasSize(gallery.imageUrls.size)
    }

    @Test
    fun an_empty_gallery_has_no_author_or_timestamp() {
        val gallery = ConversationMediaGallery.of(emptyList(), messageId = "m1", imageIndex = 0)

        assertThat(gallery.senderNames).isEmpty()
        assertThat(gallery.createdAtIsos).isEmpty()
    }

    // #3878 — the thumbnail travels alongside the full-resolution URL, never
    // replacing it: the viewer uses it only as a blurred backdrop while the
    // sharp image loads.

    @Test
    fun an_images_thumbnail_travels_alongside_its_full_resolution_url() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1", thumbnailUrl = "t1")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1")
        assertThat(gallery.thumbnailUrls).containsExactly("t1")
    }

    @Test
    fun an_image_without_a_thumbnail_yields_null_never_a_fabricated_fallback() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.thumbnailUrls).containsExactly(null as String?)
    }

    @Test
    fun thumbnail_urls_align_positionally_with_image_urls_across_messages() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1", thumbnailUrl = "t1"), img("a2", "u2"))),
                bubble("m2", listOf(img("a3", "u3", thumbnailUrl = "t3"))),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2", "u3").inOrder()
        assertThat(gallery.thumbnailUrls).containsExactly("t1", null, "t3").inOrder()
    }

    @Test
    fun the_thumbnail_urls_list_is_always_the_same_length_as_the_image_urls() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1", thumbnailUrl = "t1"), img("a2", "u2")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.thumbnailUrls).hasSize(gallery.imageUrls.size)
    }

    @Test
    fun an_empty_gallery_has_no_thumbnail_urls() {
        val gallery = ConversationMediaGallery.of(emptyList(), messageId = "m1", imageIndex = 0)

        assertThat(gallery.thumbnailUrls).isEmpty()
    }

    // #6813 — an attachment's own `alt` (author-authored accessibility
    // description) travels alongside its URL, positionally aligned, distinct
    // from the message's `caption` (its text body).

    @Test
    fun an_images_alt_text_travels_alongside_its_url() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1", alt = "A sunset over the bay")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1")
        assertThat(gallery.altTexts).containsExactly("A sunset over the bay")
    }

    @Test
    fun an_image_without_alt_text_yields_null_never_a_fabricated_fallback() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.altTexts).containsExactly(null as String?)
    }

    @Test
    fun alt_texts_align_positionally_with_image_urls_across_messages() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1", alt = "first"), img("a2", "u2"))),
                bubble("m2", listOf(img("a3", "u3", alt = "third"))),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u2", "u3").inOrder()
        assertThat(gallery.altTexts).containsExactly("first", null, "third").inOrder()
    }

    @Test
    fun the_alt_texts_list_is_always_the_same_length_as_the_image_urls() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1", alt = "first"), img("a2", "u2")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.altTexts).hasSize(gallery.imageUrls.size)
    }

    @Test
    fun an_empty_gallery_has_no_alt_texts() {
        val gallery = ConversationMediaGallery.of(emptyList(), messageId = "m1", imageIndex = 0)

        assertThat(gallery.altTexts).isEmpty()
    }

    @Test
    fun a_view_once_neighbour_never_joins_the_series_opened_from_another_photo() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "secret")), isViewOnce = true),
                bubble("m3", listOf(img("a3", "u3"))),
            ),
            messageId = "m3",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "u3").inOrder()
        assertThat(gallery.startIndex).isEqualTo(1)
    }

    @Test
    fun a_blurred_neighbour_never_joins_the_series_opened_from_another_photo() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "blurred")), isBlurred = true),
                bubble("m2", listOf(img("a2", "u2"))),
            ),
            messageId = "m2",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u2")
        assertThat(gallery.startIndex).isEqualTo(0)
    }

    @Test
    fun the_protected_photo_opened_from_its_own_bubble_is_in_the_series_and_not_exportable() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "secret")), isViewOnce = true),
            ),
            messageId = "m2",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1", "secret").inOrder()
        assertThat(gallery.startIndex).isEqualTo(1)
        assertThat(gallery.exportable).containsExactly(true, false).inOrder()
        assertThat(gallery.shieldsCapture).isTrue()
    }

    @Test
    fun a_view_once_already_opened_by_me_never_opens_again() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", listOf(img("a1", "u1"))),
                bubble("m2", listOf(img("a2", "burnt")), isViewOnce = true, isViewOnceOpenedByMe = true),
            ),
            messageId = "m2",
            imageIndex = 0,
        )

        assertThat(gallery.imageUrls).containsExactly("u1")
    }

    @Test
    fun a_flame_photo_is_in_the_series_but_the_exit_offer_makes_it_not_exportable() {
        val flame = me.meeshy.sdk.model.MessageExitOffer(
            me.meeshy.sdk.model.ContentExitLaw.timedFlame(60), holdsBlur = false, isEncrypted = false,
        )
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", images = listOf(img("a1", "https://x/1.jpg"))),
                bubble("m2", images = listOf(img("a2", "https://x/2.jpg")), exitOffer = flame),
            ),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.exportable).containsExactly(true, false).inOrder()
        assertThat(gallery.keepable).containsExactly(true, false).inOrder()
        assertThat(gallery.shieldsCapture).isTrue()
    }

    @Test
    fun the_photos_of_a_ciphered_message_opened_here_may_be_kept_but_never_leave() {
        val opened = me.meeshy.sdk.model.MessageExitOffer.Unrestricted.copy(isEncrypted = true, holdsOpenedPiece = true)
        val photos = listOf(img("a1", "content://me.meeshy.app.e2ee-pieces/1"), img("a2", "content://me.meeshy.app.e2ee-pieces/2"))
        fun galleryOf(offer: me.meeshy.sdk.model.MessageExitOffer, isViewOnce: Boolean = false) =
            ConversationMediaGallery.of(listOf(bubble("m1", photos, exitOffer = offer, isViewOnce = isViewOnce)), messageId = "m1", imageIndex = 0)

        assertThat(galleryOf(opened).exportable).containsExactly(false, false)
        assertThat(galleryOf(opened).keepable).containsExactly(true, true)
        listOf(
            galleryOf(opened, isViewOnce = true),
            galleryOf(opened.copy(holdsBlur = true)),
            galleryOf(opened.copy(holdsUnknownProtection = true)),
        ).forEach { assertThat(it.keepable).containsExactly(false, false) }
    }

    @Test
    fun ordinary_photos_are_all_exportable() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1"), img("a2", "u2")))),
            messageId = "m1",
            imageIndex = 1,
        )

        assertThat(gallery.exportable).containsExactly(true, true)
        assertThat(gallery.keepable).containsExactly(true, true)
        assertThat(gallery.shieldsCapture).isFalse()
    }

    @Test
    fun each_page_carries_the_account_and_photo_of_its_author_for_the_presence_dot() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), senderName = "Ana", authorId = "u1", avatarUrl = "https://f/a.png")),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.authorIdentities).containsExactly(ImageViewerAuthor(userId = "u1", avatarUrl = "https://f/a.png"))
    }

    @Test
    fun my_own_photo_carries_no_account_so_it_never_shows_a_dot() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")), senderName = "Moi", authorId = "me", isOutgoing = true)),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.authorIdentities.single()?.userId).isNull()
    }

    @Test
    fun a_photo_without_a_named_author_carries_no_face() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", listOf(img("a1", "u1")))),
            messageId = "m1",
            imageIndex = 0,
        )

        assertThat(gallery.authorIdentities).containsExactly(null as ImageViewerAuthor?)
    }

    private object French : me.meeshy.sdk.lang.LanguageResolver.ContentLanguagePreferences {
        override val systemLanguage: String? = "fr"
        override val regionalLanguage: String? = null
        override val customDestinationLanguage: String? = null
    }

    private fun pendingPhoto(preview: String?, effectFlags: Long) = me.meeshy.ui.component.bubble.BubbleContentBuilder.build(
        message = me.meeshy.sdk.model.ApiMessage(
            id = "cid-1",
            conversationId = "c1",
            senderId = "me",
            attachments = listOf(
                me.meeshy.sdk.model.ApiMessageAttachment(
                    id = "upload-0",
                    mimeType = "image/jpeg",
                    thumbnailUrl = preview,
                    effectFlags = effectFlags,
                ),
            ),
        ),
        currentUserId = "me",
        preferences = French,
        mediaBaseUrl = "https://gate.staging.meeshy.me/api/v1",
        displayDensity = me.meeshy.ui.component.bubble.BubbleContentBuilder.DEFAULT_DISPLAY_DENSITY,
    )

    @Test
    fun a_pending_photo_opens_the_viewer_on_its_local_preview() {
        val preview = "file:///data/user/0/me.meeshy.app.debug/cache/pending-previews/upload-0.preview.jpg"

        val gallery = ConversationMediaGallery.of(listOf(pendingPhoto(preview, effectFlags = 0L)), messageId = "cid-1", imageIndex = 0)

        assertThat(gallery.imageUrls).containsExactly(preview)
        assertThat(gallery.startIndex).isEqualTo(0)
    }

    @Test
    fun a_pending_view_once_photo_keeps_the_viewer_closed() {
        val viewOnce = me.meeshy.sdk.model.MessageEffectFlags.VIEW_ONCE

        val gallery = ConversationMediaGallery.of(listOf(pendingPhoto(preview = null, effectFlags = viewOnce)), messageId = "cid-1", imageIndex = 0)

        assertThat(gallery.isEmpty).isTrue()
    }

    private val pendingPreview = "file:///data/cache/pending-previews/cmid_p.preview.jpg"
    private val sharpCopy = "file:///data/cache/pending-previews/cmid_p.sharp.jpg"

    @Test
    fun a_pending_photo_opens_on_its_sanitized_sharp_copy_over_its_preview() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", images = listOf(img("cmid_p", pendingPreview, thumbnailUrl = pendingPreview)), isOutgoing = true)),
            messageId = "m1",
            imageIndex = 0,
            sharpOf = { if (it == "cmid_p") sharpCopy else null },
        )

        assertThat(gallery.imageUrls).containsExactly(sharpCopy)
        assertThat(gallery.thumbnailUrls).containsExactly(pendingPreview)
    }

    @Test
    fun a_pending_photo_whose_copy_is_not_ready_opens_on_its_preview() {
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", images = listOf(img("cmid_p", pendingPreview, thumbnailUrl = pendingPreview)))),
            messageId = "m1",
            imageIndex = 0,
            sharpOf = { null },
        )

        assertThat(gallery.imageUrls).containsExactly(pendingPreview)
    }

    @Test
    fun a_protected_pending_photo_never_asks_for_a_sharp_copy() {
        val asked = mutableListOf<String>()
        ConversationMediaGallery.of(
            listOf(bubble("m1", images = listOf(img("cmid_p", pendingPreview)), isViewOnce = true)),
            messageId = "m1",
            imageIndex = 0,
            sharpOf = { asked += it; sharpCopy },
        )

        assertThat(asked).isEmpty()
    }

    @Test
    fun a_served_photo_never_asks_for_a_sharp_copy() {
        val asked = mutableListOf<String>()
        val gallery = ConversationMediaGallery.of(
            listOf(bubble("m1", images = listOf(img("att_1", "https://gate.meeshy.me/a.jpg")))),
            messageId = "m1",
            imageIndex = 0,
            sharpOf = { asked += it; sharpCopy },
        )

        assertThat(asked).isEmpty()
        assertThat(gallery.imageUrls).containsExactly("https://gate.meeshy.me/a.jpg")
    }

    @Test
    fun every_page_names_its_carrier_message_and_its_piece() {
        val gallery = ConversationMediaGallery.of(
            listOf(
                bubble("m1", images = listOf(img("a", "https://gate.meeshy.me/a.jpg"), img("b", "https://gate.meeshy.me/b.jpg"))),
                bubble("m2", images = listOf(img("c", "https://gate.meeshy.me/c.jpg"))),
            ),
            messageId = "m2",
            imageIndex = 0,
        )

        assertThat(gallery.pages.map { it.messageId to it.attachmentId })
            .containsExactly("m1" to "a", "m1" to "b", "m2" to "c").inOrder()
    }
}
