package me.meeshy.app.chat.export

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.imagine.CardClipLength
import me.meeshy.sdk.model.imagine.CardIdentity
import me.meeshy.sdk.model.imagine.CardKind
import me.meeshy.sdk.model.imagine.CardKindBadge
import me.meeshy.sdk.model.imagine.CardLinkForm
import me.meeshy.sdk.model.imagine.CardLinkPlace
import me.meeshy.sdk.model.imagine.CardMediaArrangement
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerPart
import me.meeshy.sdk.model.imagine.ImagerSection
import me.meeshy.ui.R as UiR

internal object CardLabels {
    @Composable fun section(section: ImagerSection) = stringResource(
        when (section) {
            ImagerSection.STYLE -> R.string.imager_section_style
            ImagerSection.CONTENT -> R.string.imager_section_content
            ImagerSection.MEDIA -> R.string.imager_section_media
            ImagerSection.LINK -> R.string.imager_section_link
            ImagerSection.FORMAT -> R.string.imager_section_format
        },
    )

    @Composable fun facet(facet: ImagerFacet) = stringResource(
        when (facet) {
            ImagerFacet.MODELS -> R.string.imager_facet_models
            ImagerFacet.PALETTE -> R.string.imager_facet_palette
            ImagerFacet.BACKDROP -> R.string.imager_facet_backdrop
            ImagerFacet.TYPEFACE -> R.string.imager_facet_typeface
            ImagerFacet.CONNECTOR -> R.string.imager_facet_connector
            ImagerFacet.DECOR -> R.string.imager_facet_decor
            ImagerFacet.COMPOSE -> R.string.imager_facet_compose
            ImagerFacet.KIND -> R.string.imager_facet_kind
            ImagerFacet.PARTS -> R.string.imager_facet_parts
            ImagerFacet.NAMES -> R.string.imager_facet_names
            ImagerFacet.QUOTED_NAME -> R.string.imager_facet_quoted_name
            ImagerFacet.SIGNATURE -> R.string.imager_facet_signature
            ImagerFacet.LANGUAGE -> R.string.imager_facet_language
            ImagerFacet.MEDIA_PLACE, ImagerFacet.LINK_PLACE -> R.string.imager_facet_place
            ImagerFacet.ARRANGEMENT -> R.string.imager_facet_arrangement
            ImagerFacet.PICK -> R.string.imager_facet_pick
            ImagerFacet.FRAMING -> R.string.imager_facet_framing
            ImagerFacet.SOUND -> R.string.imager_facet_sound
            ImagerFacet.CLIP -> R.string.imager_facet_clip
            ImagerFacet.LINK_FORM -> R.string.imager_facet_link_form
            ImagerFacet.ASPECT -> R.string.imager_facet_aspect
            ImagerFacet.HEADER -> R.string.imager_facet_header
            ImagerFacet.TILT -> R.string.imager_facet_tilt
            ImagerFacet.SCROLL -> R.string.imager_facet_scroll
        },
    )

    @Composable fun element(part: ImagerPart) = stringResource(
        when (part) {
            ImagerPart.QUOTE -> R.string.imager_part_quote
            ImagerPart.TEXT -> R.string.imager_part_text
            ImagerPart.MEDIA -> R.string.export_card_part_media
            ImagerPart.LINK -> R.string.imager_section_link
        },
    )

    @Composable fun mediaPlace(place: CardMediaPlace) = stringResource(
        when (place) {
            CardMediaPlace.ABOVE -> R.string.imager_place_above
            CardMediaPlace.BELOW -> R.string.imager_place_below
            CardMediaPlace.LEFT -> R.string.export_card_media_left
            CardMediaPlace.RIGHT -> R.string.export_card_media_right
            CardMediaPlace.BACKDROP -> R.string.imager_place_backdrop
        },
    )

    @Composable fun arrangement(arrangement: CardMediaArrangement) = stringResource(
        when (arrangement) {
            CardMediaArrangement.MOSAIC -> R.string.export_card_media_mosaic
            CardMediaArrangement.SINGLE -> R.string.export_card_media_single
            CardMediaArrangement.WAVE -> R.string.export_card_media_wave
            CardMediaArrangement.HERO -> R.string.export_card_media_hero
            CardMediaArrangement.SINE -> R.string.export_card_media_sine
        },
    )

    @Composable fun linkForm(form: CardLinkForm) = stringResource(
        when (form) {
            CardLinkForm.CONTENT -> R.string.imager_link_form_content
            CardLinkForm.TEXT -> R.string.imager_link_form_text
            CardLinkForm.CHIP -> R.string.imager_link_form_chip
            CardLinkForm.CARD -> R.string.imager_link_form_card
            CardLinkForm.BANNER -> R.string.imager_link_form_banner
            CardLinkForm.BACKDROP -> R.string.imager_place_backdrop
        },
    )

