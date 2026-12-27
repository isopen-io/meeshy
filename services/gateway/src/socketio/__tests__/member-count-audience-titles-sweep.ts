import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

/**
 * Le balayage des appelants du fanout d'effectif (#23832).
 *
 * ## La propriété gardée
 *
 * `emitConversationMemberCountEvent` décide PAR DESTINATAIRE : au-dessus de
 * `MEMBER_COUNT_DISPLAY_CAP`, il sert l'effectif ENTIER à qui
 * `canViewExactMemberCount` autorise, et le plafond aux autres. Il lit ce
 * verdict sur DEUX colonnes de la ligne qu'on lui remet — `role` (le rang dans
 * la conversation) et `user.role` (le rôle plateforme) — et
 * `MemberCountAudienceTarget` les déclare **optionnelles**.
 *
 * Un `select` qui les oublie ne produit donc ni erreur de compilation, ni
 * exception, ni journal : il fait retomber TOUTE l'audience du côté plafonné.
 * Mesuré sur `guest-sessions.ts` — « 199+ » servi à l'admin d'un groupe de 243
 * à qui les quatre lectures REST servent 243.
 *
 * ## Pourquoi un balayage, et pas un témoin de plus
 *
 * Le dépôt a payé cette porte-ci DEUX FOIS (#16948 pour l'annonce elle-même,
 * #20051 pour sa borne) et son `select` est passé entre les deux. Neuf
 * appelants sur dix portaient les deux titres, avec le même commentaire mot
 * pour mot : la règle était donc parfaitement connue, et récitée — et c'est
 * précisément la forme qu'un dixième site ne reçoit pas. Ce qui manquait n'est
 * pas une règle, c'est un endroit où un ONZIÈME appelant rencontre la question.
 *
 * ## Sa LIMITE, écrite
 *
 * Il juge le FICHIER, pas le site d'appel : il exige qu'une projection du
 * fichier nomme les deux titres. Les arguments `participants:` observés
 * prennent cinq formes (identifiant local, littéral avec spread, accès de
 * propriété, constante partagée, appel de fonction) et les apparier au `select`
 * qui les a produits demanderait une résolution que deux de ces formes ne
 * permettent pas ; deviner y fabriquerait des verdicts.
 *
 * Conséquence assumée : un fichier qui nommerait les deux titres dans une
 * projection SANS RAPPORT passerait. Le balayage ne prouve donc pas la
 * justesse d'un site — il interdit l'IGNORANCE de la règle dans un fichier qui
 * appelle le fanout, et c'est ce qui aurait attrapé le défaut mesuré.
 */

const FANOUT_CALL = 'emitConversationMemberCountEvent(';

/** Le titre de CONVERSATION, demandé dans une projection. */
const CONVERSATION_TITLE = /\brole:\s*true/;
/** Le titre PLATEFORME demandé par la RELATION, compte par compte. */
const PER_MEMBER_PLATFORM_TITLE = /\buser:\s*\{\s*select:\s*\{\s*role:\s*true/;
/** Le même titre lu dans la liste de l'équipe (`socketio/withPlatformTitles.ts`, #26473). */
const TEAM_PLATFORM_TITLE = /\b(?:withPlatformTitles|withTitlesOf)\(/;

const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__', 'coverage']);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(entry)) walk(full, out);
      continue;
    }
    if (entry.endsWith('.ts') && !entry.endsWith('.test.ts') && !entry.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

export type FanoutCaller = {
  readonly file: string;
  readonly namesConversationTitle: boolean;
  readonly namesPlatformTitle: boolean;
  /** Charge le compte de CHAQUE membre pour un rôle que la liste de l'équipe donne : un coût en carré de l'effectif. */
  readonly readsEveryAccount: boolean;
};

const SRC_ROOT = join(__dirname, '..', '..');

/**
 * Les fichiers de PRODUCTION qui appellent le fanout — l'unité qui le DÉFINIT
 * exclue, puisqu'elle est le lecteur et non un appelant.
 */
export function sweepFanoutCallers(): readonly FanoutCaller[] {
  return walk(SRC_ROOT)
    .map((file) => ({ file, body: readFileSync(file, 'utf8') }))
    .filter(({ file, body }) =>
      body.includes(FANOUT_CALL) && !file.endsWith(join('socketio', 'emitConversationMemberCount.ts')))
    .map(({ file, body }) => ({
      file: relative(SRC_ROOT, file).split(/[\\/]/).join('/'),
      namesConversationTitle: CONVERSATION_TITLE.test(body),
      namesPlatformTitle: PER_MEMBER_PLATFORM_TITLE.test(body) || TEAM_PLATFORM_TITLE.test(body),
      readsEveryAccount: PER_MEMBER_PLATFORM_TITLE.test(body),
    }))
    .sort((a, b) => a.file.localeCompare(b.file));
}

/** Un appelant dont le fichier ne nomme pas les DEUX titres. */
export function callersMissingTitles(): readonly FanoutCaller[] {
  return sweepFanoutCallers().filter((c) => !c.namesConversationTitle || !c.namesPlatformTitle);
}

/**
 * L'inventaire des dettes GELÉES. **VIDE, et c'est un état à défendre.**
 *
 * Il n'existe pas d'appelant légitimement aveugle aux deux titres : les
 * remettre coûte deux colonnes d'une ligne déjà lue. Quand ce balayage tombe,
 * la réparation est le `select`, jamais une ligne ici.
 */
export const FROZEN_CALLERS_MISSING_TITLES: readonly string[] = [];

/** Les appelants qui chargent encore chaque compte (#26473). Cette liste ne peut que RÉTRÉCIR. */
export const FROZEN_CALLERS_READING_EVERY_ACCOUNT: readonly string[] = [
  'routes/admin/conversation-settings-sovereign.ts',
];
