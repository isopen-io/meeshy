# Plan de correction — itération 102w (web)

**Analyse** : `docs/analyses/uiux/2026-12-02-iteration-102w.md`
**Défaut** : `placeSignupFailure` (`apps/web/src/lib/view/auth-feedback.ts`) rend sa prose d'échec
(hors ligne, conflit de numéro, règle du pseudo, 429, refus générique) en français brut, sur un écran
d'inscription par ailleurs entièrement traduit (`signup.*`). Même défaut que la connexion en 101w, un
écran plus loin. Un lecteur non-francophone lit du français au moment précis où son compte échoue à
se créer.

## Base & flux

- Branche de travail réinitialisée sur `origin/dev` (`b3f94b5a6`) — base confirmée = `dev`, pas `main`.
- PR vers `dev` (staging, auto-merge au vert). `main` est alimentée PAR `dev` ; « merger dans main »
  se lit « merger dans `dev` » dans ce dépôt. Après merge : mettre à jour `branch-tracking.md` et
  supprimer la branche.

## Étapes (TDD)

1. **RED → GREEN** : `auth-feedback.test.ts`, describe « les textes suivent la langue d'interface
   (102w) » — témoins discriminants fr ≠ en + égalité au catalogue + `{code}`/`{minutes}` en
   paramètre. Les 15 témoins historiques + les 2 d'`email-owner.test.ts` passent `'fr'`.
2. **Catalogue** : 7 clés dans les 7 `catalog-{lang}-signup.ts` —
   `signup.error.offline` (réutilise le texte de `login.error.offline`), `.phoneConflict`,
   `.usernameRule` (`{min}`,`{max}`), `.rateLimited`, `.rateLimitedIn.one`, `.rateLimitedIn.other`
   (`{minutes}`), `.generic` (`{code}`).
3. **Source** : `placeSignupFailure(failure, language)` → `translate(language, 'signup.error.*')` ;
   `rejectionBannerMessage`, `signupRateLimitedMessage`, `fieldMessage` reçoivent `language`.
   Consts FR retirées : `USERNAME_RULE_MESSAGE`, `PHONE_OWNERSHIP_CONFLICT_MESSAGE`,
   `REJECTION_GENERIC_MESSAGE`. `NETWORK_UNAVAILABLE_MESSAGE` / `AUTH_GENERIC_FAILURE_MESSAGE`
   conservés pour les flux hors scope.
4. **Appelants** : `routes/signup.tsx` → `placeSignupFailure(result, interfaceLanguage)` et
   `placeSignupFailure({ kind: 'phone-conflict' }, interfaceLanguage)` ; `useInterfaceLanguage()`
   remonté avant le gestionnaire de soumission.
5. **Cliquet de poids** : `budgets.json › interface_catalogs` 226 → 227 (ceil, mesuré 226,71 Ko).

## Gates

- `bun test src/lib/view/auth-feedback.test.ts` → 74/74 ✅
- `bun test src/lib/i18n-catalog.test.ts` → 12/12 (parité 7 catalogues) ✅
- `bun test src/lib/api/email-owner.test.ts` → 4/4 ✅
- `bun test src/routes/signup` → 105/105 ✅
- `npx tsc --noEmit` → 0 ✅
- `node scripts/check-design-harmony.mjs` → exit 0 ✅
- `bun run build && node scripts/measure-weight.mjs` → exit 0 (après bump 226→227) ✅

## Statut

## ✅ CORRIGÉ (102w) — PR vers `dev`

Suite scopée pour 103w : reste de la famille « erreurs auth en dur » — `placeMagicLinkValidationFailure`
(le plus petit), `resolveForgotPasswordOutcome`, `resolveVerifyEmailOutcome`/`resolveResetPasswordOutcome`,
puis `conversation-new/group.ts`. Même méthode, un écran par lot. Détail dans l'analyse § « Piste
prioritaire pour 103w ».
