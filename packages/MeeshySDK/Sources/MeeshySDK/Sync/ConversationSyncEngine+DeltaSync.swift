import Foundation
import Combine
import os

// ConversationSyncEngine — le delta par `/sync` : client, créance, fusion des lignes servies.
// Voir la note d'extraction en tête de `ConversationSyncEngine.swift` (#4172).

extension ConversationSyncEngine {
    // MARK: - Delta via /sync (#4172 tranche 2b)

    enum CheminDuDelta {
        /// `rehydrater` : la fenêtre des lignes que `/sync` a laissées en
        /// retard (#7787), à relire par la route riche.
        case traite(DeltaOutcome, rehydrater: Date?)
        case repli(RaisonDuRepliDeSync)
    }

    func listeParSync() -> ConversationListDelta {
        ConversationListDelta(api: api, client: syncDeltaOverride ?? SyncDeltaClient(baseURL: api.baseURL))
    }

    /// LE DELTA PAR `/sync` — la collection `conversations`, le `seq` ANNONCÉ
    /// (sans lui la passerelle ne calcule jamais de trou, `routes/sync/index.ts`),
    /// et le curseur SERVEUR (`checkpoint`) comme watermark.
    ///
    /// LES LIGNES SONT DEMANDÉES COMPLÈTES (#26660) : une seule requête repeint
    /// la liste, une de plus par centaine de conversations changées
    /// (`ConversationDeltaRead`). Une passerelle antérieure en sert de MAIGRES (ni
    /// aperçu, ni non-lus) ; elles se fusionnent, et la route riche relit celles qui
    /// ont bougé — `ConversationDeltaRules.lignesAAppliquer` tranche.
    func deltaViaSync() async -> CheminDuDelta {
        let liste = listeParSync()
        guard let creance = await liste.credential() else { return .repli(.creanceAbsente) }
        let compte = await currentUserId()
        let since = lastSyncTimestamp
        let lecture = await liste.read(
            since: WireDate.string(from: since),
            validator: listDeltaValidator?.presentable(for: compte, since: since),
            credential: creance,
            readerId: compte,
            listed: { await self.cache.conversations.loadIgnoringExpiry(for: "list")?.items ?? [] },
            stillMine: { await self.ownsSession() }
        )
        guard let fusion = await appliqueLesPages(lecture.pages) else { return .traite(.failed, rehydrater: nil) }

        switch lecture.end {
        case .unchanged:
            // Le contenu est celui que le dernier delta a appliqué en entier
            // (`ListDeltaValidator`) : rien à peindre, rien à avancer.
            return .traite(.complete, rehydrater: nil)
        case let .interrupted(raison):
            // Une page manque : ce qui a été lu est peint, le watermark reste, et
            // le chemin historique rejoue la même fenêtre. Un refus (collection
            // non servie par ce déploiement) prend le même repli nommé.
            return .repli(raison)
        case .cut:
            // La fenêtre n'est pas PROUVÉE complète : le watermark reste en place,
            // et l'appelant escalade vers `fullSync`.
            return .traite(DeltaOutcome(succeeded: true, mayHaveMore: true), rehydrater: fusion.rereadSince)
        case let .whole(checkpoint, etag):
            // LE WATERMARK EST LE CURSEUR SERVEUR : l'horloge de la passerelle,
            // jamais celle de l'appareil (R15b).
            if let checkpoint, let date = WireDate.date(from: checkpoint) {
                lastSyncTimestamp = max(lastSyncTimestamp, date)
            }
            if fusion.rereadSince == nil, let etag {
                listDeltaValidator = ListDeltaValidator(owner: compte, since: lastSyncTimestamp, etag: etag)
            }
            return .traite(.complete, rehydrater: fusion.rereadSince)
        }
    }

    /// Les pages lues, écrites en UNE fois. `nil` : rien n'a été écrit, le compte
    /// a changé pendant la lecture.
    private func appliqueLesPages(_ pages: [ConversationDeltaRead.Page]) async -> ConversationDeltaFold? {
        guard !pages.isEmpty else { return ConversationDeltaFold(cached: []) }
        guard await ownsSession() else { return nil }
        let existing = await cache.conversations.loadIgnoringExpiry(for: "list")?.items ?? []
        var fusion = ConversationDeltaFold(cached: existing)
        for page in pages { fusion.apply(page) }

        for partie in fusion.departures {
            await cache.forgetAnnouncedRemoval(of: partie, listed: existing)
            await SearchIndex.shared.removeConversation(id: partie)
        }
        guard await saveSorted(fusion.list, to: "list", baseline: existing) else { return nil }
        await SearchIndex.shared.indexConversations(fusion.written)
        _conversationsDidChange.send()
        listDeltaValidator = nil
        return fusion
    }

    /// Façade : la fusion par champs servis vit dans `ConversationDeltaRules`.
    static func fusionneLigneDeSync(existante: MeeshyConversation?, recue: MeeshyConversation) -> MeeshyConversation {
        ConversationDeltaRules.fusionneLigneDeSync(existante: existante, recue: recue)
    }

    /// Façade : la fusion des deltas (upserts, inactifs, tombstones) vit dans `ConversationDeltaRules`.
    static func mergeDeltaConversations(
        existing: [MeeshyConversation],
        deltas: [MeeshyConversation],
        tombstoneIds: [String] = []
    ) -> (merged: [MeeshyConversation], removedIds: [String]) {
        ConversationDeltaRules.mergeDeltaConversations(existing: existing, deltas: deltas, tombstoneIds: tombstoneIds)
    }
}
