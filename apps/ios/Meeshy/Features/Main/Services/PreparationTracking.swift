import SwiftUI
import MeeshySDK
import MeeshyUI

/// Site UNIQUE : suivre une préparation jusqu'à `.ready` et la promouvoir dans
/// les trois dictionnaires que le pipeline de publication lit.
enum PreparationTracking {
    /// `capturedInApp` : la pièce sort de la caméra de l'application (#9775).
    /// La provenance n'est connue qu'ICI, au moment où la prise rejoint le
    /// message ; elle voyage ensuite sur la pièce jusqu'au téléversement.
    static func track(
        _ prep: PreparingAttachment,
        preparing: Binding<[PreparingAttachment]>,
        attachments: Binding<[MessageAttachment]>,
        mediaFiles: Binding<[String: URL]>,
        thumbnails: Binding<[String: UIImage]>,
        capturedInApp: Bool = false,
        origin: ContentOrigin? = nil
    ) {
        // La place se réserve À LA SÉLECTION (#9776) : ce qui est déjà dans la
        // zone, prêt ou en préparation, précède cette pièce, quel que soit
        // l'ordre dans lequel les préparations finissent.
        let selectedBefore = Set(attachments.wrappedValue.map(\.id) + preparing.wrappedValue.map(\.id))
        preparing.wrappedValue.append(prep)
        Task { @MainActor [prep] in
            let outcome = await prep.awaitCompletion()
            defer { preparing.wrappedValue.removeAll { $0.id == prep.id } }
            switch outcome {
            case .success(let prepared):
                guard preparing.wrappedValue.contains(where: { $0.id == prep.id }) else {
                    // Retirée (✕) à l'instant où elle finissait : elle ne revient pas.
                    try? FileManager.default.removeItem(at: prepared.fileURL)
                    return
                }
                mediaFiles.wrappedValue[prepared.attachment.id] = prepared.fileURL
                if let thumb = prep.thumbnail {
                    thumbnails.wrappedValue[prepared.attachment.id] = thumb
                }
                attachments.wrappedValue = placed(promoted(prepared.attachment, capturedInApp: capturedInApp, origin: origin),
                                                  in: attachments.wrappedValue, selectedBefore: selectedBefore)
                HapticFeedback.success()
            case .failure(.preparationFailed(let message)):
                FeedbackToastManager.shared.showError(message)
            case .failure(.withdrawn):
                break
            }
        }
    }

    /// **Attendre ce qui se prépare** (l'envoi de la barre) : chaque
    /// pièce finit — prête ou en échec — et quitte la liste ; le message part ensuite
    /// avec tout ce qui a été choisi. `track` retire chaque pièce juste après sa fin,
    /// d'où le passage de main entre deux attentes.
    static func awaitAll(_ preparing: Binding<[PreparingAttachment]>) async {
        while let next = preparing.wrappedValue.first {
            _ = await next.awaitCompletion()
            await Task.yield()
        }
    }

    /// La pièce prête prend la place que sa sélection lui réservait : juste
    /// après la dernière pièce choisie AVANT elle, donc avant toute pièce
    /// choisie après elle et prête plus tôt. Sélection 3,1,5,2,4 ⇒ zone
    /// 3,1,5,2,4, même si 4 finit le premier.
    nonisolated static func placed(_ ready: MessageAttachment, in zone: [MessageAttachment],
                                   selectedBefore: Set<String>) -> [MessageAttachment] {
        let index = zone.lastIndex { selectedBefore.contains($0.id) }.map { $0 + 1 } ?? 0
        var ordered = zone
        ordered.insert(ready, at: index)
        return ordered
    }

    /// La pièce prête telle qu'elle rejoint le message : une capture le DIT,
    /// rien d'autre ne le déclare à sa place.
    nonisolated static func promoted(_ attachment: MessageAttachment, capturedInApp: Bool,
                                     origin: ContentOrigin? = nil, audioKind: AudioKind? = nil) -> MessageAttachment {
        var declared = attachment
        declared.origin = capturedInApp ? .captured : (origin?.declarableForAttachment ?? attachment.origin)
        declared.capturedInApp = capturedInApp || attachment.capturedInApp
        declared.audioKind = audioKind ?? attachment.audioKind
        return declared
    }
}

/// Ce que l'hôte prépare encore, lu AU TOUCHER d'envoi et non à la dernière passe de rendu.
struct ComposerHostPreparations {
    let isPending: @MainActor () -> Bool
    let finish: @MainActor () async -> Void

    init(_ preparing: Binding<[PreparingAttachment]>) {
        isPending = { !preparing.wrappedValue.isEmpty }
        finish = { await PreparationTracking.awaitAll(preparing) }
    }
}

/// Tout ce qui est en route vers la zone : les médias touchés que la photothèque n'a pas encore remis, puis ceux que
/// l'hôte prépare.
@MainActor
struct ComposerPiecesOnTheWay {
    let grid: RecentMediaGridSession
    let host: ComposerHostPreparations?

    var isPending: Bool { !grid.joiningIds.isEmpty || host?.isPending() == true }

    func whenArrived(_ resume: @escaping @MainActor () -> Void) {
        HapticFeedback.light()
        Task {
            while !grid.joiningIds.isEmpty, await cancellableSleep(for: .milliseconds(50)) {}
            await host?.finish()
            resume()
        }
    }
}

/// L'envoi touché pendant qu'une pièce se prépare : il attend une seule fois, puis reprend.
nonisolated struct ComposerPiecesWait: Equatable, Sendable {
    enum Verdict: Equatable, Sendable { case sends, waits, alreadyWaits }

    private var isWaiting = false

    init() {}

    mutating func ask(isPreparing: Bool) -> Verdict {
        if isWaiting { return .alreadyWaits }
        isWaiting = isPreparing
        return isPreparing ? .waits : .sends
    }

    mutating func end() { isWaiting = false }
}
