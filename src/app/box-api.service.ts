import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { API_BASE_URL } from './api-base-url';

/** Fila de `archivo_cajas`. `codigo` y `token_publico` son inmutables. */
export interface BoxRecord {
  id: number;
  codigo: string;
  token_publico: string;
  titulo: string;
  contenido: string;
  activo: boolean;
  created_at: string;
  updated_at: string;
}

export interface BoxListResponse {
  total: number;
  items: BoxRecord[];
}

export interface BoxCreateInput {
  titulo: string;
  contenido: string;
}

export interface BoxUpdateInput {
  titulo?: string;
  contenido?: string;
}

@Injectable({ providedIn: 'root' })
export class BoxApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);
  private readonly endpoint = `${this.baseUrl}/archivo-cajas`;

  list(): Observable<BoxListResponse> {
    return this.http.get<BoxListResponse>(`${this.endpoint}/`);
  }

  create(input: BoxCreateInput): Observable<BoxRecord> {
    return this.http.post<BoxRecord>(`${this.endpoint}/`, input);
  }

  update(id: number, patch: BoxUpdateInput): Observable<BoxRecord> {
    return this.http.put<BoxRecord>(`${this.endpoint}/${id}`, patch);
  }

  /** URL que codifica el QR: page pública legible, sin ID consecutivo. */
  publicUrl(token: string): string {
    return `${this.endpoint}/publico/${encodeURIComponent(token)}/ver`;
  }
}
