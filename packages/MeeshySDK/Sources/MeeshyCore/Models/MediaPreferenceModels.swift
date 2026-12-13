import Foundation

// MARK: - Audio Preferences

public struct AudioPreferences: Codable, Equatable, Sendable {
    public var transcriptionEnabled: Bool
    public var transcriptionSource: TranscriptionSource
    public var autoTranscribeIncoming: Bool
    public var audioTranslationEnabled: Bool
    public var translatedAudioFormat: TranslatedAudioFormat
    public var ttsEnabled: Bool
    public var ttsVoice: String?
    public var ttsSpeed: Double
    public var ttsPitch: Double
    public var audioQuality: AudioQuality
    public var noiseSuppression: Bool
    public var echoCancellation: Bool
    public var voiceProfileEnabled: Bool
    public var voiceCloneQuality: VoiceCloneQuality
    public var extras: [String: CodableValue]

    public static let defaults = AudioPreferences(
        transcriptionEnabled: true, transcriptionSource: .auto, autoTranscribeIncoming: true,
        audioTranslationEnabled: true, translatedAudioFormat: .mp3,
        ttsEnabled: true, ttsVoice: nil, ttsSpeed: 1.0, ttsPitch: 1.0,
        audioQuality: .high, noiseSuppression: true, echoCancellation: true,
        voiceProfileEnabled: false, voiceCloneQuality: .balanced, extras: [:]
    )

    public init(
        transcriptionEnabled: Bool = true, transcriptionSource: TranscriptionSource = .auto,
        autoTranscribeIncoming: Bool = true, audioTranslationEnabled: Bool = true,
        translatedAudioFormat: TranslatedAudioFormat = .mp3,
        ttsEnabled: Bool = true, ttsVoice: String? = nil, ttsSpeed: Double = 1.0, ttsPitch: Double = 1.0,
        audioQuality: AudioQuality = .high, noiseSuppression: Bool = true, echoCancellation: Bool = true,
        voiceProfileEnabled: Bool = false, voiceCloneQuality: VoiceCloneQuality = .balanced,
        extras: [String: CodableValue] = [:]
    ) {
        self.transcriptionEnabled = transcriptionEnabled; self.transcriptionSource = transcriptionSource
        self.autoTranscribeIncoming = autoTranscribeIncoming; self.audioTranslationEnabled = audioTranslationEnabled
        self.translatedAudioFormat = translatedAudioFormat; self.ttsEnabled = ttsEnabled
        self.ttsVoice = ttsVoice; self.ttsSpeed = ttsSpeed; self.ttsPitch = ttsPitch
        self.audioQuality = audioQuality; self.noiseSuppression = noiseSuppression
        self.echoCancellation = echoCancellation; self.voiceProfileEnabled = voiceProfileEnabled
        self.voiceCloneQuality = voiceCloneQuality; self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case transcriptionEnabled, transcriptionSource, autoTranscribeIncoming
        case audioTranslationEnabled, translatedAudioFormat
        case ttsEnabled, ttsVoice, ttsSpeed, ttsPitch
        case audioQuality, noiseSuppression, echoCancellation
        case voiceProfileEnabled, voiceCloneQuality, extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        transcriptionEnabled = try c.decodeIfPresent(Bool.self, forKey: .transcriptionEnabled) ?? Self.defaults.transcriptionEnabled
        transcriptionSource = try c.decodeIfPresent(TranscriptionSource.self, forKey: .transcriptionSource) ?? Self.defaults.transcriptionSource
        autoTranscribeIncoming = try c.decodeIfPresent(Bool.self, forKey: .autoTranscribeIncoming) ?? Self.defaults.autoTranscribeIncoming
        audioTranslationEnabled = try c.decodeIfPresent(Bool.self, forKey: .audioTranslationEnabled) ?? Self.defaults.audioTranslationEnabled
        translatedAudioFormat = try c.decodeIfPresent(TranslatedAudioFormat.self, forKey: .translatedAudioFormat) ?? Self.defaults.translatedAudioFormat
        ttsEnabled = try c.decodeIfPresent(Bool.self, forKey: .ttsEnabled) ?? Self.defaults.ttsEnabled
        ttsVoice = try c.decodeIfPresent(String.self, forKey: .ttsVoice)
        ttsSpeed = try c.decodeIfPresent(Double.self, forKey: .ttsSpeed) ?? Self.defaults.ttsSpeed
        ttsPitch = try c.decodeIfPresent(Double.self, forKey: .ttsPitch) ?? Self.defaults.ttsPitch
        audioQuality = try c.decodeIfPresent(AudioQuality.self, forKey: .audioQuality) ?? Self.defaults.audioQuality
        noiseSuppression = try c.decodeIfPresent(Bool.self, forKey: .noiseSuppression) ?? Self.defaults.noiseSuppression
        echoCancellation = try c.decodeIfPresent(Bool.self, forKey: .echoCancellation) ?? Self.defaults.echoCancellation
        voiceProfileEnabled = try c.decodeIfPresent(Bool.self, forKey: .voiceProfileEnabled) ?? Self.defaults.voiceProfileEnabled
        voiceCloneQuality = try c.decodeIfPresent(VoiceCloneQuality.self, forKey: .voiceCloneQuality) ?? Self.defaults.voiceCloneQuality
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }
}

