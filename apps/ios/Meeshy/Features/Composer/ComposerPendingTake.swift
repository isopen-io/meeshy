import Combine
import Foundation
import MeeshySDK
import os
import UIKit

// **Une prise en retouche ne se perd pas avec l'app** (OPUS-16, audit 09 § S4).
//
// Par défaut l'original ne rejoint pas Photos (`CaptureSavePolicy.standard`) :
// tant que « Terminé » n'a pas remis la prise, elle ne vivait que dans
// `ComposerCaptureSession` et dans `tmp/`. Une app tuée en arrière-plan
// (pression mémoire, fréquente avec la caméra), un plantage ou un balayage la
// perdaient. Décision de Jacques : la prise est copiée dans le BROUILLON de
// l'app (jamais dans Photos) dès son arrivée ; au relancement la retouche se
// rouvre ; la copie s'efface à « Terminé » ou à l'abandon.

/// La prise gardée : les octets de la photo (leur EXIF suit le rendu), ou le
/// fichier de la vidéo.
nonisolated enum ComposerPendingTake: Equatable, Sendable {
    case photo(Data)
    case video(URL)
}

/// Le manifeste écrit à côté de la prise. Un NOM de fichier du dossier, jamais
/// une URL de `tmp/` : l'OS purge `tmp/`, et le conteneur change de chemin
/// d'une installation à l'autre.
nonisolated struct ComposerPendingTakeManifest: Codable, Equatable, Sendable {
    static let currentVersion = 1

    var version = currentVersion
    let kind: String
    let file: String
    let savedAt: Date
}

/// **Les lois de la prise gardée**, pures : quand l'écrire, quand l'effacer, où.
nonisolated enum ComposerPendingTakeRule {

    /// Ce qu'un changement de phase de la session demande au brouillon.
    enum Step: Equatable, Sendable {
        case keep(ComposerEditMedia)
        case clear
        case none
    }

    /// **La retouche s'ouvre : la prise est gardée. Elle se ferme — « Terminé »,
    /// la croix, le viseur fermé — : la copie part.** Une app tuée ne change pas
    /// de phase : la copie reste, et le relancement la rouvre.
    static func step(from previous: ComposerCapturePhase, to next: ComposerCapturePhase) -> Step {
        switch (previous, next) {
        case (_, .editing(let media)) where previous != next: return .keep(media)
        case (.editing, .capturing): return .clear
        default: return .none
        }
    }

    /// Le tiroir de la prise, à côté de ceux du brouillon du composeur : la
    /// déconnexion (`ComposerAutosaveStore.deleteAll`) l'emporte avec eux.
    static let directoryName = "retouche"
    static let manifestName = "prise.json"
    static let photoKind = "photo"
    static let videoKind = "video"

    static func directory(root: URL, account: ComposerAutosaveAccount) -> URL {
        root.appendingPathComponent(account.directoryName, isDirectory: true)
            .appendingPathComponent(directoryName, isDirectory: true)
    }

    /// Le nom du fichier de la prise ; l'extension d'une photo se lit dans ses octets.
    static func fileName(for take: ComposerPendingTake, id: String) -> String {
        switch take {
        case .photo(let data):
            return ComposerPhotoEncoding.fileName(for: data, id: id)
        case .video(let url):
            let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension.lowercased()
            return "Meeshy_\(id).\(ext)"
        }
    }

    static func kind(of take: ComposerPendingTake) -> String {
        switch take {
        case .photo: return photoKind
        case .video: return videoKind
        }
    }
}

/// Le magasin de la prise gardée. Ordonné comme celui du brouillon : écrire et
/// effacer passent par une file série, et relire attend les écritures en vol.
nonisolated protocol ComposerPendingTakeKeeping: AnyObject, Sendable {
    func keep(_ take: ComposerPendingTake, account: ComposerAutosaveAccount)
    func clear(account: ComposerAutosaveAccount)
    /// La prise gardée, recopiée hors du brouillon (une vidéo dans `tmp/`) :
    /// la retouche rouverte peut effacer sa copie sans toucher la gardée.
    func restore(account: ComposerAutosaveAccount) -> ComposerPendingTake?
    func waitForPendingWrites()
}

