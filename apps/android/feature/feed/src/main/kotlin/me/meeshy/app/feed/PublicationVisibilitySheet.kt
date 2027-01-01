package me.meeshy.app.feed

import androidx.annotation.StringRes
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PersonRemove
import androidx.compose.material.icons.filled.Public
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.feature.feed.R
import me.meeshy.sdk.model.PublicationVisibilityModeration
import me.meeshy.sdk.model.PublicationVisibilityModeration.Reason
import me.meeshy.sdk.model.StoryVisibility
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.component.avatar.CircleLevelGlyph
import me.meeshy.ui.component.avatar.circleBadgeIcon
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/**
 * « Visibilité… » (#26974) : le niveau d'abord, la raison ensuite, avec Annuler et Accepter. Post, réel et story ouvrent la
 * même feuille. Ce que vaut la raison se lit dans [PublicationVisibilityModeration.reason].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PublicationVisibilitySheet(
    visibility: String?,
    viewerRole: String?,
    onDismiss: () -> Unit,
    onAccept: (StoryVisibility, Reason.Accepted) -> Unit,
) {
    // Figés à l'ouverture : l'audience change dès l'acceptation, pendant que la feuille redescend encore.
    val offered = remember { PublicationVisibilityModeration.offered(visibility) }
    var chosen by remember { mutableStateOf<StoryVisibility?>(null) }
    MeeshyModalSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        when (val level = chosen) {
            null -> VisibilityLevels(offered) { chosen = it }
            else -> {
                val optional = PublicationVisibilityModeration.reasonIsOptional(viewerRole)
                ModerationReasonForm(
                    title = stringResource(R.string.publication_visibility_reason_title, stringResource(level.audienceLabelRes())),
                    hint = stringResource(if (optional) R.string.publication_visibility_reason_optional else R.string.publication_visibility_reason_required),
                    note = stringResource(
                        when {
                            !optional -> R.string.publication_visibility_author_reads
                            PublicationVisibilityModeration.notifiesWithoutReason(viewerRole) -> R.string.publication_visibility_author_always
                            else -> R.string.publication_visibility_author_if_reason
                        },
                    ),
                    action = stringResource(R.string.publication_visibility_accept),
                    accepts = { PublicationVisibilityModeration.reason(it, viewerRole) is Reason.Accepted },
                    onCancel = { this@MeeshyModalSheet.dismiss() },
                    onSend = { raw -> (PublicationVisibilityModeration.reason(raw, viewerRole) as? Reason.Accepted)?.let { onAccept(level, it) } },
                )
            }
        }
    }
}

@Composable
private fun VisibilityLevels(offered: List<StoryVisibility>, onPick: (StoryVisibility) -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = MeeshySpacing.xl)) {
        Text(
            text = stringResource(R.string.publication_visibility_title),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = MeeshySpacing.lg).padding(bottom = MeeshySpacing.sm).semantics { heading() },
        )
        offered.forEach { level ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button) { onPick(level) }
                    .heightIn(min = 48.dp)
                    .padding(horizontal = MeeshySpacing.lg),
            ) {
                val circle = level.audienceCircle()
                if (circle != null) CircleLevelGlyph(circle, size = 22.dp) else {
                    Icon(level.audienceIcon(), contentDescription = null, tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(22.dp))
                }
                Text(stringResource(level.audienceLabelRes()), style = MaterialTheme.typography.bodyLarge, color = MeeshyTheme.tokens.textPrimary)
            }
        }
    }
}

/** L'issue, telle qu'elle se dit : l'auteur n'est annoncé prévenu que s'il l'est vraiment. */
@StringRes
fun publicationVisibilityMessage(reason: Reason.Accepted, applied: Boolean): Int = when {
    !applied -> R.string.publication_visibility_failed
    reason.notifiesAuthor -> R.string.publication_visibility_done_notified
    else -> R.string.publication_visibility_done
}

/** Les crans du cercle (#13939) suivent les glyphes d'iOS : main levée, flamme, goutte. */
fun StoryVisibility.audienceIcon(): ImageVector = when (this) {
    StoryVisibility.PUBLIC -> Icons.Filled.Public
    StoryVisibility.FRIENDS -> Icons.Filled.People
    StoryVisibility.COMMUNITY -> Icons.Filled.Groups
    StoryVisibility.ACQUAINTANCES -> MeeshyIcons.Hand
    StoryVisibility.CLOSE -> RelationLevel.CLOSE.circleBadgeIcon()
    StoryVisibility.BLOOD -> RelationLevel.BLOOD.circleBadgeIcon()
    StoryVisibility.ONLY -> Icons.Filled.PersonAdd
    StoryVisibility.EXCEPT -> Icons.Filled.PersonRemove
    StoryVisibility.PRIVATE -> Icons.Filled.Lock
}

/** Le cercle dont l'audience porte la couleur : la goutte et la flamme sont peintes comme sur l'avatar (#20532). */
fun StoryVisibility.audienceCircle(): RelationLevel? = when (this) {
    StoryVisibility.CLOSE -> RelationLevel.CLOSE
    StoryVisibility.BLOOD -> RelationLevel.BLOOD
    else -> null
}

/** EXCEPT et ONLY ne sont jamais proposés ici : ils se lisent « privé », comme toute audience qu'on ne sait pas dire. */
@StringRes
private fun StoryVisibility.audienceLabelRes(): Int = when (this) {
    StoryVisibility.PUBLIC -> R.string.status_composer_visibility_public
    StoryVisibility.COMMUNITY -> R.string.status_composer_visibility_community
    StoryVisibility.ACQUAINTANCES -> R.string.status_composer_visibility_acquaintances
    StoryVisibility.FRIENDS -> R.string.status_composer_visibility_friends
    StoryVisibility.CLOSE -> R.string.status_composer_visibility_close
    StoryVisibility.BLOOD -> R.string.status_composer_visibility_blood
    StoryVisibility.EXCEPT, StoryVisibility.ONLY, StoryVisibility.PRIVATE -> R.string.status_composer_visibility_private
}
