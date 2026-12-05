package me.meeshy.app.profile

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.togetherWith
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.profile.ProfileDecorLayersPolicy
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import me.meeshy.feature.profile.R
import me.meeshy.sdk.model.ImageUploadTarget
import me.meeshy.sdk.model.LanguageData
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.util.resolveServedImageUrl
import me.meeshy.ui.component.FeedbackKind
import me.meeshy.ui.component.FeedbackToastHost
import me.meeshy.ui.component.FeedbackToastRequest
import me.meeshy.ui.component.LanguagePickerDialog
import me.meeshy.ui.component.LanguagePickerOption
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.chrome.CollapsibleHeaderActionButton
import me.meeshy.ui.component.chrome.CollapsibleHeaderPage
import me.meeshy.ui.component.chrome.MeeshyBackground
import me.meeshy.ui.component.sleep.SleepSharingSection
import me.meeshy.ui.component.motion.MotionSharingSection
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.profile.ProfileFullscreenImage
import me.meeshy.ui.profile.ProfileFullscreenImageViewer
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR
import me.meeshy.sdk.model.composer.look.ComposerLookPerson
import me.meeshy.ui.component.battery.BatterySharingSwitch
import me.meeshy.ui.component.fall.FallSelfNotice
import me.meeshy.ui.component.inactivity.InactivityDelaySetting
import me.meeshy.ui.component.localtime.LocalTimeSharingSwitch
import me.meeshy.ui.component.phonecall.PhoneCallSharingSwitch
import me.meeshy.ui.component.phonereachability.PhoneReachabilitySharingSwitch
import me.meeshy.ui.component.retouch.EntityImageRetouchHost
import me.meeshy.ui.component.retouch.rememberEntityImageRetouch
import me.meeshy.ui.component.retouch.rememberEntityImagePicker
import me.meeshy.ui.component.unwell.UnwellSelfSection
import me.meeshy.ui.component.callavailability.CallAvailabilitySelfSection
import me.meeshy.ui.component.dailyactivity.DailyActivitySelfSection

/** Durée d'affichage de la capsule d'erreur (iOS : 3 s). */
private const val ERROR_CAPSULE_MILLIS = 3_000L

/**
 * MA page de profil (`profile/me`), parité iOS `ProfileView` : elle ne lit que la session. En-tête repliable
 * « Profil » (retour ; Modifier <-> Enregistrer ; indicateur pendant un enregistrement ou un téléversement),
 * puis l'en-tête bannière + avatar et les sections Identité, Contact, Langues, Statistiques, Demandes d'amis
 * et Membre depuis. En édition, le retour (flèche OU retour système) annule l'édition au lieu de fermer la page.
 *
 * Les destinations encore absentes ([onOpenStats], [onOpenProgression], [onOpenDecor], [onMoodTap]) sont
 * nulles par défaut : leur entrée ne s'affiche pas, jamais un contrôle mort.
 */
