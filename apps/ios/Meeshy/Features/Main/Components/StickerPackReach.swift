import Foundation
import MeeshySDK
import MeeshyUI

/// **Ce que la vitrine permet d'atteindre, en stickers (#23735, #23737).**
///
/// Un pack de stickers ne se télécharge qu'au geste de l'utilisateur : la feuille n'offre que les packs INSTALLÉS,
/// et la recherche montre ensuite le contenu des packs qu'il peut AJOUTER — ceux que la vitrine sert, gratuits ou
/// déjà possédés, et débloqués. Un pack que la vitrine ne sert pas (une archive, par exemple) n'est jamais offert.
/// La vitrine est la seule source : aucun pack n'est nommé ici.
nonisolated struct StickerPackReach: Equatable, Sendable {
    let installed: Set<String>
    /// Les packs qu'un toucher peut installer, et leur nom clair dans la langue du lecteur.
    let addable: [String: String]

    /// `sections == nil` : la vitrine n'a jamais été lue, et rien ne se télécharge avant qu'elle le soit.
    static func of(_ sections: [PackShopSection]?, language: String) -> StickerPackReach {
        let packs = sections?.first { $0.domain == .sticker }?.packs ?? []
        let addable = packs.filter { !$0.installed && !$0.needsPurchase && !$0.isLocked }
        return StickerPackReach(
            installed: Set(packs.filter(\.installed).map(\.slug)),
            addable: addable.reduce(into: [:]) { names, pack in names[pack.slug] = pack.localizedName(language: language) }
        )
    }
}

extension StickerCatalogueSource {
    /// Les stickers que la requête trouve dans les packs à AJOUTER, par pack, dans l'ordre de leur meilleur
    /// résultat, chacun sous le nom clair de son pack. La feuille les montre APRÈS les siens (#23736) ; un pack que la
    /// vitrine ne sert pas n'y entre jamais.
    func elsewhere(for query: String) -> [StickerCatalogueElsewhere] {
        let wanted = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let reach, !wanted.isEmpty, !reach.addable.isEmpty else { return [] }
        let addable = Set(reach.addable.keys)
        let found = index.search(wanted, options: StickerQueryOptions(limit: Self.searchLimit, packs: addable))
            .map(\.entry)
            .filter { renderableIds.contains($0.id) }
        let order = found.reduce(into: [String]()) { slugs, entry in
            if !slugs.contains(entry.pack) { slugs.append(entry.pack) }
        }
        return order.compactMap { slug in
            reach.addable[slug].map { name in
                StickerCatalogueElsewhere(slug: slug, name: name, entries: found.filter { $0.pack == slug })
            }
        }
    }

    /// Le pack qu'utiliser ce sticker installe : `nil` quand il l'est déjà, ou que la vitrine ne le sert pas.
    func packToAdopt(for entry: StickerCatalogueEntry) -> String? {
        guard let reach, !reach.installed.contains(entry.pack), reach.addable[entry.pack] != nil else { return nil }
        return entry.pack
    }
}
