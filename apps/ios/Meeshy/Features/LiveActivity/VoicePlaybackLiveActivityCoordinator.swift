import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI

/// **Exécute `VoicePlaybackActivityLaw`** depuis le lecteur partagé
/// (`ConversationAudioCoordinator`) — celui du mini-lecteur et de Now
/// Playing : l'îlot n'a pas d'état à lui (#9783).
///
/// Le lecteur publie sa position cinquante fois par seconde ; ses changements
/// sont relus au plus deux fois par seconde, et la loi n'en retient que les
/// ruptures. La relecture est différée d'un tour (`receive(on:)`) :
/// `objectWillChange` part AVANT la valeur.
@MainActor
final class VoicePlaybackLiveActivityCoordinator {
    nonisolated deinit {}

    static let shared = VoicePlaybackLiveActivityCoordinator()

    private weak var player: ConversationAudioCoordinator?
    private var running: VoicePlaybackSnapshot?
    private var host: (any LiveActivityHostProviding<VoicePlaybackSnapshot>)?
    private var cancellables = Set<AnyCancellable>()
    private let avatars: VoicePlaybackActivityAvatarPublisher

    init(avatars: VoicePlaybackActivityAvatarPublisher = VoicePlaybackActivityAvatarPublisher()) {
        self.avatars = avatars
    }

    func bind(_ player: ConversationAudioCoordinator) {
        guard self.player !== player else { return }
        self.player = player
        cancellables = []
        guard let host = makeHost() else { return }
        self.host = host
        host.endOrphans()
        avatars.purge()
        LiveActivityCommandBinding.shared.install()

        let changes = player.objectWillChange
            .throttle(for: .milliseconds(500), scheduler: DispatchQueue.main, latest: true)
            .map { _ in () }
        let foreground = NotificationCenter.default
            .publisher(for: UIApplication.didBecomeActiveNotification)
            .map { _ in () }
        changes.merge(with: foreground)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.apply() }
            .store(in: &cancellables)
    }

    private func makeHost() -> (any LiveActivityHostProviding<VoicePlaybackSnapshot>)? {
        #if canImport(ActivityKit)
        guard #available(iOS 16.1, *) else { return nil }
        return LiveActivityHost<VoicePlaybackActivityAttributes, VoicePlaybackSnapshot> {
            VoicePlaybackActivityAttributes(labels: VoicePlaybackLabels(
                play: String(localized: "media.playAudio", defaultValue: "Lire l'audio", bundle: .main),
                pause: String(localized: "mini_player.pause", defaultValue: "Mettre en pause", bundle: .main),
                back: String(localized: "liveActivity.playback.back15", defaultValue: "Reculer de 15 secondes", bundle: .main),
                forward: String(localized: "liveActivity.playback.forward15", defaultValue: "Avancer de 15 secondes", bundle: .main)
            ))
        }
        #else
        return nil
        #endif
    }

    private static var wording: VoicePlaybackActivityLaw.Wording {
        VoicePlaybackActivityLaw.Wording(
            voiceMessage: MediaKindLabel.voiceMessageTitle(),
            protectedMessage: String(localized: "liveActivity.playback.protected", defaultValue: "Message protégé", bundle: .main)
        )
    }

    private func apply() {
        guard let player, let host else { return }
        let input = input(from: player)
        let step = VoicePlaybackActivityLaw.step(running: running, input: input, wording: Self.wording)
        running = step.running
        showAvatar(of: step.running == nil ? nil : input.track)
        switch step.action {
        case .none:
            guard let running, !host.isRunning, UIApplication.shared.applicationState == .active else { return }
            host.start(running)
        case .start(let snapshot):
            host.start(snapshot)
        case .update(let snapshot):
            host.isRunning ? host.update(snapshot) : host.start(snapshot)
        case .end(let snapshot):
            host.end(snapshot, dismissAfter: 0)
        }
    }

    /// La photo arrive après l'ouverture : l'activité se repeint une fois
    /// quand elle est déposée, les initiales tenant la place d'ici là.
    private func showAvatar(of track: VoicePlaybackActivityLaw.Track?) {
        avatars.show(track.flatMap(VoicePlaybackActivityLaw.avatar(for:))) { [weak self] in
            guard let self, let running = self.running, let host = self.host, host.isRunning else { return }
            host.update(running)
        }
    }

    private func input(from player: ConversationAudioCoordinator) -> VoicePlaybackActivityLaw.Input {
        VoicePlaybackActivityLaw.Input(
            track: Self.track(from: player),
            isPlaying: player.isPlaying,
            position: player.currentTime,
            duration: player.duration,
            rate: player.speed.rawValue,
            upNextCount: max(0, player.queueCount - 1),
            now: Date()
        )
    }

    static func track(from player: ConversationAudioCoordinator) -> VoicePlaybackActivityLaw.Track? {
        guard let context = player.activeContext?.onLockScreen(player.conversationLocks) else { return nil }
        let head = player.activeTrack.flatMap { $0.attachmentId == context.attachmentId ? $0 : nil }
        return VoicePlaybackActivityLaw.Track(
            attachmentId: context.attachmentId,
            messageId: context.messageId,
            conversationId: context.conversationId,
            conversationName: context.conversationName,
            senderName: context.senderName,
            accentHex: DynamicColorGenerator.colorForName(context.senderName),
            isProtected: head?.isProtected ?? true,
            trackLanguage: head?.trackLanguage,
            isTranslatedTrack: head?.isTranslatedTrack ?? false,
            durationHint: Double(context.durationMs) / 1000,
            senderAvatarURL: context.senderAvatarURL
        )
    }
}