@Composable
fun OwnProfileScreen(
    onBack: () -> Unit,
    onViewPosts: (userId: String) -> Unit = {},
    onOpenFriendRequests: () -> Unit = {},
    onOpenStats: (() -> Unit)? = null,
    onOpenProgression: (() -> Unit)? = null,
    onOpenDecor: (() -> Unit)? = null,
    onMoodTap: (() -> Unit)? = null,
    viewModel: OwnProfileViewModel = hiltViewModel(),
    uploadViewModel: AvatarBannerUploadViewModel = hiltViewModel(),
    decorViewModel: ProfileBannerViewModel = hiltViewModel(),
) {
    val decorCatalog by decorViewModel.catalog.collectAsStateWithLifecycle()
    val state by viewModel.state.collectAsStateWithLifecycle()
    val ownDecor = state.user?.servedDecor
    LaunchedEffect(ownDecor, decorCatalog) { ownDecor?.let(decorViewModel::request) }
    val uploadState by uploadViewModel.state.collectAsStateWithLifecycle()
    val onEvent = viewModel::onEvent
    var isSharing by rememberSaveable { mutableStateOf(false) }
    var isPreviewing by rememberSaveable { mutableStateOf(false) }
    var pickingSlot by rememberSaveable { mutableStateOf<OwnProfileLanguageSlot?>(null) }
    var fullscreen by remember { mutableStateOf<ProfileFullscreenImage?>(null) }
    val mediaBaseUrl = LocalMediaBaseUrl.current
    val imageEditor = rememberEntityImageRetouch(uploadViewModel::onImagePicked)
    val pickImage = rememberEntityImagePicker(imageEditor::offer)
    val capsule = rememberOwnProfileErrorCapsule(
        errorMessage = state.errorMessage,
    )
    val toasts = remember { MutableSharedFlow<FeedbackToastRequest>(extraBufferCapacity = 1) }
    OwnProfileUploadEffects(uploadViewModel.effects, toasts, onShown = uploadViewModel::dismissError)
    val openHaptics = rememberMeeshyHaptics()
    OwnProfileSaveEffects(
        effects = viewModel.effects,
        onSaveFailedMessage = { capsule.value = it },
        toasts = toasts,
    )

    BackHandler(enabled = state.isEditing) { onEvent(OwnProfileUiEvent.CancelEditing) }

    MeeshyBackground {
        CollapsibleHeaderPage(
            title = stringResource(R.string.profile_title),
            onBack = { if (state.isEditing) onEvent(OwnProfileUiEvent.CancelEditing) else onBack() },
            titleColor = MeeshyTheme.tokens.textPrimary,
            backArrowColor = MeeshyPalette.Indigo500,
            backgroundColor = MeeshyTheme.tokens.backgroundPrimary,
            trailing = {
                OwnProfileTrailing(
                    state = state,
                    isUploading = uploadState.uploading != null,
                    onShare = { isSharing = true },
                    onPreviewAs = { isPreviewing = true },
                    onEvent = onEvent,
                )
            },
        ) {
            OwnProfileBody(
                state = state,
                uploading = uploadState.uploading,
                destinations = OwnProfileDestinations(
                    onOpenStats = onOpenStats,
                    onOpenProgression = onOpenProgression,
                    onOpenDecor = onOpenDecor,
                    onOpenFriendRequests = onOpenFriendRequests,
                    onViewPosts = onViewPosts,
                ),
                onPickBanner = { pickImage(ImageUploadTarget.BANNER) },
                onPickAvatar = { pickImage(ImageUploadTarget.AVATAR) },
                onOpenImage = { image ->
                    openHaptics.light()
                    fullscreen = resolveServedImageUrl(image.url, mediaBaseUrl)?.let { image.copy(url = it) }
                },
                onMoodTap = onMoodTap,
                onPickLanguage = { pickingSlot = it },
                onEvent = onEvent,
                ring = { user -> decorCatalog?.let { ProfileDecorLayersPolicy.resolve(user.banner, user.servedDecor, it, blockedByTarget = false).ring } },
                banner = { ProfileBanner(user = it, modifier = Modifier.fillMaxSize()) },
                ownPosition = { OwnPositionHero() },
            )
        }
        OwnProfileErrorCapsule(capsule.value)
        FeedbackToastHost(toasts = toasts)
    }

    EntityImageRetouchHost(imageEditor, state.user?.let { ComposerLookPerson.author(it.id, it.displayName, it.username) })
    pickingSlot?.let { slot -> OwnProfileLanguagePicker(slot, state, onEvent, onDone = { pickingSlot = null }) }
    fullscreen?.let { image -> ProfileFullscreenImageViewer(image = image, onDismiss = { fullscreen = null }) }
    val share = state.user?.let(ProfileShareBuilder::build)
    if (isSharing && share != null) ProfileShareSheet(share = share, onDismiss = { isSharing = false })
    if (isPreviewing) VitrineAsCircleSheet(onDismiss = { isPreviewing = false })
}


/**
 * Les effets de l'enregistrement (iOS `HapticFeedback` + `FeedbackToastManager`) : haptique succès au
 * toucher d'Enregistrer, toast « synchronisé au retour en ligne » hors ligne, haptique d'erreur et
 * message générique quand la file abandonne l'édition.
 */
