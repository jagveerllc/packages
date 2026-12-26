import { firstCharacter, initial } from '@jagveerllc/platform/ui';

describe('initial', () => {
  it("takes a name's first letter, in upper case, after any spaces", () => {
    expect(initial('ada')).toBe('A');
    expect(initial('  Globex')).toBe('G');
    expect(initial('ñandú')).toBe('Ñ');
    expect(initial('Ωmega')).toBe('Ω');
    expect(initial('東京')).toBe('東');
  });

  it('keeps a whole emoji, flag, skin tone or accented letter, never half of one', () => {
    expect(initial('🧪 Lab')).toBe('🧪');
    expect(initial('👩🏽‍🔬 Bench')).toBe('👩🏽‍🔬');
    expect(initial('🇨🇦 North')).toBe('🇨🇦');
    expect(initial('équipe')).toBe('É');
    expect(initial('𝒜lgebra')).toBe('𝒜');
  });

  it('takes the letter after the @ of a handle', () => {
    expect(initial('@ada')).toBe('A');
    expect(initial(' @ada')).toBe('A');
  });

  it('shows a question mark for a blank or missing name', () => {
    expect(initial('')).toBe('?');
    expect(initial('@')).toBe('?');
    expect(initial('   ')).toBe('?');
    expect(initial(null)).toBe('?');
    expect(initial(undefined)).toBe('?');
  });
});

describe('firstCharacter', () => {
  it('is empty for a blank name, so callers can choose their own stand-in', () => {
    expect(firstCharacter('  ')).toBe('');
    expect(firstCharacter(null)).toBe('');
    expect(firstCharacter('🧪')).toBe('🧪');
  });

  it('upper-cases a letter that becomes two, as the browser does', () => {
    expect(firstCharacter('ßtraße')).toBe('SS');
  });
});
