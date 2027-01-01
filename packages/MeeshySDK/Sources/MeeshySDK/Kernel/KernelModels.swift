import Foundation
import MeeshyCore
import os

// MARK: - Modèles du fil

public enum KernelCategory: String, Codable, Sendable, CaseIterable, Identifiable {
    case image = "IMAGE"
    case video = "VIDEO"
    case document = "DOCUMENT"
    case audio = "AUDIO"

    public var id: String { rawValue }

    /// La catégorie déduite d'un type MIME (modifiable par l'utilisateur, N11).
    public static func inferred(fromMimeType mime: String) -> KernelCategory {
        if mime.hasPrefix("image/") { return .image }
        if mime.hasPrefix("video/") { return .video }
        if mime.hasPrefix("audio/") { return .audio }
        return .document
    }
}

public enum KernelCategoryMode: String, Codable, Sendable {
    case inherited = "INHERITED"
    case ownCode = "OWN_CODE"
}

/// La forme du code du coffre (#22929), déclarée par l'appareil qui le pose : le pavé s'ouvre dedans.
public enum KernelCodeKind: String, Codable, Sendable, Equatable {
    case alphanumeric
    case digits
}

public struct KernelStatus: Decodable, Sendable, Equatable {
    public enum State: String, Decodable, Sendable { case noVault = "NONE", active = "ACTIVE", destroyed = "DESTROYED" }

    public struct Category: Decodable, Sendable, Equatable {
        public let category: KernelCategory
        public let mode: KernelCategoryMode
        public let itemCount: Int
        /// Voir `KernelStatus.recoverable(_:)`.
        let recoverable: Bool?
    }

    public let state: State
    public let vaultId: String?
    public let epoch: Int?
    public let ready: Bool?
    public private(set) var consecutiveFailures: Int?
    /// En heure de l'appareil (`KernelServerClock`).
    public private(set) var lockedUntil: Date?
    /// La fin d'une pause due à des ouvertures interrompues (#26124), en heure de l'appareil. Elle ne dit rien d'un code faux.
    public private(set) var unlockRetryAt: Date?
    public let attemptInProgress: Bool?
    public private(set) var attemptsBeforeNextConsequence: Int?
    public private(set) var nextConsequence: String?
    public private(set) var nextPauseMs: Double?
    public private(set) var nextFailureDestroys: Bool?
    public let destroyAt: Int?
    public let categories: [Category]?
    public let destroyedAt: Date?
    public let reason: String?
    /// Ce que la passerelle sait garder hors des quatre catégories, dans tous les états. Absent : une passerelle plus ancienne.
    public let supportedFolders: [String]?
    /// L'état de ces dossiers, Kernel actif seulement.
    public let folders: [Folder]?
    /// L'ajout sans code (#25158). Absent : une passerelle plus ancienne.
    public let deposit: KernelDepositStatus?
    /// Les courriels d'alerte portent la position de l'appareil (#22777). Absent : une passerelle plus ancienne.
    public let alertPosition: Bool?
    /// Voir `allowsExport`.
    let mayExport: Bool?
    /// Un texte brut, comme `folder` : une forme inconnue ne rend pas l'état illisible.
    let codeKind: String?

    /// La forme du code du COFFRE ; `nil` si personne ne l'a dite, ou si elle est inconnue de cette version.
    public var vaultCodeKind: KernelCodeKind? { codeKind.flatMap(KernelCodeKind.init(rawValue:)) }

    /// `folder` reste un texte brut : un dossier d'une version plus récente ne rend pas l'état illisible.
    public struct Folder: Decodable, Sendable, Equatable {
        public let folder: String
        public let ready: Bool
        public let itemCount: Int
        /// Un texte brut, comme `folder` : un mode inconnu ne rend pas l'état illisible. Absent du dossier commun.
        let mode: String?
        let recoverable: Bool?
    }

    /// Le code du Kernel peut-il remplacer celui de ce dossier (#26902) ? `false` : pas avant qu'il ait été ouvert une fois avec son
    /// propre code. `nil` : il hérite, ou cette passerelle est plus ancienne et compte encore les codes de dossier.
    public func recoverable(_ folder: String) -> Bool? {
        categories?.first { $0.category.rawValue == folder }?.recoverable ?? folders?.first { $0.folder == folder }?.recoverable
    }

    /// Seul le code du Kernel se compte (#26902) ; `nil` : le coffre. Une passerelle plus ancienne compte aussi ceux des dossiers.
    public func countsCode(of folder: String?) -> Bool { folder.map { recoverable($0) == nil } ?? true }

