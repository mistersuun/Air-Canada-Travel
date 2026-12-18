import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { QR_MAX_CHARS, QrLinkComponent } from './qr-link.component';

async function render(url: string) {
  const f = TestBed.createComponent(QrLinkComponent);
  f.componentRef.setInput('url', url);
  f.componentRef.setInput('note', 'Anyone who scans this code can see it.');
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  el.querySelector<HTMLButtonElement>('[data-qr-toggle]')!.click();
  for (let i = 0; i < 30 && !el.querySelector('[data-qr-code], [data-qr-large]'); i++) {
    await new Promise(r => setTimeout(r, 20));
    f.detectChanges();
  }
  f.detectChanges();
  return el;
}

describe('QrLinkComponent', () => {
  it('draws the link as an SVG QR on a white box, with the link text and the note below', async () => {
    const url = 'https://routes.example/g/abc#key=secret';
    const el = await render(url);
    const code = el.querySelector('[data-qr-code]')!;
    expect(code.querySelector('svg')).toBeTruthy();
    expect(el.querySelector('[data-qr-link]')?.textContent).toContain(url);
    expect(el.querySelector('[data-qr-note]')?.textContent).toContain('Anyone who scans');
    expect(el.querySelector('[data-qr-toggle]')?.textContent?.trim()).toBe('Hide QR code');
  });

  it('clears the old code when the link changes, and draws the new one', async () => {
    const f = TestBed.createComponent(QrLinkComponent);
    f.componentRef.setInput('url', 'https://routes.example/g/one');
    f.componentRef.setInput('note', 'n');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('[data-qr-toggle]')!.click();
    for (let i = 0; i < 30 && !el.querySelector('[data-qr-code]'); i++) { await new Promise(r => setTimeout(r, 20)); f.detectChanges(); }
    const first = el.querySelector('[data-qr-code]')!.innerHTML;
    f.componentRef.setInput('url', 'https://routes.example/g/two-is-a-different-link');
    f.detectChanges();
    expect(el.querySelector('[data-qr-code]')).toBeNull();   // never the old code above the new link text
    expect(el.querySelector('[data-qr-link]')?.textContent).toContain('two-is-a-different-link');
    for (let i = 0; i < 30 && !el.querySelector('[data-qr-code]'); i++) { await new Promise(r => setTimeout(r, 20)); f.detectChanges(); }
    expect(el.querySelector('[data-qr-code]')!.innerHTML).not.toBe(first);
  });

  it('says so instead of drawing a code too dense to scan', async () => {
    const el = await render('https://routes.example/t#' + 'x'.repeat(QR_MAX_CHARS));
    expect(el.querySelector('[data-qr-code]')).toBeNull();
    expect(el.querySelector('[data-qr-large]')?.textContent).toContain('too long');
  });
});
