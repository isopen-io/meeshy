import { describe, expect, it } from 'vitest';
import {
  OFFICIAL_AGENT_DISPLAY_NAME,
  OFFICIAL_AGENT_ROLE,
  OFFICIAL_AGENT_USERNAME,
  isOfficialAgentAccount,
  isReservedAgentUsername,
} from '../../utils/official-agent';

describe('isOfficialAgentAccount — le pseudo ET le rôle, jamais l’un des deux', () => {
  it('reconnaît le compte officiel', () => {
    expect(isOfficialAgentAccount({ username: OFFICIAL_AGENT_USERNAME, role: OFFICIAL_AGENT_ROLE })).toBe(true);
  });

  it('refuse une personne qui porterait déjà le pseudo', () => {
    expect(isOfficialAgentAccount({ username: OFFICIAL_AGENT_USERNAME, role: 'USER' })).toBe(false);
  });

  it('refuse un autre compte de rôle AGENT', () => {
    expect(isOfficialAgentAccount({ username: 'robot_2', role: OFFICIAL_AGENT_ROLE })).toBe(false);
  });

  it('refuse un compte absent ou incomplet', () => {
    expect(isOfficialAgentAccount(null)).toBe(false);
    expect(isOfficialAgentAccount(undefined)).toBe(false);
    expect(isOfficialAgentAccount({ username: OFFICIAL_AGENT_USERNAME })).toBe(false);
  });
});

describe('isReservedAgentUsername — aucun pseudo qui se lirait comme l’agent', () => {
  it.each(['meeshy_ia', 'Meeshy_IA', 'meeshy.ia', 'meeshy-ia', 'meeshyia', ' meeshy_ia ', 'MEESHY__IA', 'meeshy_ai', 'agent_meeshy', 'meeshy-agent'])(
    'réserve « %s »',
    (username) => expect(isReservedAgentUsername(username)).toBe(true),
  );

  it.each(['meeshy', 'marie_ia', 'meeshy_fan', 'agent007', 'iameeshy', ''])('laisse « %s » aux personnes', (username) =>
    expect(isReservedAgentUsername(username)).toBe(false),
  );
});

it('le nom affiché de l’agent est celui de Meeshy', () => {
  expect(OFFICIAL_AGENT_DISPLAY_NAME).toBe('Meeshy');
});
