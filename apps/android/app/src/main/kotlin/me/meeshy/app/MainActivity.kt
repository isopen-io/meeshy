package me.meeshy.app

import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.core.app.NotificationManagerCompat
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.launch
import me.meeshy.app.accessibility.AccessibilityLocalsProvider
import me.meeshy.app.calls.CallPictureInPictureCoordinator
import me.meeshy.app.composer.inbound.ComposerSeedLaunch
import me.meeshy.app.composer.inbound.ComposerSeedStore
import me.meeshy.app.game.banner.gameProfileSlot
import me.meeshy.app.navigation.InboundIntentGate
import me.meeshy.app.navigation.LaunchExtras
import me.meeshy.app.navigation.LaunchRouter
import me.meeshy.app.unwell.CircleSignalTapRoute
import me.meeshy.app.callavailability.CallAvailabilityTapRoute
import me.meeshy.app.relationcheck.RelationCheckCallBackRequest
import me.meeshy.app.relationcheck.RelationCheckCallBackRoute
import me.meeshy.app.navigation.LaunchShortcut
import me.meeshy.app.navigation.MeeshyApp
import me.meeshy.app.navigation.ProvideRootSplash
import me.meeshy.app.navigation.DeepLinkDispatcher
import me.meeshy.app.navigation.LaunchLinkAdoption
import me.meeshy.app.navigation.VisitorContentPresenter
import me.meeshy.app.navigation.VisitorLinkGate
import me.meeshy.sdk.battery.BatteryAskGateway
import me.meeshy.sdk.auth.AuthRepository
import me.meeshy.sdk.auth.LoginHandoffs
import me.meeshy.sdk.model.auth.LoginAccountIntent
import me.meeshy.sdk.model.push.PushAccountRoute
import me.meeshy.app.navigation.WarmDeepLink
import me.meeshy.app.push.LaunchIntentProof
import me.meeshy.app.push.MeeshyFcmService
import me.meeshy.app.push.MissedCallBackRequest
import me.meeshy.app.push.OtherAccountPushTap
import me.meeshy.app.push.PendingTapAdoption
import me.meeshy.app.push.PushTapConsumer
import me.meeshy.app.push.PushTapExtras
import me.meeshy.app.shortcuts.DynamicShortcutsPublisher
import me.meeshy.app.theme.LanguageViewModel
import me.meeshy.app.theme.MeeshyRootTheme
import me.meeshy.app.theme.ThemeViewModel
import me.meeshy.sdk.battery.BatteryConsentLedger
import me.meeshy.sdk.battery.BatterySettingsGateway
import me.meeshy.sdk.battery.BatteryStore
import me.meeshy.app.inactivity.WellnessTapAnswer
import me.meeshy.app.battery.BatteryAskTapRoute
import me.meeshy.sdk.fall.FallSettingsGateway
import me.meeshy.sdk.fall.FallStore
import me.meeshy.sdk.composer.SessionComposerFiles
import me.meeshy.sdk.friend.SessionComposerFriends
import me.meeshy.sdk.inactivity.InactivitySettingsGateway
import me.meeshy.sdk.inactivity.InactivityStore
import me.meeshy.sdk.kernel.KernelSceneSources
import me.meeshy.sdk.localtime.LocalTimeSettingsGateway
import me.meeshy.sdk.localtime.LocalTimeStore
import me.meeshy.sdk.sleep.SleepReporting
import me.meeshy.sdk.sleep.SleepSettingsGateway
import me.meeshy.sdk.sleep.SleepStore
import me.meeshy.sdk.callavailability.CallAvailabilitySettingsGateway
import me.meeshy.sdk.callavailability.CallAvailabilityStore
import me.meeshy.sdk.socket.ConversationPeekReporting
import me.meeshy.sdk.socket.ConversationPeekingBinding
import me.meeshy.sdk.unwell.UnwellSettingsGateway
import me.meeshy.sdk.unwell.UnwellStore
import me.meeshy.sdk.dailyactivity.DailyActivitySettingsGateway
import me.meeshy.sdk.dailyactivity.DailyActivityStore
import me.meeshy.sdk.dailyactivity.DailyStepsReporting
import me.meeshy.sdk.dailyactivity.StepCounterSource
import me.meeshy.sdk.motion.MotionActivitySource
import me.meeshy.sdk.motion.MotionSettingsGateway
import me.meeshy.sdk.motion.MotionStore
import me.meeshy.sdk.blooddistance.BloodDistanceStore
import me.meeshy.sdk.listening.ListeningStore
import me.meeshy.sdk.phonecall.PhoneCallSettingsGateway
import me.meeshy.sdk.phonecall.PhoneCallStore
import me.meeshy.sdk.phonereachability.PhoneReachabilityConsentLedger
import me.meeshy.sdk.phonereachability.PhoneReachabilitySettingsGateway
import me.meeshy.sdk.phonereachability.PhoneReachabilityStore
import me.meeshy.sdk.conversation.ConversationRepository
import me.meeshy.sdk.model.SystemBarsAppearance
import me.meeshy.sdk.model.call.CallLinkRequest
import me.meeshy.sdk.model.call.CallPictureInPicturePolicy
import me.meeshy.sdk.model.playback.PipAspect
import me.meeshy.sdk.net.MeeshyConfig
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.ConversationViewingBinding
import me.meeshy.sdk.socket.PresenceStore
import me.meeshy.sdk.socket.RelationSocketEventsManager
import me.meeshy.ui.component.LocalConversationPeekJournal
import me.meeshy.ui.component.LocalConversationPeekReporting
import me.meeshy.ui.component.LocalConversationPeekers
import me.meeshy.ui.component.LocalMediaBaseUrl
import me.meeshy.ui.component.LocalConversationViewers
import me.meeshy.ui.component.LocalPresenceStore
import me.meeshy.ui.component.battery.LocalBatteryConsentLedger
import me.meeshy.ui.component.battery.BatteryAskHost
import me.meeshy.ui.component.battery.LocalBatteryAsk
import me.meeshy.ui.component.battery.LocalBatterySettings
import me.meeshy.ui.component.battery.LocalBatteryStore
import me.meeshy.ui.component.avatar.LocalAvatarCircleStore
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.component.circles.LocalRelationSettingsChanges
import me.meeshy.ui.component.composer.LocalComposerFiles
import me.meeshy.ui.component.composer.LocalComposerScenes
import me.meeshy.ui.component.composer.LocalComposerFriends
import me.meeshy.ui.component.fall.LocalFallSettings
import me.meeshy.ui.component.fall.LocalFallStore
import me.meeshy.ui.component.inactivity.LocalInactivitySettings
import me.meeshy.ui.component.inactivity.LocalInactivityStore
import me.meeshy.ui.component.localtime.LocalLocalTimeSettings
import me.meeshy.ui.component.localtime.LocalLocalTimeStore
import me.meeshy.ui.component.sleep.LocalSleepReporting
import me.meeshy.ui.component.sleep.LocalSleepSettings
import me.meeshy.ui.component.sleep.LocalSleepStore
import me.meeshy.ui.component.unwell.LocalUnwellSettings
import me.meeshy.ui.component.unwell.LocalUnwellStore
import me.meeshy.ui.component.callavailability.LocalCallAvailabilitySettings
import me.meeshy.ui.component.callavailability.LocalCallAvailabilityStore
import me.meeshy.ui.component.dailyactivity.LocalDailyActivitySettings
import me.meeshy.ui.component.dailyactivity.LocalDailyActivityStore
import me.meeshy.ui.component.dailyactivity.LocalDailyStepsReporting
import me.meeshy.ui.component.dailyactivity.LocalStepCounterSource
import me.meeshy.ui.component.motion.LocalMotionActivitySource
import me.meeshy.ui.component.motion.LocalMotionSettings
import me.meeshy.ui.component.motion.LocalMotionStore
import me.meeshy.ui.component.blooddistance.LocalBloodDistanceStore
import me.meeshy.ui.component.avatar.LocalListeningStore
import me.meeshy.ui.component.phonecall.LocalPhoneCallSettings
import me.meeshy.ui.component.phonecall.LocalPhoneCallStore
import me.meeshy.ui.component.phonereachability.LocalPhoneReachabilityConsentLedger
import me.meeshy.ui.component.phonereachability.LocalPhoneReachabilitySettings
import me.meeshy.ui.component.phonereachability.LocalPhoneReachabilityStore
import me.meeshy.ui.component.video.LocalVideoPictureInPicture
import me.meeshy.ui.component.video.VideoPictureInPictureCoordinator
import me.meeshy.ui.profile.LocalProfileGameSlot
import javax.inject.Inject
import me.meeshy.app.calls.AppScreenshotSignals
import me.meeshy.app.capture.ScreenCaptureWatcher
import me.meeshy.sdk.chrome.FloatingButtonPositionStore
import me.meeshy.sdk.media.MediaDownloadPreferencesStore
import me.meeshy.sdk.media.NetworkConditionMonitor
import me.meeshy.ui.component.bubble.BubbleMediaAutoDownload
import me.meeshy.ui.component.viewer.AlreadyInPhoneHost
import me.meeshy.ui.component.bubble.LocalBubbleMediaAutoDownload
import me.meeshy.sdk.integrations.ProviderMediaResolving
import me.meeshy.ui.sticker.LocalProviderMedia