// MARK: - Video Preferences

public struct VideoPreferences: Codable, Equatable, Sendable {
    public var videoQuality: VideoQuality
    public var videoBitrate: Int?
    public var videoFrameRate: VideoFrameRate
    public var videoResolution: VideoResolution
    public var videoCodec: VideoCodec
    public var defaultCamera: String?
    public var mirrorLocalVideo: Bool
    public var videoLayout: VideoLayout
    public var showSelfView: Bool
    public var selfViewPosition: SelfViewPosition
    public var backgroundBlurEnabled: Bool
    public var virtualBackgroundEnabled: Bool
    public var virtualBackgroundUrl: String?
    public var hardwareAccelerationEnabled: Bool
    public var adaptiveBitrateEnabled: Bool
    public var autoStartVideo: Bool
    public var autoMuteOnJoin: Bool
    public var extras: [String: CodableValue]

    public static let defaults = VideoPreferences(
        videoQuality: .auto, videoBitrate: nil, videoFrameRate: .fps30, videoResolution: .auto,
        videoCodec: .vp8, defaultCamera: nil, mirrorLocalVideo: true,
        videoLayout: .speaker, showSelfView: true, selfViewPosition: .bottomRight,
        backgroundBlurEnabled: false, virtualBackgroundEnabled: false, virtualBackgroundUrl: nil,
        hardwareAccelerationEnabled: true, adaptiveBitrateEnabled: true,
        autoStartVideo: true, autoMuteOnJoin: false, extras: [:]
    )

