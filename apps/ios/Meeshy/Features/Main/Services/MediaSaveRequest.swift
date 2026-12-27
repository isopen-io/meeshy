import Foundation
import MeeshySDK
import MeeshyUI

// MARK: - Request

/// Requête « enregistrer en local » — indépendante du point d'entrée
/// (viewer image/vidéo/audio/document, galerie média, menu contextuel).
/// Le composant de choix de destination est le MÊME pour tous les types :
/// seules les destinations proposées varient (règle SDK
/// `MediaSaveDestination.available(for:)`).
struct MediaSaveRequest: Identifiable, Equatable {
    let id: UUID
    let kind: AttachmentKind
    /// Œuvre composée dans Meeshy, ou média seulement transmis — ce qui décide
    /// de la marque (cf. `MediaOrigin`).
    ///
    /// **Sans valeur par défaut, délibérément.** Seul le point d'entrée sait sur
    /// quelle surface il se trouve ; un défaut le dispenserait de le dire et
    /// ferait sortir un média sous une règle qu'aucun auteur n'aurait choisie.
    let origin: MediaOrigin
    let remoteURLString: String
    let suggestedFileName: String?
    /// Attachment id serveur — pour le report best-effort « downloaded »
    /// (panneau « Qui a vu ») au moment du câblage des points d'entrée.
    let attachmentId: String?
    /// L'auteur d'une œuvre COMPOSÉE, que la marque nomme (« "" » = inconnu :
    /// aucun nom). `nil` = l'œuvre de l'utilisateur connecté lui-même.
    let authorUsername: String?
    /// Le type MIME de la pièce, quand le point d'entrée le connaît — ce que le
    /// Kernel range sous sa catégorie (#22453).
    let mimeType: String?
    let thumbnailURLString: String?
    /// De qui et de quand, DÉCLARÉ par l'hôte pour la feuille du Kernel (#22950) ; `nil` : il ne le dit pas.
    var provenance: KernelProvenance?

    init(kind: AttachmentKind,
         origin: MediaOrigin,
         remoteURLString: String,
         suggestedFileName: String? = nil,
         attachmentId: String? = nil,
         authorUsername: String? = nil,
         mimeType: String? = nil,
         thumbnailURLString: String? = nil) {
        self.id = UUID()
        self.kind = kind
        self.origin = origin
        self.remoteURLString = remoteURLString
        self.suggestedFileName = suggestedFileName
        self.attachmentId = attachmentId
        self.authorUsername = authorUsername
        self.mimeType = mimeType
        self.thumbnailURLString = thumbnailURLString
    }

    var previewURLString: String? {
        if let thumbnailURLString, !thumbnailURLString.isEmpty { return thumbnailURLString }
        return kind == .image && !remoteURLString.isEmpty ? remoteURLString : nil
    }

    var destinations: [MediaSaveDestination] {
        MediaSaveDestination.available(for: kind)
    }
}

struct AlreadyInPhoneNotice: Identifiable, Equatable {
    let request: MediaSaveRequest
    var id: UUID { request.id }
}
