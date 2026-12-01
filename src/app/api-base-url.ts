import { InjectionToken } from '@angular/core';

/**
 * URL base de `back_sys`.
 *
 * Prioridad:
 *  1. `window.__CAJAQR_API_URL__` (override sin recompilar, útil en producción).
 *  2. Dev server de Angular (localhost/127.0.0.1 o IP privada con puerto):
 *     `http://<host>:8000`. Funciona también al abrir la app desde el celular
 *     en la red local para probar el QR.
 *  3. Servida desde un dominio (producción, p. ej.
 *     `https://www.htecpan.com/qrdata`): mismo origen + `/fah`
 *     (`https://www.htecpan.com/fah`).
 */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => {
    const runtime = (globalThis as unknown as Record<string, unknown>)['__CAJAQR_API_URL__'];
    if (typeof runtime === 'string' && runtime.trim()) {
      return runtime.trim().replace(/\/+$/, '');
    }

    const location = globalThis.location;
    if (!location) {
      return 'http://localhost:8000';
    }

    const { protocol, hostname, port, origin } = location;
    const hostPrivado =
      /^(localhost|127\.0\.0\.1|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;

    if (port && (protocol === 'http:' || hostPrivado.test(hostname))) {
      // Dev server: el API corre en el mismo equipo, en el puerto 8000.
      // Se usa `http` (el dev server de Angular nunca sirve TLS) aunque el
      // host no esté en un rango privado (p. ej. una IP de LAN tipo
      // 192.88.1.117 cuando se prueba desde el celular).
      return `${protocol}//${hostname}:8000`;
    }

    return `${origin}/fah`;
  },
});
