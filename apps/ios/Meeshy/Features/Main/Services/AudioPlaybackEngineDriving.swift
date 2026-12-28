import Foundation
import Combine
import MeeshyUI
import MeeshySDK

@MainActor
public protocol AudioPlaybackEngineDriving: AnyObject {
    var isPlayingPublisher: Published<Bool>.Publisher { get }
    var currentTimePublisher: Published<TimeInterval>.Publisher { get }
    var durationPublisher: Published<TimeInterval>.Publisher { get }
    var progressPublisher: Published<Double>.Publisher { get }
    var speedPublisher: Published<PlaybackSpeed>.Publisher { get }

    var isPlaying: Bool { get }
    var currentTime: TimeInterval { get }
    var duration: TimeInterval { get }
    var progress: Double { get }
    var speed: PlaybackSpeed { get }
    var currentUrl: String? { get }

    var attachmentId: String? { get set }
    var onPlaybackFinished: (() -> Void)? { get set }
    /// Le vocal parle par-dessus des médias que son hôte a mis en pause : en
    /// démarrant, il ne les détruit pas (#24148).
    var playsOverHeldMedia: Bool { get set }

    func play(urlString: String)
    /// Une autre version de la même voix, reprise au même endroit.
    func playVariant(urlString: String)
    func playLocal(url: URL)
    func togglePlayPause()
    func stop()
    func pause()
    func resumeFromInterruption()
    func seek(to fraction: Double)
    func skip(seconds: Double)
    func setSpeed(_ speed: PlaybackSpeed)
    func cycleSpeed()
}

extension AudioPlaybackManager: AudioPlaybackEngineDriving {
    public var isPlayingPublisher: Published<Bool>.Publisher { $isPlaying }
    public var currentTimePublisher: Published<TimeInterval>.Publisher { $currentTime }
    public var durationPublisher: Published<TimeInterval>.Publisher { $duration }
    public var progressPublisher: Published<Double>.Publisher { $progress }
    public var speedPublisher: Published<PlaybackSpeed>.Publisher { $speed }
}

// MARK: - Queue data models

public struct QueuedAudio: Equatable, Identifiable, Sendable {
    public let attachmentId: String
    public let messageId: String
    public let conversationId: String
    public let fileUrl: String
    public let durationMs: Int
    public let senderName: String
    public let senderAvatarURL: String?
    public let receivedAt: Date
    /// Langue de la piste `fileUrl` — originale ou traduite, élue par la langue
    /// du texte servi (Prisme). `nil` quand l'appelant ne la connaît pas.
    public let trackLanguage: String?
    public let isTranslatedTrack: Bool
    /// Éphémère, vue unique, flouté ou chiffré : rien de son contenu ne part
    /// vers l'écran verrouillé (#9783).
    public let isProtected: Bool
    /// La nature de l'audio : un fichier son se présente par son titre (#21694).
    public let audioKind: AudioKind?
    /// Le nom d'un fichier son, `nil` pour tout autre audio — et toujours pour un
    /// audio protégé, dont le nom ne voyage pas.
    public let title: String?
    /// Écouté PAR-DESSUS un post, un réel ou une story (le vocal d'un
    /// commentaire ou d'un post) : ces médias se mettent en pause le temps du
    /// vocal, puis reprennent (#24148). Un vocal de conversation les arrête.
    public let playsOverMedia: Bool
    /// Faux pour un vocal qui s'efface ou qui se cache (vue unique, éphémère, flouté) : la lecture automatique du
    /// plein écran passe par-dessus, seul un geste le lance (#26782). Le fil ne lit pas ce champ.
    public let mayStartAlone: Bool
    public var id: String { attachmentId }

