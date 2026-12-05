# Cycle 236 — Le rouge de `dev` était reproductible ; c'est la garde qui ne démarrait pas (#21936)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-iaxunz` · **PR** : #21941

## Comment ce cycle a choisi son lot

`scripts/ci/dev-verte.mjs`, l'outil du cycle 232, a ouvert le cycle comme il
doit :

```
dev : ROUGE — verdict failure du 2026-12-05T13:35:16Z (il y a 72 min), sha 6ddaf634.
la branche a avancé de 72 commits depuis ce verdict — il ne dit rien d'eux.
jobs rouges : Qualité TS (bun), Tests · voie de parité, Verdict CI,
              Web · gardes navigateur · tranches 2 et 4.
```

« 72 commits depuis ce verdict » est la phrase utile : un rouge se confronte à
l'arbre VIVANT, pas à son sha. Les cinq jobs, rejoués localement :

| job rouge en CI | sur la tête de `dev` |
|---|---|
| `glory-frames:check-versions` (cliquet muet sous mutation) | **vert** — `plain=0`, `mutated=1` |
| `journal-one-file-per-entry-guard` (une leçon sans titre `## `) | **vert** — 18 témoins |
| `check-discover.mjs` (tranche 4, vue Amis) | **vert** — 254 témoins |
| `check-settings.mjs` (tranche 2) | **ROUGE** — 8 invariants, reproduit |
| `check-profile.mjs` (tranche 2) | **ROUGE** — 14 invariants, reproduit |

