import { Component, OnInit, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CityRef } from '../../core/place-discovery';
import { CitySearchResult, CityService } from '../../core/city.service';

/** Panel para cambiar la ciudad que se explora. */
@Component({
  selector: 'mq-city-picker',
  imports: [FormsModule],
  template: `
    <div class="backdrop" (click)="closed.emit()">
      <div class="picker card" (click)="$event.stopPropagation()" role="dialog" aria-label="Cambiar ciudad">
        <div class="picker-head">
          <h2>🌎 Cambiar ciudad</h2>
          <button class="x" (click)="closed.emit()" aria-label="Cerrar">✕</button>
        </div>

        <input
          class="search"
          [ngModel]="query()"
          (ngModelChange)="onQuery($event)"
          placeholder="Busca una ciudad: Quito, Guayaquil, Lima…"
          autofocus
        />

        <div class="lists">
          @if (cities.detected(); as mine) {
            <button class="row mine" [class.on]="!cities.browsing()" (click)="pickMine()">
              <span class="row-icon">📍</span>
              <span class="row-text"><strong>Mi ubicación</strong><small>{{ mine.name }}{{ mine.country ? ', ' + mine.country : '' }}</small></span>
              @if (!cities.browsing()) {
                <span class="tick">✓</span>
              }
            </button>
          }

          @if (query().trim().length >= 2) {
            <h3>Resultados</h3>
            @if (searching()) {
              <p class="muted pad">Buscando…</p>
            } @else if (!results().length) {
              <p class="muted pad">No encontramos ciudades con ese nombre.</p>
            }
            @for (r of results(); track r.label) {
              <button class="row" (click)="pick(r)">
                <span class="row-icon">🏙️</span>
                <span class="row-text"><strong>{{ r.name }}</strong><small>{{ r.label }}</small></span>
              </button>
            }
          }

          <h3>Ciudades con lugares</h3>
          @for (c of cities.knownCities(); track c.name + c.country) {
            <button class="row" [class.on]="isCurrent(c)" (click)="pick(c)">
              <span class="row-icon">🗺️</span>
              <span class="row-text"><strong>{{ c.name }}</strong><small>{{ c.country }} · {{ c.places }} lugares</small></span>
              @if (isCurrent(c)) {
                <span class="tick">✓</span>
              }
            </button>
          } @empty {
            <p class="muted pad">Aún no hay otras ciudades. ¡Busca una para descubrir sus lugares!</p>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 3000;
      background: rgba(5, 15, 20, 0.55);
      display: grid;
      place-items: center;
      padding: 16px;
    }
    .picker {
      width: min(460px, 100%);
      max-height: min(640px, 90dvh);
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 18px;
    }
    .picker-head { display: flex; justify-content: space-between; align-items: center; h2 { margin: 0; font-size: 1.4rem; } }
    .x { border: none; background: var(--bg); color: var(--text); width: 34px; height: 34px; border-radius: 50%; cursor: pointer; }
    .search { font-size: 1rem; padding: 12px 14px; border-radius: 14px; }
    .lists { overflow: auto; display: flex; flex-direction: column; gap: 4px; margin: 0 -6px; padding: 0 6px; }
    h3 { margin: 10px 0 4px; font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    .row {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      text-align: left;
      padding: 10px;
      border: 1px solid transparent;
      border-radius: 12px;
      background: none;
      color: var(--text);
      font: inherit;
      cursor: pointer;
      &:hover { background: var(--bg); }
      &.on { border-color: var(--coral); background: color-mix(in srgb, var(--coral) 8%, var(--surface)); }
    }
    .mine { background: var(--sea-soft); }
    .row-icon { font-size: 1.4rem; }
    .row-text { flex: 1; display: flex; flex-direction: column; min-width: 0;
      small { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } }
    .tick { color: var(--coral); font-weight: 800; }
    .pad { margin: 4px 10px; }
  `,
})
export class CityPicker implements OnInit {
  protected readonly cities = inject(CityService);
  readonly closed = output<void>();

  protected readonly query = signal('');
  protected readonly results = signal<CitySearchResult[]>([]);
  protected readonly searching = signal(false);
  private timer?: ReturnType<typeof setTimeout>;
  private lastQuery = '';

  ngOnInit(): void {
    this.cities.loadKnownCities();
  }

  protected isCurrent(c: CityRef): boolean {
    const cur = this.cities.city();
    return !!cur && cur.name === c.name && cur.country === c.country;
  }

  protected onQuery(q: string): void {
    this.query.set(q);
    clearTimeout(this.timer);
    if (q.trim().length < 2) {
      this.results.set([]);
      return;
    }
    this.searching.set(true);
    // Nominatim pide como máximo 1 búsqueda por segundo
    this.timer = setTimeout(async () => {
      this.lastQuery = q;
      try {
        const r = await this.cities.search(q);
        if (this.lastQuery === q) this.results.set(r);
      } catch {
        this.results.set([]);
      } finally {
        if (this.lastQuery === q) this.searching.set(false);
      }
    }, 700);
  }

  protected pick(c: CityRef): void {
    const mine = this.cities.detected();
    if (mine && mine.name === c.name && mine.country === c.country) this.cities.backToMine();
    else this.cities.browse(c);
    this.closed.emit();
  }

  protected pickMine(): void {
    this.cities.backToMine();
    this.closed.emit();
  }
}
