#!/bin/zsh
# Banc « encodage du Kernel » — rejouable sur un Mac Apple silicon (Xcode 27 / Swift 6.4).
# Usage : ./run.sh [dossier de travail]  (≈ 3 Go de disque temporaire, effacés à la fin)
set -e
H=${0:a:h}; W=${1:-$H/work}; mkdir -p $W
for b in crypto_bench open_mem thumb_bench io_bench poster_bench; do swiftc -O -swift-version 5 -o $W/$b $H/$b.swift; done
echo "== A/B/C chiffrement, ouverture, HPKE"; $W/crypto_bench
echo "== B' empreinte crête de l'ouverture (un passage par processus)"
$W/open_mem prepare 256 $W/parts; for m in asis stream tofile arrive; do /usr/bin/time -l $W/open_mem $m 256 $W/parts 2>&1 | grep -E "ouverts|peak memory"; done
echo "== D vignettes"; $W/thumb_bench prepare $W/imgs
for f in p12.jpg p12.heic p48.jpg p48.heic; do for m in full thumb embedded app; do /usr/bin/time -l $W/thumb_bench $m $W/imgs $f 2>&1 | grep -E "médiane|peak memory" | tr '\n' ' '; echo; done; done
echo "== E zone tampon"; $W/io_bench $W/io prepare 1024
for m in clone bytecopy; do $W/io_bench $W/io $m 1024; done
for m in read mapped; do /usr/bin/time -l $W/io_bench $W/io $m 1024 2>&1 | grep -E "ouverture|peak memory" | tr '\n' ' '; echo; done
for w in 1 2 4 6; do $W/io_bench $W/io sealtofiles 1024 $w; done
echo "== F affiche vidéo"; $W/poster_bench $W/vid prepare
for m in file memory chunked; do /usr/bin/time -l $W/poster_bench $W/vid $m 2>&1 | grep -E "affiche|peak memory" | tr '\n' ' '; echo; done
rm -rf $W
