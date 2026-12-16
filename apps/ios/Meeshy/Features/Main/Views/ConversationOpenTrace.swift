import Foundation
import QuartzCore
import os

/// L'intervalle `Conversation.open` (#24171) : du TOUCHER sur la ligne jusqu'à l'image où la liste montre
/// au moins une bulle. La pose des bulles se commite puis s'affiche à la vsync suivante : c'est elle qui
/// ferme l'intervalle, jamais la fin du calcul. `Conversation.firstRender` (#22107) ne mesure que la
/// construction du fond, avant tout chargement.
///
/// Une liste vide ne ferme pas l'intervalle. Une seule ouverture est suivie à la fois : un second toucher
/// remet l'horloge à zéro et oublie la précédente. Lisible dans Instruments (Points of Interest) et dans
/// le journal de l'appareil (`perf:ios.conversation.open durationMs=`).
@MainActor
final class ConversationOpenTrace {
    static let shared = ConversationOpenTrace(
        now: { CACurrentMediaTime() },
        nextFrame: { OneShotFrame.run($0) },
        report: { conversationId, milliseconds in
            Logger.ui.notice("perf:ios.conversation.open durationMs=\(milliseconds, privacy: .public) conversation=\(conversationId, privacy: .private)")
        }
    )

    private static let signposter = OSSignposter(subsystem: "me.meeshy.app", category: .pointsOfInterest)
    private static let name: StaticString = "Conversation.open"

    private struct Pending {
        let generation: Int
        let conversationId: String
        let startedAt: CFTimeInterval
        let interval: OSSignpostIntervalState
        var awaitsFrame = false
    }

    private let now: () -> CFTimeInterval
    private let nextFrame: (@escaping @MainActor () -> Void) -> Void
    private let report: (String, Int) -> Void
    private var pending: Pending?
    private var generation = 0

    init(
        now: @escaping () -> CFTimeInterval,
        nextFrame: @escaping (@escaping @MainActor () -> Void) -> Void,
        report: @escaping (String, Int) -> Void
    ) {
        self.now = now
        self.nextFrame = nextFrame
        self.report = report
    }

    nonisolated deinit {}

    func noteTap(conversationId: String) {
        if let pending { Self.signposter.endInterval(Self.name, pending.interval) }
        generation += 1
        pending = Pending(
            generation: generation,
            conversationId: conversationId,
            startedAt: now(),
            interval: Self.signposter.beginInterval(Self.name)
        )
    }

    func noteSnapshotApplied(conversationId: String, messageCount: Int) {
        guard messageCount > 0, var opening = pending, opening.conversationId == conversationId, !opening.awaitsFrame else { return }
        opening.awaitsFrame = true
        pending = opening
        let generation = opening.generation
        nextFrame { [weak self] in self?.closeOnFrame(generation: generation) }
    }

    private func closeOnFrame(generation: Int) {
        guard let opening = pending, opening.generation == generation else { return }
        Self.signposter.endInterval(Self.name, opening.interval)
        pending = nil
        report(opening.conversationId, Int(((now() - opening.startedAt) * 1000).rounded()))
    }
}

/// Un rappel unique à la prochaine vsync de l'écran principal. Le `CADisplayLink` retient sa cible jusqu'à
/// son invalidation, faite au premier tic : rien ne survit à ce tic.
@MainActor
final class OneShotFrame: NSObject {
    private var action: (@MainActor () -> Void)?
    private var link: CADisplayLink?

    static func run(_ action: @escaping @MainActor () -> Void) {
        let frame = OneShotFrame()
        frame.action = action
        let link = CADisplayLink(target: frame, selector: #selector(tick))
        frame.link = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func tick() {
        link?.invalidate()
        link = nil
        let action = self.action
        self.action = nil
        action?()
    }
}

/// La mesure d'UNE application de snapshot : l'intervalle `snapshot.apply` d'Instruments et, pour l'ouverture en
/// cours, la fin du chrono `Conversation.open` (#24171). Construite avant l'application, close dans sa complétion.
@MainActor
struct SnapshotApplyProbe {
    private let conversationId: String
    private let messageCount: Int
    private let interval: OSSignpostIntervalState

    init(conversationId: String, messageCount: Int) {
        self.conversationId = conversationId
        self.messageCount = messageCount
        interval = PerfSignpost.signposter.beginInterval("snapshot.apply", id: PerfSignpost.signposter.makeSignpostID())
    }

    func end() {
        PerfSignpost.signposter.endInterval("snapshot.apply", interval)
        ConversationOpenTrace.shared.noteSnapshotApplied(conversationId: conversationId, messageCount: messageCount)
    }
}
