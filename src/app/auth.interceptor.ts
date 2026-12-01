import { HttpInterceptorFn } from '@angular/common/http';

/**
 * Reutiliza el JWT de `hospital3` guardado en `localStorage` para no pedir un
 * segundo inicio de sesión. La vista pública del QR se deja sin cabecera.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.url.includes('/publico/')) {
    return next(req);
  }

  const token = localStorage.getItem('access_token');
  if (!token) {
    return next(req);
  }

  return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};
