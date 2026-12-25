import Foundation
import MeeshySDK
import MeeshyUI

/// **Quels stickers lire d'avance (#26351)** — la règle, pure.
///
/// Deux lectures, et seulement elles : ce que dessine un item de PACK par sa référence, et l'image de repos d'un
/// sticker hérité du catalogue (`cat.…`). Un emoji se peint sans lecture ; un sticker de bibliothèque et un média
/// de fournisseur ne se gardent nulle part hors de leur magasin. Une passe est BORNÉE (`limit` lignes) et une
/// ligne ne se regarde qu'une fois.
nonisolated enum StickerRefWarmUpRule {

    /// Les lignes qu'une passe regarde au plus : quelques écrans de stickers, pas une fenêtre entière.
    static let limit = 24
    /// Au-delà, la liste des lignes déjà regardées repart de zéro : elle ne grossit pas avec la session.
    static let seenCeiling = 4_096

    /// Ce qu'une ligne cite : sa référence, ou son gabarit hérité.
    nonisolated struct Cited: Equatable, Sendable {
        let row: String
        let ref: StickerReference?
        let templateId: String?
    }

    nonisolated struct Batch: Equatable, Sendable {
        /// Les lignes regardées par cette passe : elles ne se regardent plus.
        let rows: Set<String>
        /// Les items de pack à lire, dans l'ordre des lignes, sans doublon.
        let references: [StickerReference]
        /// Les gabarits hérités du catalogue dont l'image de repos se relit du disque, sans doublon.
        let restStills: [String]

        var isEmpty: Bool { references.isEmpty && restStills.isEmpty }
    }

    /// Les stickers des messages d'une fenêtre que `seen` n'a pas encore regardés, les plus récents d'abord.
    static func batch(citedBy records: [MessageRecord], skipping seen: Set<String>,
                      limit: Int = StickerRefWarmUpRule.limit) -> Batch {
        let rows = records
            .filter { $0.stickerJson != nil && $0.deletedAt == nil && !seen.contains(row(ofMessage: $0.localId)) }
            .sorted { $0.createdAt > $1.createdAt }
            .prefix(limit)
        let cited = rows.map { record -> Cited in
            let facet = StickerFusionPlacement.facet(of: record)
            return Cited(row: row(ofMessage: record.localId), ref: facet?.ref, templateId: facet?.templateId)
        }
        return batch(of: cited)
    }

    /// Les stickers des commentaires d'un fil que `seen` n'a pas encore regardés, dans l'ordre reçu.
    static func batch(in comments: [FeedComment], skipping seen: Set<String>,
                      limit: Int = StickerRefWarmUpRule.limit) -> Batch {
        let rows = comments
            .filter { $0.sticker != nil && !seen.contains(row(ofComment: $0.id)) }
            .prefix(limit)
        let cited = rows.map { comment -> Cited in
            Cited(row: row(ofComment: comment.id), ref: comment.stickerRef, templateId: comment.sticker?.templateId)
        }
        return batch(of: cited)
    }

    static func batch(of cited: [Cited]) -> Batch {
        Batch(rows: Set(cited.map(\.row)),
              references: packReferences(cited.map(\.ref)),
              restStills: catalogueTemplates(cited))
    }

    /// Les items de pack, dans l'ordre reçu, sans doublon.
    static func packReferences(_ refs: [StickerReference?]) -> [StickerReference] {
        refs.reduce(into: [StickerReference]()) { kept, candidate in
            guard let candidate, case .pack = candidate, !kept.contains(candidate) else { return }
            kept.append(candidate)
        }
    }

    /// Les gabarits `cat.…` des lignes SANS référence : une ligne qui en porte une se dessine par elle.
    static func catalogueTemplates(_ cited: [Cited]) -> [String] {
        cited.reduce(into: [String]()) { kept, sticker in
            guard sticker.ref == nil, let templateId = sticker.templateId,
                  StickerCatalogueTemplate(templateId: templateId) != nil,
                  !kept.contains(templateId) else { return }
            kept.append(templateId)
        }
    }

    static func row(ofMessage localId: String) -> String { "m:" + localId }

    static func row(ofComment id: String) -> String { "c:" + id }
}

/// **Les stickers d'un fil, lus AVANT que leurs lignes paraissent (#26351).**
///
/// Une vue ne peut rien lire avant sa première image : sa tâche part après. Ce que l'appareil garde d'un sticker
/// — manifeste, actif, film, image de repos — se lit donc ici, dès que les lignes sont connues (l'ouverture d'une
/// conversation, une fenêtre qui change, un fil de commentaires qui arrive), sans réseau, et la vue le trouve en
/// mémoire à son `init` (`StickerRefMemory`, `StickerStillShelf`).
///
/// L'orchestration vit ici, côté app : c'est elle qui décide QUAND lire et pour quel lecteur. Le prisme est
/// celui des bulles et des commentaires (`ReaderPrism.resolve`) : une autre descente ne retrouverait rien.
@MainActor
enum StickerRefWarmUp {

    /// Les lignes déjà regardées : une fenêtre reposée cent fois ne relit pas cent fois ses stickers.
    private static var seen: Set<String> = []

    /// Lit d'avance les stickers des messages d'une fenêtre. Rend la tâche, pour les témoins ; `nil` quand
    /// rien n'est à lire.
    @discardableResult
    static func warm(citedBy records: [MessageRecord],
                     loader: any StickerRefLoading = StickerRefLoader.shared) -> Task<Void, Never>? {
        launch(StickerRefWarmUpRule.batch(citedBy: records, skipping: seen), loader: loader)
    }

    /// Lit d'avance les stickers des commentaires d'un fil.
    @discardableResult
    static func warm(in comments: [FeedComment],
                     loader: any StickerRefLoading = StickerRefLoader.shared) -> Task<Void, Never>? {
        launch(StickerRefWarmUpRule.batch(in: comments, skipping: seen), loader: loader)
    }

    /// Oublie les lignes regardées : à la fermeture de session, avec la mémoire qu'elles ont remplie.
    static func forget() {
        seen = []
    }

    private static func launch(_ batch: StickerRefWarmUpRule.Batch, loader: any StickerRefLoading) -> Task<Void, Never>? {
        guard !batch.rows.isEmpty else { return nil }
        if seen.count > StickerRefWarmUpRule.seenCeiling { seen = [] }
        seen.formUnion(batch.rows)
        guard !batch.isEmpty else { return nil }
        let references = batch.references
        let restStills = batch.restStills
        let prism = ReaderPrism.resolve(for: AuthManager.shared.currentUser)
        return Task {
            await restoreRestStills(of: restStills)
            await StickerRefMemory.warm(references, prism: prism, loader: loader)
        }
    }

    /// Relit du disque l'image de repos de ces gabarits : la case d'un sticker hérité la trouve à son `init`.
    private static func restoreRestStills(of templateIds: [String]) async {
        for templateId in templateIds {
            guard !Task.isCancelled else { return }
            _ = await StickerStillShelf.shared.restore(CatalogueStickerMemory.key(templateId: templateId))
        }
    }
}
