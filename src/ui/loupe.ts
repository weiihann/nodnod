export type LoupeBadgeTone = 'neutral' | 'positive' | 'warning' | 'danger' | 'accent';

export interface LoupeLine {
  readonly label: string;
  readonly value: string;
}

export interface LoupePayload {
  readonly key: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly badge: string;
  readonly badgeTone: LoupeBadgeTone;
  readonly lines: readonly LoupeLine[];
  readonly hint: string;
}

const VIEWPORT_MARGIN = 12;
const POINTER_OFFSET = 16;

export class LoupeController {
  private readonly root: HTMLElement;
  private readonly eyebrowEl: HTMLElement;
  private readonly badgeEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly linesEl: HTMLDListElement;
  private readonly hintEl: HTMLElement;
  private lastKey: string | null = null;
  private visible = false;
  private cachedWidth = 268;
  private cachedHeight = 140;
  private lastClientX = Number.NaN;
  private lastClientY = Number.NaN;
  private lastViewportW = 0;
  private lastViewportH = 0;

  constructor(container: HTMLElement) {
    this.root = container;
    this.root.replaceChildren();

    const cornerClasses = [
      'loupe-corner loupe-corner-tl',
      'loupe-corner loupe-corner-tr',
      'loupe-corner loupe-corner-bl',
      'loupe-corner loupe-corner-br',
    ] as const;

    for (const className of cornerClasses) {
      const corner = document.createElement('span');
      corner.className = className;
      corner.setAttribute('aria-hidden', 'true');
      this.root.appendChild(corner);
    }

    const head = document.createElement('div');
    head.className = 'loupe-head';

    this.eyebrowEl = document.createElement('span');
    this.eyebrowEl.className = 'loupe-eyebrow';

    this.badgeEl = document.createElement('span');
    this.badgeEl.className = 'loupe-badge';

    head.append(this.eyebrowEl, this.badgeEl);

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'loupe-title';

    this.linesEl = document.createElement('dl');
    this.linesEl.className = 'loupe-lines';

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'loupe-hint';

    this.root.append(head, this.titleEl, this.linesEl, this.hintEl);
    this.hide();
  }

  show(payload: LoupePayload, clientX: number, clientY: number): void {
    const contentChanged = this.lastKey !== payload.key;
    if (contentChanged) {
      this.lastKey = payload.key;
      this.eyebrowEl.textContent = payload.eyebrow;
      this.badgeEl.textContent = payload.badge;
      this.badgeEl.dataset.tone = payload.badgeTone;
      this.titleEl.textContent = payload.title;
      this.hintEl.textContent = payload.hint;

      const fragment = document.createDocumentFragment();
      for (const line of payload.lines) {
        const row = document.createElement('div');
        row.className = 'loupe-line';

        const dt = document.createElement('dt');
        dt.textContent = line.label;

        const dd = document.createElement('dd');
        dd.textContent = line.value;

        row.append(dt, dd);
        fragment.appendChild(row);
      }
      this.linesEl.replaceChildren(fragment);
    }

    const becameVisible = !this.visible;
    if (becameVisible) {
      this.visible = true;
      this.root.hidden = false;
      this.root.setAttribute('aria-hidden', 'false');
    }

    if (contentChanged || becameVisible) {
      this.cachedWidth = this.root.offsetWidth || 268;
      this.cachedHeight = this.root.offsetHeight || 140;
      this.lastClientX = Number.NaN;
      this.lastClientY = Number.NaN;
    }

    this.move(clientX, clientY);
  }

  move(clientX: number, clientY: number): void {
    if (!this.visible) {
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (
      clientX === this.lastClientX &&
      clientY === this.lastClientY &&
      vw === this.lastViewportW &&
      vh === this.lastViewportH
    ) {
      return;
    }

    if (vw !== this.lastViewportW || vh !== this.lastViewportH) {
      this.cachedWidth = this.root.offsetWidth || this.cachedWidth;
      this.cachedHeight = this.root.offsetHeight || this.cachedHeight;
    }

    this.lastClientX = clientX;
    this.lastClientY = clientY;
    this.lastViewportW = vw;
    this.lastViewportH = vh;

    const width = this.cachedWidth;
    const height = this.cachedHeight;

    let x = clientX + POINTER_OFFSET;
    let y = clientY + POINTER_OFFSET;

    if (x + width + VIEWPORT_MARGIN > vw) {
      x = clientX - width - POINTER_OFFSET;
    }
    if (y + height + VIEWPORT_MARGIN > vh) {
      y = clientY - height - POINTER_OFFSET;
    }

    const clampedX = Math.max(VIEWPORT_MARGIN, Math.min(vw - width - VIEWPORT_MARGIN, x));
    const clampedY = Math.max(VIEWPORT_MARGIN, Math.min(vh - height - VIEWPORT_MARGIN, y));

    this.root.style.transform = `translate3d(${Math.round(clampedX)}px, ${Math.round(clampedY)}px, 0)`;
  }

  hide(): void {
    this.visible = false;
    this.lastKey = null;
    this.lastClientX = Number.NaN;
    this.lastClientY = Number.NaN;
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
  }

  isVisible(): boolean {
    return this.visible;
  }
}