@AndroidEntryPoint
class MainActivity : ComponentActivity() {

    /**
     * Ou l'utilisateur a range ses deux boutons flottants. Injecte ici et passe a
     * [MeeshyApp] : c'est un singleton Hilt, pas un ViewModel.
     */
    @Inject
    lateinit var floatingButtonPositions: FloatingButtonPositionStore

    /** Les GIF et stickers KLIPY, résolus chez le lecteur (#22993) : [LocalProviderMedia] le fournit à toute bulle. */
    @Inject
    lateinit var providerMedia: ProviderMediaResolving

    /** La base d'API configuree : [LocalMediaBaseUrl] la fournit a tous les avatars (#12569). */
    @Inject
    lateinit var config: MeeshyConfig

    /** Source des raccourcis dynamiques du lanceur (voir [onResume]). */
    @Inject
    lateinit var conversationRepository: ConversationRepository

    @Inject
    lateinit var sessionRepository: SessionRepository

    /** La carte de présence unique de la session : [LocalPresenceStore] la fournit aux avatars. */
    @Inject
    lateinit var presenceStore: PresenceStore

    /** La batterie des Proches (#14147) : [LocalBatteryStore] la fournit à l'en-tête et aux avatars. */
    @Inject
    lateinit var batteryStore: BatteryStore

