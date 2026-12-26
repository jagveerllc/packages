import { TestBed } from '@angular/core/testing';
import { ToastService } from '@jagveerllc/platform/ui';

describe('ToastService', () => {
  let service: ToastService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(ToastService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should start with no toasts', () => {
    expect(service.toasts()).toEqual([]);
  });

  it('should add a success toast', () => {
    service.success('It worked!');

    const toasts = service.toasts();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].type).toBe('success');
    expect(toasts[0].message).toBe('It worked!');
  });

  it('should add an error toast', () => {
    service.error('Something failed');

    const toasts = service.toasts();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].type).toBe('error');
    expect(toasts[0].message).toBe('Something failed');
  });

  it('should add a warning toast', () => {
    service.warning('Be careful');

    const toasts = service.toasts();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].type).toBe('warning');
  });

  it('keeps a warning with links on screen longer, with its links in order', () => {
    service.warning('Spent', 4000, [
      { label: 'View usage', href: 'https://account.example.com/usage' },
      { label: 'Upgrade', href: 'https://account.example.com/upgrade' },
    ]);

    const [toast] = service.toasts();
    expect(toast.duration).toBe(8000);
    expect(toast.links?.map((link) => link.label)).toEqual(['View usage', 'Upgrade']);
  });

  it('adds no links to a warning without any', () => {
    service.warning('Be careful');

    expect(service.toasts()[0].links).toBeUndefined();
    expect(service.toasts()[0].duration).toBe(4000);
  });

  it('should add an info toast', () => {
    service.info('FYI');

    const toasts = service.toasts();
    expect(toasts).toHaveLength(1);
    expect(toasts[0].type).toBe('info');
  });

  it('should support multiple toasts', () => {
    service.success('First');
    service.error('Second');
    service.info('Third');

    expect(service.toasts()).toHaveLength(3);
  });

  it('should remove a toast by id', () => {
    service.success('Keep');
    service.error('Remove');

    const toastToRemove = service.toasts()[1];
    service.remove(toastToRemove.id);

    const remaining = service.toasts();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].message).toBe('Keep');
  });

  it('should clear all toasts', () => {
    service.success('One');
    service.error('Two');
    service.warning('Three');

    service.clear();

    expect(service.toasts()).toEqual([]);
  });

  it('should assign unique ids to each toast', () => {
    service.success('First');
    service.success('Second');

    const ids = service.toasts().map((t) => t.id);
    expect(new Set(ids).size).toBe(2);
  });
});
