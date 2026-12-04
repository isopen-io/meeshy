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

import PackageDescription

let package = Package(
    name: "KernelOpaque",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "KernelOpaque", targets: ["KernelOpaque"])
    ],
    targets: [
        .binaryTarget(
            name: "KernelOpaqueFFI",
            url: "https://github.com/isopen-io/meeshy/releases/download/kernel-opaque-ffi-v0.1.0/KernelOpaqueFFI.xcframework.zip",
            // À remplacer par la ligne « checksum: » du workflow kernel-opaque-ffi.yml.
            checksum: "0000000000000000000000000000000000000000000000000000000000000000"
        ),
        .target(
            name: "KernelOpaque",
            dependencies: ["KernelOpaqueFFI"],
            path: "Sources/KernelOpaque",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ]
)
