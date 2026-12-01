# Plan de correction — itération 101w (web)

**Analyse** : `docs/analyses/uiux/2026-12-01-iteration-101w.md`
**Défaut** : `placeLoginFailure` (`apps/web/src/lib/view/auth-feedback.ts`) rend sa prose d'échec en
français brut, sur un écran de connexion par ailleurs entièrement traduit (`login.*`). Un lecteur
non-francophone lit du français au moment précis où il échoue à se connecter.

## Base & flux

- Branche de travail réinitialisée sur `origin/dev` (base confirmée = `dev`, pas `main`).
- PR vers `dev` (staging, auto-merge au vert). Après merge : mettre à jour `branch-tracking.md`.

## Étapes (TDD)

1. **RED → GREEN** : `auth-feedback.test.ts`, describe « les textes suivent la langue d'interface
   (101w) » — témoins discriminants fr ≠ en + égalité au catalogue + `{code}` en paramètre.
   `beforeAll` charge `fr`/`en` (`loadInterfaceCatalog`).
2. **Catalogue** : 5 clés dans les 7 `catalog-{lang}-public-entry.ts` —
   `login.error.offline` (réutilise `magicLink.offline`), `.locked`, `.rateLimited`,
   `.invalidCredentials`, `.generic` (param `{code}`).
3. **Source** : `placeLoginFailure(failure, language)` → `translate(language, 'login.error.*')`.
   `NETWORK_UNAVAILABLE_MESSAGE` conservé pour les écrans hors scope (signup / magic-link).
4. **Appelants** : `routes/login.tsx:264,296` → `placeLoginFailure(result, language)`
   (`language` déjà en portée, `:210`).

## Gates

- `bun test src/lib/view/auth-feedback.test.ts` → 70/70 ✅
- `bun test src/lib/i18n-catalog.test.ts` → 12/12 (parité 7 catalogues) ✅
- `bun test src/routes/login-server login-doors auth-screens` → 46/46 ✅
- `npx tsc --noEmit` → 0 ✅
- `node scripts/check-design-harmony.mjs` → exit 0 ✅

## Statut

## ✅ CORRIGÉ (101w) — PR vers `dev`

Suite scopée pour 102w : reste de la famille « erreurs auth en dur » (signup, magic-link,
forgot-password, `conversation-new/group.ts`) — même méthode, un écran par lot. Détail dans
l'analyse § « Piste prioritaire pour 102w ».
