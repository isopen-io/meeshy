## L'amnistie de type-check est SCINDÉE, pas levée (2026-08-23, cycle 105 bis)

> **Clos le 2026-09-24 (#7668).** Le legacy `apps/web` a quitté le dépôt, et avec lui `scripts/check-type-debt.sh` et `scripts/check-lint-debt.sh` : il ne reste que l'étape `Type-check (contract packages — blocking)`, qui type aussi `@meeshy/web` (l'ex `apps/web-v2`, née à zéro erreur). Le récit ci-dessous date du cycle 105 bis ; il ne se réécrit pas.

> **Mis à jour le 2026-12-26 (#26462).** `adapters/node-signal-stores.ts` a quitté le dépôt : rien ne l'importait, et le plan E2EE du 2026-08-13 (étape « Nettoyage ») prévoit son retrait. L'alternative rejetée ci-dessous, « le faire compiler, pas le supprimer », ne vaut donc plus.

**Contexte**: `.github/workflows/ci.yml` portait UNE étape `Type-check` sur tout le monorepo, avec `continue-on-error: true`. Ce drapeau n'était pas un avis sur le typage : c'était la seule façon pour l'étape d'être verte, `apps/web` portant 1241 erreurs de types quand `@meeshy/shared`, `@meeshy/gateway` et `@meeshy/agent` sont à ZÉRO. Une amnistie, quatre packages — les 1241 du quatrième achetaient le silence sur le zéro des trois premiers.

Le prix n'était pas théorique. Les cycles 99–104 ont bâti pour la passerelle un contrat d'émission Socket.IO (une charge par événement, la porte `socketio/serverEmit.ts`, un cliquet sur la forme de la porte). Une violation de ce contrat produit `TS2345` ou `TS2322` — **les deux codes que le `ts-jest` de la passerelle a dans son `diagnostics.ignoreCodes`**. Ni le job de test ni le job qualité ne pouvaient donc rougir sur une charge fausse. Mesuré et non supposé : retirer un champ requis d'une émission de `preferences-broadcast.ts` rend `error TS2345: Argument of type '{ userId: string; }' is not assignable to parameter of type 'UserPreferencesUpdatedEventData'` — que `ts-jest` avale et que `continue-on-error` pardonne. C'est la forme exacte du défaut du cycle 101 (`message:edited` servi sans `senderId`/`messageType`/`createdAt`, rejeté en silence par tout décodeur iOS pendant des mois).

Second trou, corollaire que le cycle 104 avait laissé écrit : l'`include` de `tsconfig.json` de la passerelle était une ÉNUMÉRATION de dix-huit répertoires tenue à la main, donc en retard. Six fichiers de production n'étaient lus par AUCUN compilateur — ni `tsc` (hors `include`), ni `ts-jest` (qui ne compile que ce qu'une suite importe, et sous cinq codes ignorés).

**Décision**:
1. L'étape unique devient DEUX étapes, aucune en `continue-on-error` : `Type-check (contract packages — blocking)` sur les trois packages à zéro (`turbo --filter`), et `Type-check (apps/web — debt ratchet)` sur `scripts/check-type-debt.sh`.
2. `apps/web` garde une dette, mais un cliquet : le script échoue si le compte MONTE, et échoue aussi s'il DESCEND sans que la baseline soit réécrite. Il porte un `--self-test`, comme les deux gardes voisines de `ci.yml`.
3. L'`include` de la passerelle devient `src/**/*` — les tests restent hors champ par `exclude`. Zéro fichier de production échappe désormais au compilateur (475 comptés, 0 manquant).
4. Les DEUX fichiers cassés que (3) révèle sont corrigés dans le même lot : `adapters/node-signal-stores.ts` (deux imports fantômes vers des types que `@meeshy/shared` n'exporte plus, et `saveIdentity` rendant `boolean` là où `IdentityKeyStore` déclare `IdentityChange`) et `migrations/migrate-from-legacy.ts` (deux modèles Prisma inexistants).

**Alternatives rejetées**:
- *Lever l'amnistie tout court* : demande de corriger 1241 erreurs, dont 863 hors `__tests__`, avant qu'une seule ligne du contrat d'émission soit gardée. La dette de web ne doit pas être le prix d'entrée du gardiennage de la passerelle.
- *Retirer 2322/2345 de `ignoreCodes` de `ts-jest`* : ces codes sont amnistiés pour les fichiers de TEST, dont les doubles sont légitimement partiels. Depuis que `tsc` bloque sur la production, la garantie est posée là où elle a du sens, et l'amnistie reste où elle en a.
- *Supprimer `node-signal-stores.ts`* : zéro consommateur, mais une décision de cycle antérieure (leçon 234) a tranché qu'il appartient à un chantier ÉTAGÉ et non à de l'oubli. Le faire compiler, pas le supprimer.
- *Réécrire les deux étapes de migration cassées* : `ConversationMember` → `Participant` exige `type`, `displayName`, `permissions` ; `MessageTranslation` est EMBARQUÉ dans `Message.translations`. Deux transforms à part entière, sur un script de données non rejouable ici. Ils sont déclarés non migrables et COMPTÉS en erreurs, identiquement en `--dry-run` et en course réelle — ce qui corrige le vrai défaut : `migrateCollection` n'écrit que sous `if (!DRY_RUN)`, si bien que le galop d'essai que `migrate-to-staging.sh` lance en premier annonçait ces deux collections intégralement migrées.

**Conséquences**: une charge fausse sous un nom d'événement du contrat fait désormais échouer la CI, sur le job qualité. Le `dist/` de la passerelle porte quatre fichiers de plus (adapters, migrations, validation) — inertes. Suivi laissé ouvert : `tsconfig.json` de la passerelle est `strict: false` avec **tous** les drapeaux stricts éteints ; le contrat d'émission est gardé, mais sous un compilateur qui ne vérifie ni `null` ni les paramètres implicites. C'est la prochaine marche, et elle se monte package par package, pas d'un coup.

---
