/**
 * LES DEUX RÉGLAGES DE LA CONSERVATION (#26336, décision ouverte #26375).
 *
 * - `LAPSED_MESSAGES_KEPT` : un message échu laisse une copie scellée, treize
 *   mois. Éteint, son contenu est détruit à l'échéance.
 * - `REPORT_EVIDENCE_ENABLED` : un signalement peut joindre des messages, que
 *   deux personnes de l'administration s'accordent à lire.
 *
 * Vrais au mot près, comme `RETENTION_PURGE_ENABLED` : un réglage mal écrit
 * garde moins, jamais plus.
 */
export type EvidencePolicy = { readonly keepsLapsed: boolean; readonly takesReportEvidence: boolean };

export const evidencePolicy = (env: Readonly<Record<string, string | undefined>> = process.env): EvidencePolicy => ({
  keepsLapsed: env.LAPSED_MESSAGES_KEPT === 'true',
  takesReportEvidence: env.REPORT_EVIDENCE_ENABLED === 'true',
});