    @Inject
    lateinit var batterySettings: BatterySettingsGateway

    /** « Tu as la charge ? » : le bouton de la fiche, la modale du destinataire, le snackbar de la réponse. */
    @Inject
    lateinit var batteryAsk: BatteryAskGateway

    @Inject
    lateinit var batteryConsent: BatteryConsentLedger

    /** Un réglage accordé à une personne a changé sur un autre de mes appareils (#22123) : la fiche ouverte le relit. */
    @Inject
    lateinit var relationSockets: RelationSocketEventsManager

    /** Le téléphone injoignable des Proches (#18737) : [LocalPhoneReachabilityStore] le fournit à l'en-tête, aux avatars, aux fiches. */
    @Inject
    lateinit var phoneReachabilityStore: PhoneReachabilityStore

    @Inject
    lateinit var phoneReachabilitySettings: PhoneReachabilitySettingsGateway

    @Inject
    lateinit var phoneReachabilityConsent: PhoneReachabilityConsentLedger

    /** La vérification d'inactivité des Sangs (#18738) : [LocalInactivityStore] la fournit à l'en-tête, aux fiches, au profil. */
    @Inject
    lateinit var inactivityStore: InactivityStore

    @Inject
    lateinit var inactivitySettings: InactivitySettingsGateway

    /** « En appel » des Sangs (#18753) : [LocalPhoneCallStore] le fournit à l'en-tête, aux fiches, au profil. */
    @Inject
    lateinit var phoneCallStore: PhoneCallStore

    @Inject
    lateinit var phoneCallSettings: PhoneCallSettingsGateway

    /** L'heure locale des Amis (#18739) : [LocalLocalTimeStore] la fournit à l'en-tête d'un direct, aux fiches, au profil. */
    @Inject
    lateinit var localTimeStore: LocalTimeStore

    @Inject
    lateinit var localTimeSettings: LocalTimeSettingsGateway

    /** Le sommeil déduit des Proches (#18740) : [LocalSleepStore] le fournit à l'en-tête d'un direct, aux fiches, au profil. */
    @Inject
    lateinit var sleepStore: SleepStore

    @Inject
    lateinit var sleepSettings: SleepSettingsGateway

    @Inject
    lateinit var sleepReporting: SleepReporting

    /** Le mode de déplacement des Sangs (#18742) : [LocalMotionStore] le fournit à l'en-tête d'un direct, aux fiches, au profil. */
    @Inject
    lateinit var motionStore: MotionStore

    @Inject
    lateinit var motionSettings: MotionSettingsGateway

    @Inject
    lateinit var motionActivitySource: MotionActivitySource

    /** La distance des Sangs (#18752) : [LocalBloodDistanceStore] la fournit à l'en-tête d'un direct, aux fiches, au profil. */
    @Inject
    lateinit var bloodDistanceStore: BloodDistanceStore

    /** L'écoute partagée des Proches et des Sangs (vue Amis v2, A3) : [LocalListeningStore] la fournit à l'orbite des lignes d'ami. */
    @Inject
    lateinit var listeningStore: ListeningStore

    /** La chute détectée des Sangs (#18748) : [LocalFallStore] la fournit à l'en-tête, aux fiches, au profil. */
    @Inject
    lateinit var fallStore: FallStore

    @Inject
    lateinit var fallSettings: FallSettingsGateway

    /** « Je ne me sens pas bien » des Sangs (#18749) : [LocalUnwellStore] le fournit à l'en-tête, aux fiches, au profil. */
    @Inject
    lateinit var unwellStore: UnwellStore

