import Foundation
import GRDB
import os

extension MessagePersistenceActor {
    // MARK: - Group B Migration APIs (cache/load/refresh paths)

    /// Upsert a batch of API messages into GRDB, preserving any richer local
    /// state (layout cache, optimistic fields) for rows that already exist.
    /// Called from load/refresh paths so the MessageStore observation surfaces
    /// the authoritative server data without a direct `messages = ...` write.
    /// `preferredLanguages` — le prisme ORDONNÉ du lecteur, par lequel la
    /// citation gravée dans `replyToJson` descend le Prisme (même descente que
    /// `APIMessage.toMessage(preferredLanguages:)`). Vide ⇒ l'original.
    ///
    /// Seules les conversations où une ligne a réellement changé sont
    /// rafraîchies : un upsert sans effet n'écrit rien et ne poste rien.
    public func upsertFromAPIMessages(_ apiMessages: [APIMessage], preferredLanguages: [String] = []) async throws {
        guard !apiMessages.isEmpty else { return }
        let context = APIMessageUpsert.Context(
            currentUserId: currentUserId, preferredLanguages: preferredLanguages, conversationSeals: conversationSeals)
        await carrySentCopies(to: apiMessages)
        let (changedConvIds, loweredConvIds) = try await dbWriter.write { db -> (Set<String>, Set<String>) in
            var lowered: Set<String> = []
            let changed = try APIMessageUpsert.upsertBatch(apiMessages, context: context, in: db) { lowered.insert($0) }
            return (changed, lowered)
        }
        loweredConvIds.forEach(liveReceipts.missedReceipts(in:))
        if !changedConvIds.isEmpty {
            postMessageStoreRefresh(conversationIds: changedConvIds)
        }
        // Ce qui attendait ces lignes s'y applique quel que soit l'appelant : le flux comme les écritures REST directes.
        replayPendingRowEvents(for: apiMessages.map(\.id))
    }

    /// Reporte la copie de MES pièces sous l'adresse que la charge leur donne,
    /// avant que la ligne ne la montre (#9839, #25229). Le premier passage après
    /// l'envoi est souvent celui-ci : l'écho peut manquer, la page REST non.
    private func carrySentCopies(to apiMessages: [APIMessage]) async {
        let own = apiMessages.filter { api in
            let author = api.sender?.resolvedUserId
            return !(api.attachments ?? []).isEmpty && (author == nil || currentUserId == nil || author == currentUserId)
        }
        guard !own.isEmpty else { return }
        let rows: [String: MessageRecord]
        do {
            rows = try await dbWriter.read { db in
                try own.reduce(into: [:]) { $0[$1.id] = try APIMessageUpsert.existingRecord(for: $1, in: db) }
            }
        } catch {
            Logger.messages.error("Sent copies not carried, rows unreadable: \(error.localizedDescription, privacy: .public)")
            return
        }
        for api in own {
            guard let row = rows[api.id], currentUserId == nil || row.senderId == currentUserId,
                  let previousJson = row.attachmentsJson,
                  let previous = JSONDecoder().decodeOrLog([MeeshyMessageAttachment].self, from: previousJson, field: "attachmentsJson(old)", id: api.id)
            else { continue }
            let served = (api.attachments ?? []).map { APIMessageUpsert.attachment(from: $0, api: api, thumbColor: "") }
            await SentMediaCopyCarry(
                from: previous, to: served, messageFlags: row.effectFlags | APIMessageUpsert.effectFlags(for: api)
            ).perform()
        }
    }
}
