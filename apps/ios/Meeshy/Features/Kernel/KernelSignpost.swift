import MeeshySDK
import os

/// Les intervalles du Kernel dans Instruments (#25159) : la mesure de l'encodage et du décodage sur l'iPhone lit
/// ces noms (catégorie « Kernel » du sous-système de l'app). Aucun nom de fichier ni identifiant ne part dans
/// un intervalle : seulement sa nature et des tailles.
nonisolated enum KernelSignpost {
    nonisolated enum Name: String {
        case add, thumbnail, poster, seal, upload, commit, read, openPart
    }

    static let signposter = OSSignposter(subsystem: MeeshyLog.subsystem, category: "Kernel")
    static let log = MeeshyLog.logger(.media)

    static func begin(_ name: Name) -> (Name, OSSignpostIntervalState) {
        (name, signposter.beginInterval(staticName(name), id: signposter.makeSignpostID()))
    }

    static func end(_ interval: (Name, OSSignpostIntervalState)) {
        signposter.endInterval(staticName(interval.0), interval.1)
    }

    /// `OSSignposter` veut un `StaticString` : un nom par cas.
    private static func staticName(_ name: Name) -> StaticString {
        switch name {
        case .add: "kernel.add"
        case .thumbnail: "kernel.thumbnail"
        case .poster: "kernel.poster"
        case .seal: "kernel.seal"
        case .upload: "kernel.upload"
        case .commit: "kernel.commit"
        case .read: "kernel.read"
        case .openPart: "kernel.openPart"
        }
    }
}
