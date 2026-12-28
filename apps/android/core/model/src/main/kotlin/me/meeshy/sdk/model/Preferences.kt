package me.meeshy.sdk.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import me.meeshy.sdk.model.relation.RelationAudienceChoice

/**
 * User preference models — port of PreferenceModels.swift.
 *
 * Swift's type-erased `CodableValue` is represented here by [JsonElement] for
 * the extensible `extras` maps.
 */

/** Top-level preference category — port of PreferenceCategory (PreferenceModels.swift). */
@Serializable
enum class PreferenceCategory {
    @SerialName("privacy") PRIVACY,
    @SerialName("audio") AUDIO,
    @SerialName("message") MESSAGE,
    @SerialName("notification") NOTIFICATION,
    @SerialName("video") VIDEO,
    @SerialName("document") DOCUMENT,
    @SerialName("application") APPLICATION,
}

@Serializable
enum class EncryptionPreference {
    @SerialName("disabled") DISABLED,
    @SerialName("optional") OPTIONAL,
    @SerialName("always") ALWAYS,
}

@Serializable
enum class AudioQuality {
    @SerialName("low") LOW,
    @SerialName("medium") MEDIUM,
    @SerialName("high") HIGH,
    @SerialName("lossless") LOSSLESS,
}

@Serializable
enum class TranscriptionSource {
    @SerialName("auto") AUTO,
    @SerialName("mobile") MOBILE,
    @SerialName("server") SERVER,
}

@Serializable
enum class TranslatedAudioFormat {
    @SerialName("mp3") MP3,
    @SerialName("wav") WAV,
    @SerialName("ogg") OGG,
}

@Serializable
enum class VoiceCloneQuality {
    @SerialName("fast") FAST,
    @SerialName("balanced") BALANCED,
    @SerialName("quality") QUALITY,
}

@Serializable
enum class VideoQuality {
    @SerialName("low") LOW,
    @SerialName("medium") MEDIUM,
    @SerialName("high") HIGH,
    @SerialName("auto") AUTO,
}

@Serializable
enum class VideoFrameRate {
    @SerialName("15") FPS15,
    @SerialName("24") FPS24,
    @SerialName("30") FPS30,
    @SerialName("60") FPS60,
}

@Serializable
enum class VideoResolution {
    @SerialName("480p") R480P,
    @SerialName("720p") R720P,
    @SerialName("1080p") R1080P,
    @SerialName("auto") AUTO,
}

@Serializable
enum class VideoCodec {
    @SerialName("VP8") VP8,
    @SerialName("VP9") VP9,
    @SerialName("H264") H264,
    @SerialName("H265") H265,
    @SerialName("AV1") AV1,
}

@Serializable
enum class VideoLayout {
    @SerialName("grid") GRID,
    @SerialName("speaker") SPEAKER,
    @SerialName("sidebar") SIDEBAR,
}

@Serializable
enum class SelfViewPosition {
    @SerialName("top-left") TOP_LEFT,
    @SerialName("top-right") TOP_RIGHT,
    @SerialName("bottom-left") BOTTOM_LEFT,
    @SerialName("bottom-right") BOTTOM_RIGHT,
}

@Serializable
enum class EmojiSkinTone {
    @SerialName("default") DEFAULT,
    @SerialName("light") LIGHT,
    @SerialName("medium-light") MEDIUM_LIGHT,
    @SerialName("medium") MEDIUM,
    @SerialName("medium-dark") MEDIUM_DARK,
    @SerialName("dark") DARK,
}

@Serializable
enum class FontSize {
    @SerialName("small") SMALL,
    @SerialName("medium") MEDIUM,
    @SerialName("large") LARGE,
}

@Serializable
enum class TextAlign {
    @SerialName("left") LEFT,
    @SerialName("center") CENTER,
    @SerialName("right") RIGHT,
}

@Serializable
enum class AppThemeMode {
    @SerialName("light") LIGHT,
    @SerialName("dark") DARK,
    @SerialName("auto") AUTO,
}

@Serializable
enum class LineHeight {
    @SerialName("tight") TIGHT,
    @SerialName("normal") NORMAL,
    @SerialName("relaxed") RELAXED,
    @SerialName("loose") LOOSE,
}

@Serializable
enum class SidebarPosition {
    @SerialName("left") LEFT,
    @SerialName("right") RIGHT,
}