    @Composable fun linkPlace(place: CardLinkPlace) = stringResource(
        when (place) {
            CardLinkPlace.ABOVE -> R.string.imager_place_above
            CardLinkPlace.BELOW -> R.string.imager_place_below
        },
    )

    @Composable fun header(orientation: CardHeaderOrientation) = stringResource(
        when (orientation) {
            CardHeaderOrientation.HORIZONTAL -> R.string.export_card_header_horizontal
            CardHeaderOrientation.STACKED -> R.string.export_card_header_stacked
            CardHeaderOrientation.ROTATED_UP -> R.string.export_card_header_rotatedUp
            CardHeaderOrientation.ROTATED_DOWN -> R.string.export_card_header_rotatedDown
        },
    )

    @Composable fun framingAction(action: CardFramingAction) = stringResource(
        when (action) {
            CardFramingAction.ZOOM_IN -> R.string.export_card_crop_zoomIn
            CardFramingAction.ZOOM_OUT -> R.string.export_card_crop_zoomOut
            CardFramingAction.RECENTER -> R.string.imager_framing_recenter
            CardFramingAction.SHOW_TOP -> R.string.export_card_crop_showTop
            CardFramingAction.SHOW_BOTTOM -> R.string.export_card_crop_showBottom
            CardFramingAction.SHOW_LEFT -> R.string.export_card_crop_showLeft
            CardFramingAction.SHOW_RIGHT -> R.string.export_card_crop_showRight
        },
    )

    @Composable fun typeface(id: CardTypefaceId) = stringResource(
        when (id) {
            CardTypefaceId.ROND -> R.string.export_card_typeface_rond
            CardTypefaceId.DIDONE -> R.string.export_card_typeface_didone
            CardTypefaceId.PLUME -> R.string.export_card_typeface_plume
            CardTypefaceId.AFFICHE -> R.string.export_card_typeface_affiche
            CardTypefaceId.FUTUR -> R.string.export_card_typeface_futur
            CardTypefaceId.MACHINE -> R.string.export_card_typeface_machine
            CardTypefaceId.MARQUEUR -> R.string.export_card_typeface_marqueur
            CardTypefaceId.SYSTEME -> R.string.export_card_typeface_systeme
        },
    )

    @Composable fun link(id: CardLinkId) = stringResource(
        when (id) {
            CardLinkId.ORBITE -> R.string.export_card_link_orbite
            CardLinkId.FILET -> R.string.export_card_link_filet
            CardLinkId.GUILLEMETS -> R.string.export_card_link_guillemets
            CardLinkId.FLECHE -> R.string.export_card_link_fleche
            CardLinkId.BULLES -> R.string.export_card_link_bulles
            CardLinkId.FIL -> R.string.export_card_link_fil
            CardLinkId.SILENCE -> R.string.export_card_link_silence
            CardLinkId.POINTS -> R.string.export_card_link_points
            CardLinkId.LOSANGE -> R.string.export_card_link_losange
            CardLinkId.ASTERISME -> R.string.export_card_link_asterisme
            CardLinkId.DOUBLE -> R.string.export_card_link_double
        },
    )

    @Composable fun tone(tone: CardTone?) = stringResource(
        when (tone) {
            null -> R.string.export_card_tone_all
            CardTone.DARK -> R.string.export_card_tone_dark
            CardTone.LIGHT -> R.string.export_card_tone_light
        },
    )

    @Composable fun toggle(toggle: CardToggle) = stringResource(
        when (toggle) {
            CardToggle.SHOW_CONVERSATION_TITLE -> R.string.export_card_option_title
            CardToggle.SHOW_DATE -> R.string.export_card_option_date
            CardToggle.SHOW_TIMES -> R.string.export_card_option_times
            CardToggle.SHOWS_MEDIA_AUTHOR -> R.string.imager_media_author
            CardToggle.SHOWS_TRANSCRIPT -> R.string.imager_sound_transcript
            CardToggle.SHOWS_TIMER -> R.string.imager_sound_timer
            CardToggle.SHOW_FORWARDER -> R.string.export_card_option_forwarder
        },
    )

    @Composable fun aspect(aspect: CardAspect) = stringResource(
        when (aspect) {
            CardAspect.AUTO -> R.string.export_card_aspect_auto
            CardAspect.STORY -> R.string.export_card_aspect_story
            CardAspect.PORTRAIT -> R.string.export_card_aspect_portrait
            CardAspect.SQUARE -> R.string.export_card_aspect_square
            CardAspect.LANDSCAPE -> R.string.export_card_aspect_landscape
        },
    )

    @Composable fun placement(placement: CardAuthorPlacement) = stringResource(
        when (placement) {
            CardAuthorPlacement.ABOVE -> R.string.export_card_names_above
            CardAuthorPlacement.AFTER -> R.string.export_card_names_after
        },
    )

    @Composable fun frame(frame: CardDecor.Frame) = stringResource(
        when (frame) {
            CardDecor.Frame.NONE -> R.string.export_card_decor_frame_none
            CardDecor.Frame.PANEL -> R.string.export_card_decor_frame_panel
            CardDecor.Frame.BORDER -> R.string.export_card_decor_frame_border
        },
    )

