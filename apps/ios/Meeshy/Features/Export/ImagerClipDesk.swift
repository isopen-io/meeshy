import Foundation
import MeeshySDK

/// Le passage choisi pour CETTE carte (#26087) : une durée qui commence en
/// `start`, ou la fenêtre que les poignées ont tirée. Jamais enregistré.
nonisolated struct ImagerClipChoice: Equatable, Sendable {
    private(set) var start: Double = 0
    /// `nil` : une durée ou une part décide.
    private(set) var passage: ImagerClipWindow?

    /// Une durée est choisie : elle part d'où l'extrait commençait.
    mutating func pickLength(from window: ImagerClipWindow) {
        start = window.start
        passage = nil
    }

    /// La fenêtre glisse : sa durée ne change pas, celle qui l'a choisie reste allumée.
    mutating func slide(to window: ImagerClipWindow) {
        start = window.start
        if passage != nil { passage = window }
    }

    /// Une poignée est tirée : plus aucune durée n'est allumée.
    mutating func trim(to window: ImagerClipWindow) {
        start = window.start
        passage = window
    }
}

/// Le fichier d'une vidéo, lu UNE fois quand une sortie animée est choisie : il
/// donne sa durée, sert l'écoute dans l'aperçu, puis l'export.
nonisolated struct ImagerClipFile: Equatable, Sendable {
    let id: String
    /// `nil` : la vidéo n'a pas pu se lire.
    let url: URL?
    let duration: Double?
    /// Une copie faite pour l'atelier — elle s'efface avec lui.
    let isCopy: Bool

    func discard() {
        guard isCopy, let url else { return }
        try? FileManager.default.removeItem(at: url)
    }

    static func load(_ item: MessageCardSubjectMedia) async -> ImagerClipFile {
        let url = await MessageCardMediaLoader.localFile(item.fileURL, kind: .video)
        return ImagerClipFile(id: item.media.id, url: url, duration: await MessageCardMediaLoader.duration(of: url),
                              isCopy: MessageCardMediaLoader.localURL(item.fileURL) == nil)
    }
}

/// Ce que la facette « Extrait » règle — LOI PURE posée sur `ImagerClipLaw`.
struct ImagerClipOffer: Equatable {
    /// `nil` : rien ne s'anime.
    let law: ImagerClipLaw?
    let window: ImagerClipWindow
    /// La durée allumée — `nil` : les poignées ont décidé.
    let length: ImagerClipLength?
    /// Le son dont la bande montre l'onde — `nil` pour une vidéo, qui montre une règle.
    let sound: MessageCardMedia?

    static let none = ImagerClipOffer(law: nil, window: ImagerClipWindow(start: 0, duration: 0), length: nil, sound: nil)

    var isEmpty: Bool { law == nil }
    var total: Double? { law?.total }

    /// « Tout » d'abord : le choix par défaut se voit à côté de la bande, sans défiler.
    var lengths: [ImagerClipLength] {
        let offered = law?.lengths ?? []
        return offered.filter { $0 == .all } + offered.filter { $0 != .all }
    }

    static func of(output: MessageCardOutput, media: [MessageCardMedia], length: ImagerClipLength, choice: ImagerClipChoice) -> ImagerClipOffer {
        guard let law = MessageCardMotionPlan.law(output, media: media),
              let plan = MessageCardMotionPlan.of(output, media: media, length: length, start: choice.start, passage: choice.passage) else { return .none }
        let source = MessageCardMotionPlan.source(of: media)
        let lit = law.lengths.contains(length) ? length : law.defaultLength
        return ImagerClipOffer(law: law, window: ImagerClipWindow(start: plan.start, duration: plan.duration),
                               length: choice.passage == nil ? lit : nil, sound: source?.kind == .audio ? source : nil)
    }

    /// Les hauteurs de la bande : l'onde du son entier (la même que la carte
    /// tant qu'il n'a pas été lu), une règle égale pour une vidéo.
    func levels(_ count: Int) -> [Double] {
        guard let sound else { return Array(repeating: 0.3, count: count) }
        return sound.samples.isEmpty
            ? MessageCardMedia.syntheticSamples(seed: sound.id, count: count)
            : MessageCardMedia.resample(sound.samples, count: count)
    }

    /// Le mot d'une durée : « 15 s », « Tout », ou une part et ce qu'elle dure.
    func label(_ length: ImagerClipLength) -> String {
        guard let quarters = length.quarters, let quarter = ImagerQuarter(rawValue: quarters), let total else {
            return MessageCardExportText.clipLabel(length)
        }
        return ImagerLengthLabel.label(for: ImagerLengthChoice(quarter: quarter, duration: total * Double(quarters) / 4))
    }
}

/// Ce que le doigt tient sur la bande — LOI PURE. Autour d'un bord, sa poignée ;
/// ailleurs, la fenêtre. Quand les deux bords se touchent, celui qui peut encore
/// s'écarter passe devant.
nonisolated enum ImagerClipGrip: Equatable, Sendable {
    case handle(ImagerClipHandle)
    case window

    static let reach: Double = 22

    static func held(at x: Double, width: Double, window: ImagerClipWindow, total: Double) -> ImagerClipGrip {
        guard width > 0, total > 0 else { return .window }
        let toStart = abs(x - window.start / total * width)
        let toEnd = abs(x - window.end / total * width)
        guard min(toStart, toEnd) <= reach else { return .window }
        guard abs(toStart - toEnd) > 1 else { return .handle(window.start > total / 2 ? .start : .end) }
        return .handle(toStart < toEnd ? .start : .end)
    }

    /// La fenêtre quand le doigt a glissé de `seconds` depuis `window`.
    func moved(_ window: ImagerClipWindow, by seconds: Double, law: ImagerClipLaw) -> ImagerClipWindow {
        switch self {
        case .handle(.start): return law.trimmed(window, handle: .start, to: window.start + seconds)
        case .handle(.end): return law.trimmed(window, handle: .end, to: window.end + seconds)
        case .window: return Self.slid(window, to: window.start + seconds, law: law)
        }
    }

    /// La même durée, posée en `start` sans sortir du média.
    static func slid(_ window: ImagerClipWindow, to start: Double, law: ImagerClipLaw) -> ImagerClipWindow {
        let latest = max(0, (law.total ?? window.end) - window.duration)
        return ImagerClipWindow(start: min(latest, max(0, start)), duration: window.duration)
    }
}
