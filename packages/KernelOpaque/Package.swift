// swift-tools-version:6.0

// My Kernel — le client OPAQUE (RFC 9807) natif. La logique vit en Rust
// (`rust/`, opaque-ke 4.0.1, la MÊME bibliothèque et la MÊME suite que le
// serveur de la passerelle, `@serenity-kit/opaque`) ; `KernelOpaqueFFI.xcframework`
// est construit par `scripts/build-kernel-opaque-xcframework.sh` (workflow
// `.github/workflows/kernel-opaque-ffi.yml`), publié en artefact de release et
// vérifié par sa somme de contrôle. Le binaire n'est jamais committé.
//
// ACTIVATION : tant que la release `kernel-opaque-ffi-v<KERNEL_OPAQUE_VERSION>`
// n'est pas publiée, ce paquet n'est référencé par AUCUNE cible de l'app :
// `MeeshySDK` parle au protocole `KernelOpaqueClient`, et l'app branche
// `NativeKernelOpaqueClient` (ce paquet) une fois la somme reportée ci-dessous.
// Le jour de l'activation, `apps/ios/scripts/check_pbxproj_consistency.sh`
// (qui refuse tout pbxproj committé référençant ce paquet) s'assouplit dans le
// MÊME lot ; les refus d'archive (meeshy.sh, fastlane) et le `#error` de
// `KernelOpaqueProvider.swift` lisent la condition `KERNEL_LOCAL`, jamais le nom
// du paquet, et laissent donc passer la release publiée.

import Foundation
import PackageDescription

// #22695 — RECETTE LOCALE : `apps/ios/scripts/kernel-local.sh` copie un
// XCFramework construit sur le poste dans `.local/` (ignoré par git). Il prime
// sur la release À CONDITION que le manifeste soit réévalué : le cache de
// manifestes de SwiftPM ne voit pas ce dossier, et kernel-local.sh le purge à
// chaque bascule (sans lui, la bascule reste sans effet). La CI et la production
// n'ont jamais ce dossier, et toute voie d'archive refuse de partir quand il
// existe : fastlane (`refuse_local_kernel_client!`) comme `meeshy.sh archive`,
// `distribute`, `release-check` et `release --andp` (témoin :
// apps/ios/scripts/check_kernel_local_refusal.sh).
let localFFI = ".local/KernelOpaqueFFI.xcframework"
let hasLocalFFI = FileManager.default.fileExists(
    atPath: URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent(localFFI).path
)
let ffi: Target = hasLocalFFI
    ? .binaryTarget(name: "KernelOpaqueFFI", path: localFFI)
    : .binaryTarget(
        name: "KernelOpaqueFFI",
        url: "https://github.com/isopen-io/meeshy/releases/download/kernel-opaque-ffi-v0.1.0/KernelOpaqueFFI.xcframework.zip",
        // À remplacer par la somme du RÉSUMÉ du job qui a publié la release
        // (kernel-opaque-ffi.yml), jamais par une somme construite sur un poste :
        // la construction n'est pas reproductible d'un Xcode à l'autre.
        checksum: "0000000000000000000000000000000000000000000000000000000000000000"
    )

let package = Package(
    name: "KernelOpaque",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "KernelOpaque", targets: ["KernelOpaque"])
    ],
    targets: [
        ffi,
        .target(
            name: "KernelOpaque",
            dependencies: ["KernelOpaqueFFI"],
            path: "Sources/KernelOpaque",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ]
)
