#!/usr/bin/env bash
# Témoin #23016 : le hook pre-commit refuse un pbxproj en mode Kernel local, avec sa réparation.
set -euo pipefail
racine=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)
arbre=$(mktemp -d); trap 'rm -rf "$arbre"' EXIT
pbxproj=apps/ios/Meeshy.xcodeproj/project.pbxproj
cd "$arbre"
git init -q; git config user.email t@t; git config user.name t; git config commit.gpgsign false
mkdir -p hooks "$(dirname "$pbxproj")"; cp "$racine/.githooks/pre-commit" hooks/; git config core.hooksPath "$arbre/hooks"
echec=0
attendre() { if [ "$2" = "$3" ]; then echo "  ✓ $1"; else echo "  ✗ $1 (attendu $2, obtenu $3)" >&2; echec=1; fi; }
committer() { if sortie=$(git commit -qm t 2>&1); then echo passé; else case "$sortie" in *"kernel-local.sh off"*) echo refusé ;; *) echo "erreur: $sortie" ;; esac; fi; }

echo 'relativePath = ../../packages/KernelOpaque;' > "$pbxproj"; git add "$pbxproj"
attendre "projet normal" passé "$(committer)"
echo 'SWIFT_ACTIVE_COMPILATION_CONDITIONS = "$(inherited) KERNEL_LOCAL";' >> "$pbxproj"; git add "$pbxproj"
attendre "projet en mode local" refusé "$(committer)"
git show "HEAD:$pbxproj" > "$pbxproj.propre"; cp "$pbxproj.propre" "$pbxproj"; rm "$pbxproj.propre"
attendre "disque réparé mais index encore local" refusé "$(committer)"
git reset -q; echo KERNEL_LOCAL >> "$pbxproj"; echo x > autre; git add autre
attendre "autre fichier, projet local non indexé" passé "$(committer)"
exit "$echec"
