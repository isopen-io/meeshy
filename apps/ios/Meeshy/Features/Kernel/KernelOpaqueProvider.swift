import Foundation
import MeeshySDK
#if KERNEL_LOCAL && !DEBUG
#error("Client OPAQUE construit sur le poste dans un build non Debug : jouer `bash apps/ios/scripts/kernel-local.sh off` avant toute archive (#22695).")
#endif
#if canImport(KernelOpaque)
import KernelOpaque

extension KernelOpaqueNative: @retroactive KernelOpaqueClient {}
#endif

/// Le client OPAQUE natif de l'app : `KernelOpaqueNative` (paquet
/// `packages/KernelOpaque`, Rust opaque-ke via UniFFI), présent dans un build
/// qui EMBARQUE le paquet — en local par `apps/ios/scripts/kernel-local.sh`
/// (#22695), puis par la release publiée.
///
/// Sans lui, `current` vaut `nil` : le Kernel est absent (aucune entrée, aucun
/// onglet, aucune tuile), jamais à moitié.
enum KernelOpaqueProvider {
    #if canImport(KernelOpaque)
    static let isEmbedded = true
    static var current: (any KernelOpaqueClient)? { KernelOpaqueNative() }
    #else
    static let isEmbedded = false
    static var current: (any KernelOpaqueClient)? { nil }
    #endif
}
