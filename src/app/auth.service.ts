import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map, tap } from 'rxjs';

import { API_BASE_URL } from './api-base-url';

/** Misma clave que usa el interceptor y `hospital3` en el mismo origen. */
export const TOKEN_KEY = 'access_token';

interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

/**
 * Login mínimo contra `POST /auth/login` de back_sys.
 *
 * Reutiliza el endpoint que ya existe (OAuth2PasswordRequestForm: el cuerpo
 * viaja como `application/x-www-form-urlencoded`) y guarda el JWT en
 * `localStorage['access_token']`, que es lo que lee `authInterceptor`.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  hasToken(): boolean {
    return Boolean(localStorage.getItem(TOKEN_KEY));
  }

  login(username: string, password: string): Observable<void> {
    const body = new HttpParams({ fromObject: { username, password } }).toString();
    return this.http
      .post<TokenResponse>(`${this.baseUrl}/auth/login`, body, {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      })
      .pipe(
        tap((res) => localStorage.setItem(TOKEN_KEY, res.access_token)),
        map(() => undefined),
      );
  }

  logout(): void {
    localStorage.removeItem(TOKEN_KEY);
  }
}
