package me.meeshy.app.conversations.links

import androidx.annotation.StringRes
import androidx.compose.ui.graphics.vector.ImageVector
import me.meeshy.feature.conversations.R
import me.meeshy.sdk.model.profile.MyAddressGlyph
import me.meeshy.sdk.profile.MyAddressRefusal
import me.meeshy.ui.icons.MeeshyIcons

/** Le glyphe de l'adresse, dessiné par le kit d'icônes (iOS `ProfileAddressGlyph`). */
internal fun MyAddressGlyph.icon(): ImageVector = when (this) {
    MyAddressGlyph.SITE -> MeeshyIcons.Globe
    MyAddressGlyph.MUSIC -> MeeshyIcons.MusicNote
    MyAddressGlyph.PHOTOS -> MeeshyIcons.Photo
    MyAddressGlyph.VIDEOS -> MeeshyIcons.Video
    MyAddressGlyph.SHOP -> MeeshyIcons.Shopping
    MyAddressGlyph.CONTACT -> MeeshyIcons.Mail
    MyAddressGlyph.AGENDA -> MeeshyIcons.Schedule
    MyAddressGlyph.FAVORITE -> MeeshyIcons.Star
}

@StringRes
internal fun MyAddressGlyph.titleRes(): Int = when (this) {
    MyAddressGlyph.SITE -> R.string.links_face_glyph_site
    MyAddressGlyph.MUSIC -> R.string.links_face_glyph_music
    MyAddressGlyph.PHOTOS -> R.string.links_face_glyph_photos
    MyAddressGlyph.VIDEOS -> R.string.links_face_glyph_videos
    MyAddressGlyph.SHOP -> R.string.links_face_glyph_shop
    MyAddressGlyph.CONTACT -> R.string.links_face_glyph_contact
    MyAddressGlyph.AGENDA -> R.string.links_face_glyph_agenda
    MyAddressGlyph.FAVORITE -> R.string.links_face_glyph_favorite
}

/** Ce que le toast dit d'un refus : une raison, pas un code. */
@StringRes
internal fun MyAddressRefusal.messageRes(): Int = when (this) {
    MyAddressRefusal.INVALID -> R.string.links_face_address_error_invalid
    MyAddressRefusal.STILL_SENDING -> R.string.links_face_address_error_still_sending
    MyAddressRefusal.LIMIT_REACHED -> R.string.links_face_address_error_limit
    MyAddressRefusal.REJECTED -> R.string.links_face_address_error_rejected
}