@Composable
private fun OwnProfileSaveEffects(
    effects: Flow<OwnProfileUiEffect>,
    onSaveFailedMessage: (String) -> Unit,
    toasts: MutableSharedFlow<FeedbackToastRequest>,
) {
    val haptics = rememberMeeshyHaptics()
    val saveError by rememberUpdatedState(stringResource(R.string.profile_save_error))
    val onFailed by rememberUpdatedState(onSaveFailedMessage)
    LaunchedEffect(effects) {
        effects.collect { effect ->
            when (effect) {
                OwnProfileUiEffect.SaveSucceeded -> haptics.success()
                OwnProfileUiEffect.SavedOffline ->
                    toasts.tryEmit(FeedbackToastRequest(R.string.profile_own_saved_offline, FeedbackKind.Success))
                is OwnProfileUiEffect.SaveFailed -> {
                    haptics.error()
                    if (effect.showDefaultMessage) onFailed(saveError)
                }
            }
        }
    }
}

/** Le résultat d'un téléversement d'avatar / de bannière : toast + haptique, succès ou erreur (iOS `FeedbackToastManager`). */
@Composable
private fun OwnProfileUploadEffects(
    effects: Flow<AvatarBannerUploadEffect>,
    toasts: MutableSharedFlow<FeedbackToastRequest>,
    onShown: () -> Unit,
) {
    val haptics = rememberMeeshyHaptics()
    LaunchedEffect(effects) {
        effects.collect { effect ->
            when (effect) {
                is AvatarBannerUploadEffect.Succeeded -> {
                    haptics.success()
                    val message = if (effect.target == ImageUploadTarget.AVATAR) R.string.profile_avatar_updated else R.string.profile_banner_updated
                    toasts.tryEmit(FeedbackToastRequest(message, FeedbackKind.Success))
                }
                is AvatarBannerUploadEffect.Failed -> {
                    haptics.error()
                    toasts.tryEmit(FeedbackToastRequest(effect.error.messageRes(), FeedbackKind.Error))
                    onShown()
                }
            }
        }
    }
}

/** La capsule d'erreur : le dernier message (enregistrement ou téléversement), effacé après 3 s. */
@Composable
private fun rememberOwnProfileErrorCapsule(
    errorMessage: String?,
): MutableState<String?> {
    val capsuleState = remember { mutableStateOf<String?>(null) }
    var capsule by capsuleState
    LaunchedEffect(errorMessage) { errorMessage?.let { capsule = it } }
    LaunchedEffect(capsule) {
        if (capsule != null) {
            delay(ERROR_CAPSULE_MILLIS)
            capsule = null
        }
    }
    return capsuleState
}

/**
 * Le corps de MA page, sans ViewModel : le squelette d'en-tête SEULEMENT quand aucune identité n'est en
 * mémoire ; sinon l'en-tête et les sections, peints depuis la session même pendant la relecture silencieuse.
 * [banner] peint le fond de la bannière (photo, design, cadre).
 */
