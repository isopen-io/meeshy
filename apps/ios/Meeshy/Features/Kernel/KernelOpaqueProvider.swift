import Foundation
import MeeshySDK

/// Le client OPAQUE natif de l'app. `KernelOpaqueNative` (paquet
/// `packages/KernelOpaque`, Rust opaque-ke via UniFFI) se branche ici dès que
/// sa release XCFramework est publiée et sa somme reportée dans
/// `packages/KernelOpaque/Package.swift` :
///
/// ```swift
/// import KernelOpaque
/// extension KernelOpaqueNative: KernelOpaqueClient {}
/// // et `current` rend `KernelOpaqueNative()`.
/// ```
///
/// Tant qu'aucun client n'est branché, `current` vaut `nil` : le Kernel se
/// déclare indisponible (aucun onglet, aucune tuile), jamais à moitié.
enum KernelOpaqueProvider {
    static var current: (any KernelOpaqueClient)? { nil }
}