    @Composable fun ornament(ornament: CardDecor.Ornament) = stringResource(
        when (ornament) {
            CardDecor.Ornament.NONE -> R.string.export_card_decor_ornament_none
            CardDecor.Ornament.QUOTE_MARK -> R.string.export_card_decor_ornament_quoteMark
            CardDecor.Ornament.ACCENT_RULE -> R.string.export_card_decor_ornament_accentRule
        },
    )

    @Composable fun tilt(tilt: CardTilt) = stringResource(
        when (tilt) {
            CardTilt.NONE -> R.string.export_card_tilt_none
            CardTilt.LEFT -> R.string.export_card_tilt_left
            CardTilt.RIGHT -> R.string.export_card_tilt_right
        },
    )

    @Composable fun part(part: CardPartId) = stringResource(
        when (part) {
            CardPartId.HEADER -> R.string.export_card_part_header
            CardPartId.QUOTE -> R.string.imager_part_quote
            CardPartId.LINK -> R.string.imager_facet_connector
            CardPartId.REPLY -> R.string.export_card_part_reply
            CardPartId.MEDIA -> R.string.export_card_part_media
            CardPartId.TRANSCRIPT -> R.string.imager_sound_transcript
            CardPartId.KIND -> R.string.imager_facet_kind
            CardPartId.AUTHOR -> R.string.imager_facet_names
            CardPartId.QUOTED_AUTHOR -> R.string.imager_facet_quoted_name
            CardPartId.WEB_LINK -> R.string.imager_section_link
            CardPartId.BACKGROUND -> R.string.export_card_part_background
        },
    )

    @Composable fun identity(identity: CardIdentity) = stringResource(
        when (identity) {
            CardIdentity.NAME -> R.string.imager_name_name
            CardIdentity.HANDLE -> R.string.imager_name_handle
            CardIdentity.ANONYMOUS -> R.string.imager_name_anonymous
            CardIdentity.BLUR -> R.string.imager_name_blur
            CardIdentity.STRIKE -> R.string.imager_name_strike
            CardIdentity.PARTICLES -> R.string.imager_name_particles
            CardIdentity.HIDDEN -> R.string.imager_name_hidden
        },
    )

    @Composable fun kind(kind: CardKind) = stringResource(
        when (kind) {
            CardKind.POST -> UiR.string.content_card_kind_post
            CardKind.REEL -> UiR.string.content_card_kind_reel
            CardKind.STORY -> UiR.string.content_card_kind_story
            CardKind.MOOD -> UiR.string.content_card_kind_mood
            CardKind.COMMENT -> R.string.imager_kind_comment
        },
    )

    @Composable fun kindBadge(badge: CardKindBadge) = stringResource(
        when (badge) {
            CardKindBadge.NONE -> R.string.imager_kind_none
            CardKindBadge.LABEL -> R.string.imager_kind_label
            CardKindBadge.ICON -> R.string.imager_kind_icon
            CardKindBadge.FULL -> R.string.imager_kind_full
        },
    )

    @Composable fun soundStyle(style: CardSoundStyle) = stringResource(
        when (style) {
            CardSoundStyle.WAVE -> R.string.imager_sound_wave
            CardSoundStyle.SPECTRUM -> R.string.imager_sound_spectrum
            CardSoundStyle.PILL -> R.string.imager_sound_pill
            CardSoundStyle.TICKET -> R.string.imager_sound_ticket
        },
    )

    @Composable fun output(output: CardOutputKind) = stringResource(
        when (output) {
            CardOutputKind.IMAGE -> R.string.export_card_output_image
            CardOutputKind.GIF -> R.string.imager_output_gif
            CardOutputKind.VIDEO -> R.string.export_card_output_video
        },
    )

    @Composable fun clipLength(length: CardClipLength): String = when (length) {
        CardClipLength.ALL -> stringResource(R.string.imager_clip_all)
        CardClipLength.Q1 -> "1/4"
        CardClipLength.Q2 -> "2/4"
        CardClipLength.Q3 -> "3/4"
        else -> length.seconds?.toInt()?.let { seconds ->
            val span = if (seconds == 60) Measure(1, MeasureUnit.MINUTE) else Measure(seconds, MeasureUnit.SECOND)
            MeasureFormat.getInstance(Locale.getDefault(), MeasureFormat.FormatWidth.SHORT).format(span)
        }.orEmpty()
    }

    /** Le vocabulaire de la recherche de la galerie, dans la langue de l'interface. */
    @Composable fun vocabulary() = CardVocabulary(
        typeface = CardTypefaceId.entries.associateWith { typeface(it) },
        link = CardLinkId.entries.associateWith { link(it) },
        tone = mapOf(CardTone.DARK to tone(CardTone.DARK), CardTone.LIGHT to tone(CardTone.LIGHT)),
    )
}
