import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  EventStreams,
  type StreamEvent,
  asProblem,
  errorMessage,
  problemCode,
  provideApi,
} from '@jagveerllc/platform/http';
import { StubAuthProvider, provideStubAuth, provideTestConfig } from '@jagveerllc/platform/testing';
import { ToastService } from '@jagveerllc/platform/ui';
import wire from '../../contracts/event-stream-v1.json';

/** One answer of the server, which the test writes piece by piece. */
class Answer {
  private readonly encoder = new TextEncoder();
  private body!: ReadableStreamDefaultController<Uint8Array>;
  readonly response: Response;
  closed = false;

  constructor(readonly request: { url: string; init: RequestInit }) {
    const stream = new ReadableStream<Uint8Array>({ start: (body) => void (this.body = body) });
    this.response = new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    request.init.signal?.addEventListener('abort', () => {
      this.closed = true;
      this.body.error(request.init.signal!.reason);
    });
  }

  async write(...pieces: (string | Uint8Array)[]): Promise<void> {
    for (const piece of pieces) {
      this.body.enqueue(typeof piece === 'string' ? this.encoder.encode(piece) : piece);
      await vi.advanceTimersByTimeAsync(0);
    }
  }

  async end(): Promise<void> {
    this.body.close();
    await vi.advanceTimersByTimeAsync(0);
  }
}

