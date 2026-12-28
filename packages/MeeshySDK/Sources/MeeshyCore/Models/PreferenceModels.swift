import Foundation

// MARK: - Privacy Preferences

public struct PrivacyPreferences: Codable, Equatable, Sendable {
    public var showOnlineStatus: Bool
    public var showLastSeen: Bool
    public var showReadReceipts: Bool
    public var showTypingIndicator: Bool
    public var allowContactRequests: Bool
    public var allowGroupInvites: Bool
    public var acceptCallsFromNonContacts: Bool
    public var saveMediaToGallery: Bool
    public var allowAnalytics: Bool
    public var shareUsageData: Bool
    public var blockScreenshots: Bool
    public var hideProfileFromSearch: Bool
    /// Prévenir mes amis et les porteurs de mon numéro/e-mail que je reviens sur
    /// Meeshy (« X était sur Meeshy récemment », #8285). Activé par défaut ; la
    /// passerelle ne l'émet jamais si `showOnlineStatus` est coupé.
    public var notifyContactsOnReturn: Bool
    /// Joindre la VILLE d'origine à mes publications (spec « ville des publications » § 1, `privacy.attachCityToPublications`).
    /// Activé par défaut, annoncé par les CGU ; coupé, le client n'envoie rien et la passerelle ignore toute origine.
    public var attachCityToPublications: Bool
    public var encryptionPreference: EncryptionPreference
    public var autoEncryptNewConversations: Bool
    public var showEncryptionStatus: Bool
    public var warnOnUnencrypted: Bool
    /// Les quatre clés de trace du mode fantôme (#25120). `nil` = jamais réglée : elle HÉRITE (`sharesTrace`) et ne
    /// part pas sur le fil, pour que la passerelle garde ce qu'elle porte déjà. Ne jamais leur donner de défaut.
    public var showDeliveryReceipts: Bool?
    public var showStoryViews: Bool?
    public var showConversationPresence: Bool?
    public var showMediaConsumption: Bool?
    public var extras: [String: CodableValue]

    public static let defaults = PrivacyPreferences(
        showOnlineStatus: true, showLastSeen: true, showReadReceipts: true,
        showTypingIndicator: true, allowContactRequests: true, allowGroupInvites: true,
        acceptCallsFromNonContacts: true, saveMediaToGallery: false, allowAnalytics: false,
        shareUsageData: false, blockScreenshots: false, hideProfileFromSearch: false,
        notifyContactsOnReturn: true, attachCityToPublications: true,
        encryptionPreference: .optional, autoEncryptNewConversations: false,
        showEncryptionStatus: true, warnOnUnencrypted: false, extras: [:]
    )

