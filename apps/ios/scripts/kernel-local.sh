#!/usr/bin/env bash
# #22695 — recette LOCALE du Kernel : embarque le client OPAQUE natif construit
# sur le poste dans un build Debug, sans rien committer de binaire.
#
#   bash apps/ios/scripts/kernel-local.sh on [<KernelOpaqueFFI.xcframework>]
#       copie le XCFramework dans packages/KernelOpaque/.local/ (ignoré par git ;
#       sans argument, le construit par build-kernel-opaque-xcframework.sh),
#       puis régénère le projet avec MEESHY_KERNEL_LOCAL=true.
#   bash apps/ios/scripts/kernel-local.sh off
#       retire le dossier local et régénère le projet committé, à l'identique.
#
# Le pbxproj régénéré par « on » ne se committe JAMAIS : check_pbxproj_consistency.sh
# le refuse. Rejouer « off » avant tout commit qui touche le projet.
set -euo pipefail

IOS=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
PKG=$(cd "$IOS/../../packages/KernelOpaque" && pwd)
LOCAL="$PKG/.local"
# `canImport(KernelOpaque)` n'entre pas dans les dépendances du build
# incrémental : on touche le fichier qui l'évalue, sinon il garde l'ancien verdict.
PROVIDER="$IOS/Meeshy/Features/Kernel/KernelOpaqueProvider.swift"

# Package.swift choisit `.local/` ou la release en testant un DOSSIER, ce que la
# clé du cache de manifestes de SwiftPM ignore (elle ne hache que le texte du
# manifeste) : sans purge, la bascule on/off reste sans effet, ou colle au
# chemin local. Mesuré : `swift package dump-package` rend encore `url` après
# création de `.local/`, et `path` après la purge. Xcode ouvert garde en plus
# sa propre copie en mémoire : File › Packages › Reset Package Caches.
purge_manifest_cache() {
  rm -rf "$HOME/Library/Caches/org.swift.swiftpm/manifests"
}

case "${1:-}" in
  on)
    src="${2:-}"
    if [ -z "$src" ]; then
      out=$(mktemp -d)
      bash "$PKG/scripts/build-kernel-opaque-xcframework.sh" "$out"
      src="$out/KernelOpaqueFFI.xcframework"
    fi
    [ -f "$src/Info.plist" ] || { echo "kernel-local: $src n'est pas un XCFramework" >&2; exit 1; }
    rm -rf "$LOCAL"
    mkdir -p "$LOCAL"
    cp -R "$src" "$LOCAL/KernelOpaqueFFI.xcframework"
    # Un XCFramework construit avant #22695 range ses en-têtes à plat : on les
    # range sous le nom du module, comme le fait désormais le script de build.
    for headers in "$LOCAL"/KernelOpaqueFFI.xcframework/*/Headers; do
      [ -f "$headers/module.modulemap" ] || continue
      mkdir -p "$headers/kernel_opaque_ffiFFI"
      mv "$headers/module.modulemap" "$headers/kernel_opaque_ffiFFI.h" "$headers/kernel_opaque_ffiFFI/"
    done
    purge_manifest_cache
    (cd "$IOS" && MEESHY_KERNEL_LOCAL=true xcodegen generate --quiet)
    touch "$PROVIDER"
    echo "kernel-local: client OPAQUE embarqué ($LOCAL) — ne pas committer le pbxproj"
    ;;
  off)
    rm -rf "$LOCAL"
    # Les produits du paquet construits contre la FFI du poste se reconstruisent
    # contre celle de la release (#22869) au build suivant.
    for products in "$IOS"/Build/Products/*-iphone*; do
      [ -d "$products" ] || continue
      rm -rf "$products/KernelOpaque.swiftmodule" "$products/KernelOpaque.o" \
             "$products/libkernel_opaque_ffi.a" "$products/include/kernel_opaque_ffiFFI"
    done
    purge_manifest_cache
    (cd "$IOS" && env -u MEESHY_KERNEL_LOCAL xcodegen generate --quiet)
    touch "$PROVIDER"
    echo "kernel-local: projet committé rétabli"
    ;;
  *)
    echo "usage: $0 on [<KernelOpaqueFFI.xcframework>] | off" >&2
    exit 2
    ;;
esac
