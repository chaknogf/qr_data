import { InjectionToken } from '@angular/core';

/**
 * URL base de `back_sys`. Por defecto apunta al servidor local de desarrollo.
 *
 * En producción se puede override sin recompilar definiendo
 * `window.__CAJAQR_API_URL__ = 'https://www.htecpan.com/fah'` antes de
 * arrancar la app (el mismo valor que `environment.apiUrl` de hospital3).
 */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => {
    const runtime = (globalThis as unknown as Record<string, unknown>)['__CAJAQR_API_URL__'];
    const url = typeof runtime === 'string' && runtime.trim() ? runtime.trim() : 'http://localhost:8000';
    return url.replace(/\/+$/, '');
  },
});