@Serializable
enum class DndDay {
    @SerialName("mon") MON,
    @SerialName("tue") TUE,
    @SerialName("wed") WED,
    @SerialName("thu") THU,
    @SerialName("fri") FRI,
    @SerialName("sat") SAT,
    @SerialName("sun") SUN,
}

/**
 * Privacy preferences — port of PrivacyPreferences (PreferenceModels.swift).
 *
 * [acceptCallsFromNonContacts] is the CANONICAL gateway key (`PrivacyPreferenceSchema`, #8073) and
 * is OPT-OUT: every caller can ring unless the user turns the switch off, in which case only
 * accepted friends ring. The former Android alias `allowCallsFromNonContacts` is retired — the
 * gateway no longer reads it, and the tolerant decoder ([privacyPreferencesFromJson]) recognises
 * it only to leave it out. [notifyContactsOnReturn] (#8285) is opt-OUT too, and so is
 * [attachCityToPublications] (« Joindre ma ville à mes publications », announced by the CGU).
 */
@Serializable
data class PrivacyPreferences(
    val showOnlineStatus: Boolean = true,
    val showLastSeen: Boolean = true,
    val showReadReceipts: Boolean = true,
    val showTypingIndicator: Boolean = true,
    val allowContactRequests: Boolean = true,
    val allowGroupInvites: Boolean = true,
    val acceptCallsFromNonContacts: Boolean = true,
    val saveMediaToGallery: Boolean = false,
    // #4578 — gardée par un consentement : jamais vraie par défaut.
    val allowAnalytics: Boolean = false,
    val shareUsageData: Boolean = false,
    val blockScreenshots: Boolean = false,
    val hideProfileFromSearch: Boolean = false,
    val notifyContactsOnReturn: Boolean = true,
    val attachCityToPublications: Boolean = true,
    val encryptionPreference: EncryptionPreference = EncryptionPreference.OPTIONAL,
    val autoEncryptNewConversations: Boolean = false,
    val showEncryptionStatus: Boolean = true,
    val warnOnUnencrypted: Boolean = false,
    val extras: Map<String, JsonElement> = emptyMap(),
)

/** Audio preferences — port of AudioPreferences (PreferenceModels.swift). */
@Serializable
data class AudioPreferences(
    val transcriptionEnabled: Boolean = true,
    val transcriptionSource: TranscriptionSource = TranscriptionSource.AUTO,
    val autoTranscribeIncoming: Boolean = true,
    val audioTranslationEnabled: Boolean = true,
    val translatedAudioFormat: TranslatedAudioFormat = TranslatedAudioFormat.MP3,
    val ttsEnabled: Boolean = true,
    val ttsVoice: String? = null,
    val ttsSpeed: Double = 1.0,
    val ttsPitch: Double = 1.0,
    val audioQuality: AudioQuality = AudioQuality.HIGH,
    val noiseSuppression: Boolean = true,
    val echoCancellation: Boolean = true,
    val voiceProfileEnabled: Boolean = false,
    val voiceCloneQuality: VoiceCloneQuality = VoiceCloneQuality.BALANCED,
    val extras: Map<String, JsonElement> = emptyMap(),
)

/** Message composition preferences — port of MessagePreferences (PreferenceModels.swift). */
@Serializable
data class MessagePreferences(
    val sendOnEnter: Boolean = true,
    val showFormattingToolbar: Boolean = true,
    val enableMarkdown: Boolean = true,
    val enableEmoji: Boolean = true,
    val emojiSkinTone: EmojiSkinTone = EmojiSkinTone.DEFAULT,
    val autoCorrectEnabled: Boolean = false,
    val spellCheckEnabled: Boolean = true,
    val linkPreviewEnabled: Boolean = true,
    val imagePreviewEnabled: Boolean = true,
    val saveDrafts: Boolean = true,
    val draftExpirationDays: Int = 30,
    val defaultFontSize: FontSize = FontSize.MEDIUM,
    val defaultTextAlign: TextAlign = TextAlign.LEFT,
    val autoTranslateIncoming: Boolean = false,
    val autoTranslateLanguages: List<String> = emptyList(),
    val maxCharacterLimit: Int = 5000,
    /** Les réponses suggérées au-dessus du compositeur (D4 #22886, #22911) : activées par défaut, absentes ⇒ activées. */
    val suggestedRepliesEnabled: Boolean = true,
    val extras: Map<String, JsonElement> = emptyMap(),
)

