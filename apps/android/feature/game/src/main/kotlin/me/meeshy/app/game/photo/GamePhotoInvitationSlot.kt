package me.meeshy.app.game.photo

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import me.meeshy.feature.game.R
import me.meeshy.app.game.notebook.photoMomentKicker
import me.meeshy.app.game.notebook.photoMomentTitle
import me.meeshy.sdk.model.game.photo.GamePhotoMoment
import me.meeshy.sdk.model.game.photo.PhotoFormat
import me.meeshy.ui.component.game.MeeFigure
import me.meeshy.ui.component.game.MeeFilmCatalog
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/*
 * L'INVITATION À IMMORTALISER, À L'ÉCRAN (#20755) — iso de `GamePhotoInvitationSlot` (iOS, #20818) :
 *
 *  - une BANNIÈRE non modale, en haut de l'écran principal : TalkBack l'annonce poliment sans prendre le focus, elle
 *    s'efface seule après huit secondes ([GamePhotoInvitationGate.BANNER_MILLIS]) ; « Voir » ouvre la feuille, × vaut
 *    « Plus tard » ;
 *  - la FEUILLE : Mee, l'étape ANNONCÉE, la phrase de reprise si l'étape PROPOSÉE diffère, l'aperçu de la carte, puis
 *    « Immortaliser » (le déroulé [GamePhotoFlowDialog]), « Plus tard » et « Ne plus me proposer », qui OUVRE le réglage
 *    et n'agit jamais en silence. La refermer d'un glissement vaut « Plus tard ».
 *
 * L'hôte dit QUAND ([GamePhotoInvitationGate.Context]) ; ce fichier ne lit aucun singleton de l'app.
 */

internal const val PHOTO_ALERT_BANNER_TAG = "game.photo.alert.banner"
internal const val PHOTO_ALERT_OPEN_TAG = "game.photo.alert.open"
internal const val PHOTO_ALERT_LATER_TAG = "game.photo.alert.later"
internal const val PHOTO_ALERT_SHEET_TAG = "game.photo.alert.sheet"
internal const val PHOTO_ALERT_START_TAG = "game.photo.alert.start"
internal const val PHOTO_ALERT_SHEET_LATER_TAG = "game.photo.alert.sheet_later"
internal const val PHOTO_ALERT_NEVER_TAG = "game.photo.alert.never"
internal const val PHOTO_ALERT_RESUME_TAG = "game.photo.alert.resume"

/**
 * La bannière et sa feuille, posées en haut de l'écran. [userId] et [reads] disent le compte qui lit ; [context] ce
 * que l'écran fait ; [notebook] ouvre la Chronique du compte pour le déroulé ; [onOpenSettings] les réglages du jeu.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GamePhotoInvitationSlot(
    invitations: GamePhotoInvitations,
    userId: String?,
    reads: Boolean,
    context: GamePhotoInvitationGate.Context,
    notebook: (String) -> GamePhotoNotebooking,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val pending by invitations.pending.collectAsState()
    var sheet by remember { mutableStateOf<PendingPhotoInvitation?>(null) }
    var faded by remember { mutableStateOf<String?>(null) }
    var photo by remember { mutableStateOf<PendingPhotoInvitation?>(null) }
    val scope = rememberCoroutineScope()

    val shown = if (photo == null) GamePhotoInvitationGate.shown(pending, userId, reads, context) else null
    val banner = GamePhotoInvitationGate.banner(shown, sheetOpen = sheet != null, fadedId = faded)

    LaunchedEffect(shown?.id) { shown?.let(invitations::displayed) }
    LaunchedEffect(banner?.id) {
        val current = banner ?: return@LaunchedEffect
        delay(GamePhotoInvitationGate.BANNER_MILLIS)
        faded = current.id
    }

    val later: () -> Unit = {
        sheet = null
        scope.launch { invitations.later() }
    }

    // La bannière qui sort garde son texte pendant son animation de sortie.
    val leaving = remember { mutableStateOf<PendingPhotoInvitation?>(null) }
    if (banner != null && leaving.value != banner) leaving.value = banner
    AnimatedVisibility(
        visible = banner != null,
        modifier = modifier,
        enter = slideInVertically { -it } + fadeIn(),
        exit = slideOutVertically { -it } + fadeOut(),
    ) {
        val current = banner ?: leaving.value
        if (current != null) {
            GamePhotoInvitationBanner(current, onOpen = { sheet = current }, onLater = later)
        }
    }

    sheet?.let { invitation ->
        // Refermer la feuille d'un glissement vaut « Plus tard » ; chaque bouton la laisse redescendre avant d'agir.
        MeeshyModalSheet(onDismissRequest = later) {
            GamePhotoInvitationSheet(
                invitation = invitation,
                onStart = {
                    dismiss {
                        sheet = null
                        photo = invitations.consume() ?: invitation
                    }
                },
                onLater = { dismiss(later) },
                onNever = {
                    dismiss {
                        later()
                        onOpenSettings()
                    }
                },
            )
        }
    }

    photo?.let { taken ->
        GamePhotoFlowDialog(taken.propose, notebook(taken.userId)) { photo = null }
    }
}

/** Ce que TalkBack dit de la bannière et de la feuille. */
@Composable
private fun invitationLabel(moment: GamePhotoMoment): String =
    stringResource(R.string.game_photo_alert_a11y, photoMomentKicker(moment.emblem), photoMomentTitle(moment.emblem))