    @Inject
    lateinit var unwellSettings: UnwellSettingsGateway

    /** « Dispo pour un appel » (#18743) : [LocalCallAvailabilityStore] le fournit à l'en-tête, aux fiches, au profil. */
    @Inject
    lateinit var callAvailabilityStore: CallAvailabilityStore

    @Inject
    lateinit var callAvailabilitySettings: CallAvailabilitySettingsGateway

    /** Les pas du jour des Sangs (#18750) : [LocalDailyActivityStore] le fournit à l'en-tête, aux fiches, au profil. */
    @Inject
    lateinit var dailyActivityStore: DailyActivityStore

    @Inject
    lateinit var dailyActivitySettings: DailyActivitySettingsGateway

    /** Le podomètre et le rapporteur, pour la section de « Moi » (#18750). */
    @Inject
    lateinit var stepCounterSource: StepCounterSource

    @Inject
    lateinit var dailyStepsReporting: DailyStepsReporting

    /** Le toucher d'un `circle_signal` ouvre le direct en cache, sinon le profil (#18749). */
    @Inject
    lateinit var circleSignalTap: CircleSignalTapRoute

    /** Le toucher de « Awa est dispo pour un appel » ouvre le direct en cache, sinon le profil (#18743). */
    @Inject
    lateinit var callAvailabilityTap: CallAvailabilityTapRoute

    /** Le toucher de « Tout va bien ? » répond « Je vais bien » (#18738). */
    @Inject
    lateinit var wellnessTapAnswer: WellnessTapAnswer

    /** « Appeler » sous « Dispo pour un appel ? » répond « Oui, dispo » et ouvre l'appel vers le demandeur (#25270). */
    @Inject
    lateinit var relationCheckCallBack: RelationCheckCallBackRoute

    /** Les cercles de mes liens (#20178) : [LocalAvatarCircleStore] pose la pastille en bas à gauche des avatars. */
    @Inject
    lateinit var avatarCircles: AvatarCircleStore

    /** Mes amis, que l'onglet Contact du panneau d'ajout propose de partager (#26246). */
    @Inject
    lateinit var composerFriends: SessionComposerFriends

    @Inject
    lateinit var composerFiles: SessionComposerFiles

    /** Mes stories, réels et publications, pour l'onglet Meeshy du panneau d'ajout (#24446). */
    @Inject
    lateinit var composerScenes: KernelSceneSources

    /** Le toucher de « Tu as la charge ? » ouvre la modale de la demande. */
    @Inject
    lateinit var batteryAskTap: BatteryAskTapRoute

    /** Qui a l'écran de quelle conversation ouvert : [LocalConversationViewers] le fournit aux avatars. */
    @Inject
    lateinit var conversationViewing: ConversationViewingBinding

    /** 👀 Qui épie quelle conversation : [LocalConversationPeekers] le fournit aux avatars de conversation. */
    @Inject
    lateinit var conversationPeeking: ConversationPeekingBinding

    /** Ce qui dit au serveur qu'un aperçu est à l'écran : [LocalConversationPeekReporting] le fournit aux aperçus. */
    @Inject
    lateinit var conversationPeekReporting: ConversationPeekReporting

    /** Le Picture-in-Picture de l'appel vidéo : l'activité fournit le geste, le coordinateur la règle. */
    @Inject
    lateinit var callPictureInPicture: CallPictureInPictureCoordinator

    /**
     * Le Picture-in-Picture d'une vidéo plein écran (réel, vidéo de conversation, #13814) : une instance par activité,
     * celle qu'une relance remplace emporte la sienne. L'appel passe toujours avant elle.
     */
    private lateinit var videoPictureInPicture: VideoPictureInPictureCoordinator

    /** La preuve que les extras d'appel d'un intent viennent d'une notification de Meeshy (#13504). */
    @Inject
    lateinit var launchProof: LaunchIntentProof

    /** Un lien reçu SANS session s'ouvre en lecture seule (#13464) : la carte invite à se connecter, le lien attend. */
    @Inject
    lateinit var visitorContent: VisitorContentPresenter

    @Inject
    lateinit var authRepository: AuthRepository

    /** Les liens que le graphe ne lit pas (hashtag, communauté, `/c/`, `/l/`, récentes, non lues, invitation). */
    @Inject
    lateinit var linkDispatcher: DeepLinkDispatcher

    /** La suite d'un toucher de push : ouverture sur le bus, puis notification marquée lue. */
    @Inject
    lateinit var pushTapConsumer: PushTapConsumer

    /** #21303 : le toucher de la bannière d'un autre compte enregistré passe sur ce compte avant d'ouvrir quoi que ce soit. */
    @Inject
    lateinit var otherAccountTap: OtherAccountPushTap