    public init(
        showOnlineStatus: Bool = true, showLastSeen: Bool = true, showReadReceipts: Bool = true,
        showTypingIndicator: Bool = true, allowContactRequests: Bool = true, allowGroupInvites: Bool = true,
        acceptCallsFromNonContacts: Bool = true, saveMediaToGallery: Bool = false, allowAnalytics: Bool = false,
        shareUsageData: Bool = false, blockScreenshots: Bool = false, hideProfileFromSearch: Bool = false,
        notifyContactsOnReturn: Bool = true, attachCityToPublications: Bool = true,
        encryptionPreference: EncryptionPreference = .optional, autoEncryptNewConversations: Bool = false,
        showEncryptionStatus: Bool = true, warnOnUnencrypted: Bool = false,
        showDeliveryReceipts: Bool? = nil, showStoryViews: Bool? = nil,
        showConversationPresence: Bool? = nil, showMediaConsumption: Bool? = nil,
        extras: [String: CodableValue] = [:]
    ) {
        self.showOnlineStatus = showOnlineStatus; self.showLastSeen = showLastSeen
        self.showReadReceipts = showReadReceipts; self.showTypingIndicator = showTypingIndicator
        self.allowContactRequests = allowContactRequests; self.allowGroupInvites = allowGroupInvites
        self.acceptCallsFromNonContacts = acceptCallsFromNonContacts; self.saveMediaToGallery = saveMediaToGallery
        self.allowAnalytics = allowAnalytics; self.shareUsageData = shareUsageData
        self.blockScreenshots = blockScreenshots; self.hideProfileFromSearch = hideProfileFromSearch
        self.notifyContactsOnReturn = notifyContactsOnReturn
        self.attachCityToPublications = attachCityToPublications
        self.encryptionPreference = encryptionPreference; self.autoEncryptNewConversations = autoEncryptNewConversations
        self.showEncryptionStatus = showEncryptionStatus; self.warnOnUnencrypted = warnOnUnencrypted
        self.showDeliveryReceipts = showDeliveryReceipts; self.showStoryViews = showStoryViews
        self.showConversationPresence = showConversationPresence; self.showMediaConsumption = showMediaConsumption
        self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case showOnlineStatus, showLastSeen, showReadReceipts, showTypingIndicator
        case allowContactRequests, allowGroupInvites, acceptCallsFromNonContacts
        case saveMediaToGallery, allowAnalytics, shareUsageData
        case blockScreenshots, hideProfileFromSearch, notifyContactsOnReturn, attachCityToPublications
        case encryptionPreference, autoEncryptNewConversations, showEncryptionStatus, warnOnUnencrypted
        case showDeliveryReceipts, showStoryViews, showConversationPresence, showMediaConsumption
        case extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        showOnlineStatus = try c.decodeIfPresent(Bool.self, forKey: .showOnlineStatus) ?? Self.defaults.showOnlineStatus
        showLastSeen = try c.decodeIfPresent(Bool.self, forKey: .showLastSeen) ?? Self.defaults.showLastSeen
        showReadReceipts = try c.decodeIfPresent(Bool.self, forKey: .showReadReceipts) ?? Self.defaults.showReadReceipts
        showTypingIndicator = try c.decodeIfPresent(Bool.self, forKey: .showTypingIndicator) ?? Self.defaults.showTypingIndicator
        allowContactRequests = try c.decodeIfPresent(Bool.self, forKey: .allowContactRequests) ?? Self.defaults.allowContactRequests
        allowGroupInvites = try c.decodeIfPresent(Bool.self, forKey: .allowGroupInvites) ?? Self.defaults.allowGroupInvites
        acceptCallsFromNonContacts = try c.decodeIfPresent(Bool.self, forKey: .acceptCallsFromNonContacts) ?? Self.defaults.acceptCallsFromNonContacts
        saveMediaToGallery = try c.decodeIfPresent(Bool.self, forKey: .saveMediaToGallery) ?? Self.defaults.saveMediaToGallery
        allowAnalytics = try c.decodeIfPresent(Bool.self, forKey: .allowAnalytics) ?? Self.defaults.allowAnalytics
        shareUsageData = try c.decodeIfPresent(Bool.self, forKey: .shareUsageData) ?? Self.defaults.shareUsageData
        blockScreenshots = try c.decodeIfPresent(Bool.self, forKey: .blockScreenshots) ?? Self.defaults.blockScreenshots
        hideProfileFromSearch = try c.decodeIfPresent(Bool.self, forKey: .hideProfileFromSearch) ?? Self.defaults.hideProfileFromSearch
        notifyContactsOnReturn = try c.decodeIfPresent(Bool.self, forKey: .notifyContactsOnReturn) ?? Self.defaults.notifyContactsOnReturn
        attachCityToPublications = try c.decodeIfPresent(Bool.self, forKey: .attachCityToPublications) ?? Self.defaults.attachCityToPublications
        encryptionPreference = try c.decodeIfPresent(EncryptionPreference.self, forKey: .encryptionPreference) ?? Self.defaults.encryptionPreference
        autoEncryptNewConversations = try c.decodeIfPresent(Bool.self, forKey: .autoEncryptNewConversations) ?? Self.defaults.autoEncryptNewConversations
        showEncryptionStatus = try c.decodeIfPresent(Bool.self, forKey: .showEncryptionStatus) ?? Self.defaults.showEncryptionStatus
        warnOnUnencrypted = try c.decodeIfPresent(Bool.self, forKey: .warnOnUnencrypted) ?? Self.defaults.warnOnUnencrypted
        showDeliveryReceipts = try c.decodeIfPresent(Bool.self, forKey: .showDeliveryReceipts)
        showStoryViews = try c.decodeIfPresent(Bool.self, forKey: .showStoryViews)
        showConversationPresence = try c.decodeIfPresent(Bool.self, forKey: .showConversationPresence)
        showMediaConsumption = try c.decodeIfPresent(Bool.self, forKey: .showMediaConsumption)
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }
}

