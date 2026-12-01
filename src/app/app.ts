import { Component, computed, inject, signal } from '@angular/core';
import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';

import { BoxApiService, type BoxRecord } from './box-api.service';
import { AuthService } from './auth.service';

type View = 'form' | 'list';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly api = inject(BoxApiService);
  private readonly auth = inject(AuthService);

  protected readonly view = signal<View>('form');
  protected readonly title = signal('Caja Cocina - Utensilios');
  protected readonly content = signal('Cuchillos, cucharas, espátulas. Inventario: 24 piezas. Frágil.');

  protected readonly current = signal<BoxRecord | null>(null);
  protected readonly qrDataUrl = signal<string | null>(null);
  protected readonly barcodeDataUrl = signal<string | null>(null);

  protected readonly boxes = signal<BoxRecord[]>([]);
  protected readonly total = signal(0);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly busy = signal(false);
  protected readonly downloadingId = signal<number | null>(null);

  protected readonly error = signal<string | null>(null);
  protected readonly barcodeWarning = signal<string | null>(null);

  // Sesión: login mínimo contra POST /auth/login (mismo endpoint de medicalapp).
  protected readonly hasToken = signal(this.auth.hasToken());
  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly loggingIn = signal(false);
  protected readonly loginError = signal<string | null>(null);

  protected readonly editingId = signal<number | null>(null);
  protected readonly editTitle = signal('');
  protected readonly editContent = signal('');

  protected readonly canSave = computed(
    () => Boolean(this.title().trim() && this.content().trim()) && !this.saving(),
  );
  protected readonly canSaveEdit = computed(
    () => Boolean(this.editTitle().trim() && this.editContent().trim()),
  );
  protected readonly barcodeValue = computed(() => {
    const caja = this.current();
    return caja ? this.sanitizeForBarcode(caja.codigo) : '—';
  });
  protected readonly qrUrl = computed(() => {
    const caja = this.current();
    return caja ? this.api.publicUrl(caja.token_publico) : '';
  });

  constructor() {
    if (this.hasToken()) {
      this.loadBoxes();
    }
  }

  // -------------------------------------------------------------------------
  // Sesión
  // -------------------------------------------------------------------------

  protected onUsernameInput(value: string): void {
    this.username.set(value);
  }

  protected onPasswordInput(value: string): void {
    this.password.set(value);
  }

  protected login(): void {
    const username = this.username().trim();
    const password = this.password();
    if (!username || !password) {
      this.loginError.set('Escribe tu usuario y contraseña.');
      return;
    }

    this.loggingIn.set(true);
    this.loginError.set(null);
    this.auth.login(username, password).subscribe({
      next: () => {
        this.loggingIn.set(false);
        this.password.set('');
        this.error.set(null);
        this.hasToken.set(true);
        this.loadBoxes();
      },
      error: (err: { status?: number }) => {
        this.loggingIn.set(false);
        this.loginError.set(
          err?.status === 401
            ? 'Usuario o contraseña incorrectos.'
            : 'No se pudo iniciar sesión. Revisa la conexión con back_sys.',
        );
      },
    });
  }

  protected logout(): void {
    this.auth.logout();
    this.hasToken.set(false);
    this.boxes.set([]);
    this.total.set(0);
    this.current.set(null);
    this.qrDataUrl.set(null);
    this.barcodeDataUrl.set(null);
    this.password.set('');
    this.loginError.set(null);
    this.error.set(null);
    this.barcodeWarning.set(null);
    this.cancelEdit();
    this.view.set('form');
  }

  /** El JWT expiró o fue revocado: se vuelve al login sin perder el formulario. */
  private sessionExpired(): void {
    this.auth.logout();
    this.hasToken.set(false);
    this.boxes.set([]);
    this.total.set(0);
    this.password.set('');
    this.view.set('form');
    this.loginError.set('Tu sesión expiró. Inicia sesión de nuevo.');
  }

  // -------------------------------------------------------------------------
  // Navegación y carga
  // -------------------------------------------------------------------------

  protected showForm(): void {
    this.view.set('form');
    this.error.set(null);
  }

  protected showList(): void {
    this.view.set('list');
    this.error.set(null);
    this.cancelEdit();
    this.loadBoxes();
  }

  protected nuevaCaja(): void {
    this.title.set('');
    this.content.set('');
    this.current.set(null);
    this.qrDataUrl.set(null);
    this.barcodeDataUrl.set(null);
    this.editingId.set(null);
    this.error.set(null);
    this.barcodeWarning.set(null);
    this.view.set('form');
  }

  protected loadBoxes(): void {
    this.loading.set(true);
    this.api.list().subscribe({
      next: (res) => {
        this.boxes.set(res.items);
        this.total.set(res.total);
        this.loading.set(false);
      },
      error: (err: { status?: number }) => {
        this.loading.set(false);
        if (err?.status === 401) {
          this.sessionExpired();
          return;
        }
        this.error.set('No se pudo cargar el archivo de cajas. Revisa la conexión con back_sys.');
      },
    });
  }

  // -------------------------------------------------------------------------
  // Alta: el backend asigna código y token
  // -------------------------------------------------------------------------

  protected onTitleInput(value: string): void {
    this.title.set(value);
  }

  protected onContentInput(value: string): void {
    this.content.set(value);
  }

  protected guardar(): void {
    const titulo = this.title().trim();
    const contenido = this.content().trim();
    if (!titulo || !contenido) {
      this.error.set('Escribe el título y el contenido antes de guardar.');
      return;
    }

    this.saving.set(true);
    this.error.set(null);
    this.api.create({ titulo, contenido }).subscribe({
      next: (caja) => {
        this.current.set(caja);
        this.saving.set(false);
        void this.generateCodes(caja);
        this.loadBoxes();
      },
      error: (err: { status?: number }) => {
        this.saving.set(false);
        if (err?.status === 401) {
          this.sessionExpired();
          return;
        }
        if (err?.status === 403) {
          this.error.set('Tu usuario no tiene permiso de edición. Se requiere rol editor o admin.');
          return;
        }
        this.error.set('No se pudo guardar la caja. Revisa tu sesión y la conexión con back_sys.');
      },
    });
  }

  /** QR apunta al contenido vigente; barras usan el código estable. */
  private async generateCodes(caja: BoxRecord): Promise<void> {
    this.barcodeWarning.set(null);
    try {
      this.qrDataUrl.set(await this.qrData(this.api.publicUrl(caja.token_publico), 560));
    } catch {
      this.qrDataUrl.set(null);
      this.error.set('No se pudo generar el código QR.');
    }
    try {
      this.barcodeDataUrl.set(this.renderBarcode(this.sanitizeForBarcode(caja.codigo)));
    } catch {
      this.barcodeDataUrl.set(null);
      this.barcodeWarning.set('No se pudo generar el código de barras de esta caja.');
    }
  }

  // -------------------------------------------------------------------------
  // Edición: sólo texto, los códigos se conservan
  // -------------------------------------------------------------------------

  protected startEdit(caja: BoxRecord): void {
    this.editingId.set(caja.id);
    this.editTitle.set(caja.titulo);
    this.editContent.set(caja.contenido);
    this.error.set(null);
  }

  protected cancelEdit(): void {
    this.editingId.set(null);
    this.editTitle.set('');
    this.editContent.set('');
  }

  protected onEditTitleInput(value: string): void {
    this.editTitle.set(value);
  }

  protected onEditContentInput(value: string): void {
    this.editContent.set(value);
  }

  protected saveEdit(caja: BoxRecord): void {
    if (!this.canSaveEdit()) {
      this.error.set('El título y el contenido no pueden quedar vacíos.');
      return;
    }

    this.api
      .update(caja.id, {
        titulo: this.editTitle().trim(),
        contenido: this.editContent().trim(),
      })
      .subscribe({
        next: (actualizada) => {
          this.boxes.update((items) =>
            items.map((item) => (item.id === actualizada.id ? actualizada : item)),
          );
          if (this.current()?.id === actualizada.id) {
            // Cambia el texto, no el token ni el código: se conservan las imágenes.
            this.current.set(actualizada);
          }
          this.cancelEdit();
          this.error.set(null);
        },
        error: (err: { status?: number }) => {
          if (err?.status === 401) {
            this.sessionExpired();
            return;
          }
          if (err?.status === 403) {
            this.error.set('Tu usuario no tiene permiso de edición. Se requiere rol editor o admin.');
            return;
          }
          this.error.set('No se pudo guardar el contenido. Revisa tu sesión y vuelve a intentarlo.');
        },
      });
  }

  // -------------------------------------------------------------------------
  // Descarga de etiquetas
  // -------------------------------------------------------------------------

  protected async download(): Promise<void> {
    const caja = this.current();
    if (!caja) {
      this.error.set('Primero guarda la caja para generar sus códigos.');
      return;
    }
    await this.downloadRecord(caja);
  }

  protected async downloadBox(caja: BoxRecord): Promise<void> {
    await this.downloadRecord(caja);
  }

  private async downloadRecord(caja: BoxRecord): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    this.downloadingId.set(caja.id);
    try {
      await Promise.race([
        document.fonts?.ready ?? Promise.resolve(),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
      const dataUrl = await this.renderLabelPng(caja);
      const link = document.createElement('a');
      const safeName =
        (caja.titulo.trim() || caja.codigo || 'etiqueta-caja')
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 48) || 'etiqueta-caja';
      link.href = dataUrl;
      link.download = `${safeName}-etiqueta.png`;
      link.click();
    } catch {
      this.error.set('No se pudo descargar la etiqueta. Intenta de nuevo.');
    } finally {
      this.busy.set(false);
      this.downloadingId.set(null);
    }
  }

  protected publicUrl(token: string): string {
    return this.api.publicUrl(token);
  }

  protected formatDate(value: string): string {
    const fecha = new Date(value);
    if (Number.isNaN(fecha.getTime())) return value;
    return new Intl.DateTimeFormat('es-GT', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(fecha);
  }

  // -------------------------------------------------------------------------
  // Generación de imágenes
  // -------------------------------------------------------------------------

  private qrData(payload: string, width: number): Promise<string> {
    return QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width,
      color: { dark: '#1d1a17', light: '#ffffff' },
    });
  }

  /**
   * Code128 only supports ASCII printable characters. `codigo` is generated
   * by the backend, but sanitizing keeps the barcode safe in every case.
   */
  private sanitizeForBarcode(value: string): string {
    return (
      value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 32) || 'CAJA'
    );
  }

  private renderBarcode(value: string): string {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, value, {
      format: 'CODE128',
      displayValue: true,
      background: '#ffffff',
      lineColor: '#1d1a17',
      margin: 10,
      width: 2,
      height: 100,
      fontSize: 18,
      font: 'IBM Plex Mono',
      textMargin: 6,
    });
    return canvas.toDataURL('image/png');
  }

  private renderBarcodeForExport(value: string): string {
    const canvas = document.createElement('canvas');
    JsBarcode(canvas, value, {
      format: 'CODE128',
      displayValue: true,
      background: '#ffffff',
      lineColor: '#1d1a17',
      margin: 16,
      width: 6,
      height: 180,
      fontSize: 26,
      font: 'IBM Plex Mono',
      textMargin: 8,
    });
    return canvas.toDataURL('image/png');
  }

  private async renderLabelPng(caja: BoxRecord): Promise<string> {
    const title = caja.titulo.trim();
    const content = caja.contenido.trim();
    const labelTitle = title || 'Etiqueta de caja';
    const barcodeText = this.sanitizeForBarcode(caja.codigo);

    const qrDataUrl = await this.qrData(this.api.publicUrl(caja.token_publico), 900);
    const barcodeDataUrl = this.renderBarcodeForExport(barcodeText);
    const [qrImg, barcodeImg] = await Promise.all([
      this.loadImage(qrDataUrl),
      this.loadImage(barcodeDataUrl),
    ]);

    const width = 1080;
    const padding = 72;
    const titleSize = 54;
    const bodySize = 30;
    const titleLineHeight = 66;
    const bodyLineHeight = 42;
    const sectionGap = 40;
    const captionLineHeight = 34;

    const measureCanvas = document.createElement('canvas');
    const measureCtx = measureCanvas.getContext('2d');
    if (!measureCtx) throw new Error('Canvas unavailable');

    measureCtx.font = `700 ${titleSize}px Manrope, sans-serif`;
    const titleLines = this.wrapText(measureCtx, labelTitle, width - padding * 2, 2);
    measureCtx.font = `500 ${bodySize}px Manrope, sans-serif`;
    const bodyLines = content ? this.wrapText(measureCtx, content, width - padding * 2, 3) : [];

    const headerHeight =
      padding +
      titleLines.length * titleLineHeight +
      (bodyLines.length ? 12 + bodyLines.length * bodyLineHeight : 0);

    const qrCardPadding = 26;
    const qrSize = 400;
    const qrCardSize = qrSize + qrCardPadding * 2;

    const barcodeMaxWidth = 820;
    const barcodeMaxHeight = 230;
    const barcodeScale = Math.min(
      barcodeMaxWidth / barcodeImg.width,
      barcodeMaxHeight / barcodeImg.height,
    );
    const barcodeDrawWidth = barcodeImg.width * barcodeScale;
    const barcodeDrawHeight = barcodeImg.height * barcodeScale;
    const barcodeCardPadding = 24;
    const barcodeCardWidth = barcodeDrawWidth + barcodeCardPadding * 2;
    const barcodeCardHeight = barcodeDrawHeight + barcodeCardPadding * 2;

    const qrCardY = headerHeight + sectionGap;
    const qrCaptionY = qrCardY + qrCardSize + 14;
    const barcodeCardY = qrCaptionY + captionLineHeight + sectionGap;
    const barcodeCaptionY = barcodeCardY + barcodeCardHeight + 14;
    const footerY = barcodeCaptionY + captionLineHeight + 34;
    const height = footerY + 64;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    // Background
    ctx.fillStyle = '#fffdf9';
    ctx.fillRect(0, 0, width, height);

    // Frame
    ctx.strokeStyle = 'rgba(29,26,23,0.12)';
    ctx.lineWidth = 2;
    this.roundRect(ctx, 24, 24, width - 48, height - 48, 36);
    ctx.stroke();

    // Accent bar
    ctx.fillStyle = '#1f7a6e';
    this.roundRect(ctx, 24, 24, width - 48, 14, 36);
    ctx.fill();
    ctx.fillRect(24, 34, width - 48, 8);

    // Title
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1d1a17';
    ctx.font = `700 ${titleSize}px Manrope, sans-serif`;
    let y = padding;
    for (const line of titleLines) {
      ctx.fillText(line, padding, y);
      y += titleLineHeight;
    }

    // Body
    if (bodyLines.length) {
      y += 12;
      ctx.fillStyle = '#665f57';
      ctx.font = `500 ${bodySize}px Manrope, sans-serif`;
      for (const line of bodyLines) {
        ctx.fillText(line, padding, y);
        y += bodyLineHeight;
      }
    }

    // QR card
    const qrCardX = (width - qrCardSize) / 2;
    this.drawCard(ctx, qrCardX, qrCardY, qrCardSize, qrCardSize);
    ctx.drawImage(qrImg, qrCardX + qrCardPadding, qrCardY + qrCardPadding, qrSize, qrSize);

    // QR caption
    ctx.textAlign = 'center';
    ctx.fillStyle = '#665f57';
    ctx.font = '500 24px "IBM Plex Mono", monospace';
    ctx.fillText('ESCANEA EL QR PARA VER EL CONTENIDO', width / 2, qrCaptionY);

    // Barcode card
    const barcodeCardX = (width - barcodeCardWidth) / 2;
    this.drawCard(ctx, barcodeCardX, barcodeCardY, barcodeCardWidth, barcodeCardHeight);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      barcodeImg,
      barcodeCardX + barcodeCardPadding,
      barcodeCardY + barcodeCardPadding,
      barcodeDrawWidth,
      barcodeDrawHeight,
    );
    ctx.imageSmoothingEnabled = true;

    // Barcode caption
    ctx.fillStyle = '#665f57';
    ctx.font = '500 24px "IBM Plex Mono", monospace';
    ctx.fillText(`CODE128 · ${barcodeText}`, width / 2, barcodeCaptionY);

    // Footer
    ctx.fillStyle = '#9a9288';
    ctx.font = '500 20px "IBM Plex Mono", monospace';
    ctx.fillText(`CAJAQR · ${barcodeText}`, width / 2, footerY);

    ctx.textAlign = 'left';
    return canvas.toDataURL('image/png');
  }

  private drawCard(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    ctx.fillStyle = '#ffffff';
    this.roundRect(ctx, x, y, w, h, 24);
    ctx.fill();
    ctx.strokeStyle = 'rgba(29,26,23,0.1)';
    ctx.lineWidth = 2;
    this.roundRect(ctx, x, y, w, h, 24);
    ctx.stroke();
  }

  private loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
  }

  private wrapText(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxLines: number,
  ): string[] {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return [''];
    const words = normalized.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = this.fitWord(ctx, word, maxWidth);
        if (lines.length === maxLines - 1) break;
      }
    }
    if (lines.length < maxLines && current) lines.push(current);

    const consumed = lines.join(' ').replace(/…$/, '').trim();
    if (normalized.length > consumed.length && lines.length) {
      lines[lines.length - 1] = this.ellipsize(ctx, lines[lines.length - 1], maxWidth);
    }
    return lines.slice(0, maxLines);
  }

  private fitWord(ctx: CanvasRenderingContext2D, word: string, maxWidth: number): string {
    if (ctx.measureText(word).width <= maxWidth) return word;
    let out = word;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    return `${out}…`;
  }

  private ellipsize(ctx: CanvasRenderingContext2D, line: string, maxWidth: number): string {
    let out = line.trim();
    if (ctx.measureText(`${out}…`).width <= maxWidth) return `${out}…`;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
      out = out.slice(0, -1);
    }
    return `${out}…`;
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }
}
