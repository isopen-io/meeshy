# Plan de correction — itération 99w (web)

**Date** : 2026-11-29
**Cible** : `apps/web` (Vite + Preact) · PR vers `dev`
**Issue** : #20935 (jumelle divergente du formateur d'octets — repli vidéo)

## Objectif

`VideoFallback` (`components/video-tile.tsx`) formatait la taille d'une pièce vidéo **inline en
Ko-seulement** (`Math.round(fileSize/1024)` + clé `media.size.kb`) — une vidéo de 5 Mo affichait
« 4883 Ko » — alors que le formateur **canonique** cross-client `formatPreviewFileSize`
(`@meeshy/shared/utils/conversation-preview-strings`) échelonne B/Ko/Mo/Go par langue et est déjà
consommé par `media-download-ask.tsx` (la MÊME pièce) et `call-detail.ts`. Faire converger le repli
sur la source unique et supprimer la clé orpheline.

## Étapes (TDD)

1. **RED** — `video-tile.test.tsx` (describe VideoFallback) : monter le repli sans `duration` avec
   `fileSize = 5_000_000`, exiger que le texte contienne « 4,8 Mo » et NI « 4883 » NI « Ko ».
   ✅ rouge (« clip-marina.webm4883 Ko »).
2. **GREEN — video-tile** : importer `formatPreviewFileSize` ; `VideoFallback` rend
   `duration ?? formatPreviewFileSize(currentInterfaceLanguage(), attachment.fileSize)`.
3. **GREEN — épuration i18n** : supprimer la clé `media.size.kb` des 7 catalogues
   `catalog-{fr,en,es,pt,de,it,ar}-shell-labels.ts` (unique consommateur retiré ; parité de type
   `ShellLabelsCatalogSlice` conservée, la clé quitte le maître FR comme les 6 autres).
4. **Non-régression** : `video-tile.test.tsx` 18/18 · `interface-catalogs` 56/56 ·
   `i18n-catalog.test.ts` 12/12 · `tsc --noEmit` 0 · gate d'harmonie #8879 0.
5. **Housekeeping** : annoter l'analyse `## ✅ Statut : CORRIGÉ (iter-99w)` + annotation
   anti-répétition ; mettre à jour `web-iteration-pointer.md` ; fermer #20935.

## Résultat

Tous gates verts (voir analyse). Source unique du poids de fichier produit : `formatPreviewFileSize`.
Famille « poids d'un fichier » soldée côté surfaces produit ; `formatBytes` (admin) laissé conforme.

## ✅ Statut : LIVRÉ (iter-99w) — PR vers `dev`