// MARK: - Message Preferences

public struct MessagePreferences: Codable, Equatable, Sendable {
    public var sendOnEnter: Bool
    public var showFormattingToolbar: Bool
    public var enableMarkdown: Bool
    public var enableEmoji: Bool
    public var emojiSkinTone: EmojiSkinTone
    public var autoCorrectEnabled: Bool
    public var spellCheckEnabled: Bool
    public var linkPreviewEnabled: Bool
    public var imagePreviewEnabled: Bool
    public var saveDrafts: Bool
    public var draftExpirationDays: Int
    public var defaultFontSize: FontSize
    public var defaultTextAlign: TextAlign
    public var autoTranslateIncoming: Bool
    public var autoTranslateLanguages: [String]
    public var maxCharacterLimit: Int
    /// Réponses suggérées au-dessus du composer de conversation (D4, #22886, #22911) : activées par défaut, et un
    /// document qui ne les nomme pas vaut « activé ». Préférence de la PERSONNE, synchronisée entre ses appareils ;
    /// les suggestions naissent et meurent sur l'appareil. Les commentaires auront leur propre réglage (#22921).
    public var suggestedRepliesEnabled: Bool
    public var extras: [String: CodableValue]

    public static let defaults = MessagePreferences(
        sendOnEnter: true, showFormattingToolbar: true, enableMarkdown: true, enableEmoji: true,
        emojiSkinTone: .default, autoCorrectEnabled: false, spellCheckEnabled: true,
        linkPreviewEnabled: true, imagePreviewEnabled: true, saveDrafts: true,
        draftExpirationDays: 30, defaultFontSize: .medium, defaultTextAlign: .left,
        autoTranslateIncoming: false, autoTranslateLanguages: [], maxCharacterLimit: 5000,
        suggestedRepliesEnabled: true, extras: [:]
    )

