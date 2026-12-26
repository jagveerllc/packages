import { matchRank, normalize, rankBy } from '@jagveerllc/platform/palette';

describe('palette matching', () => {
  it('ignores case and accents', () => {
    expect(normalize('Résumé TEMPLATES')).toBe('resume templates');
    expect(matchRank('Résumé', 'resume')).toBe(0);
  });

  it('needs every word of the query, in any order', () => {
    expect(matchRank('Launch plan for Q3', 'plan launch')).toBe(1);
    expect(matchRank('Launch plan for Q3', 'plan budget')).toBeNull();
    expect(matchRank('Anything', '   ')).toBe(0);
  });

  it('ranks a start, then a word start, then the inside', () => {
    expect(matchRank('Settings', 'set')).toBe(0);
    expect(matchRank('Workspace settings', 'set')).toBe(1);
    expect(matchRank('Assets', 'set')).toBe(2);
  });

  it('sorts by rank and keeps the order within a rank', () => {
    const ranked = rankBy(
      ['Assets', 'Workspace settings', 'Settings', 'Reset', 'Trash'],
      (s) => s,
      'set'
    );
    expect(ranked).toEqual(['Settings', 'Workspace settings', 'Assets', 'Reset']);
  });
});
