import AVFoundation
import Combine
import Foundation
import MeeshySDK

/// La sonnerie d'un Bring : `Ringtone.caf`, le son de l'appel entrant, RÉUTILISÉ. La catégorie `.playback` ignore
/// le bouton silencieux — c'est le contrat du Bring (D-3) — et la session est rendue aux autres à l'arrêt, pour
/// qu'aucune musique ne reste baissée. Pendant un appel, le son se tait : l'écran suffit, la session reste à l'appel.
@MainActor
final class BringTone: BringRinging {
    private var player: AVAudioPlayer?
    private let isInCall: () -> Bool

    nonisolated deinit {}

    init(isInCall: @escaping () -> Bool = { CallManager.isCallActiveFlag }) {
        self.isInCall = isInCall
    }

    func startRinging() {
        stopPlayer()
        guard !isInCall(), let url = Bundle.main.url(forResource: "Ringtone", withExtension: "caf") else { return }
        // La session `.playback` se pose hors du fil principal (#17038) ; la
        // sonnerie part une fois posée, pour ignorer le bouton silencieux dès
        // la première note.
        MediaSessionCoordinator.shared.activatePlaybackSync(options: [])
        guard let player = try? AVAudioPlayer(contentsOf: url) else { return }
        player.numberOfLoops = -1
        player.volume = 1
        player.prepareToPlay()
        self.player = player
        let token = ObjectIdentifier(player)
        MediaSessionCoordinator.shared.whenSessionSettled { [weak self] in
            guard let player = self?.player, ObjectIdentifier(player) == token else { return }
            player.play()
        }
    }

    func stopRinging() {
        guard player != nil else { return }
        stopPlayer()
        MediaSessionCoordinator.shared.deactivatePlaybackSync()
    }

    private func stopPlayer() {
        player?.stop()
        player = nil
    }
}

/// Le portrait de la personne qui sonne, lu dans le cache des profils (celui de la fiche et de l'écran d'appel), puis
/// sur le réseau : le cache des personnes ne connaît pas les bannières.
struct BringPortraitDirectory: BringPortraitResolving {
    func known(_ userId: String) async -> BringPortrait? {
        switch await CacheCoordinator.shared.profiles.load(for: userId) {
        case .fresh(let users, _), .stale(let users, _): return users.first.map(BringPortrait.init(user:))
        case .expired, .empty: return nil
        }
    }

    func fetch(_ userId: String) async -> BringPortrait? {
        guard let user = try? await UserService.shared.getProfile(handle: userId).user else { return nil }
        await bestEffort("bring.profiles.save", category: .cache) { try await CacheCoordinator.shared.profiles.save([user], for: userId) }
        return BringPortrait(user: user)
    }
}

extension BringPortrait {
    nonisolated init(user: MeeshyUser) {
        self.init(name: CirclePerson(user: user).name, avatarURL: user.avatar, bannerURL: user.banner)
    }
}

/// Ce que le Bring dit après coup, en toast : visible où que soit la personne dans l'app.
@MainActor
final class BringToasts: BringNoticing {
    private var offered: UUID?

    nonisolated deinit {}

    func notSent(_ text: String, retry: @escaping () -> Void) {
        let toast = FeedbackToast(message: BringRingWording.notSent(text), type: .error, actionLabel: BringRingWording.retry)
        offered = toast.id
        FeedbackToastManager.shared.showError(toast, tapAction: retry)
    }

    /// Seulement le sien : un autre toast affiché depuis reste.
    func retryWithdrawn() {
        guard let offered, FeedbackToastManager.shared.currentToast?.id == offered else { return }
        FeedbackToastManager.shared.dismiss()
    }
}

extension BringCenter {
    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = BringCenter(
        service: BringService.shared,
        people: CirclePeopleDirectory.shared,
        portraits: BringPortraitDirectory(),
        notices: BringToasts(),
        words: BringWordsSender(),
        ringer: BringTone(),
        alarms: .system,
        accounts: AuthManager.shared.$currentUser.map { $0?.id }.removeDuplicates().eraseToAnyPublisher()
    )
}

extension ProfileBringViewModel {
    convenience init(userId: String) {
        self.init(userId: userId, service: BringService.shared, center: BringCenter.shared)
    }
}

extension CircleReceptionBlockViewModel {
    /// Le câblage de production. Un partage d'écoute accordé allume l'émetteur de cet iPhone (#16803).
    convenience init(userId: String, personSwitch: CirclePersonSwitch) {
        self.init(userId: userId, personSwitch: personSwitch, service: BringService.shared, afterGrant: {
            guard personSwitch == .share(.listeningCategory) else { return nil }
            return await ListeningSharePreference.shared.optIn() ? nil : ListeningShareCopy.accessDenied
        })
    }
}