    public init(
        sendOnEnter: Bool = true, showFormattingToolbar: Bool = true, enableMarkdown: Bool = true,
        enableEmoji: Bool = true, emojiSkinTone: EmojiSkinTone = .default,
        autoCorrectEnabled: Bool = false, spellCheckEnabled: Bool = true,
        linkPreviewEnabled: Bool = true, imagePreviewEnabled: Bool = true,
        saveDrafts: Bool = true, draftExpirationDays: Int = 30,
        defaultFontSize: FontSize = .medium, defaultTextAlign: TextAlign = .left,
        autoTranslateIncoming: Bool = false, autoTranslateLanguages: [String] = [],
        maxCharacterLimit: Int = 5000, suggestedRepliesEnabled: Bool = true,
        extras: [String: CodableValue] = [:]
    ) {
        self.sendOnEnter = sendOnEnter; self.showFormattingToolbar = showFormattingToolbar
        self.enableMarkdown = enableMarkdown; self.enableEmoji = enableEmoji
        self.emojiSkinTone = emojiSkinTone; self.autoCorrectEnabled = autoCorrectEnabled
        self.spellCheckEnabled = spellCheckEnabled; self.linkPreviewEnabled = linkPreviewEnabled
        self.imagePreviewEnabled = imagePreviewEnabled; self.saveDrafts = saveDrafts
        self.draftExpirationDays = draftExpirationDays; self.defaultFontSize = defaultFontSize
        self.defaultTextAlign = defaultTextAlign; self.autoTranslateIncoming = autoTranslateIncoming
        self.autoTranslateLanguages = autoTranslateLanguages; self.maxCharacterLimit = maxCharacterLimit
        self.suggestedRepliesEnabled = suggestedRepliesEnabled
        self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case sendOnEnter, showFormattingToolbar, enableMarkdown, enableEmoji, emojiSkinTone
        case autoCorrectEnabled, spellCheckEnabled, linkPreviewEnabled, imagePreviewEnabled
        case saveDrafts, draftExpirationDays, defaultFontSize, defaultTextAlign
        case autoTranslateIncoming, autoTranslateLanguages, maxCharacterLimit, suggestedRepliesEnabled, extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        sendOnEnter = try c.decodeIfPresent(Bool.self, forKey: .sendOnEnter) ?? Self.defaults.sendOnEnter
        showFormattingToolbar = try c.decodeIfPresent(Bool.self, forKey: .showFormattingToolbar) ?? Self.defaults.showFormattingToolbar
        enableMarkdown = try c.decodeIfPresent(Bool.self, forKey: .enableMarkdown) ?? Self.defaults.enableMarkdown
        enableEmoji = try c.decodeIfPresent(Bool.self, forKey: .enableEmoji) ?? Self.defaults.enableEmoji
        emojiSkinTone = try c.decodeIfPresent(EmojiSkinTone.self, forKey: .emojiSkinTone) ?? Self.defaults.emojiSkinTone
        autoCorrectEnabled = try c.decodeIfPresent(Bool.self, forKey: .autoCorrectEnabled) ?? Self.defaults.autoCorrectEnabled
        spellCheckEnabled = try c.decodeIfPresent(Bool.self, forKey: .spellCheckEnabled) ?? Self.defaults.spellCheckEnabled
        linkPreviewEnabled = try c.decodeIfPresent(Bool.self, forKey: .linkPreviewEnabled) ?? Self.defaults.linkPreviewEnabled
        imagePreviewEnabled = try c.decodeIfPresent(Bool.self, forKey: .imagePreviewEnabled) ?? Self.defaults.imagePreviewEnabled
        saveDrafts = try c.decodeIfPresent(Bool.self, forKey: .saveDrafts) ?? Self.defaults.saveDrafts
        draftExpirationDays = try c.decodeIfPresent(Int.self, forKey: .draftExpirationDays) ?? Self.defaults.draftExpirationDays
        defaultFontSize = try c.decodeIfPresent(FontSize.self, forKey: .defaultFontSize) ?? Self.defaults.defaultFontSize
        defaultTextAlign = try c.decodeIfPresent(TextAlign.self, forKey: .defaultTextAlign) ?? Self.defaults.defaultTextAlign
        autoTranslateIncoming = try c.decodeIfPresent(Bool.self, forKey: .autoTranslateIncoming) ?? Self.defaults.autoTranslateIncoming
        autoTranslateLanguages = try c.decodeIfPresent([String].self, forKey: .autoTranslateLanguages) ?? Self.defaults.autoTranslateLanguages
        maxCharacterLimit = try c.decodeIfPresent(Int.self, forKey: .maxCharacterLimit) ?? Self.defaults.maxCharacterLimit
        suggestedRepliesEnabled = try c.decodeIfPresent(Bool.self, forKey: .suggestedRepliesEnabled)
            ?? Self.defaults.suggestedRepliesEnabled
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }
}

// MARK: - Application Preferences

