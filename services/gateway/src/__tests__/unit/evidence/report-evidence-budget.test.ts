/** @jest-environment node */
/** Ce qu'une personne peut faire garder en une journée (#26336) : des copies et des octets, jamais des signalements. */
import Fastify from 'fastify';
import { REPORT_EVIDENCE_BUDGET, reportEvidenceBudget } from '../../../services/evidence/reportEvidenceBudget';

const MIB = 1024 * 1024;

describe('le budget des pièces jointes à un signalement', () => {
  const app = () => Fastify({ logger: false }) as never;

  it('un fichier refusé rend sa part : le suivant, plus petit, passe', async () => {
    const budget = reportEvidenceBudget(app(), 'user:a');

    expect(await budget.file((REPORT_EVIDENCE_BUDGET.fileMebibytesPerDay - 1) * MIB)).toBe(true);
    expect(await budget.file(2 * MIB)).toBe(false);
    expect(await budget.file(1 * MIB)).toBe(true);
    expect(await budget.file(1)).toBe(false);
  });

  it('chacun a le sien, partagé par toutes les portes du même serveur', async () => {
    const server = app();
    const whole = REPORT_EVIDENCE_BUDGET.fileMebibytesPerDay * MIB;

    expect(await reportEvidenceBudget(server, 'user:a').file(whole)).toBe(true);
    expect(await reportEvidenceBudget(server, 'user:a').file(1)).toBe(false);
    expect(await reportEvidenceBudget(server, 'user:b').file(whole)).toBe(true);
  });

  it('les copies se comptent aussi', async () => {
    const budget = reportEvidenceBudget(app(), 'user:a');
    const verdicts: boolean[] = [];
    for (let index = 0; index <= REPORT_EVIDENCE_BUDGET.copiesPerDay; index += 1) verdicts.push(await budget.copy());

    expect(verdicts.filter(Boolean)).toHaveLength(REPORT_EVIDENCE_BUDGET.copiesPerDay);
    expect(verdicts[REPORT_EVIDENCE_BUDGET.copiesPerDay]).toBe(false);
  });
});
