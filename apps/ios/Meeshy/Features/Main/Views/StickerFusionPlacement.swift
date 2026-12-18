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
        /// Le sticker entier par sa référence, quand les deux moitiés citent un manifeste de pack (#23147).
        var fusionRef: PackStickerRef? = nil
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

    /// - Parameter revisions: les manifestes de pack que l'appareil a (#23147) — un sticker par référence tire ses
    ///   moitiés de la version qu'il CITE (`StickerRevisionCombinations`), un sticker hérité de la table héritée.
    static func place(
        _ records: [MessageRecord],
        combinations: StickerCombinationTable,
        openings: StickerHalfOpenings = .closed,
        revisions: [StickerPackRevision] = []
    ) -> Placement {
        let untouched = Placement(displayed: records, fusions: [:], absorbedServerIds: [:])
        guard !combinations.combinations.isEmpty || !revisions.isEmpty else { return untouched }
        let facets = records.map(Self.facet(of:))
        let halvesByRecord = zip(records, facets).map { record, facet in
            Self.halves(of: record, facet: facet, in: combinations, revisions: revisions, openedBy: openings)
        }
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
        let fusions = records.indices.reduce(into: [String: Fusion]()) { found, index in
            guard case .fusion(let key, let withId, let authorA, let authorB) = pairings[index],
                  let partner = recordByPairingId[withId],
                  let combination = Self.combination(forKey: key, ref: facets[index]?.ref,
                                                     legacy: combinations, revisions: revisions) else { return }
            found[records[index].localId] = Fusion(
                combination: combination,
                partnerLocalId: partner.localId,
                authorAId: authorA,
                authorBId: authorB,
                fusionRef: facets[index]?.ref.flatMap {
                    StickerRevisionCombinations.fusionRef(of: $0, key: key, among: revisions)
                }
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
            authorBName: name(fusion.authorBId),
            fusionRef: fusion.fusionRef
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

    /// Ce que la loi lit du blob d'un sticker : son gabarit hérité et sa référence. Tolérant champ par champ :
    /// une référence illisible ne retire pas le gabarit.
    nonisolated struct StickerFacet: Decodable {
        let templateId: String?
        let ref: StickerReference?

        private enum CodingKeys: String, CodingKey { case templateId, ref }

        init(from decoder: any Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            templateId = try? values.decodeIfPresent(String.self, forKey: .templateId)
            ref = try? values.decodeIfPresent(StickerReference.self, forKey: .ref)
        }
    }

    static func facet(of record: MessageRecord) -> StickerFacet? {
        guard record.deletedAt == nil, let json = record.stickerJson else { return nil }
        return try? JSONDecoder().decode(StickerFacet.self, from: Data(json.utf8))
    }

    /// Les moitiés que la loi lit de cette ligne POUR CE LECTEUR : aucune tant qu'il ne l'a pas ouverte. La règle
    /// des ouvertures n'est interrogée que pour une ligne qui porte une moitié : elle relit ses pièces. Un sticker
    /// par référence se lit dans la version qu'il cite ; un sticker hérité, dans la table héritée — les deux
    /// tables ne se mêlent jamais.
    private static func halves(
        of record: MessageRecord,
        facet: StickerFacet?,
        in combinations: StickerCombinationTable,
        revisions: [StickerPackRevision],
        openedBy openings: StickerHalfOpenings
    ) -> [StickerHalf] {
        guard let facet else { return [] }
        let halves = Self.citedRevisionIsKnown(facet.ref, among: revisions)
            ? facet.ref.map { StickerRevisionCombinations.halves(of: $0, among: revisions) } ?? []
            : combinations.halves(ofTemplateId: facet.templateId)
        guard !halves.isEmpty, openings.hasOpened(StickerHalfOpenings.Half(record: record)) else { return [] }
        return halves
    }

    /// La combinaison que nomme `key` : dans la version que cite la référence de la ligne qui complète quand
    /// l'appareil l'a, sinon dans la table héritée.
    private static func combination(
        forKey key: String,
        ref: StickerReference?,
        legacy combinations: StickerCombinationTable,
        revisions: [StickerPackRevision]
    ) -> StickerCombination? {
        guard case .pack(let pack)? = ref,
              let revision = StickerRevisionCombinations.cited(pack, among: revisions) else {
            return combinations.combination(forKey: key)
        }
        return StickerRevisionCombinations.combinations(of: revision).first { $0.key == key }
    }

    /// La ligne se lit-elle par le manifeste qu'elle cite ? Oui pour un emoji, un sticker de bibliothèque ou un
    /// média (ils ne se combinent jamais) et pour un item de pack dont l'appareil a la version. Un item dont la
    /// version manque encore retombe sur la table héritée par son `templateId`, s'il en porte un.
    static func citedRevisionIsKnown(_ ref: StickerReference?, among revisions: [StickerPackRevision]) -> Bool {
        switch ref {
        case nil: return false
        case .pack(let pack)?: return StickerRevisionCombinations.cited(pack, among: revisions) != nil
        case .user?, .emoji?, .provider?: return true
        }
    }

    /// Les versions de pack que citent les stickers de la fenêtre : ce que la liste demande au magasin local.
    static func citedRevisionKeys(in records: [MessageRecord]) -> Set<StickerPackRevisionKey> {
        Set(records.compactMap { record -> StickerPackRevisionKey? in
            guard case .pack(let pack)? = facet(of: record)?.ref else { return nil }
            return StickerPackRevisionKey(citedBy: pack)
        })
    }
}
