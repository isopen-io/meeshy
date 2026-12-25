#!/usr/bin/env bash
# Construit l'HPKE de libsignal en WASM et l'écrit dans apps/web (#25160).
#
#   bash packages/libsignal-hpke-wasm/build.sh          # reconstruit et écrit
#   bash packages/libsignal-hpke-wasm/build.sh --check  # reconstruit et compare
#
# Prérequis : rustup (la chaîne de `rust-toolchain`, cible wasm32-unknown-unknown),
# protoc, et wasm-bindgen-cli à la version exacte du Cargo.lock
# (cargo install wasm-bindgen-cli --version <x> --locked).
# Les chemins de la machine sont effacés du binaire : deux constructions à la même
# chaîne rendent le même condensat, que `manifest.json` consigne.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
OUT="$REPO/apps/web/src/lib/kernel/libsignal-hpke"
TOOLCHAIN="$(tr -d '[:space:]' < "$HERE/rust-toolchain")"
CARGO_HOME_DIR="${CARGO_HOME:-$HOME/.cargo}"
BINDGEN="$(awk '/^name = "wasm-bindgen"$/{getline; gsub(/[^0-9.]/, ""); print; exit}' "$HERE/Cargo.lock")"
LIBSIGNAL="$(awk -F'"' '/^version = /{print $2; exit}' "$HERE/Cargo.toml")"
TAG="$(sed -n 's/.*signal-crypto = .*tag = "v\([^"]*\)".*/\1/p' "$HERE/Cargo.toml")"

[ "$LIBSIGNAL" = "$TAG" ] || { echo "Cargo.toml : version $LIBSIGNAL ≠ tag libsignal v$TAG" >&2; exit 1; }
[ "$(wasm-bindgen --version | awk '{print $2}')" = "$BINDGEN" ] || {
  echo "wasm-bindgen-cli $BINDGEN requis (cargo install wasm-bindgen-cli --version $BINDGEN --locked)" >&2; exit 1; }

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

(
  cd "$HERE"
  RUSTFLAGS="--cfg getrandom_backend=\"wasm_js\" --remap-path-prefix=$CARGO_HOME_DIR=/cargo --remap-path-prefix=$HERE=/libsignal-hpke-wasm" \
    cargo "+$TOOLCHAIN" build --release --locked --target wasm32-unknown-unknown
)
wasm-bindgen --target web --out-name libsignal_hpke --out-dir "$STAGE" \
  "$HERE/target/wasm32-unknown-unknown/release/meeshy_libsignal_hpke_wasm.wasm"

SHA="$(sha256sum "$STAGE/libsignal_hpke_bg.wasm" | awk '{print $1}')"
# La COLLE aussi (#17292, constat WEB-11) : c'est elle qui fournit l'aléa au
# binaire (`globalThis.crypto.getRandomValues`) ; une colle altérée pour rendre
# un aléa constant ne serait vue par aucun témoin fonctionnel.
GLUE="$(sha256sum "$STAGE/libsignal_hpke.js" | awk '{print $1}')"
cat > "$STAGE/manifest.json" <<JSON
{
  "_doc": "Écrit par packages/libsignal-hpke-wasm/build.sh — ne pas éditer à la main.",
  "libsignal": "$LIBSIGNAL",
  "rustToolchain": "$TOOLCHAIN",
  "wasmBindgen": "$BINDGEN",
  "wasmSha256": "$SHA",
  "glueSha256": "$GLUE"
}
JSON

FILES=(libsignal_hpke.js libsignal_hpke.d.ts libsignal_hpke_bg.wasm manifest.json)
if [ "${1:-}" = "--check" ]; then
  for file in "${FILES[@]}"; do
    cmp -s "$STAGE/$file" "$OUT/$file" || { echo "écart : $OUT/$file ne correspond pas à la construction" >&2; exit 1; }
  done
  echo "HPKE de libsignal $LIBSIGNAL : construction identique ($SHA)"
  exit 0
fi

mkdir -p "$OUT"
for file in "${FILES[@]}"; do cp "$STAGE/$file" "$OUT/$file"; done
echo "HPKE de libsignal $LIBSIGNAL écrit dans $OUT ($SHA)"