const sent = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function setup() {
  const auth = new StubAuthProvider().signIn();
  auth.token = 'token';
  const answers: Answer[] = [];
  /** What the next requests get in place of a stream. */
  const refusals: Response[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const refusal = refusals.shift();
    if (refusal) return refusal;
    answers.push(new Answer({ url, init }));
    return answers.at(-1)!.response;
  });
  TestBed.configureTestingModule({
    providers: [provideRouter([]), provideTestConfig(), provideStubAuth(auth), provideApi()],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const streams = TestBed.inject(EventStreams);
  return {
    auth,
    answers,
    refusals,
    toasts: TestBed.inject(ToastService).toasts,
    async read(how: 'send' | 'follow') {
      const seen: (StreamEvent | string)[] = [];
      let failure: unknown;
      const events =
        how === 'send'
          ? streams.send('/api/ask', { question: 'Why?' })
          : streams.follow('/api/job');
      const subscription = events.subscribe({
        next: (event) => seen.push(event),
        error: (error: unknown) => {
          failure = error;
          seen.push('failed');
        },
        complete: () => seen.push('complete'),
      });
      await vi.advanceTimersByTimeAsync(0);
      return { seen, failure: () => failure, stop: () => subscription.unsubscribe() };
    },
  };
}

describe('EventStreams', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('passes each event on as it comes, however the network cuts it', async () => {
    const app = setup();
    const { seen } = await app.read('send');
    const [answer] = app.answers;
    expect(answer.request.init.method).toBe('POST');
    expect(answer.request.init.body).toBe('{"question":"Why?"}');
    const headers = new Headers(answer.request.init.headers);
    expect(headers.get('Accept')).toBe('text/event-stream');
    expect(headers.get('Authorization')).toBe('Bearer token');

    await answer.write(': still here\n\n', 'event: step\nda', 'ta: {"label":"Read"}\n');
    expect(seen).toEqual([]);
    await answer.write('\n');
    expect(seen).toEqual([{ event: 'step', data: { label: 'Read' } }]);
    // A letter of two bytes, one in each piece, and a line separator, which JSON may have as it is.
    const bytes = new TextEncoder().encode('event: answer\r\ndata: "é\u2028!"\r\n\r\n');
    const half = bytes.indexOf(0xc3) + 1;
    await answer.write(bytes.slice(0, half), bytes.slice(half));
    expect(seen.at(-1)).toEqual({ event: 'answer', data: 'é\u2028!' });
    await answer.write(sent('step', 1) + sent('step', 2) + sent('end', {}));
    expect(seen.slice(2)).toEqual([
      { event: 'step', data: 1 },
      { event: 'step', data: 2 },
      'complete',
    ]);
  });

  it('reads what the server writes', async () => {
    const app = setup();
    const answered = await app.read('send');
    await app.answers[0].write(wire.answered);
    expect(answered.seen).toEqual([
      { event: 'step', data: { label: 'Read\na page' } },
      { event: 'answer', data: { text: '<b>Yes</b>', mood: 'VeryGood' } },
      'complete',
    ]);
    const refused = await app.read('send');
    await app.answers[1].write(wire.refusedHalfway);
    expect(refused.seen.slice(1)).toEqual(['failed']);
    expect(errorMessage(refused.failure())).toBe('That was all.');
    expect(asProblem(refused.failure())?.links).toEqual({
      upgrade: 'https://account.example.org/billing?product=stories',
    });
  });

  it('says a problem the same way before and after the first event', async () => {
    const problem = {
      type: 'limit-reached',
      status: 402,
      detail: 'This plan includes 3 questions.',
    };
    const app = setup();
    app.refusals.push(
      new Response(JSON.stringify(problem), {
        status: 402,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    );
    const refused = await app.read('send');
    await vi.waitFor(() => expect(refused.seen).toEqual(['failed']));
    const halfway = await app.read('send');
    await app.answers[0].write(sent('step', 1), sent('problem', problem));
    expect(halfway.seen).toEqual([{ event: 'step', data: 1 }, 'failed']);
    for (const failure of [refused.failure(), halfway.failure()]) {
      expect(problemCode(failure)).toBe('limit-reached');
      expect(errorMessage(failure)).toBe('This plan includes 3 questions.');
      expect((failure as HttpErrorResponse).status).toBe(402);
    }
  });

  it('asks only once, and says when the answer was cut', async () => {
    const app = setup();
    const { seen, failure } = await app.read('send');
    await app.answers[0].write(sent('step', 1));
    await app.answers[0].end();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual([{ event: 'step', data: 1 }, 'failed']);
    expect(app.answers).toHaveLength(1);
    expect(errorMessage(failure())).toContain("Can't reach the server");
    expect(app.toasts()).toEqual([]);
  });

  it('reads what it follows again after a cut, without what it has passed on', async () => {
    const app = setup();
    const { seen } = await app.read('follow');
    await app.answers[0].write(sent('step', 1), sent('step', 2));
    await app.answers[0].end();
    await vi.advanceTimersByTimeAsync(1000);
    await app.answers[1].write(sent('step', 1), sent('step', 2), sent('step', 2), sent('end', {}));
    expect(seen).toEqual([
      { event: 'step', data: 1 },
      { event: 'step', data: 2 },
      { event: 'step', data: 2 },
      'complete',
    ]);
  });

  it('follows something that only says how it is now', async () => {
    const app = setup();
    const { seen } = await app.read('follow');
    await app.answers[0].write(sent('queued', {}), sent('running', {}));
    await app.answers[0].end();
    await vi.advanceTimersByTimeAsync(1000);
    await app.answers[1].write(sent('succeeded', {}), sent('end', {}));
    expect(seen).toEqual([
      { event: 'queued', data: {} },
      { event: 'running', data: {} },
      { event: 'succeeded', data: {} },
      'complete',
    ]);
  });

  it('gives up after five tries that bring nothing new, and at once after a refusal', async () => {
    const app = setup();
    const { seen } = await app.read('follow');
    for (let i = 0; i < 6; i++) {
      expect(app.answers).toHaveLength(i + 1);
      await app.answers[i].write(sent('step', 1));
      await app.answers[i].end();
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(seen).toEqual([{ event: 'step', data: 1 }, 'failed']);
    expect(app.answers).toHaveLength(6);

    app.refusals.push(new Response(null, { status: 404 }));
    const gone = await app.read('follow');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(gone.seen).toEqual(['failed']);
    const failed = await app.read('follow');
    await app.answers[6].write(sent('problem', { type: 'internal-error', status: 500 }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(failed.seen).toEqual(['failed']);
    expect(app.answers).toHaveLength(7);
  });

  it('waits for a server that is starting', async () => {
    const app = setup();
    for (let i = 0; i < 4; i++) app.refusals.push(new Response('<html>', { status: 503 }));
    const { seen } = await app.read('follow');
    await vi.advanceTimersByTimeAsync(10_000);
    await app.answers[0].write(sent('end', {}));
    expect(seen).toEqual(['complete']);
  });

  it('stops the server when nobody listens any more', async () => {
    const app = setup();
    const { stop } = await app.read('send');
    stop();
    expect(app.answers[0].closed).toBe(true);
  });

  it('never gives one person the answer to another', async () => {
    const app = setup();
    const { seen } = await app.read('follow');
    app.auth.signIn({ sub: 'someone-else' });
    await app.answers[0].write(sent('step', 'secret'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toEqual(['failed']);
    expect(app.answers).toHaveLength(1);
  });
});