/** Notification preferences — port of UserNotificationPreferences (PreferenceModels.swift). */
@Serializable
data class UserNotificationPreferences(
    val pushEnabled: Boolean = true,
    val emailEnabled: Boolean = true,
    val soundEnabled: Boolean = true,
    val vibrationEnabled: Boolean = true,
    val newMessageEnabled: Boolean = true,
    val missedCallEnabled: Boolean = true,
    val callsEnabled: Boolean = true,
    val voicemailEnabled: Boolean = true,
    val systemEnabled: Boolean = true,
    val conversationEnabled: Boolean = true,
    val replyEnabled: Boolean = true,
    val mentionEnabled: Boolean = true,
    val reactionEnabled: Boolean = true,
    val contactRequestEnabled: Boolean = true,
    val groupInviteEnabled: Boolean = true,
    val memberJoinedEnabled: Boolean = true,
    val memberLeftEnabled: Boolean = true,
    val postLikeEnabled: Boolean = true,
    val postCommentEnabled: Boolean = true,
    val postRepostEnabled: Boolean = true,
    val storyReactionEnabled: Boolean = true,
    val commentReplyEnabled: Boolean = true,
    val commentLikeEnabled: Boolean = true,
    val friendContentEnabled: Boolean = true,
    // #8285 — « Quand un contact revient sur Meeshy » (`contact_recently_active`).
    val contactActivityEnabled: Boolean = true,
    // #9490 — « Jeu » (`game_duo_invited`, `game_duo_accepted`, `game_league_result`, `game_season_step`,
    // `game_mission_window`, `game_flame_evening`).
    val gameEnabled: Boolean = true,
    // #18834 — « Recevoir des Bring » (`notification.bringEnabled`, obéi par `BringService`), absente = reçu.
    val bringEnabled: Boolean = true,
    // #20707 — « Recevoir le talkie » (`notification.talkieEnabled`, obéi par `talkieGate`), absente = reçu.
    val talkieEnabled: Boolean = true,
    // #17989 — « Recevoir les invitations « ensemble » » (`notification.togetherEnabled`, obéi par `togetherReception`), absente = reçu.
    val togetherEnabled: Boolean = true,
    // #14147 — « La batterie de mes Proches et de mes Sangs » (`device_battery`).
    val deviceBatteryEnabled: Boolean = true,
    // #18737 — « Téléphone injoignable de mes Proches » (`device_unreachable`).
    val deviceUnreachableEnabled: Boolean = true,
    // #20540 — « Quand un Sang s'approche » (`blood_proximity`), absente = reçue.
    val bloodProximityEnabled: Boolean = true,
    val dndEnabled: Boolean = false,
    val dndStartTime: String = "22:00",
    val dndEndTime: String = "08:00",
    val dndDays: List<DndDay> = emptyList(),
    // GW7 — minutes à AJOUTER à l'UTC pour obtenir l'heure locale (Tokyo = 540, New York été = -240) :
    // la passerelle évalue la fenêtre DND dans l'heure LOCALE. 0 = UTC (comportement historique).
    val dndUtcOffsetMinutes: Int = 0,
    val showPreview: Boolean = true,
    val showSenderName: Boolean = true,
    val groupNotifications: Boolean = true,
    val notificationBadgeEnabled: Boolean = true,
    // #14064 — « Qui est prévenu » : les crans d'entourage RÉGLÉS ou SERVIS, une clé plate par action
    // (`circlePublicationPost`…) ; une clé absente vaut le défaut de sa famille (`CircleNotify.valueOf`).
    val circleAudience: Map<String, RelationAudienceChoice> = emptyMap(),
    val extras: Map<String, JsonElement> = emptyMap(),
)

/** Video call preferences — port of VideoPreferences (PreferenceModels.swift). */
@Serializable
data class VideoPreferences(
    val videoQuality: VideoQuality = VideoQuality.AUTO,
    val videoBitrate: Int? = null,
    val videoFrameRate: VideoFrameRate = VideoFrameRate.FPS30,
    val videoResolution: VideoResolution = VideoResolution.AUTO,
    val videoCodec: VideoCodec = VideoCodec.VP8,
    val defaultCamera: String? = null,
    val mirrorLocalVideo: Boolean = true,
    val videoLayout: VideoLayout = VideoLayout.SPEAKER,
    val showSelfView: Boolean = true,
    val selfViewPosition: SelfViewPosition = SelfViewPosition.BOTTOM_RIGHT,
    val backgroundBlurEnabled: Boolean = false,
    val virtualBackgroundEnabled: Boolean = false,
    val virtualBackgroundUrl: String? = null,
    val hardwareAccelerationEnabled: Boolean = true,
    val adaptiveBitrateEnabled: Boolean = true,
    val autoStartVideo: Boolean = true,
    val autoMuteOnJoin: Boolean = false,
    val extras: Map<String, JsonElement> = emptyMap(),
)