@Composable
private fun GamePhotoInvitationBanner(invitation: PendingPhotoInvitation, onOpen: () -> Unit, onLater: () -> Unit) {
    val tokens = MeeshyTheme.tokens
    val shape = RoundedCornerShape(MeeshyRadius.md)
    val label = invitationLabel(invitation.announce)
    Row(
        Modifier
            .statusBarsPadding()
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs)
            .fillMaxWidth()
            .clip(shape)
            .background(tokens.backgroundSecondary)
            .border(1.dp, MeeshyPalette.Indigo500.copy(alpha = 0.22f), shape)
            .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.xs)
            .testTag(PHOTO_ALERT_BANNER_TAG),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        MeeFigure(filmId = MeeFilmCatalog.MEE_COUCOU, side = 40.dp)
        Column(
            Modifier
                .weight(1f)
                .clearAndSetSemantics {
                    contentDescription = label
                    liveRegion = LiveRegionMode.Polite
                },
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
        ) {
            Text(
                photoMomentKicker(invitation.announce.emblem).uppercase(),
                style = MaterialTheme.typography.labelSmall,
                fontWeight = FontWeight.SemiBold,
                color = tokens.textMuted,
            )
            Text(
                photoMomentTitle(invitation.announce.emblem),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = FontWeight.Bold,
                color = tokens.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            stringResource(R.string.game_photo_alert_open),
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = MeeshyPalette.Indigo500,
            modifier = Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(MeeshyRadius.xs))
                .clickable(role = Role.Button, onClick = onOpen)
                .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.md)
                .testTag(PHOTO_ALERT_OPEN_TAG),
        )
        val laterLabel = stringResource(R.string.game_photo_later)
        Box(
            Modifier
                .size(48.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onLater)
                .semantics { contentDescription = laterLabel }
                .testTag(PHOTO_ALERT_LATER_TAG),
            contentAlignment = Alignment.Center,
        ) {
            Icon(MeeshyIcons.Close, contentDescription = null, tint = tokens.textMuted, modifier = Modifier.size(18.dp))
        }
    }
}

@Composable
private fun GamePhotoInvitationSheet(
    invitation: PendingPhotoInvitation,
    onStart: () -> Unit,
    onLater: () -> Unit,
    onNever: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    val label = invitationLabel(invitation.announce)
    Column(
        Modifier
            .fillMaxWidth()
            .padding(MeeshySpacing.lg)
            .testTag(PHOTO_ALERT_SHEET_TAG),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
    ) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            MeeFigure(filmId = MeeFilmCatalog.MEE_COUCOU, side = 64.dp)
            Column(
                Modifier
                    .weight(1f)
                    .clearAndSetSemantics {
                        contentDescription = label
                        heading()
                    },
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
            ) {
                Text(
                    photoMomentKicker(invitation.announce.emblem).uppercase(),
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = tokens.textMuted,
                )
                Text(
                    photoMomentTitle(invitation.announce.emblem),
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.Bold,
                    color = tokens.textPrimary,
                )
            }
            CardPreview(invitation.propose)
        }
        if (GamePhotoInvitationGate.resumes(invitation)) {
            Text(
                stringResource(R.string.game_photo_alert_resume, photoMomentTitle(invitation.propose.emblem)),
                style = MaterialTheme.typography.bodyLarge,
                color = tokens.textMuted,
                modifier = Modifier.testTag(PHOTO_ALERT_RESUME_TAG),
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            Text(
                stringResource(R.string.game_photo_alert_start),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = Color.White,
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .clip(CircleShape)
                    .background(MeeshyPalette.Indigo500)
                    .clickable(role = Role.Button, onClick = onStart)
                    .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.md)
                    .testTag(PHOTO_ALERT_START_TAG),
            )
            Text(
                stringResource(R.string.game_photo_later),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = tokens.textMuted,
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onLater)
                    .padding(horizontal = MeeshySpacing.sm, vertical = MeeshySpacing.md)
                    .testTag(PHOTO_ALERT_SHEET_LATER_TAG),
            )
        }
        Text(
            stringResource(R.string.game_photo_alert_never),
            style = MaterialTheme.typography.bodySmall,
            textDecoration = TextDecoration.Underline,
            color = tokens.textMuted,
            modifier = Modifier
                .heightIn(min = 48.dp)
                .clickable(role = Role.Button, onClick = onNever)
                .padding(vertical = MeeshySpacing.md)
                .testTag(PHOTO_ALERT_NEVER_TAG),
        )
        Spacer(Modifier.size(MeeshySpacing.xs))
    }
}

/** L'aperçu de la carte de l'étape PROPOSÉE, dessinée ici : aucune requête. Décoratif pour TalkBack. */
@Composable
private fun CardPreview(moment: GamePhotoMoment) {
    ScaledPhotoCanvas(
        moment = moment,
        text = photoCanvasText(moment),
        format = PhotoFormat.Story,
        background = PhotoBackground.Card,
        modifier = Modifier
            .width(72.dp)
            .widthIn(max = 72.dp)
            .aspectRatio(PhotoFormat.Story.width.toFloat() / PhotoFormat.Story.height)
            .clip(RoundedCornerShape(MeeshyRadius.sm))
            .clearAndSetSemantics {},
    )
}