    @Inject
    lateinit var loginHandoffs: LoginHandoffs

    /** L'identifiant serveur de la notification dont le toucher a produit [launchRoute]. */
    private var pendingTapNotificationId: String? = null

    @Inject
    lateinit var composerSeedStore: ComposerSeedStore

    /** Le réseau du moment et « Réglages › Médias » : [LocalBubbleMediaAutoDownload] les fournit aux bulles (#14639). */
    @Inject
    lateinit var networkCondition: NetworkConditionMonitor

    @Inject
    lateinit var mediaDownloadPreferences: MediaDownloadPreferencesStore

    /** #16665 — les captures d'écran prises pendant que l'activité est visible, relayées à l'appel en cours. */
    @Inject
    lateinit var screenshotSignals: AppScreenshotSignals

    /** « Réduire les animations » pour TOUT l'arbre : le disque flottant, l'écran de démarrage et les couches de la racine vivent hors du NavHost. */
    @Inject
    lateinit var accessibilityLocals: AccessibilityLocalsProvider

    private val gameSlot = gameProfileSlot()

    private var launchRoute by mutableStateOf<String?>(null)

    /** Un lien reçu app ouverte : [MeeshyApp] le rejoue dans la navigation (les navDeepLink ne lisent que le démarrage). */
    private var warmDeepLink by mutableStateOf<Uri?>(null)

    /** Le lien en attente est celui qu'un VISITEUR a ouvert : il attend un compte, une session d'invité ne le rejoue pas. */
    private var warmDeepLinkAwaitsAccount by mutableStateOf(false)

    /** Un lien d'appel (`meeshy://call`) : une DEMANDE que [MeeshyApp] présente en confirmation, jamais un appel. */
    private var callLink by mutableStateOf<CallLinkRequest?>(null)
    private val themeViewModel: ThemeViewModel by viewModels()
    private val languageViewModel: LanguageViewModel by viewModels()

