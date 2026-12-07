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
    (cd "$IOS" && MEESHY_KERNEL_LOCAL=true xcodegen generate --quiet)
    touch "$PROVIDER"
    echo "kernel-local: client OPAQUE embarqué ($LOCAL) — ne pas committer le pbxproj"
    ;;
  off)
    rm -rf "$LOCAL"
    # Les produits du paquet restés dans Build/ feraient croire à
    # `canImport(KernelOpaque)` que le module existe encore, sans sa FFI.
    for products in "$IOS"/Build/Products/*-iphone*; do
      [ -d "$products" ] || continue
      rm -rf "$products/KernelOpaque.swiftmodule" "$products/KernelOpaque.o" \
             "$products/libkernel_opaque_ffi.a" "$products/include/kernel_opaque_ffiFFI"
    done
    (cd "$IOS" && env -u MEESHY_KERNEL_LOCAL xcodegen generate --quiet)
    touch "$PROVIDER"
    echo "kernel-local: projet committé rétabli"
    ;;
  *)
    echo "usage: $0 on [<KernelOpaqueFFI.xcframework>] | off" >&2
    exit 2
    ;;
esac