    public init(
        videoQuality: VideoQuality = .auto, videoBitrate: Int? = nil, videoFrameRate: VideoFrameRate = .fps30,
        videoResolution: VideoResolution = .auto, videoCodec: VideoCodec = .vp8,
        defaultCamera: String? = nil, mirrorLocalVideo: Bool = true,
        videoLayout: VideoLayout = .speaker, showSelfView: Bool = true, selfViewPosition: SelfViewPosition = .bottomRight,
        backgroundBlurEnabled: Bool = false, virtualBackgroundEnabled: Bool = false, virtualBackgroundUrl: String? = nil,
        hardwareAccelerationEnabled: Bool = true, adaptiveBitrateEnabled: Bool = true,
        autoStartVideo: Bool = true, autoMuteOnJoin: Bool = false, extras: [String: CodableValue] = [:]
    ) {
        self.videoQuality = videoQuality; self.videoBitrate = videoBitrate
        self.videoFrameRate = videoFrameRate; self.videoResolution = videoResolution
        self.videoCodec = videoCodec; self.defaultCamera = defaultCamera
        self.mirrorLocalVideo = mirrorLocalVideo; self.videoLayout = videoLayout
        self.showSelfView = showSelfView; self.selfViewPosition = selfViewPosition
        self.backgroundBlurEnabled = backgroundBlurEnabled; self.virtualBackgroundEnabled = virtualBackgroundEnabled
        self.virtualBackgroundUrl = virtualBackgroundUrl
        self.hardwareAccelerationEnabled = hardwareAccelerationEnabled; self.adaptiveBitrateEnabled = adaptiveBitrateEnabled
        self.autoStartVideo = autoStartVideo; self.autoMuteOnJoin = autoMuteOnJoin; self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case videoQuality, videoBitrate, videoFrameRate, videoResolution, videoCodec
        case defaultCamera, mirrorLocalVideo, videoLayout, showSelfView, selfViewPosition
        case backgroundBlurEnabled, virtualBackgroundEnabled, virtualBackgroundUrl
        case hardwareAccelerationEnabled, adaptiveBitrateEnabled, autoStartVideo, autoMuteOnJoin
        case extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        videoQuality = try c.decodeIfPresent(VideoQuality.self, forKey: .videoQuality) ?? Self.defaults.videoQuality
        videoBitrate = try c.decodeIfPresent(Int.self, forKey: .videoBitrate)
        videoFrameRate = try c.decodeIfPresent(VideoFrameRate.self, forKey: .videoFrameRate) ?? Self.defaults.videoFrameRate
        videoResolution = try c.decodeIfPresent(VideoResolution.self, forKey: .videoResolution) ?? Self.defaults.videoResolution
        videoCodec = try c.decodeIfPresent(VideoCodec.self, forKey: .videoCodec) ?? Self.defaults.videoCodec
        defaultCamera = try c.decodeIfPresent(String.self, forKey: .defaultCamera)
        mirrorLocalVideo = try c.decodeIfPresent(Bool.self, forKey: .mirrorLocalVideo) ?? Self.defaults.mirrorLocalVideo
        videoLayout = try c.decodeIfPresent(VideoLayout.self, forKey: .videoLayout) ?? Self.defaults.videoLayout
        showSelfView = try c.decodeIfPresent(Bool.self, forKey: .showSelfView) ?? Self.defaults.showSelfView
        selfViewPosition = try c.decodeIfPresent(SelfViewPosition.self, forKey: .selfViewPosition) ?? Self.defaults.selfViewPosition
        backgroundBlurEnabled = try c.decodeIfPresent(Bool.self, forKey: .backgroundBlurEnabled) ?? Self.defaults.backgroundBlurEnabled
        virtualBackgroundEnabled = try c.decodeIfPresent(Bool.self, forKey: .virtualBackgroundEnabled) ?? Self.defaults.virtualBackgroundEnabled
        virtualBackgroundUrl = try c.decodeIfPresent(String.self, forKey: .virtualBackgroundUrl)
        hardwareAccelerationEnabled = try c.decodeIfPresent(Bool.self, forKey: .hardwareAccelerationEnabled) ?? Self.defaults.hardwareAccelerationEnabled
        adaptiveBitrateEnabled = try c.decodeIfPresent(Bool.self, forKey: .adaptiveBitrateEnabled) ?? Self.defaults.adaptiveBitrateEnabled
        autoStartVideo = try c.decodeIfPresent(Bool.self, forKey: .autoStartVideo) ?? Self.defaults.autoStartVideo
        autoMuteOnJoin = try c.decodeIfPresent(Bool.self, forKey: .autoMuteOnJoin) ?? Self.defaults.autoMuteOnJoin
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }
}

// MARK: - Document Preferences

public struct DocumentPreferences: Codable, Equatable, Sendable {
    public var autoDownloadEnabled: Bool
    public var autoDownloadOnWifi: Bool
    public var autoDownloadMaxSize: Int
    public var downloadPath: String?
    public var inlinePreviewEnabled: Bool
    public var previewPdfEnabled: Bool
    public var previewImagesEnabled: Bool
    public var previewVideosEnabled: Bool
    public var storageQuota: Int
    public var autoDeleteOldFiles: Bool
    public var fileRetentionDays: Int
    /// La **compression forte**, choisie pour économiser des données : chaque photo
    /// est réduite au budget de son contexte. `false` (défaut) n'est PAS « sans
    /// compression » : la photo part en HD, en une génération perceptuelle (#9885).
    public var compressImagesOnUpload: Bool
    /// La qualité (0–100) de la compression forte seulement.
    public var imageCompressionQuality: Int
    public var allowedFileTypes: [String]
    public var scanFilesForMalware: Bool
    public var allowExternalLinks: Bool
    public var extras: [String: CodableValue]

    public static let defaults = DocumentPreferences(
        autoDownloadEnabled: false, autoDownloadOnWifi: true, autoDownloadMaxSize: 10, downloadPath: nil,
        inlinePreviewEnabled: true, previewPdfEnabled: true, previewImagesEnabled: true, previewVideosEnabled: true,
        storageQuota: 5000, autoDeleteOldFiles: false, fileRetentionDays: 90,
        compressImagesOnUpload: false, imageCompressionQuality: 85,
        allowedFileTypes: ["image/*", "video/*", "audio/*", "application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.*"],
        scanFilesForMalware: true, allowExternalLinks: true, extras: [:]
    )

