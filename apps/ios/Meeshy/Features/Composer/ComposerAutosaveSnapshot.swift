import Foundation
import UIKit
import MeeshySDK
import MeeshyUI

// **La sauvegarde automatique du MEUBLE** (#8848).
//
// L'ancien atelier du SDK, aujourd'hui retiré, s'autosauvegardait dans
// `StoryDraftStore` depuis E1 : débounce de 2,5 s, écriture au passage en
// arrière-plan, reprise à l'ouverture. Le 2026-09-01 (a7136904dc, 7d51e2bbc1,
// #4700/#4751), story, réel et post ont quitté l'atelier pour se composer dans
// le meuble (`ComposerDocumentSurface`) — et le meuble n'a jamais reçu de
// sauvegarde. Les seules ouvertures restées sur l'atelier (`.resume`,
// `.videoCameraReady`) gardaient la leur ; toutes les autres perdaient la
// création au premier kill.
//
// Le meuble tient ce que `StoryDraftStore` ne sait pas porter : le FORMAT, le
// texte du document, les huit porteurs du média (clés par URL), le lieu, les
// personnes nommées. D'où un instantané propre, rangé par compte et par
// environnement, et jamais listé dans « Mes stories ».

/// Le compte ET l'environnement sous lesquels un brouillon est rangé.
/// Un brouillon n'est jamais servi hors du couple qui l'a écrit.
nonisolated struct ComposerAutosaveAccount: Hashable, Sendable {
    let directoryName: String

    init?(userId: String?, serverOrigin: String?) {
        guard let key = MessageStoreAccountKey(userId: userId, serverOrigin: serverOrigin) else { return nil }
        directoryName = key.fingerprint
    }
}

/// Le tiroir du brouillon sous un compte. Le meuble n'en tient qu'un, la
/// CRÉATION : l'édition d'une story se compose dans l'atelier, dont le brouillon
/// porte `editingPostId` dans `StoryDraftStore` (`ComposerEditDraftResumption`).
nonisolated struct ComposerAutosaveSlot: Hashable, Sendable {
    let directoryName: String

    static let creation = ComposerAutosaveSlot(directoryName: "creation")

    /// #13415 — le brouillon d'une publication ACCEPTÉE par la file, gardé
    /// jusqu'à ce que sa ligne parte (confirmée par le serveur ou supprimée
    /// par l'auteur) : c'est lui que « Rouvrir en brouillon » rend au meuble.
    static func publication(_ clientMutationId: String) -> ComposerAutosaveSlot {
        ComposerAutosaveSlot(directoryName: publicationPrefix + clientMutationId)
    }

    static let publicationPrefix = "publication-"

    /// #26958 — un brouillon RANGÉ : reprendre une autre publication libère la
    /// création sans effacer ce qui s'y composait.
    static func draft(_ id: String) -> ComposerAutosaveSlot {
        ComposerAutosaveSlot(directoryName: draftPrefix + id)
    }

    static let draftPrefix = "draft-"

    /// Ce que l'auteur voit comme un brouillon : la création en cours et les
    /// brouillons rangés — jamais la copie gardée d'une publication en file.
    var isDraft: Bool { self == .creation || directoryName.hasPrefix(Self.draftPrefix) }

    var publicationId: String? {
        directoryName.hasPrefix(Self.publicationPrefix)
            ? String(directoryName.dropFirst(Self.publicationPrefix.count)) : nil
    }
}

/// Un nom de fichier STABLE par source : un même fichier, d'une sauvegarde à la
/// suivante, n'est copié qu'une fois. FNV-1a et non `hashValue`, dont la graine
/// change à chaque lancement.
nonisolated enum ComposerAutosaveFileName {
    static let sourcePrefix = "f-"

    /// Le dossier des copies de session d'un brouillon restauré.
    static let sessionDirectoryName = "meeshy_composer_autosave_session"

    static func forSource(_ url: URL) -> String {
        // Une copie de session garde le nom qu'elle avait dans le brouillon :
        // la resauvegarder ne recopie rien.
        if url.lastPathComponent.hasPrefix(sourcePrefix),
           url.pathComponents.contains(sessionDirectoryName) {
            return url.lastPathComponent
        }
        let ext = url.pathExtension.isEmpty ? "bin" : url.pathExtension.lowercased()
        return sourcePrefix + fnv1a(url.standardizedFileURL.path) + "." + ext
    }

    static func forBitmap(key: String, family: String) -> String {
        "\(family)-" + fnv1a(key) + ".jpg"
    }

    static func forBlob(key: String) -> String {
        "s-" + fnv1a(key) + ".bin"
    }

    static func fnv1a(_ text: String) -> String {
        let hash = text.utf8.reduce(UInt64(0xcbf2_9ce4_8422_2325)) { acc, byte in
            (acc ^ UInt64(byte)) &* 0x0000_0100_0000_01b3
        }
        return String(hash, radix: 16)
    }
}

