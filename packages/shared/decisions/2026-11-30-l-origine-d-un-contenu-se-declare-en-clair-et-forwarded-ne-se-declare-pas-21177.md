## 2026-11-30 : L'origine d'un contenu se déclare EN CLAIR, et `forwarded` ne se déclare pas (#21177, #21184)

**Statut** : Accepté (cadrage du chantier origine et audios, planche `docs/product/planche-origine-et-audios.html`). Le clair en conversation E2EE (puce « EN CLAIR » ci-dessous) a été tranché au cadrage, pas par le porteur : il reste en place comme DÉFAUT TRACÉ jusqu'à ce que le porteur le confirme ou le fasse passer dans l'enveloppe chiffrée (#21240, audit adversarial du 2026-12-01).

**Contexte** : la planche montre un marqueur « ⇲ » sur le contenu externe (collé, importé, transféré) et rien sur le direct (capturé, tapé). Rien dans un fichier ni dans un texte ne dit comment il est né : seul le client le sait, au moment où il le produit. `MessageAttachment.capturedInApp` en portait déjà une moitié, sous forme de booléen.

**Décisions** :
- **Cinq origines** (`packages/shared/types/content-origin.ts`) : `captured`, `typed`, `pasted`, `imported`, `forwarded`. `null` = inconnu (historique, ancien client) ⇒ aucun marqueur. Colonnes `Message.origin`, `MessageAttachment.origin` et `MessageAttachment.audioKind`, en `String?` et non en enum Prisma, comme `messageSource` : une valeur future ne casse pas la lecture. Aucun backfill.
- **`forwarded` n'est jamais déclarable.** La passerelle l'écrit elle-même quand `admitMessageForward` admet un transfert, quelle que soit la déclaration, et sur chaque pièce copiée par le transfert. Une diffusion (`copyAttachments`) recopie l'origine de la source : c'est le contenu de l'auteur, et `forwarded` serait une marque de provenance que la diffusion s'interdit.
- **Une déclaration invalide est ignorée, jamais refusée** : `z.unknown()` aux trois portes d'envoi, lecture stricte (`parseDeclaredOrigin`) à l'écriture. Un client futur ne tombe jamais en 400.
- **`capturedInApp` est gardé et servi** (anciens clients) : il vaut vrai exactement quand l'origine est `captured` (`capturedInAppOf`), l'ancien booléen seul valant `captured`.
- **EN CLAIR, conversations E2EE comprises**, comme `lensSlug` (#11251) : distinguer `typed` de `pasted` est une métadonnée nouvelle visible du serveur, assumée parce qu'elle ne restitue rien du contenu. Le lot passe par l'auditeur adversarial avant promotion.
- **`audioKind`** (`voice | file | talkie | voicemail`) est déclaré par le client sur un audio seulement, jamais déduit du nom de fichier par la passerelle ; `null` laisse le client à sa devinette d'aujourd'hui.
- **Plafonds de capture** (`capture-limits.ts`) : 75 s pour la voix (vocal, talkie, messagerie), 5 min pour la vidéo capturée, rien pour un fichier. La passerelle ne refuse jamais un dépassement : elle le trace.
