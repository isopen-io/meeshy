import Foundation
import MeeshySDK

/// #16665 — un fait de capture vu par cet appareil : un pair (ou moi) capture
/// ou enregistre l'écran, ou l'enregistrement consenti de l'appel commence ou
/// s'arrête (`docs/product/appels-vue-finale.md` loi 13).
struct CallCaptureSignal: Equatable, Sendable {
    let userId: String
    let displayName: String
    let kind: CallTranscriptCaptureKind
    /// Faux seulement pour la FIN d'un enregistrement d'écran.
    let isActive: Bool
    let isLocal: Bool
    let at: Date
    /// La fin d'un enregistrement d'écran s'écrit au journal (#24130), sauf
    /// quand c'est le départ du pair qui l'éteint.
    var journalsStop = true
}

/// #24130 — ce qu'un membre peut basculer et qui s'écrit au journal :
/// `call:media-toggled.mediaType`, ou mon propre micro, ma caméra, mon partage.
enum CallToggledMedia: String, Equatable, Sendable {
    case audio
    case video
    case screen

    func journalKind(enabled: Bool) -> CallTranscriptCaptureKind {
        switch self {
        case .audio: return enabled ? .audioOn : .audioOff
        case .video: return enabled ? .videoOn : .videoOff
        case .screen: return enabled ? .screenShareStarted : .screenShareStopped
        }
    }
}

/// Une bascule de micro, de caméra ou de partage. `previous` est l'état que
/// l'écran tenait avant elle : il sert la PREMIÈRE bascule vue de ce membre,
/// les suivantes se comparent à ce que le registre a déjà vu. Sans état connu,
/// la bascule s'apprend sans s'écrire.
struct CallMediaToggleSignal: Equatable, Sendable {
    let userId: String
    let displayName: String
    let media: CallToggledMedia
    let enabled: Bool
    let previous: Bool?
    let at: Date

    var stateKey: String { "\(userId)|\(media.rawValue)" }
}

/// La capsule rouge R1 : qui capture l'écran de l'appel en ce moment, et
/// comment — une capture d'écran (une image) ou un enregistrement d'écran
/// (une vidéo) ne se disent pas par la même phrase (#24123).
struct CallCaptureAlert: Equatable, Sendable {
    let id: String
    let userId: String
    let displayName: String
    let kind: CallTranscriptCaptureKind

    /// Une capture ponctuelle passe ; un enregistrement reste tant qu'il dure.
    var isTransient: Bool { kind == .screenshot }
}

/// Les captures de l'appel en cours : les lignes datées du journal et la
/// capsule à montrer. Une même capture (même personne, même sorte) ne s'écrit
/// qu'une fois par fenêtre de 5 s, comme la passerelle le garde ; un
/// enregistrement d'écran s'écrit à son début et à sa fin. Ma propre capture
/// entre au journal, jamais dans la capsule. Les bascules de micro, de caméra
/// et de partage (#24130) n'y entrent que sur une vraie transition.
struct CallCaptureLedger: Equatable, Sendable {
    static let dedupeWindow: TimeInterval = 5

    let marks: [CallTranscriptCapture]
    let recorders: [CallCaptureAlert]
    let flash: CallCaptureAlert?
    /// #24130 — le dernier état connu de chaque micro, caméra et partage, par
    /// membre : une ré-annonce du même état n'écrit rien.
    let mediaStates: [String: Bool]

    init(marks: [CallTranscriptCapture] = [], recorders: [CallCaptureAlert] = [], flash: CallCaptureAlert? = nil, mediaStates: [String: Bool] = [:]) {
        self.marks = marks
        self.recorders = recorders
        self.flash = flash
        self.mediaStates = mediaStates
    }

    var alert: CallCaptureAlert? { flash ?? recorders.last }

    /// La fenêtre de 5 s ne garde que le JOURNAL : la capsule suit toujours le
    /// signal, sans quoi un enregistrement repris dans les 5 s resterait sans
    /// alerte. Seule la fin d'un ENREGISTREMENT retire la capsule (et s'écrit
    /// au journal, #24130) : la fin d'une capture ponctuelle, que la passerelle
    /// relaie pour les clients d'avant, ne touche pas un enregistrement en cours.
    func applying(_ signal: CallCaptureSignal, id: String) -> CallCaptureLedger {
        guard signal.isActive else { return stoppingRecording(signal, id: id) }
        let mark = CallTranscriptCapture(id: id, userId: signal.userId, displayName: signal.displayName, kind: signal.kind, capturedAt: signal.at)
        let alert = CallCaptureAlert(id: id, userId: signal.userId, displayName: signal.displayName, kind: signal.kind)
        let showsAlert = !signal.isLocal && signal.kind.raisesCaptureAlert
        return CallCaptureLedger(
            marks: isDuplicate(signal) ? marks : marks + [mark],
            recorders: showsAlert && signal.kind == .recording
                ? recorders.filter { $0.userId != signal.userId } + [alert]
                : recorders,
            flash: showsAlert && signal.kind == .screenshot ? alert : flash,
            mediaStates: mediaStates
        )
    }