/// L'instantané écrit sur disque. Toute URL y devient un NOM de fichier du
/// dossier du brouillon : une URL de `tmp/` ne survit pas à la purge de l'OS.
nonisolated struct ComposerAutosaveSnapshot: Codable, Sendable {

    static let currentVersion = 1

    struct Media: Codable, Equatable, Sendable {
        let file: String
        let mimeType: String
        let durationMs: Int?
    }

    struct Reference: Codable, Equatable, Sendable {
        let username: String
        let userId: String?
        let display: PostReferenceDisplay
        let publicationKey: String?
    }

    /// Le format et la disposition ARMÉS au chevron (#9419). Codes et non
    /// types : une disposition inconnue d'une version plus ancienne retombe
    /// sur le repli au lieu de faire tomber le brouillon.
    struct PublishChoice: Codable, Equatable, Sendable {
        let format: String
        let layout: String?
        /// Les formats cochés ENSEMBLE (#13920). Absent d'un choix d'un seul
        /// format, et d'un instantané écrit avant : `format` suffit alors.
        var formats: [String]? = nil
    }

    var version: Int = currentVersion
    var savedAt: Date
    var format: String
    var text: String
    var background: String?
    var visibility: String
    var visibilityUserIds: [String]
    var language: String
    var location: SharedPlace?
    var references: [Reference]
    var editingPostId: String?
    var slides: [StorySlide]
    var currentSlideIndex: Int
    var localMedia: [Media]
    var roleByFile: [String: String]
    var slideIdByFile: [String: String]
    var objectIdByFile: [String: String]
    var captionByFile: [String: String]
    var altsByObjectId: [String: String]
    var transcriptionByFile: [String: MobileTranscriptionPayload]
    var railPosedFiles: [String]
    var images: [String: String]
    var slideImages: [String: String]
    var videos: [String: String]
    var audios: [String: String]
    var stickerAnimations: [String: String]
    /// Absent d'un instantané écrit avant #9419 : il se relit sans choix armé.
    var publishChoice: PublishChoice?
    /// Les adresses de scène qui ne sont qu'une COPIE d'un autre fichier du
    /// brouillon (#9420) : nom désigné → nom écrit. Absent d'un instantané
    /// écrit avant : chaque nom y a son propre fichier.
    var fileAliases: [String: String]?
    /// « Désactiver les commentaires » (#16541). Absent d'un instantané écrit
    /// avant, et d'un brouillon resté ouvert : il se relit ouvert.
    var commentsDisabled: Bool?
    /// La permission de garder le rendu (#22821) ; absente = refus.
    var allowKeeping: Bool?
    /// « Autoriser la reprise du son » (#16595) : `nil` tant que l'auteur n'a
    /// rien choisi, et dans un instantané écrit avant — l'accord par défaut
    /// (#8012) s'applique alors, comme à la composition.
    var soundExtractionChoice: Bool?
}

/// Ce que le meuble tient au moment de la capture — des VALEURS, lues sur le
/// fil principal, remises telles quelles à l'écriture hors du fil.
nonisolated struct ComposerAutosaveState: @unchecked Sendable {
    var format: ComposerFormat
    var text: String
    var background: String?
    var visibility: String
    var visibilityUserIds: [String]
    var language: String
    var location: SharedPlace?
    var references: [ComposerReference]
    var editingPostId: String?
    var slides: [StorySlide]
    var currentSlideIndex: Int
    var porters: ComposerMediaPorters
    var images: [String: UIImage]
    var slideImages: [String: UIImage]
    var videos: [String: URL]
    var audios: [String: URL]
    var stickerAnimations: [String: Data]
    /// Les fichiers locaux des objets déjà PRÉ-MONTÉS (`postMediaId` → fichier).
    var adoptedLocalMedia: [String: URL] = [:]
    /// Le choix que l'AUTEUR a armé au chevron (#9419) — `nil` tant qu'il n'a
    /// rien choisi : une bascule automatique se recalcule depuis la scène.
    var publishChoice: ComposerPublishChoice?
    /// Le choix de ⋯ : sans lui, un brouillon rouvert republierait ouvert ce
    /// que l'auteur avait fermé (#16541).
    var commentsDisabled = false
    var allowKeeping = false
    /// Le choix de ⋯ sur la reprise du son : sans lui, un brouillon rouvert
    /// republierait avec la reprise autorisée ce que l'auteur avait refusé.
    var soundExtractionChoice: Bool?

    /// Un fond de palette seul n'est pas une création : le composer en pose un
    /// au hasard à la naissance, et le sauvegarder ferait naître un brouillon
    /// fantôme à chaque ouverture.
    var hasContent: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !porters.localMedia.isEmpty
            || location != nil
            || !images.isEmpty || !slideImages.isEmpty
            || !videos.isEmpty || !audios.isEmpty
            || slides.contains { !$0.sceneObjects.isEmpty || !($0.content ?? "").isEmpty }
    }
}

/// Ce qu'une sauvegarde remet au magasin : l'instantané, et les matières à
/// recopier dans le dossier du brouillon, déjà nommées.
nonisolated struct ComposerAutosaveWrite: @unchecked Sendable {
    let snapshot: ComposerAutosaveSnapshot
    let files: [String: URL]
    let bitmaps: [String: UIImage]
    let blobs: [String: Data]

    var referencedFiles: Set<String> {
        Set(files.keys).union(bitmaps.keys).union(blobs.keys)
    }
}

/// Ce qu'une restauration rend : l'instantané et ses matières, déjà recopiées
/// hors du dossier du brouillon — publier efface le brouillon, et l'envoi qui
/// lit encore ses fichiers ne doit pas les perdre sous lui.
nonisolated struct ComposerAutosaveRestored: @unchecked Sendable {
    let snapshot: ComposerAutosaveSnapshot
    let urlByFile: [String: URL]
    let bitmapByFile: [String: UIImage]
    let blobByFile: [String: Data]
}

nonisolated enum ComposerAutosaveFormatCode {
    static func code(_ format: ComposerFormat) -> String {
        switch format {
        case .story: return "story"
        case .post: return "post"
        case .reel: return "reel"
        case .status: return "status"
        }
    }

    static func format(_ code: String) -> ComposerFormat? {
        switch code {
        case "story": return .story
        case "post": return .post
        case "reel": return .reel
        case "status": return .status
        default: return nil
        }
    }
}
