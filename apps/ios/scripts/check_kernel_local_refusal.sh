#!/usr/bin/env bash
# Témoin #22695 — un client OPAQUE construit sur le poste (scripts/kernel-local.sh on)
# n'entre JAMAIS dans une archive : il n'a ni somme de contrôle ni build
# reproductible, et il allumerait le Kernel dans l'IPA App Store.
#
# La lane fastlane `build_production` le refusait seule ; `meeshy.sh archive`,
# `distribute`, `release-check` et `release --andp` passaient, et
# `ensure_project_is_current` posait même MEESHY_KERNEL_LOCAL=true quand
# `.local/` existait. Le témoin joue meeshy.sh dans un arbre jetable, avec
# `xcodebuild` / `xcodegen` remplacés par des doubles : il juge sans Xcode.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
stub="$work/bin"; mkdir -p "$stub"
for outil in xcodebuild xcodegen; do
    cat > "$stub/$outil" <<SH
#!/usr/bin/env bash
echo "$outil" >> "\$OUTILS_APPELES"
exit 1
SH
    chmod +x "$stub/$outil"
done

echec=0
attendre() {
    local libelle="$1" attendu="$2" obtenu="$3"
    if [ "$attendu" = "$obtenu" ]; then
        echo "  ✓ $libelle"
    else
        echo "  ✗ $libelle" >&2
        echo "      attendu : $attendu" >&2
        echo "      obtenu  : $obtenu" >&2
        echec=1
    fi
}

# Monte un arbre jetable : apps/ios/meeshy.sh, un pbxproj, et packages/KernelOpaque.
monter() {
    local arbre="$work/arbre-$1"
    rm -rf "$arbre"
    mkdir -p "$arbre/apps/ios/Meeshy.xcodeproj" "$arbre/packages/KernelOpaque"
    cp meeshy.sh "$arbre/apps/ios/meeshy.sh"
    echo "// projet committé" > "$arbre/apps/ios/Meeshy.xcodeproj/project.pbxproj"
    echo "$arbre"
}

# Rend « refusé » ou « passé » selon que meeshy.sh a refusé AVANT tout outil Xcode.
jouer() {
    local arbre="$1"; shift
    : > "$work/appels"
    local sortie
    sortie=$(cd "$arbre/apps/ios" && env -u MEESHY_KERNEL_LOCAL ${ENV_EN_PLUS:-} \
        PATH="$stub:$PATH" OUTILS_APPELES="$work/appels" HOME="$work/home" \
        ./meeshy.sh "$@" 2>&1 || true)
    if echo "$sortie" | grep -q "kernel-local.sh off" && [ ! -s "$work/appels" ]; then
        echo refusé
    else
        echo passé
    fi
}

echo "Client OPAQUE local — refusé à l'archive"

for commande in archive distribute release-check; do
    propre=$(monter "propre-$commande")
    attendre "$commande : arbre propre, aucun refus" passé "$(jouer "$propre" "$commande")"

    local_dir=$(monter "local-$commande")
    mkdir -p "$local_dir/packages/KernelOpaque/.local/KernelOpaqueFFI.xcframework"
    attendre "$commande : packages/KernelOpaque/.local présent ⇒ refus avant Xcode" refusé "$(jouer "$local_dir" "$commande")"

    variable=$(monter "variable-$commande")
    attendre "$commande : MEESHY_KERNEL_LOCAL posé ⇒ refus" refusé "$(ENV_EN_PLUS=MEESHY_KERNEL_LOCAL=true jouer "$variable" "$commande")"

    pbxproj=$(monter "pbxproj-$commande")
    echo 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) KERNEL_LOCAL";' >> "$pbxproj/apps/ios/Meeshy.xcodeproj/project.pbxproj"
    attendre "$commande : pbxproj régénéré en mode local (KERNEL_LOCAL) ⇒ refus" refusé "$(jouer "$pbxproj" "$commande")"

    release=$(monter "release-$commande")
    echo 'relativePath = ../../packages/KernelOpaque;' >> "$release/apps/ios/Meeshy.xcodeproj/project.pbxproj"
    attendre "$commande : pbxproj qui référence le paquet publié, sans KERNEL_LOCAL ⇒ aucun refus" passé "$(jouer "$release" "$commande")"
done

andp=$(monter "local-andp")
mkdir -p "$andp/packages/KernelOpaque/.local/KernelOpaqueFFI.xcframework"
attendre "release --andp : packages/KernelOpaque/.local présent ⇒ refus" refusé "$(jouer "$andp" release --andp)"

echo "Client OPAQUE local — refusé à la COMPILATION hors Debug"

