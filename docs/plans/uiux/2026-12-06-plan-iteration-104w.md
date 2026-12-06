# Plan de correction — itération 104w (web)

**Analyse** : `docs/analyses/uiux/2026-12-06-iteration-104w.md`
**Cible** : `apps/web` — écran MOT DE PASSE OUBLIÉ (`resolveForgotPasswordOutcome`)
**Défaut** : prose d'échec en français brut (429 + générique), + divergence de cohérence du 429 avec verify/reset.

## Étapes (TDD)

1. **RED** — `auth-feedback.test.ts` : réécrire les témoins 429 et 500 pour attendre des **kinds** purs
   (`{ kind: 'rate-limited' }`, `{ kind: 'failed', code: '500' }`) ; ajouter le témoin « `code` nommé prime ».
2. **RED** — `forgot-password.test.tsx` : témoins NEUFS « bandeau d'échec traduit, fr ≠ en, jamais `error`
   brut, code affiché » pour 429 et 500 (lecture `role="alert"`).
3. **GREEN — `auth-feedback.ts`** :
   - `ForgotPasswordOutcome` : ajouter `rate-limited` ; `failed` passe de `message: string` à `code: string`.
   - `resolveForgotPasswordOutcome` : `429 → rate-limited`, générique → `failed{code}`.
   - retirer `FORGOT_PASSWORD_RATE_LIMITED_MESSAGE` ; garder `AUTH_GENERIC_FAILURE_MESSAGE` (verify/reset).
4. **GREEN — `forgot-password.tsx`** : bandeau `rate-limited → forgotPassword.error.rateLimited`,
   `failed → forgotPassword.error.generic` avec `{code}`.
5. **GREEN — catalogues** : ajouter `forgotPassword.error.rateLimited` + `forgotPassword.error.generic`
   (`{code}`) aux **7** `catalog-{lang}-public-entry.ts`.
6. **Gates** : `auth-feedback` + `forgot-password` verts · `i18n-catalog` 12/12 · `tsc` 0 ·
   `bun run build` puis `measure-weight.mjs` exit 0 (first_paint < 105) · `check-design-harmony.mjs` exit 0.

## État : ✅ FAIT (104w) — livré, gates verts (voir analyse § Gates). Ne pas reproposer.

## Suite 105w
`resolveVerifyEmailOutcome` puis `resolveResetPasswordOutcome` (replis `failed` en dur ; puis retirer
`AUTH_GENERIC_FAILURE_MESSAGE`), puis `conversation-new/group.ts` (écran non-auth, pour varier la dimension).