    /// Cette passerelle sait garder un message, que le Kernel existe ou non. `false` : l'entrée « Ajouter au Kernel » est ABSENTE.
    public var keepsMessages: Bool { supportedFolders?.contains(KernelKept.folder) ?? false }

    /// Ce compte peut exporter hors du Kernel (#26949) : Ambassadeur du jeu ou plus, ou modérateur de la plateforme et au-dessus.
    /// `false` aussi d'une passerelle plus ancienne : l'export est ABSENT.
    public var allowsExport: Bool { mayExport ?? false }

    /// L'état du dossier des messages gardés ; `nil` sans Kernel actif.
    public var keptFolder: Folder? { folders?.first { $0.folder == KernelKept.folder } }

    /// Cette passerelle sait donner un code à part à ce genre.
    public func separates(_ folder: KernelSeparateFolder) -> Bool { supportedFolders?.contains(folder.rawValue) ?? false }

    /// L'état d'un dossier à part ; `nil` tant que son propriétaire n'en a pas voulu.
    public func separate(_ folder: KernelSeparateFolder) -> Folder? { folders?.first { $0.folder == folder.rawValue } }

    /// Ce genre a son propre code : ce qui en est gardé va dans son dossier. Sans code, il revient au dossier commun.
    public func hasOwnCode(_ folder: KernelSeparateFolder) -> Bool { separate(folder)?.mode == KernelCategoryMode.ownCode.rawValue }

    func onDeviceClock(_ lead: TimeInterval) -> KernelStatus {
        var shifted = self
        shifted.lockedUntil = lockedUntil?.addingTimeInterval(lead)
        shifted.unlockRetryAt = unlockRetryAt?.addingTimeInterval(lead)
        return shifted
    }

    /// Le même état une fois un code juste accepté : la passerelle vient de remettre les essais à zéro et de lever les pauses.
    public func afterRightCode() -> KernelStatus {
        let limit = destroyAt ?? KernelAttemptPolicy.destroyAt
        let next = KernelAttemptPolicy.attemptsBeforeNextConsequence(failures: 0, destroyAt: limit)
        var opened = self
        opened.consecutiveFailures = 0
        opened.lockedUntil = nil
        opened.unlockRetryAt = nil
        opened.attemptsBeforeNextConsequence = next.attempts
        opened.nextConsequence = next.consequence.rawValue
        opened.nextPauseMs = next.lockFor * 1_000
        opened.nextFailureDestroys = KernelAttemptPolicy.nextFailureDestroys(failures: 0, destroyAt: limit)
        return opened
    }
}

public struct KernelSessionGrant: Decodable, Sendable {
    public struct CategoryKey: Decodable, Sendable {
        public let category: KernelCategory
        public let mode: KernelCategoryMode
        public let wrappedKey: String?
        let recoverable: Bool?
    }

    public let sessionToken: String
    /// En heure de l'appareil (`KernelServerClock`).
    public private(set) var expiresAt: Date
    public let epoch: Int
    public let target: String?
    public let wrappedMasterKey: String?
    public let categories: [CategoryKey]?
    public let folders: [FolderKey]?
    /// Le coffre, le réglage et les paires de l'ajout sans code (#25158).
    public let deposit: KernelDepositGrant?

    public struct FolderKey: Decodable, Sendable {
        public let folder: String
        public let wrappedKey: String?
        let recoverable: Bool?
    }

    /// La clé du dossier demandé, scellée sous la clé maîtresse (#26902) : rendue à la seule ouverture du coffre qui la demande.
    public let recovery: Recovery?

    public struct Recovery: Decodable, Sendable {
        public let folder: String
        public let recoveryKey: String
    }

    /// Le dossier que cette ouverture ouvre n'a pas de copie : l'enveloppe à laquelle la nouvelle s'attachera. `nil` : rien à déposer.
    public func wrappedKeyWithoutCopy(of folder: String) -> String? {
        if let key = categories?.first(where: { $0.category.rawValue == folder }) { return key.recoverable == false ? key.wrappedKey : nil }
        guard let key = folders?.first(where: { $0.folder == folder }) else { return nil }
        return key.recoverable == false ? key.wrappedKey : nil
    }

    func onDeviceClock(_ lead: TimeInterval) -> KernelSessionGrant {
        var shifted = self
        shifted.expiresAt = expiresAt.addingTimeInterval(lead)
        return shifted
    }
}

public struct KernelUnlockFailure: Decodable, Sendable, Equatable {
    public let consecutiveFailures: Int
    public let lockedUntil: Date?
    public let destroyed: Bool
    public let attemptsBeforeNextConsequence: Int
    public let nextFailureDestroys: Bool
}