@Composable
internal fun OwnProfileBody(
    state: OwnProfileUiState,
    uploading: ImageUploadTarget?,
    destinations: OwnProfileDestinations,
    onPickBanner: () -> Unit,
    onPickAvatar: () -> Unit,
    onOpenImage: (ProfileFullscreenImage) -> Unit,
    onMoodTap: (() -> Unit)?,
    onPickLanguage: (OwnProfileLanguageSlot) -> Unit,
    onEvent: (OwnProfileUiEvent) -> Unit,
    banner: @Composable BoxScope.(MeeshyUser) -> Unit,
    ring: (MeeshyUser) -> AvatarRingDesign? = { null },
    ownPosition: @Composable () -> Unit = {},
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = MeeshySpacing.lg),
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxl),
    ) {
        val user = state.user
        if (user == null) {
            OwnProfileSkeleton()
        } else {
            val canOpenStats = destinations.onOpenStats != null
            val canOpenProgression = destinations.onOpenProgression != null
            val canOpenDecor = destinations.onOpenDecor != null
            val presentation = remember(
                user, state.isEditing, state.systemLanguage, state.regionalLanguage, state.customDestinationLanguage,
                state.stats, state.pendingFriendRequests, canOpenStats, canOpenProgression, canOpenDecor,
            ) {
                OwnProfileSectionsPresenter.present(
                    OwnProfileSectionsInput(
                        user = user,
                        systemLanguage = state.systemLanguage,
                        regionalLanguage = state.regionalLanguage,
                        customDestinationLanguage = state.customDestinationLanguage,
                        isEditing = state.isEditing,
                        stats = state.stats,
                        pendingFriendRequests = state.pendingFriendRequests,
                        canOpenStats = canOpenStats,
                        canOpenProgression = canOpenProgression,
                        canOpenDecor = canOpenDecor,
                    ),
                )
            }
            OwnProfileHeader(
                user = user,
                isEditing = state.isEditing,
                moodEmoji = state.moodEmoji,
                uploading = uploading,
                onPickBanner = onPickBanner,
                onPickAvatar = onPickAvatar,
                onOpenImage = onOpenImage,
                onMoodTap = onMoodTap,
                ring = ring(user),
                banner = { banner(this, user) },
            )
            OwnProfileSectionsColumn(
                presentation = presentation,
                state = state,
                destinations = destinations,
                onPickLanguage = onPickLanguage,
                onEvent = onEvent,
            )
            // Ma dernière position connue (#20242) : le bloc héros, seulement quand ma position part et que l'appareil la connaît.
            ownPosition()
            // Partager ma batterie, pour tous (#14147) : la coupure globale, côté émetteur, dans MON profil.
            BatterySharingSwitch()
            // Prévenir mes Proches si mon téléphone est injoignable (#18737) : la coupure globale, dans MON profil.
            PhoneReachabilitySharingSwitch()
            // Vérification d'inactivité (#18738) : 6 h / 12 h / 24 h / Désactivée, pour tous, dans MON profil.
            InactivityDelaySetting()
            // Montrer à mes Sangs que je suis en appel (#18753) : la coupure globale, collecte comprise, dans MON profil.
            PhoneCallSharingSwitch()
            // Partager mon heure locale avec mes Amis (#18739) : la coupure globale, dans MON profil.
            LocalTimeSharingSwitch()
            // Partager mon sommeil (#18740) : l'accord global, jamais coché d'avance, et la correction à la main.
            SleepSharingSection()
            // Partager mon mode de déplacement (#18742) : la coupure globale, ce qui part, à qui, comment l'arrêter.
            MotionSharingSection()
            // Prévenir mes Sangs si je ne me sens pas bien (#18749) : le geste en un tap, et l'accord global jamais coché d'avance.
            UnwellSelfSection()
            // Partager mes pas du jour (#18750) : l'accord global jamais coché d'avance, ce qui part, à qui, combien de temps.
            DailyActivitySelfSection()
            // Dispo pour un appel (#18743) : « 1 heure » ou « Ce soir » en un tap, puis « Plus dispo » ; le geste vaut accord.
            CallAvailabilitySelfSection()
            // Détection de chute (#18748) : elle n'existe pas sur Android, et la ligne le dit (Apple Watch + app iPhone).
            FallSelfNotice()
        }
        Spacer(Modifier.height(MeeshySpacing.xxxl + MeeshySpacing.sm))
    }
}

