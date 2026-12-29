import { HttpErrorResponse } from '@angular/common/http';
import { extractApiErrorMessage } from './api-error.util';

describe('extractApiErrorMessage', () => {
  it('prefers server error body on 403 and falls back when empty or HTML', () => {
    expect(
      extractApiErrorMessage(
        new HttpErrorResponse({
          status: 403,
          error: { error: 'Час для самостійного скасування скану (30 с) вичерпано.' },
        }),
        'Fallback',
      ),
    ).toBe('Час для самостійного скасування скану (30 с) вичерпано.');

    expect(
      extractApiErrorMessage(new HttpErrorResponse({ status: 403 }), 'Fallback'),
    ).toBe('У вас немає прав для виконання цієї дії.');

    expect(
      extractApiErrorMessage(
        new HttpErrorResponse({ status: 403, error: '<html>Forbidden</html>' }),
        'Fallback',
      ),
    ).toBe('У вас немає прав для виконання цієї дії.');
  });

  it('returns network error message for status 0', () => {
    expect(
      extractApiErrorMessage(new HttpErrorResponse({ status: 0 }), 'Fallback'),
    ).toBe('Сервер не відповідає або зникло підключення до інтернету.');
  });
});
