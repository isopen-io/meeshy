# Plan — itération 100w (web)

**Date** : 2026-11-30
**Analyse** : `docs/analyses/uiux/2026-11-30-iteration-100w.md`
**Base** : `origin/dev` · **Cible PR** : `dev` · **Branche** : `claude/practical-fermat-hdx5za`

## Objectif

Localiser le DERNIER pourcentage visible du produit resté en `%` brut
(`message-receipts-sheet.tsx`, `PlaybackRow`), pour l'aligner sur les neuf autres surfaces produit
et sur iOS (`Intl.NumberFormat({ style: 'percent' })` / `.percent` FormatStyle). i18n (dim. 5) +
cohérence (dim. 6) + parité iOS.

## Étapes (TDD)

1. **Housekeeping** : confirmer 99w mergée (#20938), supprimer sa branche, revérifier l'appariement
   analyses↔plans 1:1 (80/80 avec 100w) et remesurer le gate d'harmonie #8879 (= 0). ✅
2. **RED** : ajouter à `message-receipts-sheet.test.tsx` un describe « le % suit la langue
   d'interface (100w) » — en français l'étiquette diffère du `%` collé et égale `Intl…format` ; en
   anglais « N% » reste collé. Langue figée via `document.documentElement.lang`. ✅
3. **GREEN** : dans `PlaybackRow`, calculer `percent = Math.round(fraction * 100)` et
   `percentLabel = Intl.NumberFormat(lang, { style:'percent', maximumFractionDigits:0 }).format(percent/100)` ;
   `aria-valuenow={percent}` (entier nu), étiquette visible `{percentLabel}`. ✅
4. **Mettre à jour** les 4 assertions `"${n}%"` existantes (#7361/#20148) vers la forme localisée
   via le helper `localizedPercent(lang, pct)` (même `Intl` que le composant). ✅
5. **Gates** : `message-receipts-sheet` 18/18 · voisins 42/42 · `tsc` 0 · harmonie #8879 = 0. ✅
6. **Annoter** l'analyse `## ✅ Statut : CORRIGÉ (iter-100w)`, mettre à jour le pointeur, commit,
   push, PR vers `dev` (auto-merge au vert), supprimer la branche fusionnée.

## Hors scope (relevé, pas fait ici)

- **Défaut compagnon iOS** `MessageViewsConsumptionCard.swift:169` (même `%` brut) → issue iOS.
- **Messages d'erreur FR en dur** (`auth-feedback.ts`, `conversation-new/group.ts`) → cible 101w
  (lot distinct, clés i18n neuves ×7).
- **Convergence `formatPercent` partagé** (cluster DRY de 5 sites hétérogènes) → candidate, pas un
  bug.

## ✅ Statut : LIVRÉ (iter-100w)
