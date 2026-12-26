import { TestBed } from '@angular/core/testing';
import { AiModelChoice, ModelSelect } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

const helium = { id: 'helium', name: 'Helium', usageMultiplier: 1, default: true };
const neon = { id: 'neon', name: 'Neon', usageMultiplier: 2.504 };

async function render(models?: object[]) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideTestApp({
        auth: new StubAuthProvider(),
        config: { settings: { ai: { models } } },
      }),
    ],
  });
  const fixture = TestBed.createComponent(ModelSelect);
  await fixture.whenStable();
  const select = (fixture.nativeElement as HTMLElement).querySelector('select');
  return { select, choice: TestBed.inject(AiModelChoice) };
}

describe('the AI model', () => {
  beforeEach(() => localStorage.clear());

  it("is the server's unless the person picks another, which is remembered", async () => {
    const { select, choice } = await render([helium, neon]);
    expect([...select!.options].map((o) => o.text.trim())).toEqual(['Helium', 'Neon (2.5x usage)']);
    expect(select!.value).toBe('helium');
    expect(choice.requested()).toBeNull();
    select!.value = 'neon';
    select!.dispatchEvent(new Event('change'));
    expect(choice.requested()).toBe('neon');
    const later = await render([helium, neon]);
    expect(later.select!.value).toBe('neon');
    later.choice.choose('helium');
    expect(later.choice.requested()).toBeNull();
    expect((await render([helium, neon])).select!.value).toBe('helium');
  });

  it('doesn’t count a pick the server no longer offers', async () => {
    (await render([helium, neon])).choice.choose('neon');
    const { select, choice } = await render([helium]);
    expect(select).toBeNull();
    expect(choice.requested()).toBeNull();
    expect(choice.selected()).toBe('helium');
  });

  it('has nothing to show when AI is off', async () => {
    const { select, choice } = await render();
    expect(select).toBeNull();
    expect(choice.selected()).toBeNull();
    choice.choose('neon');
    expect(choice.requested()).toBeNull();
  });
});
