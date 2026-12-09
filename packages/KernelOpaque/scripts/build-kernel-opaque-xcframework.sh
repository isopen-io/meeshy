#!/usr/bin/env bash
# Construit KernelOpaqueFFI.xcframework depuis rust/ (client OPAQUE de My Kernel),
# et régénère la liaison Swift UniFFI (Sources/KernelOpaque/kernel_opaque_ffi.swift).
# Même patron que packages/LibSignalClient/scripts/build-signal-ffi-xcframework.sh.
#
#   bash packages/KernelOpaque/scripts/build-kernel-opaque-xcframework.sh <dossier de sortie>
#
# Imprime « checksum: … ». Seule la somme imprimée par le job de la CI qui
# PUBLIE la release se reporte dans Package.swift : la construction n'est pas
# reproductible d'un Xcode à l'autre, une somme du poste ne vaut que pour la
# recette locale (kernel-local.sh).
set -euo pipefail

OUT=$(mkdir -p "$1" && cd "$1" && pwd)
HERE=$(cd "$(dirname "$0")/.." && pwd)
CRATE="$HERE/rust"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$CRATE/target}"
TARGET_DIR="$CARGO_TARGET_DIR"
# uniffi-bindgen lit `cargo metadata` depuis le dossier courant : sans ce cd,
# lancé depuis la racine du dépôt, il rend « could not find Cargo.toml ».
cd "$CRATE"
# La chaîne est ÉPINGLÉE par rust/rust-toolchain.toml ; un cargo hors rustup
# (Homebrew) l'ignore en silence et construirait sur une autre version.
PINNED=$(sed -n 's/^channel = "\(.*\)"$/\1/p' rust-toolchain.toml)
ACTUAL=$(rustc --version | cut -d' ' -f2)
[ "$ACTUAL" = "$PINNED" ] || { echo "build-kernel-opaque: rustc $ACTUAL au lieu de $PINNED (rust-toolchain.toml) — mettre ~/.cargo/bin (rustup) en tête du PATH" >&2; exit 1; }
export IPHONEOS_DEPLOYMENT_TARGET=16.0

TARGETS=(aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios)
for target in "${TARGETS[@]}"; do
  cargo build --manifest-path "$CRATE/Cargo.toml" --release --lib --target "$target"
done

# La liaison Swift est générée depuis la bibliothèque HÔTE (métadonnées UniFFI identiques).
cargo build --manifest-path "$CRATE/Cargo.toml" --release --lib
HOST_LIB=$(ls "$TARGET_DIR/release/libkernel_opaque_ffi.dylib" "$TARGET_DIR/release/libkernel_opaque_ffi.so" 2>/dev/null | head -1 || true)
[ -n "$HOST_LIB" ] || { echo "build-kernel-opaque: bibliothèque hôte introuvable dans $TARGET_DIR/release" >&2; exit 1; }
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cargo run --manifest-path "$CRATE/Cargo.toml" --release --bin uniffi-bindgen -- \
  generate --library "$HOST_LIB" --language swift --out-dir "$WORK/gen"
cp "$WORK/gen/kernel_opaque_ffi.swift" "$HERE/Sources/KernelOpaque/kernel_opaque_ffi.swift"

# #22695 — les en-têtes vivent dans un SOUS-dossier au nom du module : Xcode
# copie les Headers de chaque XCFramework statique dans le même `include/`, et
# le `module.modulemap` de SignalFfi y écrasait le nôtre (« cannot find type
# 'RustBuffer' in scope »).
mkdir -p "$WORK/headers/kernel_opaque_ffiFFI" "$WORK/simulator"
cp "$WORK/gen/kernel_opaque_ffiFFI.h" "$WORK/headers/kernel_opaque_ffiFFI/"
cp "$WORK/gen/kernel_opaque_ffiFFI.modulemap" "$WORK/headers/kernel_opaque_ffiFFI/module.modulemap"
lipo -create \
  "$TARGET_DIR/aarch64-apple-ios-sim/release/libkernel_opaque_ffi.a" \
  "$TARGET_DIR/x86_64-apple-ios/release/libkernel_opaque_ffi.a" \
  -output "$WORK/simulator/libkernel_opaque_ffi.a"

rm -rf "$OUT/KernelOpaqueFFI.xcframework" "$OUT/KernelOpaqueFFI.xcframework.zip"
xcodebuild -create-xcframework \
  -library "$TARGET_DIR/aarch64-apple-ios/release/libkernel_opaque_ffi.a" -headers "$WORK/headers" \
  -library "$WORK/simulator/libkernel_opaque_ffi.a" -headers "$WORK/headers" \
  -output "$OUT/KernelOpaqueFFI.xcframework"
(cd "$OUT" && ditto -c -k --sequesterRsrc --keepParent KernelOpaqueFFI.xcframework KernelOpaqueFFI.xcframework.zip)
echo "checksum: $(swift package compute-checksum "$OUT/KernelOpaqueFFI.xcframework.zip")"
