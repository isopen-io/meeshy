# Plan — itération 103w (web)

**Date** : 2026-12-05
**Analyse** : `docs/analyses/uiux/2026-12-05-iteration-103w.md`
**Base** : `origin/dev` · **Cible PR** : `dev` (auto-merge au vert)
**Branche de travail** : `claude/practical-fermat-7ehxqt`

## Objectif

Localiser la prose d'échec de l'écran de VALIDATION DU LIEN MAGIQUE
(`placeMagicLinkValidationFailure`), dernier défaut « erreurs auth en dur » le plus petit après la
connexion (101w) et l'inscription (102w). Un écran par lot.

## Étapes (TDD, RED → GREEN)

1. **RED** — `auth-feedback.test.ts` : nouveau describe « les textes suivent la langue d'interface
   (103w) », 3 tests discriminants (offline / 400 / générique : `fr ≠ en` **et** `== translate(lang,
   'magicLink.*')`, `{code}` en paramètre). Mettre à jour les 3 témoins historiques pour passer `'fr'`.
2. **GREEN** — `auth-feedback.ts` :
   - signature `placeMagicLinkValidationFailure(failure, language: InterfaceLanguage)` ;
   - offline → `translate(language, 'magicLink.offline')` (clé réutilisée) ;
   - 400 → `translate(language, 'magicLink.invalid.title')` (clé réutilisée) ;
   - générique → `translate(language, 'magicLink.error.generic', { code })` (clé neuve) ;
   - retirer `NETWORK_UNAVAILABLE_MESSAGE` (orphelin) et `MAGIC_LINK_INVALID_MESSAGE` (unique usage) ;
   - garder `AUTH_GENERIC_FAILURE_MESSAGE` (autres flux).
3. **Catalogues** — ajouter `magicLink.error.generic` (`{code}`) aux 7 `catalog-{lang}-public-entry.ts`,
   ancré après `magicLink.invalid.title`, miroir du registre de `login.error.generic`.
4. **Caller** — `magic-link-validation.tsx` : `placeMagicLinkValidationFailure(result, language)`.
5. **Gates** — `auth-feedback` 77/77 · `i18n-catalog` 12/12 · `email-owner` 4/4 · `tsc` 0 · build +
   `measure-weight.mjs` exit 0 · `check-design-harmony.mjs` exit 0.

## Résultat — gates (preuve)

- `auth-feedback.test.ts` **77/77** (74 → 77) · `i18n-catalog.test.ts` **12/12** (51269 assertions) ·
  `email-owner.test.ts` **4/4** · `tsc --noEmit` **0**.
- Build OK · `measure-weight.mjs` **exit 0** (`interface_catalogs` 231,49 Ko < plafond 232 → **aucun
  cliquet**, `budgets.json` inchangé) · `check-design-harmony.mjs` **exit 0**.

## ✅ CORRIGÉ (103w) — PR vers `dev`

Suite scopée pour 104w : reste de la famille « erreurs auth en dur » — `resolveForgotPasswordOutcome`
(le plus petit restant), puis `resolveVerifyEmailOutcome`/`resolveResetPasswordOutcome` (vérifier où
vit le littéral avant de scoper), puis `conversation-new/group.ts`. Retirer `AUTH_GENERIC_FAILURE_MESSAGE`
quand il n'a plus d'usage. Même méthode, un écran par lot. Détail dans l'analyse § « Piste prioritaire
pour 104w ».
