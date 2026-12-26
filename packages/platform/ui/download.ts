import type { HttpResponse } from '@angular/common/http';

/** The file name a response's `Content-Disposition` gives, without any folder, or `fallback`. */
export function attachmentName(response: HttpResponse<unknown>, fallback: string): string {
  const header = response.headers.get('Content-Disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  let name: string | undefined;
  try {
    name = encoded && decodeURIComponent(encoded.trim());
  } catch {
    // Badly encoded: use the plain name.
  }
  name ||= /filename="?([^";]+)"?/i.exec(header)?.[1];
  return name?.split(/[\\/]/).pop()?.trim() || fallback;
}

/** Saves a file through the browser's own download. */
export function saveBlob(blob: Blob, name: string, doc: Document = document): void {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = name;
  doc.body.append(link);
  link.click();
  link.remove();
  // Some browsers begin a while after the click, and save nothing when the address is gone by then.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