/** Document/media handling preferences — port of DocumentPreferences (PreferenceModels.swift). */
@Serializable
data class DocumentPreferences(
    val autoDownloadEnabled: Boolean = false,
    val autoDownloadOnWifi: Boolean = true,
    val autoDownloadMaxSize: Int = 10,
    val downloadPath: String? = null,
    val inlinePreviewEnabled: Boolean = true,
    val previewPdfEnabled: Boolean = true,
    val previewImagesEnabled: Boolean = true,
    val previewVideosEnabled: Boolean = true,
    val storageQuota: Int = 5000,
    val autoDeleteOldFiles: Boolean = false,
    val fileRetentionDays: Int = 90,
    val compressImagesOnUpload: Boolean = false,
    val imageCompressionQuality: Int = 85,
    val allowedFileTypes: List<String> = emptyList(),
    val scanFilesForMalware: Boolean = true,
    val allowExternalLinks: Boolean = true,
    val extras: Map<String, JsonElement> = emptyMap(),
)

/**
 * Application/appearance preferences — port of ApplicationPreferences (PreferenceModels.swift).
 *
 * The five `…ConsentAt` / `voiceCloningEnabledAt` stamps are READ-ONLY (#6624): the gateway declares
 * them `z.never` in `ApplicationPreferenceSchema` since #4180, so a single one in a PATCH body
 * refuses the WHOLE category with a 400. Only the `User` column is authoritative — written by
 * `PUT /me/consents/{purpose}` — and the stamps here are what a read brought back. A block leaves the
 * device through [toSyncJson], which drops them.
 */
@Serializable
data class ApplicationPreferences(
    val theme: AppThemeMode = AppThemeMode.AUTO,
    val accentColor: String = "blue",
    val interfaceLanguage: String = "en",
    val fontSize: FontSize = FontSize.MEDIUM,
    val fontFamily: String = "inter",
    val lineHeight: LineHeight = LineHeight.NORMAL,
    val compactMode: Boolean = false,
    val sidebarPosition: SidebarPosition = SidebarPosition.LEFT,
    val showAvatars: Boolean = true,
    val animationsEnabled: Boolean = true,
    val reducedMotion: Boolean = false,
    val highContrastMode: Boolean = false,
    val screenReaderOptimized: Boolean = false,
    val keyboardShortcutsEnabled: Boolean = true,
    val tutorialsCompleted: List<String> = emptyList(),
    val betaFeaturesEnabled: Boolean = false,
    // #4578 — gardée par un consentement : jamais vraie par défaut.
    val telemetryEnabled: Boolean = false,
    /** `original` | `translated` ; absent = la personne n'a rien choisi, et l'original s'affiche (#26314). */
    val translationDisplay: String? = null,
    /** La langue vers laquelle ce mode traduit : celle de l'interface au moment du réglage. */
    val translationLanguage: String? = null,
    val dataProcessingConsentAt: String? = null,
    val voiceDataConsentAt: String? = null,
    val voiceProfileConsentAt: String? = null,
    val voiceCloningConsentAt: String? = null,
    val voiceCloningEnabledAt: String? = null,
    val extras: Map<String, JsonElement> = emptyMap(),
)

/** Aggregate user preferences wrapper — port of UserPreferences (PreferenceModels.swift). */
@Serializable
data class UserPreferences(
    val privacy: PrivacyPreferences = PrivacyPreferences(),
    val audio: AudioPreferences = AudioPreferences(),
    val message: MessagePreferences = MessagePreferences(),
    val notification: UserNotificationPreferences = UserNotificationPreferences(),
    val video: VideoPreferences = VideoPreferences(),
    val document: DocumentPreferences = DocumentPreferences(),
    val application: ApplicationPreferences = ApplicationPreferences(),
)
