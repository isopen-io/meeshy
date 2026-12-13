#!/usr/bin/env bash
# Construit le client OPAQUE de My Kernel (rust/) pour Android : une
# libkernel_opaque_ffi.so par ABI, que :core:kernel embarque (jniLibs), plus la
# bibliothèque HÔTE que les tests JVM chargent par JNA.
#
#   bash packages/KernelOpaque/scripts/build-kernel-opaque-android.sh <dossier de sortie> [--bindings <dossier>]
#
# Sortie : <dossier>/jniLibs/<abi>/libkernel_opaque_ffi.so et <dossier>/host/.
# --bindings régénère la liaison Kotlin UniFFI (uniffi/kernel_opaque_ffi/kernel_opaque_ffi.kt) dans <dossier>.
#
# Le code Rust est pur (aucun C) : seul l'éditeur de liens du NDK est requis,
# lu dans ANDROID_NDK_HOME, ANDROID_NDK_LATEST_HOME, ANDROID_NDK_ROOT, ou le NDK
# le plus récent de $ANDROID_HOME/ndk. Pages de 16 Ko (exigence Google Play).
set -euo pipefail

OUT=$(mkdir -p "$1" && cd "$1" && pwd)
shift
BINDINGS=""
if [ "${1:-}" = "--bindings" ]; then BINDINGS=$(mkdir -p "$2" && cd "$2" && pwd); fi

HERE=$(cd "$(dirname "$0")/.." && pwd)
CRATE="$HERE/rust"
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$CRATE/target}"
TARGET_DIR="$CARGO_TARGET_DIR"
cd "$CRATE"

PINNED=$(sed -n 's/^channel = "\(.*\)"$/\1/p' rust-toolchain.toml)
ACTUAL=$(rustc --version | cut -d' ' -f2)
[ "$ACTUAL" = "$PINNED" ] || { echo "build-kernel-opaque-android: rustc $ACTUAL au lieu de $PINNED (rust-toolchain.toml)" >&2; exit 1; }

ndk_home() {
  for candidate in "${ANDROID_NDK_HOME:-}" "${ANDROID_NDK_LATEST_HOME:-}" "${ANDROID_NDK_ROOT:-}"; do
    [ -n "$candidate" ] && [ -d "$candidate/toolchains/llvm" ] && { echo "$candidate"; return; }
  done
  for sdk in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}"; do
    [ -n "$sdk" ] && [ -d "$sdk/ndk" ] || continue
    latest=$(ls -1 "$sdk/ndk" | sort -V | tail -1)
    [ -n "$latest" ] && [ -d "$sdk/ndk/$latest/toolchains/llvm" ] && { echo "$sdk/ndk/$latest"; return; }
  done
  return 1
}
NDK=$(ndk_home) || { echo "build-kernel-opaque-android: NDK introuvable (ANDROID_NDK_HOME ou \$ANDROID_HOME/ndk)" >&2; exit 1; }
case "$(uname -s)" in
  Linux) HOST_TAG=linux-x86_64 ;;
  Darwin) HOST_TAG=darwin-x86_64 ;;
  *) echo "build-kernel-opaque-android: hôte non pris en charge" >&2; exit 1 ;;
esac
BIN="$NDK/toolchains/llvm/prebuilt/$HOST_TAG/bin"
API=26

# rust-target | ABI Android | préfixe de l'éditeur de liens
TRIPLES=(
  "aarch64-linux-android|arm64-v8a|aarch64-linux-android"
  "armv7-linux-androideabi|armeabi-v7a|armv7a-linux-androideabi"
  "x86_64-linux-android|x86_64|x86_64-linux-android"
  "i686-linux-android|x86|i686-linux-android"
)
rustup target add --toolchain "$PINNED" $(for t in "${TRIPLES[@]}"; do echo "${t%%|*}"; done) >/dev/null

for entry in "${TRIPLES[@]}"; do
  IFS='|' read -r target abi linker <<<"$entry"
  env_target=$(echo "$target" | tr '[:lower:]-' '[:upper:]_')
  export "CARGO_TARGET_${env_target}_LINKER=$BIN/${linker}${API}-clang"
  export "CARGO_TARGET_${env_target}_RUSTFLAGS=-C link-arg=-Wl,-z,max-page-size=16384 -C strip=symbols"
  cargo build --locked --release --lib --target "$target"
  mkdir -p "$OUT/jniLibs/$abi"
  cp "$TARGET_DIR/$target/release/libkernel_opaque_ffi.so" "$OUT/jniLibs/$abi/"
done

cargo build --locked --release --lib
HOST_LIB=$(ls "$TARGET_DIR/release/libkernel_opaque_ffi.so" "$TARGET_DIR/release/libkernel_opaque_ffi.dylib" 2>/dev/null | head -1 || true)
[ -n "$HOST_LIB" ] || { echo "build-kernel-opaque-android: bibliothèque hôte introuvable" >&2; exit 1; }
mkdir -p "$OUT/host"
cp "$HOST_LIB" "$OUT/host/"

if [ -n "$BINDINGS" ]; then
  cargo run --locked --release --bin uniffi-bindgen -- generate --library "$HOST_LIB" --language kotlin --no-format --out-dir "$BINDINGS"
fi
echo "kernel-opaque-android: $(ls "$OUT/jniLibs" | tr '\n' ' ')→ $OUT"
