import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { API_BASE_URL } from './api-base-url';
import { App } from './app';
import { BoxApiService } from './box-api.service';

const API = 'http://test-api';

function buttonWithText(root: HTMLElement, text: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((button) =>
    button.textContent?.includes(text),
  );
  if (!found) throw new Error(`No se encontró el botón: ${text}`);
  return found as HTMLButtonElement;
}

describe('App', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.setItem('access_token', 'test-token');
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: API_BASE_URL, useValue: API },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.match(() => true).forEach((req) => req.flush({ total: 0, items: [] }));
    http.verify();
    localStorage.clear();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should render app title', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    http.expectOne(`${API}/archivo-cajas/`).flush({ total: 0, items: [] });
    await fixture.whenStable();
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('CajaQR');
  });

  it('construye la URL pública del QR con el token codificado', () => {
    const api = TestBed.inject(BoxApiService);
    expect(api.publicUrl('abc/123')).toBe(`${API}/archivo-cajas/publico/abc%2F123/ver`);
  });

  it('muestra el login sin sesión y guarda el token al entrar', async () => {
    localStorage.clear();
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('#login-user')).toBeTruthy();
    expect(http.match(() => true).length).toBe(0);

    const user = el.querySelector<HTMLInputElement>('#login-user')!;
    user.value = 'recepcion';
    user.dispatchEvent(new Event('input'));
    const pass = el.querySelector<HTMLInputElement>('#login-pass')!;
    pass.value = 'secreto123';
    pass.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));

    const login = http.expectOne(`${API}/auth/login`);
    expect(login.request.method).toBe('POST');
    expect(login.request.headers.get('Content-Type')).toContain('application/x-www-form-urlencoded');
    expect(login.request.body).toContain('username=recepcion');
    expect(login.request.body).toContain('password=secreto123');
    login.flush({ access_token: 'jwt-123', token_type: 'bearer', expires_in: 86400 });

    http.expectOne(`${API}/archivo-cajas/`).flush({ total: 0, items: [] });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(localStorage.getItem('access_token')).toBe('jwt-123');
    expect(el.querySelector('#box-title')).toBeTruthy();
  });

  it('guarda una caja y conserva el código al editar el contenido', async () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    http.expectOne(`${API}/archivo-cajas/`).flush({ total: 0, items: [] });

    const el = fixture.nativeElement as HTMLElement;
    const titulo = el.querySelector<HTMLInputElement>('#box-title')!;
    titulo.value = 'Caja prueba';
    titulo.dispatchEvent(new Event('input'));
    const contenido = el.querySelector<HTMLTextAreaElement>('#box-content')!;
    contenido.value = 'Contenido inicial';
    contenido.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonWithText(el, 'Guardar caja').click();
    const crear = http.expectOne(`${API}/archivo-cajas/`);
    expect(crear.request.method).toBe('POST');
    const caja = {
      id: 7,
      codigo: 'CAJA-2026-000007',
      token_publico: 'token-opaco',
      titulo: 'Caja prueba',
      contenido: 'Contenido inicial',
      activo: true,
      created_at: '2026-12-01T12:00:00Z',
      updated_at: '2026-12-01T12:00:00Z',
    };
    crear.flush(caja);
    http.expectOne(`${API}/archivo-cajas/`).flush({ total: 1, items: [caja] });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.querySelector('.preview-panel .type-badge')?.textContent).toContain(caja.codigo);

    buttonWithText(el, 'Códigos generados').click();
    http.expectOne(`${API}/archivo-cajas/`).flush({ total: 1, items: [caja] });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.record-code')?.textContent).toContain(caja.codigo);

    buttonWithText(el, 'Editar contenido').click();
    fixture.detectChanges();
    const editar = el.querySelector<HTMLTextAreaElement>('[id="edit-content-7"]')!;
    editar.value = 'Contenido editado';
    editar.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    buttonWithText(el, 'Guardar cambios').click();
    const actualizar = http.expectOne(`${API}/archivo-cajas/7`);
    expect(actualizar.request.method).toBe('PUT');
    expect(actualizar.request.body).toEqual({
      titulo: 'Caja prueba',
      contenido: 'Contenido editado',
    });
    actualizar.flush({ ...caja, contenido: 'Contenido editado' });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el.querySelector('.record-code')?.textContent).toContain(caja.codigo);
    expect(el.querySelector('.record-content')?.textContent).toContain('Contenido editado');
  });
});