public struct KernelItemRow: KernelFolderRow, Decodable, Sendable, Identifiable, Equatable {
    public let id: String
    /// L'identifiant tiré par l'appareil : la DEK est scellée sous lui.
    public let clientItemId: String
    public let category: KernelCategory
    public let cipherSize: Int
    public let partCount: Int
    public private(set) var encryptedManifest: String
    public let wrappedDek: String?
    public let createdAt: Date
    public let origin: String?
    public let depositSeal: String?
    public let depositKeyId: String?
    /// Un appareil n'a pas su l'ouvrir, et l'a dit à la passerelle.
    public let unreadable: Bool?

    /// Un élément que cet appareil vient de ranger avec le code (#24641) : montré sans attendre que la passerelle le relise.
    public init(id: String, clientItemId: String, category: KernelCategory, cipherSize: Int, partCount: Int,
                encryptedManifest: String, wrappedDek: String, createdAt: Date) {
        self.id = id
        self.clientItemId = clientItemId
        self.category = category
        self.cipherSize = cipherSize
        self.partCount = partCount
        self.encryptedManifest = encryptedManifest
        self.wrappedDek = wrappedDek
        self.createdAt = createdAt
        origin = nil
        depositSeal = nil
        depositKeyId = nil
        unreadable = nil
    }

    /// Ce qui suffit à relire le contenu : un dossier entier tient ainsi en mémoire, vignettes en moins.
    public var withoutManifest: KernelItemRow {
        var row = self
        row.encryptedManifest = ""
        return row
    }
}

public struct KernelAttemptRow: Decodable, Sendable, Identifiable, Equatable {
    public var id: String { "\(kind ?? "")-\(at.timeIntervalSince1970)" }
    /// Le type de l'événement, tel que la passerelle le nomme. Absent : une passerelle plus ancienne.
    public let kind: String?
    public let success: Bool
    public let at: Date
    public let device: String?
    public let location: String?
    public let ip: String?
}

/// Les refus du Kernel, lus dans le corps de l'erreur (le pipeline commun les aplatirait).
public enum KernelServiceError: Error, Equatable, Sendable {
    case unavailable
    case noVault
    case alreadyExists
    case destroyed
    case locked(until: Date?, failures: Int)
    /// Une ouverture attend son tour : `until` dit jusqu'à quand. `interrupted` : une pause après plusieurs ouvertures
    /// interrompues ; sinon, une seule reste sans suite.
    case attemptInProgress(until: Date?, interrupted: Bool)
    case wrongCode(KernelUnlockFailure)
    /// La base du serveur manque pendant la vérification d'un code (#26665) : rien ne dit si le code est juste.
    /// `retryAfter` : en secondes, quand refaire la même demande ; `nil` : l'essai est parti avec la panne, il faut en ouvrir un autre.
    case serverSilent(retryAfter: TimeInterval?)
    case sessionRequired
    case invalidPassword
    /// Ce compte n'a pas de mot de passe : l'effacement ne peut pas le vérifier.
    case passwordNotSet
    /// Trop de mots de passe essayés pour effacer. `retryAfter` : en secondes, si la passerelle le dit.
    case tooManyPasswordAttempts(retryAfter: TimeInterval?)
    /// Trop de changements de code en une heure, essais compris. Rien n'a changé.
    case tooManyCodeChanges
    /// L'effacement ne peut pas se vérifier pour l'instant. Rien n'est effacé, et le Kernel, lui, répond.
    case destroyUnavailable
    case invalid(code: String?)
    /// L'élément n'existe pas, ou plus, dans ce coffre.
    case itemNotFound
    /// « Demander le code à chaque ajout » est activé.
    case depositCodeRequired
    /// Un autre appareil a changé ce réglage entre-temps : voici où il en est.
    case depositSettingConflict(KernelDepositSettingReply)
    /// Le jeton d'un ajout sans code a expiré, ou un autre l'a remplacé.
    case depositTokenInvalid
    /// Le coffre est plein : le code n'y changerait rien.
    case quotaExceeded
    case server(status: Int)
    case accountSessionExpired
}

/// Le début d'une création. `epoch` se renvoie telle quelle à la fin ; `nil` : cette passerelle ne la dit pas encore.
public struct KernelSetupStarted: Decodable, Sendable, Equatable {
    public let registrationResponse: String
    public let epoch: Int?

    public init(registrationResponse: String, epoch: Int? = nil) {
        self.registrationResponse = registrationResponse
        self.epoch = epoch
    }
}