public struct ApplicationPreferences: Codable, Equatable, Sendable {
    public var theme: AppThemeMode
    public var accentColor: String
    public var interfaceLanguage: String
    public var fontSize: FontSize
    public var fontFamily: String
    public var lineHeight: LineHeight
    public var compactMode: Bool
    public var sidebarPosition: SidebarPosition
    public var showAvatars: Bool
    public var animationsEnabled: Bool
    public var reducedMotion: Bool
    public var highContrastMode: Bool
    public var screenReaderOptimized: Bool
    public var keyboardShortcutsEnabled: Bool
    public var tutorialsCompleted: [String]
    public var betaFeaturesEnabled: Bool
    public var telemetryEnabled: Bool

    /// Consentements données/voix — LECTURE SEULE, jamais ENCODÉS (#6624).
    ///
    /// La passerelle les déclare `z.never` dans `ApplicationPreferenceSchema`
    /// depuis #4180 : un seul d'entre eux dans le corps de
    /// `PATCH /me/preferences/application` refuse la catégorie ENTIÈRE en 400.
    /// Un blob stocké avant #4180 peut encore les servir en lecture, d'où leur
    /// décodage ; mais seule la colonne `User` fait foi, écrite par
    /// `PUT /me/consents/{purpose}` (`ConsentService`), et ils ne sont la
    /// source d'aucun consentement côté client.
    public var dataProcessingConsentAt: String?
    public var voiceDataConsentAt: String?
    public var voiceProfileConsentAt: String?
    public var voiceCloningConsentAt: String?
    public var voiceCloningEnabledAt: String?

    /// Traduire automatiquement (#26314) : `translated`, `original`, ou `nil` tant que la personne n'a rien choisi.
    /// Gardé BRUT : une valeur inconnue se lit « original » et ne se réécrit pas.
    public var translationDisplay: String?
    /// La langue d'interface au moment du réglage.
    public var translationLanguage: String?

    public var extras: [String: CodableValue]

    public static let defaults = ApplicationPreferences(
        theme: .auto, accentColor: "blue", interfaceLanguage: "en",
        fontSize: .medium, fontFamily: "inter", lineHeight: .normal,
        compactMode: false, sidebarPosition: .left, showAvatars: true,
        animationsEnabled: true, reducedMotion: false,
        highContrastMode: false, screenReaderOptimized: false, keyboardShortcutsEnabled: true,
        tutorialsCompleted: [], betaFeaturesEnabled: false, telemetryEnabled: false, extras: [:]
    )

