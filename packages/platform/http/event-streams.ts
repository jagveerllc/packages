import {
  type HttpDownloadProgressEvent,
  HttpClient,
  HttpErrorResponse,
  HttpEventType,
} from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, defer, filter, map, retry, throwError, timer } from 'rxjs';
import { AuthService } from '@jagveerllc/platform/auth';
import { inlineErrors } from './api-errors';

/** One event of an answer that arrives bit by bit: what happened, and the app's data about it. */
export interface StreamEvent {
  readonly event: string;
  readonly data: unknown;
}

const RETRIES = 5;
const FIRST_RETRY_MS = 1000;
const LONGEST_RETRY_MS = 10_000;

/**
 * Reads answers that arrive bit by bit: what the server's `EventStream` writes. `T` is the app's own list of events, such
 * as `{ event: 'step'; data: Step } | { event: 'answer'; data: Answer }`.
 *
 * It completes after the last event. It fails with an `HttpErrorResponse`, also when something goes wrong halfway, so
 * `errorMessage` and `problemLinks` say what happened. The page shows that, not a toast. Unsubscribing stops the server.
 */
@Injectable({ providedIn: 'root' })
export class EventStreams {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** Asks for something. It is sent once: when the connection drops, the person decides whether to ask again. */
  send<T extends StreamEvent>(url: string, body: unknown): Observable<T> {
    return this.read('POST', url, body).pipe(map(parse<T>(url)));
  }

  /**
   * Follows something that goes on without this page, such as a job. When the connection drops it is read again, up to
   * five times in a row, and what was passed on already is skipped.
   */
  follow<T extends StreamEvent>(url: string): Observable<T> {
    return defer(() => {
      const passed: string[] = [];
      return defer(() => {
        // The server starts over. Once it says something new, all that follows is new.
        let repeated = 0;
        return this.read('GET', url).pipe(
          filter(({ event, data }) => {
            const line = `${event} ${data}`;
            if (repeated < passed.length && passed[repeated] === line) {
              repeated++;
              return false;
            }
            repeated = Infinity;
            passed.push(line);
            return true;
          })
        );
      }).pipe(
        retry({
          count: RETRIES,
          resetOnSuccess: true,
          delay: (error, attempt) =>
            canPass(error)
              ? timer(Math.min(FIRST_RETRY_MS * 2 ** (attempt - 1), LONGEST_RETRY_MS))
              : throwError(() => error),
        }),
        map(parse<T>(url))
      );
    });
  }

  private read(method: 'GET' | 'POST', url: string, body?: unknown): Observable<RawEvent> {
    return new Observable((subscriber) => {
      const person = this.auth.userId();
      let refused = false;
      let position = 0;
      return this.http
        .request(method, url, {
          body,
          headers: { Accept: 'text/event-stream' },
          observe: 'events',
          reportProgress: true,
          responseType: 'text',
          ...inlineErrors(),
        })
        .subscribe({
          next: (message) => {
            if (person !== this.auth.userId()) {
              subscriber.error(new Error('The signed-in account changed. Please try again.'));
            } else if (message.type === HttpEventType.ResponseHeader) {
              // Also the answer to a second try, after a server that wasn't ready.
              refused = !message.ok;
              position = 0;
            } else if (!refused) {
              const text =
                message.type === HttpEventType.Response
                  ? message.body
                  : (message as HttpDownloadProgressEvent).partialText;
              for (const block of blocks(text ?? '', position)) {
                position = block.end;
                if (block.event === 'end') subscriber.complete();
                else if (block.event) subscriber.next(block);
              }
            }
          },
          error: (error: unknown) => subscriber.error(error),
          complete: () => subscriber.error(new HttpErrorResponse({ status: 0, url })),
        });
    });
  }
}

interface RawEvent {
  event: string;
  data: string;
}

/** The complete events of the text from `start` on. The last one may still be arriving: it has no blank line yet. */
function* blocks(text: string, start: number): Generator<RawEvent & { end: number }> {
  const blank = /\r?\n\r?\n/g;
  blank.lastIndex = start;
  for (let match; (match = blank.exec(text)); start = blank.lastIndex) {
    let event = '';
    const data: string[] = [];
    for (const line of text.slice(start, match.index).split(/\r?\n/)) {
      const [, field, value] = /^(event|data): ?(.*)$/s.exec(line) ?? [];
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
    yield { event, data: data.join('\n'), end: blank.lastIndex };
  }
}

function parse<T>(url: string): (raw: RawEvent) => T {
  return ({ event, data }) => {
    const value = JSON.parse(data) as { status?: number };
    if (event === 'problem')
      throw new HttpErrorResponse({ status: value.status, error: value, url });
    return { event, data: value } as T;
  };
}

/** Whether trying again can help: no connection, a server that is starting or busy. Not a refusal. */
function canPass(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse)) return false;
  return error.status === 0 || error.status === 429 || error.status >= 500;
}