# Une archive lancée hors meeshy.sh et fastlane (Xcode › Product › Archive,
# `xcodebuild archive` à la main) ne lit aucun des trois signes : c'est le
# produit lui-même qui refuse. project.kernel-local.yml pose KERNEL_LOCAL, et
# KernelOpaqueProvider.swift lève `#error` dès que DEBUG manque.
# xcodegen n'est pas sur le runner ubuntu de `gardes-outillage` : il lit alors
# le texte de l'inclusion ; sur un poste, la spécification RÉSOLUE.
if command -v xcodegen >/dev/null; then
    spec_local=$(MEESHY_KERNEL_LOCAL=true xcodegen dump --type parsed-yaml --spec project.yml 2>/dev/null | grep -cw 'KERNEL_LOCAL' || true)
    spec_commit=$(env -u MEESHY_KERNEL_LOCAL xcodegen dump --type parsed-yaml --spec project.yml 2>/dev/null | grep -cw 'KERNEL_LOCAL' || true)
    # L'inclusion AJOUTE une clé : elle ne remplace pas les réglages de la cible.
    garde_bundle=$(MEESHY_KERNEL_LOCAL=true xcodegen dump --type parsed-yaml --spec project.yml 2>/dev/null | grep -c 'PRODUCT_BUNDLE_IDENTIFIER: me.meeshy.app$' || true)
    attendre "mode local : la cible garde son identifiant de bundle me.meeshy.app" oui "$([ "${garde_bundle:-0}" -gt 0 ] && echo oui || echo non)"
else
    spec_local=$(grep -c 'SWIFT_ACTIVE_COMPILATION_CONDITIONS: "$(inherited) KERNEL_LOCAL"' project.kernel-local.yml || true)
    # Un commentaire YAML (« # … KERNEL_LOCAL … ») ne pose aucune condition : seules les lignes actives comptent (#23323).
    spec_commit=$(grep -vE '^[[:space:]]*#' project.yml | cat - Meeshy.xcodeproj/project.pbxproj | grep -cw 'KERNEL_LOCAL' || true)
fi
attendre "mode local : le projet pose la condition KERNEL_LOCAL" oui "$([ "${spec_local:-0}" -gt 0 ] && echo oui || echo non)"
attendre "projet committé : aucune condition KERNEL_LOCAL" non "$([ "${spec_commit:-0}" -gt 0 ] && echo oui || echo non)"
provider=Meeshy/Features/Kernel/KernelOpaqueProvider.swift
if command -v xcrun >/dev/null; then swiftc_cmd=(xcrun swiftc)
elif command -v swiftc >/dev/null; then swiftc_cmd=(swiftc)
else
    echo "  ✗ aucun swiftc : la garde de compilation n'est pas jugée" >&2
    echec=1; swiftc_cmd=(false)
fi
compiler() {
    local diagnostics
    diagnostics=$("${swiftc_cmd[@]}" -typecheck "$provider" "$@" 2>&1 || true)
    case "$diagnostics" in *"error: Client OPAQUE construit sur le poste"*) echo refusé ;; *) echo passé ;; esac
}
attendre "KERNEL_LOCAL sans DEBUG (Release, archive) ⇒ #error" refusé "$(compiler -DKERNEL_LOCAL)"
attendre "KERNEL_LOCAL en Debug ⇒ aucun #error" passé "$(compiler -DKERNEL_LOCAL -DDEBUG)"
attendre "projet committé, Release ⇒ aucun #error" passé "$(compiler)"

# #22869 — le paquet est lié par le projet committé : un `.local` présent prime
# sur la release, même sans KERNEL_LOCAL. Package.swift pose alors
# KERNEL_OPAQUE_LOCAL_FFI en Release, et le paquet lui-même refuse.
garde_paquet=../../packages/KernelOpaque/Sources/KernelOpaque/KernelOpaqueLocalFFIGuard.swift
compiler_paquet() {
    local diagnostics
    diagnostics=$("${swiftc_cmd[@]}" -typecheck "$garde_paquet" "$@" 2>&1 || true)
    case "$diagnostics" in *"error: Client OPAQUE du poste"*) echo refusé ;; *) echo passé ;; esac
}
attendre "paquet : .local en Release (archive Xcode) ⇒ #error" refusé "$(compiler_paquet -DKERNEL_OPAQUE_LOCAL_FFI)"
attendre "paquet : release publiée ⇒ aucun #error" passé "$(compiler_paquet)"
manifeste=$(grep -c 'define("KERNEL_OPAQUE_LOCAL_FFI", .when(configuration: .release))' ../../packages/KernelOpaque/Package.swift || true)
attendre "Package.swift pose KERNEL_OPAQUE_LOCAL_FFI en Release quand .local existe" oui "$([ "${manifeste:-0}" -gt 0 ] && echo oui || echo non)"

[ "$echec" -eq 0 ] && echo "check_kernel_local_refusal: invariants verts." || echo "check_kernel_local_refusal: ÉCHEC" >&2
exit "$echec"
