/**
 * L'ORDRE UNIQUE des causes de fin d'accès d'un invité de lien (#10457).
 *
 * Quatre portes jugent le même invité : la connexion socket
 * (`AuthHandler._authenticateAnonymousUser`), le REST (`middleware/auth.ts`),
 * la relecture du minuteur (`socketio/handlers/guestLinkWatch.ts`) et le
 * rafraîchissement de session (`routes/conversations/guest-sessions.ts`).
 * Elles disaient la même chose dans un ordre différent : la connexion et le
 * REST jugeaient la participation d'abord, la relecture le lien d'abord, et le
 * même invité lisait « accès retiré » ou « lien expiré » selon le chemin.
 *
 * Le lien expiré passe d'abord : c'est la cause première quand le balayage
 * désactive les invités d'un lien échu. Puis la participation morte —
 * désactivée, bannie, ou introuvable à la relecture —, par la règle de
 * `PARTICIPATION_VIVANTE`.
 *
 * Pure : chaque porte lit d'abord TOUT ce qu'il faut, puis décide. Une lecture
 * qui échoue n'arrive jamais ici — elle lève chez la porte, qui coupe SANS
 * code de fin d'accès (un accroc de la base ne coûte pas sa session à
 * l'invité).
 */
import { participationEstVivante } from '../routes/conversations/utils/access-control';
import { MISSING_SHARE_LINK, shareLinkHasExpired, shareLinkStillAdmits } from './shareLinkReadGate';

export type GuestAccessEnd = 'link-expired' | 'revoked' | null;


export type GuestAccessState = {
  /** L'échéance du lien de l'invité — `null` sans lien, sans échéance, ou lien introuvable. */
  readonly linkExpiresAt: Date | null;
  /**
   * #10470 — la révocation DIFFÉRÉE d'un gros lien fermé : en attente depuis
   * cet instant. Tout invité entré avant (ou à) cet instant n'a plus accès,
   * même tant que sa ligne n'est pas encore écrite inactive.
   */
  readonly linkRevocationPendingAt?: Date | null;
  /**
   * #10470 — un lien FERMÉ (`false`) ne donne plus accès à aucun invité :
   * toute fermeture révoque ses invités, et une réouverture ne ranime jamais
   * une ligne. Lu ici, il ferme la course d'une admission réservée avant la
   * fermeture et créée après la marque. `null`/absent : lien introuvable ou
   * non lu, rien n'est décidé.
   */
  readonly linkIsActive?: boolean | null;
  /**
   * #10492 (R5) — l'invité porte un lien dont la LIGNE n'existe plus. Toute
   * suppression de lien révoque ses invités ; celui qui lui survit (purge
   * interrompue, admission en vol) n'a plus de lien qui l'autorise. Absent ou
   * `false` : invité sans lien, ou lien trouvé.
   */
  readonly linkMissing?: boolean;
  /** La ligne de l'invité — `null` quand elle n'existe plus. */
  readonly participation: {
    readonly isActive?: boolean | null;
    readonly bannedAt?: Date | null;
    readonly joinedAt?: Date | null;
  } | null;
  readonly now: Date;
};

export function guestAccessEnd(state: GuestAccessState): GuestAccessEnd {
  // L'ÉCHÉANCE d'abord, et séparément : c'est le seul des quatre refus qui a
  // son propre code machine (`SHARE_LINK_EXPIRED`), que les clients branchent.
  if (shareLinkHasExpired({ expiresAt: state.linkExpiresAt }, state.now)) return 'link-expired';
  // La PARTICIPATION — la question de `PARTICIPATION_VIVANTE`, qui n'appartient
  // pas au lien. Les porteurs d'audience la posent dans leur `where` ; ici elle
  // se juge sur la ligne lue.
  if (!state.participation || !participationEstVivante(state.participation)) return 'revoked';
  // Les TROIS autres morts du lien, par la loi partagée (#20906) : fermeture,
  // suppression, révocation différée. Elle vit dans `shareLinkReadGate` parce
  // que la porte des FICHIERS et les audiences la lisent aussi — et qu'elles ne
  // la lisaient PAS, ce qui laissait un lien fermé par un admin servir ses
  // octets.
  //
  // `kind: 'anonymous'` n'est pas une valeur par défaut : cette garde est celle
  // d'une SESSION d'invité, qui n'existe que pour un participant anonyme
  // (`middleware/auth.ts` la résout depuis `X-Session-Token`). Les quatre morts
  // s'appliquent donc toutes ici, exactement comme avant ce lot — c'est la
  // porte des FICHIERS qui, elle, voit les deux populations.
  if (
    !shareLinkStillAdmits(
      state.linkMissing
        ? MISSING_SHARE_LINK
        : {
            expiresAt: state.linkExpiresAt ?? null,
            guestRevocationPendingAt: state.linkRevocationPendingAt ?? null,
            isActive: state.linkIsActive ?? null,
          },
      { joinedAt: state.participation.joinedAt, kind: 'anonymous' },
      state.now,
    )
  ) {
    return 'revoked';
  }
  return null;
}


/**
 * La marge d'horloge et son cutoff vivent avec la LOI DU LIEN depuis #20906
 * (`shareLinkReadGate`), parce que la porte des fichiers en dépend autant que
 * les sessions. Ré-exportés ici pour les deux appelants qui les nomment déjà —
 * un renommage de chemin n'est pas une correction.
 */
export { GUEST_ADMISSION_CLOCK_MARGIN_MS, pendingRevocationAdmissionCutoff } from './shareLinkReadGate';
