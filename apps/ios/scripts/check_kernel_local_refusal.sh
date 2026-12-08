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
    echo 'relativePath = ../../packages/KernelOpaque;' >> "$pbxproj/apps/ios/Meeshy.xcodeproj/project.pbxproj"
    attendre "$commande : pbxproj qui référence packages/KernelOpaque ⇒ refus" refusé "$(jouer "$pbxproj" "$commande")"
done

andp=$(monter "local-andp")
mkdir -p "$andp/packages/KernelOpaque/.local/KernelOpaqueFFI.xcframework"
attendre "release --andp : packages/KernelOpaque/.local présent ⇒ refus" refusé "$(jouer "$andp" release --andp)"

[ "$echec" -eq 0 ] && echo "check_kernel_local_refusal: invariants verts." || echo "check_kernel_local_refusal: ÉCHEC" >&2
exit "$echec"