    /// #24130 — un micro, une caméra ou un partage qui bascule : une ligne au
    /// journal sur une VRAIE transition seulement, jamais d'alerte.
    func applying(_ toggle: CallMediaToggleSignal, id: String) -> CallCaptureLedger {
        let known = mediaStates[toggle.stateKey] ?? toggle.previous
        let states = mediaStates.merging([toggle.stateKey: toggle.enabled]) { _, new in new }
        guard let known, known != toggle.enabled else {
            return CallCaptureLedger(marks: marks, recorders: recorders, flash: flash, mediaStates: states)
        }
        let mark = CallTranscriptCapture(
            id: id,
            userId: toggle.userId,
            displayName: toggle.displayName,
            kind: toggle.media.journalKind(enabled: toggle.enabled),
            capturedAt: toggle.at
        )
        return CallCaptureLedger(marks: marks + [mark], recorders: recorders, flash: flash, mediaStates: states)
    }

    func dismissingFlash(_ id: String) -> CallCaptureLedger {
        guard flash?.id == id else { return self }
        return CallCaptureLedger(marks: marks, recorders: recorders, flash: nil, mediaStates: mediaStates)
    }

    private func stoppingRecording(_ signal: CallCaptureSignal, id: String) -> CallCaptureLedger {
        guard signal.kind == .recording else { return self }
        let stop = CallTranscriptCapture(id: id, userId: signal.userId, displayName: signal.displayName, kind: .recordingStopped, capturedAt: signal.at)
        let writesStop = signal.journalsStop && isRecording(signal.userId)
        return CallCaptureLedger(
            marks: writesStop ? marks + [stop] : marks,
            recorders: recorders.filter { $0.userId != signal.userId },
            flash: flash,
            mediaStates: mediaStates
        )
    }

    /// Le journal dit qu'il enregistre : son dernier début n'a pas de fin.
    private func isRecording(_ userId: String) -> Bool {
        marks.last { $0.userId == userId && ($0.kind == .recording || $0.kind == .recordingStopped) }?.kind == .recording
    }

    /// Un enregistrement d'écran s'écrit à son début, une fois : repris après
    /// sa fin, c'est un nouveau début ; ré-annoncé pendant qu'il dure, un doublon.
    private func isDuplicate(_ signal: CallCaptureSignal) -> Bool {
        guard signal.kind != .recording else { return isRecording(signal.userId) }
        return marks.contains {
            $0.userId == signal.userId && $0.kind == signal.kind
                && abs(signal.at.timeIntervalSince($0.capturedAt)) < Self.dedupeWindow
        }
    }
}

/// Le fil (`GET /calls/:callId/transcript`) vers le domaine : une sorte
/// inconnue de ce client se laisse de côté, ma propre ligne porte mon nom.
enum CallTranscriptCaptureMapping {
    static func captures(_ remote: [APICallTranscriptCapture], localUserId: String, localName: String) -> [CallTranscriptCapture] {
        remote.compactMap { wire in
            guard let kind = CallTranscriptCaptureKind(rawValue: wire.kind) else { return nil }
            let userId = wire.userId ?? wire.participantId ?? ""
            return CallTranscriptCapture(
                id: wire.id,
                userId: userId,
                displayName: userId == localUserId ? localName : (wire.displayName ?? ""),
                kind: kind,
                capturedAt: wire.at
            )
        }
    }
}

/// Une ligne du journal : une phrase, ou une capture datée.
enum CallJournalItem<Speech> {
    case speech(Speech)
    case capture(CallTranscriptCapture)
}

extension CallJournalItem: Equatable where Speech: Equatable {}

extension CallJournalItem: Identifiable where Speech == CallTranscriptionSegment {
    var id: String {
        switch self {
        case .speech(let segment): return segment.id.uuidString
        case .capture(let capture): return capture.id
        }
    }
}

/// Le journal FIDÈLE (loi 7) : les captures s'insèrent à leur heure parmi les
/// phrases, pendant l'appel comme après. À heure égale, la phrase passe avant.
enum CallJournalTimeline {
    static func merged<Speech>(
        _ speech: [Speech],
        time: (Speech) -> Date,
        captures: [CallTranscriptCapture]
    ) -> [CallJournalItem<Speech>] {
        let ordered = captures.sorted { $0.capturedAt < $1.capturedAt }
        let woven = speech.reduce(into: (items: [CallJournalItem<Speech>](), rest: ordered[...])) { acc, line in
            let at = time(line)
            let due = acc.rest.prefix { $0.capturedAt < at }
            acc.items.append(contentsOf: due.map { CallJournalItem<Speech>.capture($0) })
            acc.rest = acc.rest.dropFirst(due.count)
            acc.items.append(.speech(line))
        }
        return woven.items + woven.rest.map { CallJournalItem<Speech>.capture($0) }
    }
}