    /** #16665 — API 34+ : chaque capture d'écran va à l'appel en cours ; sous l'API 34, rien n'est inscrit. */
    private fun watchScreenshots() {
        val watcher = ScreenCaptureWatcher.forActivity(this)
        lifecycle.addObserver(watcher)
        lifecycleScope.launch { watcher.captures.collect { screenshotSignals.report() } }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Must run BEFORE super.onCreate — installs the system pre-Compose splash
        // (Theme.Meeshy.Starting) so a cold start never flashes a blank window
        // before the branded, animated MeeshySplashScreen (:sdk-ui) takes over
        // inside the Compose tree (see themes.xml + MeeshyApp.kt).
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        InboundIntentGate.admit(intent, launchProof::admits, composerSeedStore::holds)
        val restored = savedInstanceState != null
        launchRoute = LaunchRouter.onCreateRoute(launchRouteOf(intent, acts = !restored), restored)
        if (!restored) adoptPendingAccountTap()
        if (!restored) divertVisitorLink(intent, atLaunch = true)
        LaunchLinkAdoption.adopt(intent, linkDispatcher, restored)?.let { if (warmDeepLink == null) warmDeepLink = it }
        // Restaurée, l'activité relit l'intent ORIGINAL : la demande d'appel a déjà été présentée, elle ne revient pas.
        callLink = callLinkOf(intent).takeUnless { restored }
        watchScreenshots()
        callPictureInPicture.attachActivity(
            owner = this,
            supportsPip = packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE),
            enter = ::enterCallPictureInPicture,
            dismiss = { moveTaskToBack(false) },
        )
        videoPictureInPicture = VideoPictureInPictureCoordinator(
            deviceSupportsPip = packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE),
            videoCallInProgress = { callPictureInPicture.videoCallInProgress },
            enter = ::enterVideoPictureInPicture,
        )
        setContent {
            val themeMode by themeViewModel.themeMode.collectAsStateWithLifecycle()
            val languageCode by languageViewModel.languageCode.collectAsStateWithLifecycle()
            val condition by networkCondition.condition.collectAsStateWithLifecycle()
            val downloadPrefs by mediaDownloadPreferences.preferences.collectAsStateWithLifecycle()
            val bubbleMediaPolicy = remember(condition, downloadPrefs) { BubbleMediaAutoDownload(condition, downloadPrefs) }
            LocalizedContent(languageCode = languageCode) {
                MeeshyRootTheme(themeMode = themeMode, onSystemBars = ::applySystemBars) {
                    CompositionLocalProvider(
                        LocalMediaBaseUrl provides config.apiBaseUrl,
                        LocalPresenceStore provides presenceStore,
                        LocalBatteryStore provides batteryStore,
                        LocalAvatarCircleStore provides avatarCircles,
                        LocalComposerFriends provides composerFriends,
                        LocalComposerFiles provides composerFiles,
                        LocalComposerScenes provides composerScenes::source,
                        LocalBatterySettings provides batterySettings,
                        LocalBatteryAsk provides batteryAsk,
                        LocalBatteryConsentLedger provides batteryConsent,
                        LocalRelationSettingsChanges provides relationSockets.settingsChanged,
                        LocalPhoneReachabilityStore provides phoneReachabilityStore,
                        LocalPhoneReachabilitySettings provides phoneReachabilitySettings,
                        LocalPhoneReachabilityConsentLedger provides phoneReachabilityConsent,
                        LocalInactivityStore provides inactivityStore,
                        LocalInactivitySettings provides inactivitySettings,
                        LocalPhoneCallStore provides phoneCallStore,
                        LocalPhoneCallSettings provides phoneCallSettings,
                        LocalLocalTimeStore provides localTimeStore,
                        LocalLocalTimeSettings provides localTimeSettings,
                        LocalSleepStore provides sleepStore,
                        LocalSleepSettings provides sleepSettings,
                        LocalSleepReporting provides sleepReporting,
                        LocalMotionStore provides motionStore,
                        LocalMotionSettings provides motionSettings,
                        LocalMotionActivitySource provides motionActivitySource,
                        LocalBloodDistanceStore provides bloodDistanceStore,
                        LocalListeningStore provides listeningStore,
                        LocalFallStore provides fallStore,
                        LocalFallSettings provides fallSettings,
                        LocalUnwellStore provides unwellStore,
                        LocalUnwellSettings provides unwellSettings,
                        LocalCallAvailabilityStore provides callAvailabilityStore,
                        LocalCallAvailabilitySettings provides callAvailabilitySettings,
                        LocalDailyActivityStore provides dailyActivityStore,
                        LocalDailyActivitySettings provides dailyActivitySettings,
                        LocalStepCounterSource provides stepCounterSource,
                        LocalDailyStepsReporting provides dailyStepsReporting,
                        LocalConversationViewers provides conversationViewing.viewers,
                        LocalConversationPeekers provides conversationPeeking.peekers,
                        LocalConversationPeekJournal provides conversationPeeking.journal,
                        LocalConversationPeekReporting provides conversationPeekReporting,
                        // Le niveau et le rang d'un membre, posés sur sa bannière (iOS `ProfileSheetEnvironment`).
                        LocalProfileGameSlot provides gameSlot,
                        LocalVideoPictureInPicture provides videoPictureInPicture,
                        LocalBubbleMediaAutoDownload provides bubbleMediaPolicy,
                        LocalProviderMedia provides providerMedia,
                    ) {
                        accessibilityLocals.Provide {
                            ProvideRootSplash {
                                MeeshyApp(
                                    floatingButtonPositions = floatingButtonPositions,
                                    launchRoute = launchRoute,
                                    onLaunchRouteConsumed = {
                                        launchRoute = null
                                        pushTapConsumer.onNavigated(pendingTapNotificationId.also { pendingTapNotificationId = null })
                                    },
                                    warmDeepLink = warmDeepLink,
                                    warmDeepLinkAwaitsAccount = warmDeepLinkAwaitsAccount,
                                    onWarmDeepLinkHandled = {
                                        warmDeepLink = null
                                        warmDeepLinkAwaitsAccount = false
                                    },
                                    callLink = callLink,
                                    onCallLinkHandled = { callLink = null },
                                )
                            }
                            // La modale « X demande si tu as la charge » et le snackbar de la réponse : des fenêtres seules.
                            BatteryAskHost()
                            AlreadyInPhoneHost()
                        }
                    }
                }
            }
        }
    }

    private fun applySystemBars(appearance: SystemBarsAppearance) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { appearance.darkTheme },
            navigationBarStyle = SystemBarStyle.auto(NAVIGATION_SCRIM_LIGHT, NAVIGATION_SCRIM_DARK) { appearance.darkTheme },
        )
    }

    /**
     * La route de lancement d'un intent. Un lien d'e-mail a jeton (connexion, adresse, mot de passe) porte son
     * secret dans l'adresse de l'intent : la route le recueille, et l'intent est VIDE de son adresse aussitot, pour
     * que ni une restauration de l'activite ni une relecture ne rejoue un jeton a usage unique.
     */
    private fun launchRouteOf(intent: Intent, acts: Boolean = true): String? {
        MissedCallBackRequest.take(intent, launchProof::admitsMissedCallBack)?.let { request ->
            return if (acts) dialMissedCall(request) else null
        }
        RelationCheckCallBackRequest.take(intent, launchProof::admitsRelationCheckCallBack)?.let { request ->
            if (acts) callBack(request)
            return null
        }
        val extras = intent.launchExtras()
        val accountRoute = otherAccountTap.route(extras.tap.recipientUserId)
        if (accountRoute != PushAccountRoute.Active) {
            // La bannière d'un autre compte : jamais sa destination ici, jamais consommée par la session active.
            if (acts && accountRoute.leavesActiveSession) {
                val tap = PushTapExtras.data(intent)
                lifecycleScope.launch { otherAccountTap.open(accountRoute, tap) }
            }
            return null
        }
        wellnessTapAnswer.onTap(extras.tap)
        if (acts) batteryAskTap.onTap(PushTapExtras.data(intent))
        circleSignalTap.userOf(extras.tap)?.let { userId ->
            if (acts) {
                val notificationId = extras.tap.notificationId
                lifecycleScope.launch {
                    val route = circleSignalTap.route(userId)
                    pendingTapNotificationId = notificationId
                    launchRoute = route
                }
            }
            return null
        }
        callAvailabilityTap.userOf(extras.tap)?.let { userId ->
            if (acts) {
                val notificationId = extras.tap.notificationId
                lifecycleScope.launch {
                    val route = callAvailabilityTap.route(userId)
                    pendingTapNotificationId = notificationId
                    launchRoute = route
                }
            }
            return null
        }
        val tapRoute = LaunchRouter.route(extras, sessionRepository.currentUserId)
        pendingTapNotificationId = extras.tap.notificationId.takeIf { tapRoute != null && extras.callId.isNullOrBlank() }
        val route = tapRoute ?: LaunchRouter.routeForDeepLink(intent.dataString)
        if (LaunchRouter.opensWithoutSession(route)) intent.data = null
        return route
    }

    /**
     * « Rappeler » (#12273) : la bannière se retire, la route d'appel attend la session comme tout lancement, et la
     * notification de l'appel manqué se consomme une fois la route suivie (iOS `consumeTapped`).
     */
    private fun dialMissedCall(request: MissedCallBackRequest): String? {
        NotificationManagerCompat.from(this).cancel(request.bannerId)
        val launch = request.launch(getString(R.string.push_someone), authRepository.activeUserId) ?: return null
        pendingTapNotificationId = launch.consumedNotificationId
        return launch.route
    }

    /** La bannière se retire, « Oui, dispo » part, puis l'appel s'ouvre sur le direct du demandeur (sinon son profil). */
    private fun callBack(request: RelationCheckCallBackRequest) {
        NotificationManagerCompat.from(this).cancel(request.bannerId)
        val fallbackName = getString(R.string.push_someone)
        lifecycleScope.launch { launchRoute = relationCheckCallBack.route(request, fallbackName) }
    }

    /**
     * #21303 — au démarrage qui suit une bascule demandée par une bannière : sa destination s'ouvre sous le compte repris
     * (et s'y marque lue), ou la connexion se pré-remplit sur le compte nommé. Rien sous un autre compte.
     */
    private fun adoptPendingAccountTap() {
        when (val adoption = otherAccountTap.adoptPending()) {
            is PendingTapAdoption.Open -> if (launchRoute == null) {
                val extras = LaunchExtras.fromTap(adoption.data)
                launchRoute = LaunchRouter.route(extras, authRepository.activeUserId)
                pendingTapNotificationId = extras.tap.notificationId.takeIf { launchRoute != null }
            }
            is PendingTapAdoption.SignIn -> loginHandoffs.account.hold(LoginAccountIntent.Account(adoption.accountId))
            PendingTapAdoption.None -> Unit
        }
    }

    /** Un lien d'appel est une demande a usage unique : l'intent est vide de son adresse des qu'elle est recueillie. */
    private fun callLinkOf(intent: Intent): CallLinkRequest? =
        CallLinkRequest.parse(intent.dataString)?.also { intent.data = null }

    private fun enterCallPictureInPicture(): Boolean {
        val params = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(CallPictureInPicturePolicy.ASPECT_WIDTH, CallPictureInPicturePolicy.ASPECT_HEIGHT))
            .build()
        return runCatching { enterPictureInPictureMode(params) }.getOrDefault(false)
    }

    private fun enterVideoPictureInPicture(aspect: PipAspect): Boolean {
        val params = PictureInPictureParams.Builder().setAspectRatio(Rational(aspect.width, aspect.height)).build()
        return runCatching { enterPictureInPictureMode(params) }.getOrDefault(false)
    }

    @Deprecated("ComponentActivity deprecates it; every activity launch still funnels through it")
    @Suppress("DEPRECATION")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        callPictureInPicture.holdForInAppLaunch()
        videoPictureInPicture.holdForInAppLaunch()
        try {
            super.startActivityForResult(intent, requestCode, options)
        } catch (failure: RuntimeException) {
            callPictureInPicture.releaseInAppLaunch()
            videoPictureInPicture.onActivityResumed()
            throw failure
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Un seul départ, une seule fenêtre : l'appel d'abord, la vidéo plein écran ensuite.
        callPictureInPicture.onUserLeaveHint() || videoPictureInPicture.onUserLeaveHint()
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        val videoOwnsWindow = videoPictureInPicture.onPictureInPictureModeChanged(isInPictureInPictureMode)
        callPictureInPicture.setInPip(isInPictureInPictureMode && !videoOwnsWindow)
    }

    override fun onStop() {
        super.onStop()
        videoPictureInPicture.onActivityStopped()
    }

    override fun onDestroy() {
        callPictureInPicture.detachActivity(this)
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        InboundIntentGate.admit(intent, launchProof::admits, composerSeedStore::holds)
        setIntent(intent)
        launchRoute = launchRouteOf(intent)
        callLink = callLinkOf(intent)
        warmDeepLink = if (launchRoute == null && callLink == null) WarmDeepLink.replayable(intent) else null
        warmDeepLinkAwaitsAccount = false
        divertVisitorLink(intent, atLaunch = false)
        LaunchLinkAdoption.rememberReferral(intent, linkDispatcher)
    }

    /**
     * Un lien de publication, de réel ou de story reçu sans session montre son contenu public (iOS `VisitorContentPresenter`).
     * Le lien reste EN ATTENTE (`warmDeepLink`, que la racine ne rejoue qu'une fois connectée) et, au démarrage à froid,
     * l'adresse est retirée de l'intent pour que le NavHost n'ouvre pas l'écran connecté d'un visiteur.
     */
    private fun divertVisitorLink(intent: Intent, atLaunch: Boolean) {
        val request = VisitorLinkGate.divert(intent, signedIn = authRepository.isAuthenticated) ?: return
        warmDeepLink = intent.data
        warmDeepLinkAwaitsAccount = true
        if (atLaunch) intent.data = null
        visitorContent.present(request)
    }

    /**
     * Republishes the launcher's dynamic shortcuts (long-press the launcher icon)
     * from whatever is currently Room-cached — cheap, idempotent (`setDynamicShortcuts`
     * fully replaces the set), so a stale entry from a since-deleted/renamed
     * conversation self-corrects on the very next resume rather than needing a
     * dedicated live-update hook.
     */
    override fun onResume() {
        super.onResume()
        callPictureInPicture.releaseInAppLaunch()
        videoPictureInPicture.onActivityResumed()
        lifecycleScope.launch {
            DynamicShortcutsPublisher.publish(
                context = this@MainActivity,
                conversations = conversationRepository.recentCachedConversations(),
                currentUserId = sessionRepository.currentUserId,
            )
        }
    }
}

