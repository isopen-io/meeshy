import * as reportsEndpoints from '@meeshy/shared/api/endpoints/reports';

import type { ApiResult, HttpTransport } from './http';
import type { DataSource } from './config';
import { outcomeOf } from './outcome';

/**
 * **SIGNALER — LE PORT QUI EXISTAIT SANS APPELANT** (#7187).
 *
 * `POST reports.root` vit côté passerelle depuis longtemps
 * (`services/gateway/src/routes/reports/index.ts:223`), avec ses huit motifs et
 * ses trois limiteurs de débit. Mesuré avant ce lot : pas une occurrence de
 * `v1/reports`, `reportedEntityId` ni `reportType` dans `apps/web/src`.
 *
 * C'est la forme d'absence la plus trompeuse du dépôt : **un port sans appelant
 * ressemble à une feature livrée dans tous les relevés qui comptent les
 * endpoints**. Rien ne manquait au serveur ; personne n'appelait.
 *
 * ## LES HUIT MOTIFS SONT CEUX DU SERVEUR, REPRIS — JAMAIS RÉINVENTÉS
 *
 * `creerSchema.reportType` (`routes/reports/index.ts:48-57`) en est la source.
 * Une neuvième valeur inventée ici serait refusée en 400, et une valeur
 * MANQUANTE retirerait silencieusement un motif que la modération attend.
 */
export const REPORT_REASONS = [
  'spam',
  'inappropriate',
  'harassment',
  'violence',
  'hate_speech',
  'fake_profile',
  'impersonation',
  'other',
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * L'issue d'un signalement, dans le vocabulaire des gestes de la fiche.
 *
 * `throttled` a sa propre valeur, distincte de `failed` : la passerelle pose
 * TROIS limiteurs sur cette route, et un signalement refusé pour cause de débit
 * n'est pas un échec — c'est un « pas maintenant ». Les confondre dirait à
 * quelqu'un qui vient de signaler un harcèlement que son geste a échoué, alors
 * qu'il a seulement été trop rapide.
 */
export type ReportOutcome = 'done' | 'throttled' | 'offline' | 'failed';

export type ReportDeps = {
  readonly source: DataSource;
  /** Seule la requête sert : le fil injecte son transport de témoin sans fabriquer un `HttpTransport` entier. */
  readonly transport: Pick<HttpTransport, 'request'>;
};

/**
 * Signale un UTILISATEUR. Le motif est OBLIGATOIRE côté client alors que le
 * serveur accepterait un `reason` vide : signaler sans motif n'est pas un
 * signalement, c'est un clic — et la modération qui le recevra n'aurait rien à
 * en faire.
 *
 * `reason` (le texte libre) reste facultatif ; c'est `reportType` qui porte le
 * motif, et lui seul est structuré.
 */
export function reportUser(params: {
  readonly userId: string;
  readonly reason: ReportReason;
  readonly details?: string;
  readonly deps: ReportDeps;
}): Promise<ReportOutcome> {
  const { userId, ...rest } = params;
  return sendReport({ ...rest, reportedType: 'user', entityId: userId });
}

/**
 * Signale une PUBLICATION (#7533) — le « Signaler » du menu « ⋯ » d'une carte
 * du fil. MÊME route, MÊME motifs : seul `reportedType` change, et la
 * passerelle l'accepte (`creerSchema.reportedType`, `'post'`).
 */
export function reportPost(params: {
  readonly postId: string;
  readonly reason: ReportReason;
  readonly details?: string;
  readonly deps: ReportDeps;
}): Promise<ReportOutcome> {
  const { postId, ...rest } = params;
  return sendReport({ ...rest, reportedType: 'post', entityId: postId });
}

/**
 * Signale un COMMENTAIRE (#8734, jumelle de #8709) — le « Signaler » du menu
 * « … » d'une rangée de commentaire, publication ou story. La passerelle
 * l'atteint par sa publication (`routes/reports/target.ts`, `'comment'`).
 */
export function reportComment(params: {
  readonly commentId: string;
  readonly reason: ReportReason;
  readonly details?: string;
  readonly deps: ReportDeps;
}): Promise<ReportOutcome> {
  const { commentId, ...rest } = params;
  return sendReport({ ...rest, reportedType: 'comment', entityId: commentId });
}

/**
 * Signale un MESSAGE (#7558) — le « Signaler » de la feuille « Plus… » du fil.
 * La passerelle exige que le signalant participe à la conversation du message
 * (`routes/reports/target.ts`, `'message'`), ce que le fil ouvert garantit.
 */
export function reportMessage(params: {
  readonly messageId: string;
  readonly reason: ReportReason;
  readonly details?: string;
  readonly deps: ReportDeps;
}): Promise<ReportOutcome> {
  const { messageId, ...rest } = params;
  return sendReport({ ...rest, reportedType: 'message', entityId: messageId });
}

/**
 * L'issue d'un signalement de COMMUNAUTÉ (#21975) : `unreachable` en plus.
 * La passerelle rend le MÊME 404 pour une communauté privée que le lecteur n'a
 * jamais atteinte et pour un identifiant inventé (#21973) : le client le dit
 * « introuvable », sans rien en déduire — et ne le confond pas avec un échec
 * qu'il faudrait retenter.
 */
export type CommunityReportOutcome = ReportOutcome | 'unreachable';

/** Signale une COMMUNAUTÉ (#21975) — le « Signaler la communauté » du menu « Plus » de son détail. */
export async function reportCommunity(params: {
  readonly communityId: string;
  readonly reason: ReportReason;
  readonly details?: string;
  readonly deps: ReportDeps;
}): Promise<CommunityReportOutcome> {
  const { communityId, ...rest } = params;
  return postReport({ ...rest, reportedType: 'community', entityId: communityId });
}

async function sendReport(params: Omit<ReportPost, 'reportedType'> & { readonly reportedType: 'user' | 'post' | 'comment' | 'message' }): Promise<ReportOutcome> {
  const outcome = await postReport(params);
  return outcome === 'unreachable' ? 'failed' : outcome;
}

type ReportPost = {
  readonly reportedType: 'user' | 'post' | 'comment' | 'message' | 'community';
  readonly entityId: string;
  readonly reason: ReportReason;
  readonly details?: string;
  readonly deps: ReportDeps;
};

async function postReport(params: ReportPost): Promise<CommunityReportOutcome> {
  const { reportedType, entityId, reason, details, deps } = params;

  if (__FIXTURES__ && deps.source === 'fixtures') return 'done';

  const result: ApiResult<unknown> | null = await deps.transport
    .request<unknown>({
      method: 'POST',
      path: reportsEndpoints.root,
      body: {
        reportedType,
        reportedEntityId: entityId,
        reportType: reason,
        ...(details === undefined || details.trim() === '' ? {} : { reason: details.trim() }),
      },
    })
    .catch(() => null);

  /* Une panne de RÉSEAU n'est pas un refus : le geste n'est pas parti, et le
     dire « échoué » enverrait la personne recommencer alors que c'est sa
     connexion qu'il faut attendre. */
  if (result === null) return 'offline';
  if (result.ok) return 'done';
  if (result.status === 429) return 'throttled';
  if (result.status === 404) return 'unreachable';
  return outcomeOf(result) === 'permanent' ? 'failed' : 'offline';
}
