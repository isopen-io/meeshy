package me.meeshy.app.community

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import me.meeshy.sdk.model.MemberRole
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

/** Le ton d'un rôle ou d'une action de communauté, résolu en couleur par l'écran (iOS `roleColor`, zone dangereuse). */
enum class CommunityTone { WARNING, ERROR, ACCENT, MUTED }

/** Le ton du rôle lu sous le nom d'un membre (iOS `CommunityMembersScreen.roleColor`). */
val MemberRole.tone: CommunityTone
    get() = when (this) {
        MemberRole.CREATOR -> CommunityTone.WARNING
        MemberRole.ADMIN -> CommunityTone.ERROR
        MemberRole.MODERATOR -> CommunityTone.ACCENT
        MemberRole.MEMBER -> CommunityTone.MUTED
    }

/** L'unique action de la zone dangereuse des Réglages : supprimer pour le créateur (rouge), quitter pour les autres (orange). */
enum class CommunityDangerAction(val tone: CommunityTone) {
    DELETE(CommunityTone.ERROR),
    LEAVE(CommunityTone.WARNING),
    ;

    companion object {
        fun forReader(isCreator: Boolean): CommunityDangerAction = if (isCreator) DELETE else LEAVE
    }
}

internal val CommunityDangerAction.icon: ImageVector
    get() = when (this) {
        CommunityDangerAction.DELETE -> MeeshyIcons.DeleteFilled
        CommunityDangerAction.LEAVE -> MeeshyIcons.SignOut
    }

@Composable
internal fun CommunityTone.color(): Color = when (this) {
    CommunityTone.WARNING -> MeeshyPalette.Amber500
    CommunityTone.ERROR -> MeeshyTheme.tokens.error
    CommunityTone.ACCENT -> MeeshyPalette.Indigo500
    CommunityTone.MUTED -> MeeshyTheme.tokens.textMuted
}