    public init(
        autoDownloadEnabled: Bool = false, autoDownloadOnWifi: Bool = true, autoDownloadMaxSize: Int = 10,
        downloadPath: String? = nil, inlinePreviewEnabled: Bool = true, previewPdfEnabled: Bool = true,
        previewImagesEnabled: Bool = true, previewVideosEnabled: Bool = true,
        storageQuota: Int = 5000, autoDeleteOldFiles: Bool = false, fileRetentionDays: Int = 90,
        compressImagesOnUpload: Bool = false, imageCompressionQuality: Int = 85,
        allowedFileTypes: [String] = ["image/*", "video/*", "audio/*", "application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.*"],
        scanFilesForMalware: Bool = true, allowExternalLinks: Bool = true, extras: [String: CodableValue] = [:]
    ) {
        self.autoDownloadEnabled = autoDownloadEnabled; self.autoDownloadOnWifi = autoDownloadOnWifi
        self.autoDownloadMaxSize = autoDownloadMaxSize; self.downloadPath = downloadPath
        self.inlinePreviewEnabled = inlinePreviewEnabled; self.previewPdfEnabled = previewPdfEnabled
        self.previewImagesEnabled = previewImagesEnabled; self.previewVideosEnabled = previewVideosEnabled
        self.storageQuota = storageQuota; self.autoDeleteOldFiles = autoDeleteOldFiles
        self.fileRetentionDays = fileRetentionDays; self.compressImagesOnUpload = compressImagesOnUpload
        self.imageCompressionQuality = imageCompressionQuality; self.allowedFileTypes = allowedFileTypes
        self.scanFilesForMalware = scanFilesForMalware; self.allowExternalLinks = allowExternalLinks
        self.extras = extras
    }

    enum CodingKeys: String, CodingKey {
        case autoDownloadEnabled, autoDownloadOnWifi, autoDownloadMaxSize, downloadPath
        case inlinePreviewEnabled, previewPdfEnabled, previewImagesEnabled, previewVideosEnabled
        case storageQuota, autoDeleteOldFiles, fileRetentionDays
        case compressImagesOnUpload, imageCompressionQuality, allowedFileTypes
        case scanFilesForMalware, allowExternalLinks, extras
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        autoDownloadEnabled = try c.decodeIfPresent(Bool.self, forKey: .autoDownloadEnabled) ?? Self.defaults.autoDownloadEnabled
        autoDownloadOnWifi = try c.decodeIfPresent(Bool.self, forKey: .autoDownloadOnWifi) ?? Self.defaults.autoDownloadOnWifi
        autoDownloadMaxSize = try c.decodeIfPresent(Int.self, forKey: .autoDownloadMaxSize) ?? Self.defaults.autoDownloadMaxSize
        downloadPath = try c.decodeIfPresent(String.self, forKey: .downloadPath)
        inlinePreviewEnabled = try c.decodeIfPresent(Bool.self, forKey: .inlinePreviewEnabled) ?? Self.defaults.inlinePreviewEnabled
        previewPdfEnabled = try c.decodeIfPresent(Bool.self, forKey: .previewPdfEnabled) ?? Self.defaults.previewPdfEnabled
        previewImagesEnabled = try c.decodeIfPresent(Bool.self, forKey: .previewImagesEnabled) ?? Self.defaults.previewImagesEnabled
        previewVideosEnabled = try c.decodeIfPresent(Bool.self, forKey: .previewVideosEnabled) ?? Self.defaults.previewVideosEnabled
        storageQuota = try c.decodeIfPresent(Int.self, forKey: .storageQuota) ?? Self.defaults.storageQuota
        autoDeleteOldFiles = try c.decodeIfPresent(Bool.self, forKey: .autoDeleteOldFiles) ?? Self.defaults.autoDeleteOldFiles
        fileRetentionDays = try c.decodeIfPresent(Int.self, forKey: .fileRetentionDays) ?? Self.defaults.fileRetentionDays
        compressImagesOnUpload = try c.decodeIfPresent(Bool.self, forKey: .compressImagesOnUpload) ?? Self.defaults.compressImagesOnUpload
        imageCompressionQuality = try c.decodeIfPresent(Int.self, forKey: .imageCompressionQuality) ?? Self.defaults.imageCompressionQuality
        allowedFileTypes = try c.decodeIfPresent([String].self, forKey: .allowedFileTypes) ?? Self.defaults.allowedFileTypes
        scanFilesForMalware = try c.decodeIfPresent(Bool.self, forKey: .scanFilesForMalware) ?? Self.defaults.scanFilesForMalware
        allowExternalLinks = try c.decodeIfPresent(Bool.self, forKey: .allowExternalLinks) ?? Self.defaults.allowExternalLinks
        extras = try c.decodeIfPresent([String: CodableValue].self, forKey: .extras) ?? [:]
    }
}
