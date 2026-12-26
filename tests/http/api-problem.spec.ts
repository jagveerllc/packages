import { HttpErrorResponse } from '@angular/common/http';
import { errorMessage, isNotFound, problemCode } from '@jagveerllc/platform/http';

const error = (status: number, body: unknown = null) =>
  new HttpErrorResponse({ status, error: body });

it('says "not found" only for a 404', () => {
  expect(isNotFound(error(404))).toBe(true);
  for (const other of [error(0), error(403), error(500), new Error('offline'), null])
    expect(isNotFound(other)).toBe(false);
});

it('finds the stable code of a problem', () => {
  expect(problemCode(error(409, { type: 'handle-taken' }))).toBe('handle-taken');
  expect(problemCode(error(409, { type: 'https://example.com/p', code: 'busy' }))).toBe('busy');
  for (const body of [null, 'text', [], {}, { type: 5 }, { type: 'about:blank' }])
    expect(problemCode(error(409, body))).toBeNull();
});

it('never shows a proxy’s page, a script error or an empty message', () => {
  expect(errorMessage(error(0, new ProgressEvent('error')))).toContain("Can't reach the server");
  expect(errorMessage(error(502, '<html></html>'))).toContain('unavailable');
  expect(errorMessage(error(400, { detail: ' ' }))).toContain('not valid');
  expect(errorMessage(error(418))).toBe('Something went wrong.');
  expect(errorMessage(new Error('x is undefined'))).toBe('Something went wrong.');
  expect(errorMessage(new Error('x is undefined'), { other: 'No file.' })).toBe('No file.');
});
