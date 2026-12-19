import { describe, it, expect } from '@jest/globals';
import { legacyMemberRole } from '../legacyMemberRole';

describe('legacyMemberRole — le rang recréé depuis un ConversationMember hérité', () => {
  it.each([
    ['CREATOR', 'admin'],
    ['ADMIN', 'admin'],
    ['MODERATOR', 'moderator'],
    ['MEMBER', 'member'],
    ['USER', 'member'],
  ])('%s devient %s', (role, attendu) => {
    expect(legacyMemberRole(role)).toBe(attendu);
  });

  it('un rôle inconnu, absent ou mal typé vaut member', () => {
    expect(legacyMemberRole('BIGBOSS')).toBe('member');
    expect(legacyMemberRole(undefined)).toBe('member');
    expect(legacyMemberRole(42)).toBe('member');
    expect(legacyMemberRole('toString')).toBe('member');
  });
});
