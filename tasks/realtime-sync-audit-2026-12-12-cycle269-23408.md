# Cycle 269 — le verdict d'un avis de capture dit LAQUELLE de ses cinq situations il décrit (#23408)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `8d9aba1d4` (le cycle 268, fusionné) · **Issue** : #23408 ·
**Milestone** : « Un refus d'envoi dit « attends », et le plafond qu'il annonce
est celui de la grappe » · **Instruit par** : l'audit adversarial de #23402, et
le cycle 268 qui vient de travailler ce module

## Comment ce cycle a choisi son lot

Suivi nommé par le cycle 268 dans son commentaire de clôture, LIBRE par issue
(`lot-libre.mjs`), et déjà instruit : l'issue dit la forme du remède et ce qu'il
faut trancher avant d'écrire.

## Ce qui était faux, et pourquoi ce n'était pas théorique

`tallyOnExistingNotice` rendait `'already-noticed'` dans **cinq** situations.
« Ce site rend `already-noticed` » est vérifiable ; « `already-noticed` signifie
rejeu » est faux — et c'est sur cette seconde phrase que #23402 appuyait son
rendu de déclaration. **Quatre des cinq n'étaient pas des rejeux et étaient
pourtant remboursées**, dont deux atteignables sans aucun montage :

| cas | mesuré |
|---|---|
| `notice-gone` | l'`onceKey` vit ~48 h, l'avis 24 h : il existe pour chaque message une fenêtre de 24 h où toute déclaration le nommant était remboursable. **État normal du produit.** |
| `count-capped` | à `count` = 99, `isNewCapture` est faux par court-circuit : une capture **genuinement neuve** était gratuite, avec un `captureId` neuf à chaque fois |
| `write-failed` | la réécriture a levé — rendre la déclaration mêle deux doctrines qui s'arbitrent à l'opposé |
| `unidentified` | sans `captureId`, rien ne prouve un rejeu |

> C'est la leçon 261 — une énumération porte deux affirmations — posée non sur
> une liste de SITES mais sur **la valeur d'un type somme**. Et le remède n'est
> pas de resserrer le discriminant à l'aveugle : c'est de rendre le type
> honnête, pour que l'appelant choisisse PAR CAS et non par nom.

## Ce que le lot fait

- `NoticeAttempt` devient un somme à **deux niveaux**, parce qu'il répond à deux
  questions : le `kind` dit ce que la déclaration a fait de ce message (ce que
  `noticedMessageIds` rapporte), la `reason` dit ce que le seau en doit.
- **Seul `replayed` ouvre le rendu** (`isPureReplay`). Les quatre autres paient,
  exactement comme avant #23402 — **dégradation monotone**.
- **`write-failed` garde son rendu HORAIRE** (`givenBackOnFailure`, #20795,
  #23406) et perd celui de la déclaration : le second est borné par une
  allocation de REJEU, et un échec de base n'est pas un rejeu. Les deux sorts
  sont désormais écrits côte à côte — les confondre est exactement ce que
  l'issue reproche au nom unique.
- Le **court-circuit du plafond est gardé tel quel** (au plafond, la clé du
  compte n'est pas consommée) ; c'est le plafond qui se NOMME, au lieu de se
  perdre dans le `false` qu'il partageait avec « cette capture est déjà
  comptée ».
- Le type et sa doctrine vivent dans `services/messaging/noticeAttempt.ts` — un
  type, une responsabilité, et `contentCaptureNotices.ts` reste sous les 1 000
  lignes (919).

## Preuve

| gate | résultat |
|---|---|
| `contentCaptureNoticesBudget.test.ts` | **40 pass** (5 témoins neufs) ; **RED d'abord : 4 rouges**, un par situation non-rejeu |
| les 51 suites `services/messaging` | **727 verts**, 1 sauté |
| suites qui nomment la capture | voir le commit |
| gardes transverses de premier niveau | voir le commit |
| `tsc --noEmit` | vert |
| budgets | `contentCaptureNotices.ts` 911 → **919** ; suite de témoins 685 → 770 |

### Les deux mutations, chacune prouvée ROUGE

| mutation | ce qui tombe |
|---|---|
| `isPureReplay` rendu à `kind === 'already-noticed'` | **4 témoins** |
| le plafond ne se distingue plus du rejeu | **1 témoin** |

## Ce que les témoins mesurent

Le **SEAU**, jamais le verdict : un type honnête dont personne ne lit le cas ne
corrige rien. C'est la question du cycle 122 — *qui AFFICHE ce que ce résolveur
élit ?* — portée à un type de verdict.
