// apps/ios/Meeshy/Features/Main/Views/StickerFusionPlacement.swift

import Foundation
import MeeshySDK

/// **Deux moitiés de sticker réunies tiennent sur UNE ligne (#22858, `docs/product/stickers-a-deux.md`).**
///
/// La loi d'appariement (`StickerPairingLaw`, la même que le web) dit, pour la fenêtre telle qu'elle se lit, quel
/// message porte la fusion et quelle moitié elle a absorbée. Ce type en tire ce que la liste pose : la moitié
/// absorbée quitte le fil, et la ligne de l'autre porte le sticker entier. Une moitié complétée plus loin reste à
/// sa place.
///
/// Un message supprimé ne se joue pas à deux. Une moitié protégée (floutée, éphémère, à vue unique) ne se joue à
/// deux que pour le lecteur qui l'a OUVERTE (`StickerHalfOpenings`, #22947, #22976) : la loi se joue par lecteur,
/// sur les seules moitiés qu'il a ouvertes. Avant, le message voilé n'est pas une moitié pour lui : il ne se réunit
/// avec rien et ne PREND rien, donc son complément reste une moitié seule, que la feuille propose et qu'une autre
/// peut rejoindre. Lever le voile rejoue l'appariement. La fusion vit dans la ligne de celui qui complète, sous les
/// protections de CETTE ligne ; une moitié protégée n'est donc jamais absorbée, même une fois sa fusion formée :
/// elle garde sa ligne, et ses protections avec.
///
/// La loi ne lit que le blob du sticker, en facette minimale, et seulement si la table connaît au moins une
/// combinaison : une conversation sans sticker à deux ne paie qu'un parcours.
nonisolated enum StickerFusionPlacement {

    /// Ce que la ligne qui porte une fusion doit savoir pour la dessiner.
    nonisolated struct Fusion: Equatable, Sendable {
        /// La combinaison réunie : ses deux moitiés et le sticker entier.
        let combination: StickerCombination
        /// La ligne de l'autre moitié, plus ancienne.
        let partnerLocalId: String
        let authorAId: String
        let authorBId: String
    }

    nonisolated struct Placement: Equatable {
        /// La fenêtre sans les moitiés absorbées, dans le même ordre.
        let displayed: [MessageRecord]
        /// La fusion de chaque ligne qui en porte une, par `localId`.
        let fusions: [String: Fusion]
        /// Où retrouver une moitié absorbée : son identifiant serveur, vers la ligne qui porte sa fusion. Une
        /// citation qui la désigne saute ainsi vers le sticker entier.
        let absorbedServerIds: [String: String]
    }

    /// Les lignes dont la fusion s'est formée, défaite ou a changé entre deux poses : elles se redessinent même
    /// si LEUR version n'a pas bougé, parce que c'est l'autre moitié qui a changé.
    static func changedRows(from old: [String: Fusion], to new: [String: Fusion]) -> Set<String> {
        Set(old.keys).union(new.keys).filter { old[$0] != new[$0] }
    }

    static func place(
        _ records: [MessageRecord],
        combinations: StickerCombinationTable,
        openings: StickerHalfOpenings = .closed
    ) -> Placement {
        let untouched = Placement(displayed: records, fusions: [:], absorbedServerIds: [:])
        guard !combinations.combinations.isEmpty else { return untouched }
        let halvesByRecord = records.map { Self.halves(of: $0, in: combinations, openedBy: openings) }
        guard halvesByRecord.contains(where: { !$0.isEmpty }) else { return untouched }

        let messages = zip(records, halvesByRecord).map { record, recordHalves in
            StickerPairingMessage(
                id: pairingId(of: record),
                senderId: record.senderId,
                replyToId: record.replyToId,
                halves: recordHalves
            )
        }
        let pairings = StickerPairingLaw.resolve(messages)
        let recordByPairingId = Dictionary(
            records.map { (pairingId(of: $0), $0) },
            uniquingKeysWith: { _, last in last }
        )
        let fusions = zip(records, pairings).reduce(into: [String: Fusion]()) { found, entry in
            guard case .fusion(let key, let withId, let authorA, let authorB) = entry.1,
                  let combination = combinations.combination(forKey: key),
                  let partner = recordByPairingId[withId] else { return }
            found[entry.0.localId] = Fusion(
                combination: combination,
                partnerLocalId: partner.localId,
                authorAId: authorA,
                authorBId: authorB
            )
        }
        guard !fusions.isEmpty else { return untouched }
        let absorbed = zip(records, pairings).reduce(into: [String: String]()) { found, entry in
            guard case .absorbed(let intoId) = entry.1,
                  !entry.0.keepsItsRowWhenFused,
                  let into = recordByPairingId[intoId]?.localId,
                  fusions[into] != nil else { return }
            found[entry.0.localId] = into
        }
        let absorbedServerIds = records.reduce(into: [String: String]()) { found, record in
            guard let into = absorbed[record.localId], let serverId = record.serverId, !serverId.isEmpty else { return }
            found[serverId] = into
        }
        return Placement(
            displayed: records.filter { absorbed[$0.localId] == nil },
            fusions: fusions,
            absorbedServerIds: absorbedServerIds
        )
    }

    /// Ce que la bulle de la ligne reçoit : la combinaison, et ses deux auteurs nommés pour CE lecteur. Le lecteur
    /// se lit sous `viewerName` (« Vous »), l'auteur de la ligne sous le nom de son message, l'autre sous celui
    /// de la moitié absorbée.
    static func fusion(
        _ fusion: Fusion,
        rowSenderId: String,
        rowSenderName: String?,
        partnerName: String?,
        viewerId: String,
        viewerName: String
    ) -> StickerFusion {
        let name: (String) -> String? = { authorId in
            guard authorId != viewerId else { return viewerName }
            return authorId == rowSenderId ? rowSenderName : partnerName
        }
        return StickerFusion(
            combination: fusion.combination,
            authorAId: fusion.authorAId,
            authorBId: fusion.authorBId,
            authorAName: name(fusion.authorAId),
            authorBName: name(fusion.authorBId)
        )
    }

    /// La ligne qui porte le sticker entier ne CITE pas la moitié qu'elle a absorbée (#22810) : un complément part
    /// en réponse à sa moitié, et cette citation mènerait à la ligne elle-même, qui montre déjà les deux. Une
    /// moitié complétée de loin reste à sa place : sa citation reste, elle y mène.
    static func quotesItsOwnRow(replyToId: String?, rowLocalId: String, rowOfServerId: [String: String]) -> Bool {
        guard let replyToId, !replyToId.isEmpty else { return false }
        return rowOfServerId[replyToId] == rowLocalId
    }

    /// L'identifiant sous lequel la loi connaît un message : celui du serveur dès qu'il existe, parce qu'une
    /// réponse désigne sa cible par lui.
    static func pairingId(of record: MessageRecord) -> String {
        guard let serverId = record.serverId, !serverId.isEmpty else { return record.localId }
        return serverId
    }

    nonisolated private struct StickerFacet: Decodable {
        let templateId: String?
    }

    /// Les moitiés que la loi lit de cette ligne POUR CE LECTEUR : aucune tant qu'il ne l'a pas ouverte. La règle
    /// des ouvertures n'est interrogée que pour une ligne qui porte une moitié : elle relit ses pièces.
    private static func halves(
        of record: MessageRecord,
        in combinations: StickerCombinationTable,
        openedBy openings: StickerHalfOpenings
    ) -> [StickerHalf] {
        guard record.deletedAt == nil,
              let json = record.stickerJson,
              let facet = try? JSONDecoder().decode(StickerFacet.self, from: Data(json.utf8)) else { return [] }
        let halves = combinations.halves(ofTemplateId: facet.templateId)
        guard !halves.isEmpty, openings.hasOpened(StickerHalfOpenings.Half(record: record)) else { return [] }
        return halves
    }
}
