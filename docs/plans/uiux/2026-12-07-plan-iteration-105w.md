# Plan — itération 105w (web)

**Objectif** : solder l'avant-dernier membre de la famille *erreurs auth en dur en français* —
`resolveVerifyEmailOutcome`, écran **VÉRIFICATION D'E-MAIL** — en ramenant son kind `failed` à un `code`
nu traduit par l'écran, exactement comme 104w l'a fait pour `resolveForgotPasswordOutcome`.

**Base** : `origin/dev` (resync fait). **Cible PR** : `dev` (auto-merge au vert). **Branche** :
`claude/practical-fermat-xzfpkp`.

## Étapes (TDD)

1. **RED** — `auth-feedback.test.ts` : le cas « autre statut ⇒ failed » attend désormais
   `{ kind:'failed', code:'500' }` (strict, aucun texte) ; + témoin « code de la passerelle prime ».
   `email-code-form.test.tsx` (neuf) : `verifyEmailErrorText` traduit fr≠en, porte le code, jamais de clé nue.
2. **GREEN** —
   - `auth-feedback.ts` : `VerifyEmailOutcome.failed` → `{ code: string }` ; résolveur rend
     `{ kind:'failed', code: String(result.code ?? result.status) }`. Garder `AUTH_GENERIC_FAILURE_MESSAGE`
     (reset s'en sert → 106w). Doc-comment mis à jour.
   - `email-code-form.tsx` : `verifyEmailErrorText` → `translate(language, 'verifyEmail.error.generic', { code })`.
   - 7 catalogues `catalog-{l}-verify-email.ts` : clé `verifyEmail.error.generic` (`{code}`).
3. **Gates** : `auth-feedback` + `email-code-form` + `forgot-password` (97/97) ; `i18n-catalog` (12/12) ;
   `tsc` (0) ; `bun run build && node scripts/measure-weight.mjs` (exit 0) ; `check-design-harmony.mjs` (0).

## Décisions

- **Réutilisation de clé refusée par sémantique** : `verifyEmail.error.generic` est neuve — `login.error.*`
  et `forgotPassword.error.generic` nomment un autre contexte et mentiraient.
- **`AUTH_GENERIC_FAILURE_MESSAGE` gardé**, pas orphelin tant que reset n'est pas migré (106w).

## Continuité

- Annoter `## ✅ Statut : CORRIGÉ (iter-105w)` dans l'analyse.
- `web-iteration-pointer.md` : passer 104w à ✅ mergé, ajouter la ligne 105w, poser la base 106w.
- Pointeur autoritaire web de `branch-tracking.md` : mettre à jour (dernière itération = 105w).

## ✅ Statut : LIVRÉ (iter-105w)
PR vers `dev`, auto-merge au vert. Suite 106w : `resolveResetPasswordOutcome` (+ retrait de
`AUTH_GENERIC_FAILURE_MESSAGE`), puis `conversation-new/group.ts`.