    public init(
        theme: AppThemeMode = .auto, accentColor: String = "blue", interfaceLanguage: String = "en",
        fontSize: FontSize = .medium, fontFamily: String = "inter", lineHeight: LineHeight = .normal,
        compactMode: Bool = false, sidebarPosition: SidebarPosition = .left, showAvatars: Bool = true,
        animationsEnabled: Bool = true, reducedMotion: Bool = false,
        highContrastMode: Bool = false, screenReaderOptimized: Bool = false, keyboardShortcutsEnabled: Bool = true,
        tutorialsCompleted: [String] = [], betaFeaturesEnabled: Bool = false, telemetryEnabled: Bool = false,
        dataProcessingConsentAt: String? = nil, voiceDataConsentAt: String? = nil,
        voiceProfileConsentAt: String? = nil, voiceCloningConsentAt: String? = nil,
        voiceCloningEnabledAt: String? = nil,
        translationDisplay: String? = nil, translationLanguage: String? = nil,
        extras: [String: CodableValue] = [:]
    ) {
        self.translationDisplay = translationDisplay; self.translationLanguage = translationLanguage
        self.theme = theme; self.accentColor = accentColor; self.interfaceLanguage = interfaceLanguage
        self.fontSize = fontSize; self.fontFamily = fontFamily; self.lineHeight = lineHeight
        self.compactMode = compactMode; self.sidebarPosition = sidebarPosition; self.showAvatars = showAvatars
        self.animationsEnabled = animationsEnabled; self.reducedMotion = reducedMotion
        self.highContrastMode = highContrastMode; self.screenReaderOptimized = screenReaderOptimized
        self.keyboardShortcutsEnabled = keyboardShortcutsEnabled; self.tutorialsCompleted = tutorialsCompleted
        self.betaFeaturesEnabled = betaFeaturesEnabled; self.telemetryEnabled = telemetryEnabled
        self.dataProcessingConsentAt = dataProcessingConsentAt; self.voiceDataConsentAt = voiceDataConsentAt
        self.voiceProfileConsentAt = voiceProfileConsentAt; self.voiceCloningConsentAt = voiceCloningConsentAt
        self.voiceCloningEnabledAt = voiceCloningEnabledAt
        self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case theme, accentColor, interfaceLanguage, fontSize, fontFamily, lineHeight
        case compactMode, sidebarPosition, showAvatars, animationsEnabled, reducedMotion
        case highContrastMode, screenReaderOptimized, keyboardShortcutsEnabled
        case tutorialsCompleted, betaFeaturesEnabled, telemetryEnabled
        case dataProcessingConsentAt, voiceDataConsentAt, voiceProfileConsentAt
        case voiceCloningConsentAt, voiceCloningEnabledAt
        case translationDisplay, translationLanguage
        case extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        theme = try c.decodeIfPresent(AppThemeMode.self, forKey: .theme) ?? Self.defaults.theme
        accentColor = try c.decodeIfPresent(String.self, forKey: .accentColor) ?? Self.defaults.accentColor
        interfaceLanguage = try c.decodeIfPresent(String.self, forKey: .interfaceLanguage) ?? Self.defaults.interfaceLanguage
        fontSize = try c.decodeIfPresent(FontSize.self, forKey: .fontSize) ?? Self.defaults.fontSize
        fontFamily = try c.decodeIfPresent(String.self, forKey: .fontFamily) ?? Self.defaults.fontFamily
        lineHeight = try c.decodeIfPresent(LineHeight.self, forKey: .lineHeight) ?? Self.defaults.lineHeight
        compactMode = try c.decodeIfPresent(Bool.self, forKey: .compactMode) ?? Self.defaults.compactMode
        sidebarPosition = try c.decodeIfPresent(SidebarPosition.self, forKey: .sidebarPosition) ?? Self.defaults.sidebarPosition
        showAvatars = try c.decodeIfPresent(Bool.self, forKey: .showAvatars) ?? Self.defaults.showAvatars
        animationsEnabled = try c.decodeIfPresent(Bool.self, forKey: .animationsEnabled) ?? Self.defaults.animationsEnabled
        reducedMotion = try c.decodeIfPresent(Bool.self, forKey: .reducedMotion) ?? Self.defaults.reducedMotion
        highContrastMode = try c.decodeIfPresent(Bool.self, forKey: .highContrastMode) ?? Self.defaults.highContrastMode
        screenReaderOptimized = try c.decodeIfPresent(Bool.self, forKey: .screenReaderOptimized) ?? Self.defaults.screenReaderOptimized
        keyboardShortcutsEnabled = try c.decodeIfPresent(Bool.self, forKey: .keyboardShortcutsEnabled) ?? Self.defaults.keyboardShortcutsEnabled
        tutorialsCompleted = try c.decodeIfPresent([String].self, forKey: .tutorialsCompleted) ?? Self.defaults.tutorialsCompleted
        betaFeaturesEnabled = try c.decodeIfPresent(Bool.self, forKey: .betaFeaturesEnabled) ?? Self.defaults.betaFeaturesEnabled
        telemetryEnabled = try c.decodeIfPresent(Bool.self, forKey: .telemetryEnabled) ?? Self.defaults.telemetryEnabled
        dataProcessingConsentAt = try c.decodeIfPresent(String.self, forKey: .dataProcessingConsentAt)
        voiceDataConsentAt = try c.decodeIfPresent(String.self, forKey: .voiceDataConsentAt)
        voiceProfileConsentAt = try c.decodeIfPresent(String.self, forKey: .voiceProfileConsentAt)
        voiceCloningConsentAt = try c.decodeIfPresent(String.self, forKey: .voiceCloningConsentAt)
        voiceCloningEnabledAt = try c.decodeIfPresent(String.self, forKey: .voiceCloningEnabledAt)
        translationDisplay = try c.decodeIfPresent(String.self, forKey: .translationDisplay)
        translationLanguage = try c.decodeIfPresent(String.self, forKey: .translationLanguage)
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }

