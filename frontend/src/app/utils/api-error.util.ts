import { HttpErrorResponse } from '@angular/common/http';

export function extractApiErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof HttpErrorResponse)) {
    return fallback;
  }

  if (err.status === 0) {
    return 'Сервер не відповідає або зникло підключення до інтернету.';
  }

  if (err.status >= 400 && err.status < 500 && typeof err.error === 'string') {
    const trimmed = err.error.trim();
    if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
      return trimmed;
    }
  }

  if (err.status < 500 && err.error && typeof err.error === 'object') {
    const body = err.error as {
      error?: unknown;
      detail?: unknown;
      message?: unknown;
      title?: unknown;
    };
    for (const candidate of [body.error, body.detail, body.message, body.title]) {
      if (typeof candidate === 'string') {
        const trimmed = candidate.trim();
        if (trimmed.length > 0 && !/^\s*</.test(trimmed)) {
          return trimmed;
        }
      }
    }
  }

  if (err.status === 403) {
    return 'У вас немає прав для виконання цієї дії.';
  }

  return fallback;
}