    public init(attachmentId: String, messageId: String, conversationId: String,
                fileUrl: String, durationMs: Int, senderName: String,
                senderAvatarURL: String?, receivedAt: Date,
                trackLanguage: String? = nil, isTranslatedTrack: Bool = false,
                isProtected: Bool = false, playsOverMedia: Bool = false,
                audioKind: AudioKind? = nil, fileName: String? = nil, mayStartAlone: Bool = true) {
        self.attachmentId = attachmentId
        self.messageId = messageId
        self.conversationId = conversationId
        self.fileUrl = fileUrl
        self.durationMs = durationMs
        self.senderName = senderName
        self.senderAvatarURL = senderAvatarURL
        self.receivedAt = receivedAt
        self.trackLanguage = trackLanguage
        self.isTranslatedTrack = isTranslatedTrack
        self.isProtected = isProtected
        self.playsOverMedia = playsOverMedia
        self.audioKind = audioKind
        self.mayStartAlone = mayStartAlone
        self.title = Self.title(audioKind: audioKind, fileName: fileName, isProtected: isProtected)
    }

    /// Le titre d'un audio en file : le nom d'un FICHIER son seulement, jamais vide, jamais celui d'un audio
    /// protégé.
    static func title(audioKind: AudioKind?, fileName: String?, isProtected: Bool) -> String? {
        guard audioKind == .file, !isProtected,
              let name = fileName?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty else { return nil }
        return name
    }

    /// La même entrée sur une autre piste (variante de langue) : seuls l'URL
    /// et sa langue changent.
    public func playing(url: String, language: String?, isTranslated: Bool) -> QueuedAudio {
        QueuedAudio(
            attachmentId: attachmentId, messageId: messageId, conversationId: conversationId,
            fileUrl: url, durationMs: durationMs, senderName: senderName,
            senderAvatarURL: senderAvatarURL, receivedAt: receivedAt,
            trackLanguage: language, isTranslatedTrack: isTranslated, isProtected: isProtected,
            playsOverMedia: playsOverMedia, audioKind: audioKind, fileName: title, mayStartAlone: mayStartAlone
        )
    }
}

public struct ActiveAudioContext: Equatable, Sendable {
    public let attachmentId: String
    public let messageId: String
    public let conversationId: String
    public let conversationName: String
    public let conversationArtworkURL: String?
    public let senderName: String
    public let senderAvatarURL: String?
    public let durationMs: Int
    public let receivedAt: Date
    /// La nature et le titre de l'audio en cours (#21694) : un fichier son se lit par son nom.
    public let audioKind: AudioKind?
    public let title: String?

    public init(from queued: QueuedAudio,
                conversationName: String,
                conversationArtworkURL: String?) {
        self.attachmentId = queued.attachmentId
        self.messageId = queued.messageId
        self.conversationId = queued.conversationId
        self.conversationName = conversationName
        self.conversationArtworkURL = conversationArtworkURL
        self.senderName = queued.senderName
        self.senderAvatarURL = queued.senderAvatarURL
        self.durationMs = queued.durationMs
        self.receivedAt = queued.receivedAt
        self.audioKind = queued.audioKind
        self.title = queued.title
    }

    public init(attachmentId: String, messageId: String, conversationId: String,
                conversationName: String, conversationArtworkURL: String?,
                senderName: String, senderAvatarURL: String?, durationMs: Int,
                receivedAt: Date = Date(), audioKind: AudioKind? = nil, title: String? = nil) {
        self.attachmentId = attachmentId
        self.messageId = messageId
        self.conversationId = conversationId
        self.conversationName = conversationName
        self.conversationArtworkURL = conversationArtworkURL
        self.senderName = senderName
        self.senderAvatarURL = senderAvatarURL
        self.durationMs = durationMs
        self.receivedAt = receivedAt
        self.audioKind = audioKind
        self.title = title
    }

    /// Les deux lignes du mini-lecteur : un fichier son par son titre, puis son expéditeur ; tout autre audio par
    /// son expéditeur, puis sa conversation.
    var displayLines: (primary: String, secondary: String) {
        guard let title else { return (senderName, conversationName) }
        return (title, senderName)
    }
}
