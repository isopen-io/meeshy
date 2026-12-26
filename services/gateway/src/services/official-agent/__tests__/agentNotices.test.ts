import { describe, it, expect } from '@jest/globals';
import { NOTIFICATION_LANGUAGES } from '@meeshy/shared/utils/notification-strings';
import { AGENT_NOTICE_KINDS, agentNotice, isAgentNotice } from '../agentNotices';

describe('agentNotices (#24284)', () => {
  it('says every notice in every language, each one different', () => {
    const texts = NOTIFICATION_LANGUAGES.flatMap((language) => AGENT_NOTICE_KINDS.map((kind) => agentNotice(kind, language).content));
    expect(texts.every((text) => text.trim().length > 0)).toBe(true);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('follows the interface language of the person, region included', () => {
    expect(agentNotice('unavailable', 'pt-BR').language).toBe('pt');
    expect(agentNotice('unavailable', 'zh-CN').language).toBe('zh-Hans');
    expect(agentNotice('unavailable', null).language).toBe('fr');
  });

  it('parle le portugais du Brésil, avec le mot que montre l’app', () => {
    expect(agentNotice('notActivated', 'pt').content).toContain('Configurações → Agente Meeshy');
    const texts = AGENT_NOTICE_KINDS.map((kind) => agentNotice(kind, 'pt').content).join(' ');
    expect(texts).not.toMatch(/Definições|enganar-me|Faça-me/);
  });

  it('is recognized as a notice, a real answer is not', () => {
    expect(isAgentNotice(agentNotice('welcome', 'ar').content)).toBe(true);
    expect(isAgentNotice('Bonjour !')).toBe(false);
  });
});