/**
 * Thin platform glue: pull the notification extras [MeeshyFcmService] set on the
 * launch/full-screen intent into the pure [LaunchExtras] the [LaunchRouter] decodes.
 * Only read AFTER [InboundIntentGate.admit] has stripped the call extras an unproven intent carried.
 */
internal fun Intent.launchExtras(): LaunchExtras {
    val (tap, routeHint) = PushTapExtras.read(this)
    return LaunchExtras(
        callId = getStringExtra(MeeshyFcmService.EXTRA_CALL_ID),
        conversationId = getStringExtra(MeeshyFcmService.EXTRA_CONVERSATION_ID),
        callerId = getStringExtra(MeeshyFcmService.EXTRA_CALLER_ID),
        callerName = getStringExtra(MeeshyFcmService.EXTRA_CALLER_NAME),
        isVideo = getBooleanExtra(MeeshyFcmService.EXTRA_IS_VIDEO, false),
        autoAnswer = getBooleanExtra(MeeshyFcmService.EXTRA_AUTO_ANSWER, false),
        isGroupConversation = getBooleanExtra(MeeshyFcmService.EXTRA_IS_GROUP_CONVERSATION, false),
        groupTitle = getStringExtra(MeeshyFcmService.EXTRA_GROUP_TITLE),
        tap = tap,
        routeHint = routeHint,
        composerSeed = getStringExtra(ComposerSeedLaunch.EXTRA_SEED),
        shortcut = getStringExtra(LaunchShortcut.EXTRA),
    )
}

/** Les voiles de la barre de navigation à trois boutons, ceux d'`enableEdgeToEdge` : clair sur un thème clair, sombre sur un sombre. */
private val NAVIGATION_SCRIM_LIGHT = Color.argb(0xE6, 0xFF, 0xFF, 0xFF)
private val NAVIGATION_SCRIM_DARK = Color.argb(0x80, 0x1B, 0x1B, 0x1B)
