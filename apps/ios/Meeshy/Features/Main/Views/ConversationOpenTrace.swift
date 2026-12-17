import Foundation
import MeeshyUI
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

    /// Ce que l'ouverture a fait de sa fenêtre préparée, et quand : la trace distingue un lien profond sans
    /// fenêtre d'une fenêtre refusée.
    /// `phase` dit QUI a tenté la pose : la construction de l'écran (`init`, avant la première image) ou sa
    /// tâche (`task`, après elle).
    func noteSeed(_ outcome: ConversationOpeningSeed.Outcome, conversationId: String, phase: String = "task") {
        let elapsed = elapsedMs(conversationId)
        Logger.ui.notice("perf:ios.conversation.seed phase=\(phase, privacy: .public) outcome=\(outcome.rawValue, privacy: .public) atMs=\(elapsed, privacy: .public)")
    }

    /// La fenêtre lue hors du fil principal ARRIVE sur lui : l'écart avec la fin de la lecture est l'attente
    /// d'un fil principal occupé à bâtir l'écran.
    func noteWindowStored(conversationId: String) {
        let elapsed = elapsedMs(conversationId)
        guard elapsed >= 0 else { return }
        Logger.ui.notice("perf:ios.conversation.windowStored atMs=\(elapsed, privacy: .public)")
    }

    private func elapsedMs(_ conversationId: String) -> Int {
        let opening = pending?.conversationId == conversationId ? pending : nil
        return opening.map { Int(((now() - $0.startedAt) * 1000).rounded()) } ?? -1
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

/// Un rappel unique à la prochaine vsync de l'écran principal, par la fabrique des liens d'affichage. Le lien ne
/// retient que son relais, invalidé au premier tic : rien ne survit à ce tic. La plage `.gesture` suit l'écran
/// jusqu'à 120 Hz, comme le lien sans plage d'avant : la mesure ferme sur l'image réellement montrée.
@MainActor
enum OneShotFrame {
    static func run(_ action: @escaping @MainActor () -> Void) {
        let link = WeakDisplayLinkTarget.makeLink(frameRateRange: .gesture) { link in
            link.invalidate()
            action()
        }
        link.add(to: .main, forMode: .common)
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
