import Foundation

/// Ce qu'un contenu chiffré AFFIRME d'un sticker (#23431) : sa référence et, pour un pack, l'empreinte du
/// manifeste de la version citée. Rien n'en est cru avant `SealedStickerProof.verdict`.
public struct SealedStickerClaim: Hashable, Sendable {
    public let ref: StickerReference
    public let revision: String?

    public init(ref: StickerReference, revision: String?) {
        self.ref = ref
        self.revision = revision
    }
}

/// Le jugement d'une affirmation : la référence PROUVÉE (l'`alt` d'un pack réécrit depuis son manifeste), ou le
/// refus, qui fait lire le message par son texte de repli.
public enum SealedStickerVerdict: Hashable, Sendable {
    case proven(StickerReference)
    case refused

    public var provenReference: StickerReference? {
        guard case .proven(let ref) = self else { return nil }
        return ref
    }
}

/// Ce qu'un expéditeur scelle : l'affirmation, déjà prouvée contre son propre manifeste, et le texte de repli
/// qu'un lecteur antérieur lira à la place du sticker.
public struct SealedSticker: Hashable, Sendable {
    public let claim: SealedStickerClaim
    public let fallbackText: String

    public init(claim: SealedStickerClaim, fallbackText: String) {
        self.claim = claim
        self.fallbackText = fallbackText
    }
}

/// **La preuve d'un sticker scellé (décision #23141 § 6, amendée le 2026-12-11, #23431).** Dans une conversation
/// chiffrée, la passerelle ne voit pas la référence et ne peut donc pas la prouver : le DESTINATAIRE la prouve,
/// contre le manifeste de la version citée, et contre l'empreinte que l'expéditeur a scellée avec elle — l'ancre
/// contre un serveur compromis qui servirait un autre manifeste sous la même paire `(pack, rev)`.
///
/// Fonctions PURES : aucun magasin, aucun réseau. L'hôte qui orchestre (le fil de l'application) obtient le
/// manifeste et son empreinte (`StickerPackManifestProviding`) et décide quand rendre quoi.
public enum SealedStickerProof {

    /// Ce qui sépare l'`alt` et les textes des zones dans le texte de repli d'un pack.
    public static let fallbackSeparator = " "

    /// Le verdict d'un pack : empreinte du manifeste égale à celle scellée, même version, pack gratuit, item
    /// existant, `lang` désignant une de ses variantes, textes lus contre leurs zones (`PackStickerRef.matches`)
    /// et une variante servie au lecteur. L'`alt` prouvé est celui du MANIFESTE, jamais celui du contenu. Un
    /// emoji et un média de fournisseur se prouvent par leur forme, déjà jugée à la lecture du contenu ; un
    /// sticker de bibliothèque ne voyage jamais scellé (#10789).
    public static func verdict(of claim: SealedStickerClaim, manifest: StickerPackManifest?,
                               prism: [String]) -> SealedStickerVerdict {
        switch claim.ref {
        case .pack(let ref):
            guard let revision = claim.revision, let manifest, manifest.digest == revision,
                  let proven = provenPack(ref, in: manifest.revision, prism: prism) else { return .refused }
            return .proven(.pack(proven))
        case .emoji, .provider:
            return claim.revision == nil ? .proven(claim.ref) : .refused
        case .user:
            return .refused
        }
    }

    /// Ce que l'expéditeur scelle pour `ref`, ou `nil` s'il ne doit rien sceller : un pack dont le manifeste
    /// n'est pas sur l'appareil, ou que son propre manifeste ne prouve pas ; un sticker de bibliothèque ; une
    /// référence sans texte de repli possible.
    public static func sealing(_ ref: StickerReference, manifest: StickerPackManifest?,
                               prism: [String]) -> SealedSticker? {
        let claim = SealedStickerClaim(ref: ref, revision: ref.isPack ? manifest?.digest : nil)
        guard let proven = verdict(of: claim, manifest: manifest, prism: prism).provenReference,
              let text = fallbackText(of: proven, revision: manifest?.revision) else { return nil }
        return SealedSticker(claim: SealedStickerClaim(ref: proven, revision: claim.revision), fallbackText: text)
    }

    /// Le texte qu'un lecteur antérieur lit à la place du sticker : l'`alt` et ce que montrent les zones, dans
    /// leur ordre, pour un pack ; le glyphe d'un emoji ; le titre d'un média de fournisseur.
    public static func fallbackText(of ref: StickerReference, revision: StickerPackRevision?) -> String? {
        let text: String
        switch ref {
        case .pack(let pack):
            let zones = revision?.items.first(where: { $0.key == pack.key })?.zones ?? []
            let shown = zones.map { pack.slots[$0.slot] ?? $0.defaultText }.filter { !StickerTextLaw.isBlank($0) }
            text = ([pack.alt] + shown).joined(separator: fallbackSeparator)
        case .emoji(let emoji):
            text = emoji.glyph
        case .provider(let media):
            text = media.title
        case .user:
            return nil
        }
        return StickerTextLaw.isBlank(text) ? nil : text
    }

    static func provenPack(_ ref: PackStickerRef, in revision: StickerPackRevision, prism: [String]) -> PackStickerRef? {
        guard (revision.price ?? 0) <= 0,
              let resolved = StickerRefResolution.packItem(ref, in: revision, prism: prism),
              ref.lang.map({ lang in resolved.item.variants.contains { $0.lang == lang } }) ?? true
        else { return nil }
        return PackStickerRef(pack: ref.pack, rev: ref.rev, key: ref.key, alt: resolved.item.alt,
                              lang: ref.lang, slots: ref.slots)
    }
}

extension StickerReference {
    var isPack: Bool {
        if case .pack = self { return true }
        return false
    }
}