protocol VoicePlaybackAvatarSourcing: Sendable {
    func avatarImageData(forURL url: String) async -> Data?
}

/// La photo vient du cache d'images de l'app, jamais d'un nouvel appel réseau
/// propre à l'îlot : l'avatar déjà vu dans la bulle est celui qui s'affiche.
struct LiveVoicePlaybackAvatarSource: VoicePlaybackAvatarSourcing {
    static let requestedPixelSize = CGFloat(LiveActivityAvatarStore.maxPixelSize * 2)

    func avatarImageData(forURL url: String) async -> Data? {
        let image = await CacheCoordinator.shared.images.image(for: url, maxPixelSize: Self.requestedPixelSize)
        return image?.pngData()
    }
}

/// **Dépose la photo de l'expéditeur de la piste jouée** dans l'étagère
/// `.voicePlayback` du conteneur App Group, la remplace quand la piste change
/// et purge tout quand l'activité se ferme ou qu'un message protégé joue
/// (#9816). Une seule photo à la fois : celle de la piste affichée.
@MainActor
final class VoicePlaybackActivityAvatarPublisher {
    nonisolated deinit {}

    private let source: any VoicePlaybackAvatarSourcing
    private let store: LiveActivityAvatarStore?
    private var shownKey: String?
    private var task: Task<Void, Never>?

    init(
        source: any VoicePlaybackAvatarSourcing = LiveVoicePlaybackAvatarSource(),
        store: LiveActivityAvatarStore? = LiveActivityAvatarStore.appGroup(.voicePlayback)
    ) {
        self.source = source
        self.store = store
    }

    @discardableResult
    func show(
        _ avatar: VoicePlaybackActivityLaw.Avatar?,
        onPublished: @escaping @MainActor () -> Void
    ) -> Task<Void, Never>? {
        guard avatar?.key != shownKey else { return task }
        task?.cancel()
        task = nil
        shownKey = avatar?.key
        store?.removeAll(keeping: Set([avatar?.key].compactMap { $0 }))
        guard let avatar, let store else { return nil }
        let source = source
        let next = Task { @MainActor in
            guard let data = await source.avatarImageData(forURL: avatar.url), !Task.isCancelled else { return }
            let written = await Self.persist(data, forKey: avatar.key, in: store)
            guard !Task.isCancelled else {
                store.remove(forActivityID: avatar.key)
                return
            }
            if written { onPublished() }
        }
        task = next
        return next
    }

    func purge() {
        task?.cancel()
        task = nil
        shownKey = nil
        store?.removeAll(keeping: [])
    }

    @concurrent
    private static func persist(_ data: Data, forKey key: String, in store: LiveActivityAvatarStore) async -> Bool {
        (try? store.write(imageData: data, forActivityID: key)) != nil
    }
}