Trois des cinq étaient déjà soldés par les 72 commits. **Un verdict porte sur un
sha, pas sur une branche** (#21661) : s'y fier aurait fait rouvrir trois lots
clos.

## Le lot que ce cycle N'A PAS pris, et la règle qui l'a tranché

Les deux rouges vivants sont de vrais défauts d'accessibilité, et je les avais
en main :

- **Réglages** — la rangée de thème, passée au segmenté du kit ce matin même
  (`661c128ab`, 11:47), rend ses trois segments à **36 px** là où la loi du
  dépôt en demande 44 (`.kit-seg` porte bien `min-block-size: 44px`, mais c'est
  `.kit-seg__face` que la garde mesure, à 36) ; et son libellé tombe à
  **~1,05:1** de contraste en clair, **~1,11:1** en sombre — du texte
  invisible, pas du texte peu lisible.
- **Profil** — « Modifier » non désactivé hors ligne, le glyphe de « Parler »
  sous 3:1 sur son verre, deux contrôles volés à leur centre.

**Les deux terrains sont déjà écrits par des branches vivantes** : #21902
(`claude/web-ux-reglages`) touche `check-settings.mjs` ET `lib/contrast.mjs` ;
#21911 (`claude/web-ux-profil`) touche `check-profile.mjs` et `profile-faces.tsx`.
Le corollaire d'asymétrie du `CLAUDE.md` ne laisse pas le choix : *celui qui n'a
rien écrit cède*. Je n'avais rien écrit. **Les deux lots sont cédés, sans
négociation**, et consignés dans la PR pour que leurs porteurs les voient.

La règle a payé : elle a évité de dédoubler deux lots en cours sur les deux
fichiers les plus disputés de la journée.

## Ce que chercher un troisième lot a révélé

Vouloir rejouer `check-settings.mjs` localement ne marchait pas — et pas pour la
raison attendue :

```
browserType.launch: Executable doesn't exist at
  /opt/pw-browsers/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell
```

`apps/web/scripts/lib/browser.mjs`, partagé par **81 scripts de garde**,
épinglait le binaire à `/opt/pw-browsers/chromium-1194/…`. Le conteneur porte
`chromium-1243` ; Playwright attend `chromium-1255`. **Les deux candidats
absents, aucune garde de navigateur ne se joue** sans deviner `CHROMIUM=…`
qu'aucun message ne nomme.

C'est donc l'outil de la mesure, et non le dépôt, qui rendait trois des cinq
rouges illisibles de l'intérieur du conteneur. **Une cinquième espèce de faux
rouge local** à ranger près des quatre du `CLAUDE.md` racine : non pas un
artefact périmé, non pas un binaire média absent, non pas le runner — mais
**l'outillage de garde qui ne démarre pas**, et qui le dit avec les mots de
Playwright.

## Le défaut, et pourquoi il était structurellement invisible

La **leçon 551** avait déjà traité ce fichier. Elle a eu raison sur le LIEU — le
réglage appartient au module partagé, et la centralisation a tenu (six appelants
devenus 81). Elle a conclu sur la FORME ainsi :

> « une seule ligne à corriger le jour où le conteneur change de version »

**Cette phrase était le défaut suivant.** Elle décrit une dette d'entretien
comme une solution : elle suppose que quelqu'un, le jour du changement, saura
qu'il doit corriger cette ligne. Personne ne peut le savoir — le défaut est
invisible chez qui l'écrit (son chemin est juste sur sa machine) et muet chez
qui le subit (le message parle d'un chemin de Playwright, pas du chemin
épinglé). **Centraliser une mauvaise forme n'en fait pas une bonne : cela en
fait un point de défaillance unique, mieux rangé.**

Et la bonne forme était dans le dépôt :
`docs/product/cadres-de-gloire/generateur/lib/launch.mjs` porte l'énumération,
sous un en-tête qui se dit « aligné sur `apps/web/scripts/lib/browser.mjs` » —
un alignement qui n'existait pas. *Elle est elle-même incomplète : elle ne
cherche que `chrome-linux/chrome`, là où les révisions récentes rangent leur
binaire sous `chrome-linux64/chrome` — elle échouerait donc ici aussi.*

## Le lot

`chromiumCandidates()` énumère ce qui EST là : `$CHROMIUM` / `$PW_CHROMIUM`
tranche seul ; sinon `null` (la résolution de Playwright) ; sinon les binaires
présents dans le cache de Playwright puis sous `/opt/pw-browsers`, révision la
plus récente d'abord, **les deux dispositions couvertes**. Aucun numéro de
révision ne subsiste dans un littéral de `apps/web/scripts/`.

## L'identité CI, mesurée au lieu d'être invoquée

C'est le seul risque du lot : si les candidats de conteneur passaient avant
`null`, la CI changerait de binaire sans le dire. L'ordre l'écarte — sur un
runner, `playwright install` a tourné, donc `null` réussit du premier coup, et
c'est **déjà** le chemin de la CI aujourd'hui (le chemin épinglé y est absent).

La 551 disait de sa propre preuve :

> « n'est pas une exécution mais une IDENTITÉ […] Le dire est plus honnête que
> de prétendre l'avoir mesuré. »

Honnête, et dépassable. **La condition de la CI se fabrique** : un
`PLAYWRIGHT_BROWSERS_PATH` de bac à sable où `chromium-1255` et
`chromium_headless_shell-1255` sont des liens vers les binaires réels. Sous
elle, mesuré :

```
candidats : 5 | premier : null
candidat null (résolution Playwright, condition CI) : LANCE
launchChromium : LANCE
```

**Quand une identité se laisse fabriquer, la fabriquer vaut mieux que
l'invoquer** : l'argument ne distingue pas un ordre juste d'un ordre qu'on
croit juste.

## Preuve

| porte | avant | après |
|---|---|---|
| `browser.test.ts` | **rouge** (`export 'chromiumCandidates' not found`) | **12 verts** |
| `bun test scripts/` (56 fichiers) | — | **800 verts** |
| `tsc --noEmit` (apps/web) | — | **0** |
| `check-discover.mjs` **sans variable** | `Executable doesn't exist`, exit 1, **0 témoin** | **254 verts, exit 0** |
| idem, sur l'arbre **fusionné** avec `dev` (`6bedadfca`) | — | **254 verts, exit 0** |

## Suivis ouverts

- **#21902 et #21911 portent les deux rouges vivants de `dev`** (réglages,
  profil). Cédés par asymétrie ; la PR #21941 les nomme pour leurs porteurs.
- **`launch.mjs` du générateur de cadres** : même énumération, incomplète
  (`chrome-linux` seul) et se disant alignée sur un fichier qui ne l'était pas.
  Hors périmètre (autre contexte de `node_modules`) — à solder par son issue.
- **#21661** (verdict planifié), **#21721**, **#21625 point 2**, **#21683** et
  les 79 fichiers au pas-de-deux manuel : hérités des cycles 232-235, intacts.
