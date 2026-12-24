import { evidencePolicy } from '../../../services/evidence/evidencePolicy';

describe('les deux réglages de la conservation (#26336)', () => {
  it('rien ne se garde et rien ne se joint tant que le serveur ne le dit pas', () => {
    expect(evidencePolicy({})).toEqual({ keepsLapsed: false, takesReportEvidence: false });
  });

  it.each(['1', 'TRUE', 'oui', ' true', ''])('« %s » ne vaut pas « true »', (value) => {
    expect(evidencePolicy({ LAPSED_MESSAGES_KEPT: value, REPORT_EVIDENCE_ENABLED: value }))
      .toEqual({ keepsLapsed: false, takesReportEvidence: false });
  });

  it('chacun s’allume seul', () => {
    expect(evidencePolicy({ LAPSED_MESSAGES_KEPT: 'true' })).toEqual({ keepsLapsed: true, takesReportEvidence: false });
    expect(evidencePolicy({ REPORT_EVIDENCE_ENABLED: 'true' })).toEqual({ keepsLapsed: false, takesReportEvidence: true });
  });
});
