import { describe, expect, test } from 'bun:test';

import { AGENT_PANEL, NOTIFICATIONS_PANEL, PRIVACY_PANEL, settingsPanelIn } from './panels';

describe('le volet des réglages lu sur l’adresse', () => {
  test('`?volet=` nomme le volet', () => {
    expect(settingsPanelIn('?volet=securite')).toBe('securite');
    expect(settingsPanelIn('?volet=notifications')).toBe(NOTIFICATIONS_PANEL);
  });

  test('un réglage désigné qui vit dans un volet ouvre ce volet', () => {
    expect(settingsPanelIn('?reglage=bringEnabled')).toBe(NOTIFICATIONS_PANEL);
    expect(settingsPanelIn('?reglage=pushEnabled')).toBe(NOTIFICATIONS_PANEL);
    expect(settingsPanelIn('?reglage=showLastSeen')).toBe(PRIVACY_PANEL);
    expect(settingsPanelIn('?reglage=publisher-show-owner')).toBe(PRIVACY_PANEL);
    expect(settingsPanelIn('?reglage=agent-switch')).toBe(AGENT_PANEL);
  });

  test('un réglage de l’accueil, ou aucun, laisse l’accueil', () => {
    expect(settingsPanelIn('?reglage=deviceTranslation')).toBeNull();
    expect(settingsPanelIn('')).toBeNull();
  });
});