/** La droite de l'en-tête : partage + « Modifier » en lecture, « Enregistrer » en édition, un indicateur pendant l'envoi. */
@Composable
private fun OwnProfileTrailing(
    state: OwnProfileUiState,
    isUploading: Boolean,
    onShare: () -> Unit,
    onPreviewAs: () -> Unit,
    onEvent: (OwnProfileUiEvent) -> Unit,
) {
    if (state.isSaving || isUploading) {
        CircularProgressIndicator(
            color = MeeshyPalette.Indigo500,
            strokeWidth = 2.dp,
            modifier = Modifier.padding(horizontal = MeeshySpacing.md).size(20.dp),
        )
        return
    }
    if (!state.isEditing && state.user != null) {
        CollapsibleHeaderActionButton(
            icon = MeeshyIcons.Eye,
            contentDescription = stringResource(R.string.vitrine_as_title),
            onClick = onPreviewAs,
        )
    }
    if (!state.isEditing && state.user?.let(ProfileShareBuilder::build) != null) {
        CollapsibleHeaderActionButton(
            icon = MeeshyIcons.Share,
            contentDescription = stringResource(R.string.profile_share_action),
            onClick = onShare,
        )
    }
    val haptics = rememberMeeshyHaptics()
    TextButton(
        onClick = {
            haptics.light()
            onEvent(if (state.isEditing) OwnProfileUiEvent.Save else OwnProfileUiEvent.StartEditing)
        },
    ) {
        AnimatedContent(
            targetState = state.isEditing,
            transitionSpec = { fadeIn() togetherWith fadeOut() },
            label = "profile-edit-save",
        ) { editing ->
            Text(
                text = stringResource(if (editing) R.string.profile_save else R.string.profile_edit),
                color = MeeshyPalette.Indigo500,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

/** Le sélecteur d'une langue de contenu (iOS `ProfileLanguagePickerSheet`) : « Aucune » pour un rang secondaire. */
@Composable
private fun OwnProfileLanguagePicker(
    slot: OwnProfileLanguageSlot,
    state: OwnProfileUiState,
    onEvent: (OwnProfileUiEvent) -> Unit,
    onDone: () -> Unit,
) {
    val current = when (slot) {
        OwnProfileLanguageSlot.PRIMARY -> state.systemLanguage
        OwnProfileLanguageSlot.REGIONAL -> state.regionalLanguage
        OwnProfileLanguageSlot.CUSTOM -> state.customDestinationLanguage
    }
    val none = stringResource(R.string.profile_language_none)
    val options = remember(slot, current, none) {
        val clear = if (slot == OwnProfileLanguageSlot.PRIMARY) {
            emptyList()
        } else {
            listOf(LanguagePickerOption(code = null, label = none, isSelected = current.isBlank()))
        }
        clear + LanguageData.allLanguagesCommonFirst.map { language ->
            LanguagePickerOption(
                code = language.code,
                label = "${language.flag}  ${language.nativeName}",
                isSelected = language.code.equals(current, ignoreCase = true),
            )
        }
    }
    LanguagePickerDialog(
        titleText = stringResource(languageSlotTitle(slot)),
        options = options,
        onSelect = { code ->
            onEvent(slot.changedEvent(code.orEmpty()))
            onDone()
        },
        onDismiss = onDone,
        dismissButtonLabel = stringResource(UiR.string.common_cancel),
    )
}

private fun OwnProfileLanguageSlot.changedEvent(code: String): OwnProfileUiEvent = when (this) {
    OwnProfileLanguageSlot.PRIMARY -> OwnProfileUiEvent.SystemLanguageChanged(code)
    OwnProfileLanguageSlot.REGIONAL -> OwnProfileUiEvent.RegionalLanguageChanged(code)
    OwnProfileLanguageSlot.CUSTOM -> OwnProfileUiEvent.CustomDestinationLanguageChanged(code)
}

/** La capsule rouge en bas de page pendant 3 s (iOS : `Capsule().fill(MeeshyColors.error.opacity(0.9))`). */
@Composable
private fun BoxScope.OwnProfileErrorCapsule(message: String?) {
    AnimatedVisibility(
        visible = message != null,
        enter = slideInVertically { it } + fadeIn(),
        exit = slideOutVertically { it } + fadeOut(),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(bottom = MeeshySpacing.xxl, start = MeeshySpacing.lg, end = MeeshySpacing.lg),
    ) {
        Text(
            text = message.orEmpty(),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Medium,
            color = MeeshyPalette.White,
            modifier = Modifier
                .clip(RoundedCornerShape(MeeshyRadius.pill))
                .background(MeeshyPalette.Error.copy(alpha = 0.9f))
                .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.smPlus),
        )
    }
}