    /// Les cinq consentements ne sont PAS encodés (#6624) : ce bloc part tel
    /// quel comme corps de `PATCH /me/preferences/application`, par l'outbox
    /// comme par le repli direct.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(theme, forKey: .theme)
        try c.encode(accentColor, forKey: .accentColor)
        try c.encode(interfaceLanguage, forKey: .interfaceLanguage)
        try c.encode(fontSize, forKey: .fontSize)
        try c.encode(fontFamily, forKey: .fontFamily)
        try c.encode(lineHeight, forKey: .lineHeight)
        try c.encode(compactMode, forKey: .compactMode)
        try c.encode(sidebarPosition, forKey: .sidebarPosition)
        try c.encode(showAvatars, forKey: .showAvatars)
        try c.encode(animationsEnabled, forKey: .animationsEnabled)
        try c.encode(reducedMotion, forKey: .reducedMotion)
        try c.encode(highContrastMode, forKey: .highContrastMode)
        try c.encode(screenReaderOptimized, forKey: .screenReaderOptimized)
        try c.encode(keyboardShortcutsEnabled, forKey: .keyboardShortcutsEnabled)
        try c.encode(tutorialsCompleted, forKey: .tutorialsCompleted)
        try c.encode(betaFeaturesEnabled, forKey: .betaFeaturesEnabled)
        try c.encode(telemetryEnabled, forKey: .telemetryEnabled)
        try c.encodeIfPresent(translationDisplay, forKey: .translationDisplay)
        try c.encodeIfPresent(translationLanguage, forKey: .translationLanguage)
        try c.encode(extras, forKey: .extras)
    }
}

// MARK: - UserPreferences (aggregate wrapper)

public struct UserPreferences: Codable, Equatable, Sendable {
    public var privacy: PrivacyPreferences
    public var audio: AudioPreferences
    public var message: MessagePreferences
    public var notification: UserNotificationPreferences
    public var video: VideoPreferences
    public var document: DocumentPreferences
    public var application: ApplicationPreferences

    public static let defaults = UserPreferences(
        privacy: .defaults, audio: .defaults, message: .defaults,
        notification: .defaults, video: .defaults, document: .defaults,
        application: .defaults
    )

    public init(
        privacy: PrivacyPreferences = .defaults, audio: AudioPreferences = .defaults,
        message: MessagePreferences = .defaults, notification: UserNotificationPreferences = .defaults,
        video: VideoPreferences = .defaults, document: DocumentPreferences = .defaults,
        application: ApplicationPreferences = .defaults
    ) {
        self.privacy = privacy; self.audio = audio; self.message = message
        self.notification = notification; self.video = video; self.document = document
        self.application = application
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        privacy = try c.decodeIfPresent(PrivacyPreferences.self, forKey: .privacy) ?? .defaults
        audio = try c.decodeIfPresent(AudioPreferences.self, forKey: .audio) ?? .defaults
        message = try c.decodeIfPresent(MessagePreferences.self, forKey: .message) ?? .defaults
        notification = try c.decodeIfPresent(UserNotificationPreferences.self, forKey: .notification) ?? .defaults
        video = try c.decodeIfPresent(VideoPreferences.self, forKey: .video) ?? .defaults
        document = try c.decodeIfPresent(DocumentPreferences.self, forKey: .document) ?? .defaults
        application = try c.decodeIfPresent(ApplicationPreferences.self, forKey: .application) ?? .defaults
    }
}