/// `Application Support/ComposerAutosave/<compte+environnement>/retouche/` :
/// `prise.json` et le fichier de la prise. Hors de `tmp/` et de `Documents/`,
/// exclu de la sauvegarde iCloud — comme le brouillon du composeur.
nonisolated final class ComposerPendingTakeStore: ComposerPendingTakeKeeping {

    static let shared = ComposerPendingTakeStore()

    private let root: URL
    private let restoreRoot: URL
    private let queue = DispatchQueue(label: "me.meeshy.composer.pending-take", qos: .utility)
    private let logger = MeeshyLog.logger(.composerAutosave)

    init(root: URL? = nil, restoreRoot: URL? = nil) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        self.root = root ?? support.appendingPathComponent("ComposerAutosave", isDirectory: true)
        self.restoreRoot = restoreRoot ?? FileManager.default.temporaryDirectory
    }

    func keep(_ take: ComposerPendingTake, account: ComposerAutosaveAccount) {
        let dossier = ComposerPendingTakeRule.directory(root: root, account: account)
        queue.async { [self] in write(take, in: dossier) }
    }

    func clear(account: ComposerAutosaveAccount) {
        let dossier = ComposerPendingTakeRule.directory(root: root, account: account)
        queue.async { try? FileManager.default.removeItem(at: dossier) }
    }

    func restore(account: ComposerAutosaveAccount) -> ComposerPendingTake? {
        let dossier = ComposerPendingTakeRule.directory(root: root, account: account)
        return queue.sync { [self] in read(from: dossier) }
    }

    func waitForPendingWrites() {
        queue.sync {}
    }

    // MARK: - File série

    /// Le fichier d'abord, le manifeste ensuite, puis le ménage : un kill entre
    /// deux laisse un fichier en trop, jamais un manifeste qui désigne un absent.
    private func write(_ take: ComposerPendingTake, in dossier: URL) {
        let fm = FileManager.default
        let nom = ComposerPendingTakeRule.fileName(for: take, id: UUID().uuidString)
        let cible = dossier.appendingPathComponent(nom)
        do {
            try fm.createDirectory(at: dossier, withIntermediateDirectories: true)
            excludeFromBackup(root)
            switch take {
            case .photo(let data): try data.write(to: cible, options: .atomic)
            case .video(let url): try Self.link(url, to: cible)
            }
            let manifeste = ComposerPendingTakeManifest(kind: ComposerPendingTakeRule.kind(of: take), file: nom,
                                                        savedAt: Date())
            let json = try MeeshyCoders.encoder(.persistence).encode(manifeste)
            try json.write(to: dossier.appendingPathComponent(ComposerPendingTakeRule.manifestName), options: .atomic)
        } catch {
            logger.error("prise gardée : écriture ratée — \(error.localizedDescription, privacy: .public)")
            return
        }
        let presents = (try? fm.contentsOfDirectory(atPath: dossier.path)) ?? []
        for autre in presents where autre != nom && autre != ComposerPendingTakeRule.manifestName {
            try? fm.removeItem(at: dossier.appendingPathComponent(autre))
        }
    }

    private func read(from dossier: URL) -> ComposerPendingTake? {
        guard let json = try? Data(contentsOf: dossier.appendingPathComponent(ComposerPendingTakeRule.manifestName)),
              let manifeste = try? MeeshyCoders.decoder(.persistence).decode(ComposerPendingTakeManifest.self, from: json)
        else { return nil }
        let fichier = dossier.appendingPathComponent(manifeste.file)
        switch manifeste.kind {
        case ComposerPendingTakeRule.photoKind:
            return (try? Data(contentsOf: fichier)).map(ComposerPendingTake.photo)
        case ComposerPendingTakeRule.videoKind:
            let copie = restoreRoot.appendingPathComponent("retouche-\(UUID().uuidString).\(fichier.pathExtension)")
            return (try? Self.link(fichier, to: copie)) == nil ? nil : .video(copie)
        default:
            return nil
        }
    }

    /// Un lien dur quand le volume le permet — une vidéo de plusieurs centaines
    /// de Mo ne se recopie pas —, une copie sinon. Une cible existante est remplacée.
    private static func link(_ source: URL, to cible: URL) throws {
        let fm = FileManager.default
        if fm.fileExists(atPath: cible.path) { try fm.removeItem(at: cible) }
        do {
            try fm.linkItem(at: source, to: cible)
        } catch {
            try fm.copyItem(at: source, to: cible)
        }
    }

    private func excludeFromBackup(_ url: URL) {
        var valeurs = URLResourceValues()
        valeurs.isExcludedFromBackup = true
        var cible = url
        try? cible.setResourceValues(valeurs)
    }
}

/// **Le guet de la session** : chaque changement de phase passe par la loi, et
/// le brouillon garde ou efface la prise. Il vit dans les abonnements de la
/// session : la session partie, le guet part avec elle.
@MainActor
enum ComposerPendingTakeWatch {

    /// Le compte ET l'environnement courants, comme le brouillon du composeur.
    static func currentAccount() -> ComposerAutosaveAccount? {
        ComposerAutosaveAccount(userId: AuthManager.shared.currentUser?.id,
                                serverOrigin: MeeshyConfig.shared.persistedServerOrigin)
    }

    static func attach(to session: ComposerCaptureSession,
                       store: any ComposerPendingTakeKeeping = ComposerPendingTakeStore.shared,
                       account: @escaping @MainActor () -> ComposerAutosaveAccount? = currentAccount) {
        var precedente = session.phase
        session.$phase
            .dropFirst()
            .sink { [weak session] suivante in
                let avant = precedente
                precedente = suivante
                guard let session, let compte = account() else { return }
                switch ComposerPendingTakeRule.step(from: avant, to: suivante) {
                case .keep(.photo):
                    // `@Published` publie AVANT d'écrire : les octets, eux, sont déjà posés.
                    guard let octets = session.editPhotoData else { return }
                    store.keep(.photo(octets), account: compte)
                case .keep(.video(let url)):
                    store.keep(.video(url), account: compte)
                case .clear:
                    store.clear(account: compte)
                case .none:
                    return
                }
            }
            .store(in: &session.takeSubscriptions)
    }
}

/// **La prise gardée rouvre la retouche.** Une prise illisible ne rouvre rien
/// et quitte le brouillon : elle ne reviendrait qu'à chaque lancement.
@MainActor
enum ComposerPendingTakeResume {

    static func open(_ take: ComposerPendingTake, in session: ComposerCaptureSession,
                     store: any ComposerPendingTakeKeeping = ComposerPendingTakeStore.shared,
                     account: ComposerAutosaveAccount?) async -> Bool {
        switch take {
        case .photo(let data):
            if let image = UIImage(data: data) { session.beginEditing(photo: image, data: data) }
        case .video(let url):
            await session.beginEditing(video: url)
        }
        let ouverte = session.phase.isEditing
        if !ouverte, let account { store.clear(account: account) }
        return ouverte
    }

    static var announcement: String {
        String(localized: "composer.capture.takeResumed",
               defaultValue: "Votre prise en retouche a été retrouvée", bundle: .main)
    }
}
