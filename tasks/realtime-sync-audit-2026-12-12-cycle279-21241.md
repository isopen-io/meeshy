# Cycle 279 — une messagerie n'est jamais lisible avant d'avoir été jugée (#21241)

## Le défaut

`handleAttachments` liait d'abord les pièces (`associateAttachmentsToMessage`),
puis jugeait les messageries (`settleVoicemailAttachments`). Entre les deux
écritures, une pièce déclarée `voicemail` était déjà liée avec la nature et
l'appel **DEMANDÉS par l'expéditeur** : une lecture REST tombée dans cette
fenêtre servait `audioKind: 'voicemail'` et un `voicemailCallId` qu'il avait
choisi — un identifiant qui NOMME un appel — et aucun événement ne corrigeait
ensuite le cache du client.

Sévérité : fenêtre de l'ordre de la milliseconde, et le destinataire n'a reçu ni
`message:new` ni push. **Piège armé, pas panne mesurée.**

## La forme retenue — lier au DÉFAUT SÛR, puis PROMOUVOIR

C'est la troisième forme, instruite dans l'issue AVANT la première ligne (deux
commentaires du 2026-12-12), et elle n'exige ni champ nouveau ni écriture
pré-liaison hors borne :

1. **avant la liaison** — lire les candidates par `attachmentIds` sous
   `{ audioKind: 'voicemail', ...unsetOrNull('messageId') }`, dans l'ordre du
   composeur, puis les écrire au défaut sûr (`voice`, `voicemailCallId: null`) ;
2. **lier** — inchangé ;
3. **juger**, puis **PROMOUVOIR** la seule admise, scopée par `messageId`.

Pendant la fenêtre, une lecture voit `voice` **parce que c'est l'état écrit**,
pas parce qu'un champ serait caché.

### Ce qui rend l'écriture pré-liaison SÛRE

Deux faits, tous deux relevés avant d'écrire :

- `...unsetOrNull('messageId')` est la clause que la LIAISON applique elle-même
  (`AttachmentService.associateAttachmentsToMessage`) : l'écriture ne peut
  atteindre qu'une pièce non encore liée ;
- l'appartenance des `attachmentIds` à l'expéditeur est **déjà validée en
  amont, sur les DEUX transports** (`attachmentSendAdmission`, #6870), avant
  même que le message existe.

C'est ce second fait qui retire le piège que je prêtais d'abord à la forme (a).

## Ce que la sémantique d'échec devient, et c'est mieux

| échec | avant | après |
|---|---|---|
| la liaison échoue | message jeté, l'appel a pu être réservé | **rien n'est réservé** — le jugement est en aval |
| le jugement lève | rétrograde toutes les messageries du message, et ce repli pouvait échouer à son tour | **no-op** : rien n'a été promu |
| la promotion échoue | — | la pièce reste `voice`, l'appel reste réservé à CE message ; un rejeu du même `messageId` repasse par `replayed` et promeut |

La réservation conditionnelle (`CallSession.voicemailMessageId`) **ne bouge
pas** : « deux envois concurrents ne gagnent pas tous deux » et le rejeu
idempotent sont conservés tels quels. C'est le principal mérite de cette forme
sur les deux autres.

## La structure fait plus que le témoin

`candidates` est **REQUIS** dans `VoicemailSettlementInput`. Un appelant qui
oublie la neutralisation ne peut passer qu'une liste vide — donc aucune
messagerie n'est admise. **La feature se perd BRUYAMMENT au lieu de rouvrir la
fenêtre en silence.**

Et la neutralisation **ne lève jamais** : en échec, elle rend quand même les
candidates, donc on retombe exactement sur le comportement d'avant ce lot,
fenêtre comprise. Rendre `[]` serait PIRE — un accroc transformerait une
messagerie légitime en vocal ordinaire.

## Ce que les témoins ont coûté, comme annoncé

Les assertions de VERDICT n'ont pas bougé (`admittedCallId`, `demoted`) : la
forme rend les mêmes ensembles. Les six assertions sur
`messageAttachment.updateMany` ont changé de SENS — plus aucune rétrogradation,
une promotion sur le chemin admis — et deux témoins de panne décrivaient des
situations qui n'existent plus (« rétrograde quand la liaison échoue », « la
rétrogradation de repli échoue aussi »). Chacun porte, sur place, le récit de ce
qu'il attestait.

## Le périmètre, et ce qu'il a trouvé

Relevé par le CONTENU des suites, pas par leur nom (leçon
`tasks/lessons/2026-12-12-le-perimetre-d-un-lot-de-comportement-se-releve-par-le-contenu-des-suites.md`) :
`grep -rl "…|voicemail|audioKind|associateAttachmentsToMessage" src --include=*.test.ts`
⇒ **134 suites, 3 003 témoins.**

Il a trouvé TROIS suites cassées par le cycle **278** (#23587), déjà fusionné :

| suite | ce qu'elle attestait |
|---|---|
| `MessageProcessor.test.ts` | littéralement le laundering : `extractMentionsWithParticipants(contenu, [])` quand la lecture tombe |
| `bannedButActiveMemberIsNoAudience.test.ts` | double PARTIEL — ses lignes de participant n'ont pas de `user` |
| `unit/services/MessagingService.test.ts` | la liste exacte des écritures de liaison (ce lot-ci y ajoute la neutralisation) |

Les trois sont réparées dans ce lot, et c'est dit dans la PR : **`dev` les
portait rouges**, et aucune autre session ne pouvait distinguer sa propre
régression de la mienne tant qu'elles y étaient.

## Gates

- `npx tsc --noEmit` : 0.
- 134 suites du périmètre relevé par contenu : 3 003 verts.
- Le jeu nommé cliquets / balayages / gardes : voir le commentaire de clôture.
- Témoins rouges d'abord : les 5 de `voicemailNeutralBeforeLink-21241`, et le
  témoin de processeur dont l'écriture attendue a changé de place.
