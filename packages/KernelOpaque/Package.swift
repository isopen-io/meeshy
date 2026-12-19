// swift-tools-version:6.0

// My Kernel — le client OPAQUE (RFC 9807) natif. La logique vit en Rust
// (`rust/`, opaque-ke 4.0.1, la MÊME bibliothèque et la MÊME suite que le
// serveur de la passerelle, `@serenity-kit/opaque`) ; `KernelOpaqueFFI.xcframework`
// est construit par `scripts/build-kernel-opaque-xcframework.sh` (workflow
// `.github/workflows/kernel-opaque-ffi.yml`), publié en artefact de release et
// vérifié par sa somme de contrôle. Le binaire n'est jamais committé.
//
// ACTIVÉ (#22869) : la release `kernel-opaque-ffi-v0.1.0` est publiée et sa somme
// est reportée ci-dessous. La cible Meeshy référence ce paquet dans le projet
// committé (`apps/ios/project.yml`), et `check_pbxproj_consistency.sh` EXIGE
// cette référence. Les refus d'archive (meeshy.sh, fastlane) et le `#error` de
// `KernelOpaqueProvider.swift` lisent la condition `KERNEL_LOCAL`, jamais le nom
// du paquet : la release publiée passe, un XCFramework du poste non.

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
        // La somme du RÉSUMÉ du job qui a publié la release (kernel-opaque-ffi.yml),
        // jamais une somme construite sur un poste : la construction n'est pas
        // reproductible d'un Xcode à l'autre.
        checksum: "6bf56e8e8771dba3d2f4b813fc195196e3d52ca4b6fc567cdb4448772113116a"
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
            // #22869 — un client du poste ne part jamais dans une archive :
            // KernelOpaqueLocalFFIGuard.swift lève #error en Release.
            swiftSettings: [.swiftLanguageMode(.v5)]
                + (hasLocalFFI ? [.define("KERNEL_OPAQUE_LOCAL_FFI", .when(configuration: .release))] : [])
        ),
    ]
)
