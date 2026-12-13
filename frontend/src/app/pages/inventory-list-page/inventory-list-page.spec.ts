import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { InventoryListPage } from './inventory-list-page';
import { InventoryApiService } from '../../services/inventory-api.service';
import { InventorySessionSummaryDto } from '../../models/inventory.model';

describe('InventoryListPage', () => {
  const sampleSession: InventorySessionSummaryDto = {
    id: 'session-1',
    title: 'Інвентаризація — Іванчук М.І.',
    scopeMvo: 'Іванчук М.І.',
    scopeSubaccount: '1113',
    status: 'Open',
    createdByName: 'Адміністратор',
    startedAt: '2026-12-13T10:00:00Z',
    completedAt: null,
    totalScans: 4,
    matchedScans: 3,
    outOfScopeScans: 1,
    registeredInScopeAssets: 4,
  };

  const completedSession: InventorySessionSummaryDto = {
    id: 'session-2',
    title: 'Загальна перевірка',
    scopeMvo: null,
    scopeSubaccount: null,
    status: 'Completed',
    createdByName: 'Оператор',
    startedAt: '2026-12-12T09:00:00Z',
    completedAt: '2026-12-12T12:00:00Z',
    totalScans: 10,
    matchedScans: 10,
    outOfScopeScans: 0,
    registeredInScopeAssets: 10,
  };

  function setup(options?: {
    sessions?: InventorySessionSummaryDto[];
    mvos?: { mvo: string; ledgerEntryCount: number }[] | null;
  }) {
    const getSessions = vi
      .fn()
      .mockReturnValue(of(options?.sessions ?? [sampleSession, completedSession]));
    const getMvos = vi.fn().mockReturnValue(of(options?.mvos ?? null));
    const createSession = vi.fn().mockReturnValue(
      of({
        ...sampleSession,
        id: 'new-session-42',
        title: 'Нова перевірка',
      }),
    );

    TestBed.configureTestingModule({
      imports: [InventoryListPage],
      providers: [
        provideRouter([]),
        {
          provide: InventoryApiService,
          useValue: {
            getSessions,
            getMvos,
            createSession,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(InventoryListPage);
    fixture.detectChanges();

    return {
      fixture,
      component: fixture.componentInstance,
      router: TestBed.inject(Router),
      spies: { getSessions, getMvos, createSession },
    };
  }

  it('loads and displays inventory sessions in spreadsheet table', () => {
    const { fixture, spies } = setup();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';

    expect(spies.getSessions).toHaveBeenCalledTimes(1);
    expect(text).toContain('Інвентаризація — Іванчук М.І.');
    expect(text).toContain('Іванчук М.І.');
    expect(text).toContain('1113');
    expect(text).toContain('Триває');
    expect(text).toContain('3');
    expect(text).toContain('/ 4');
    expect(text).toContain('Загальна перевірка');
    expect(text).toContain('Усі МВО');
    expect(text).toContain('Завершено');
    expect(text).toContain('/ 10');
  });

  it('filters sessions by status and search query', () => {
    const { component } = setup();

    expect(component.filteredSessions().length).toBe(2);

    component.setStatusFilter('Completed');
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-2']);

    component.setStatusFilter('all');
    component.setSearchQuery('1113');
    expect(component.filteredSessions().map((s) => s.id)).toEqual(['session-1']);

    component.resetFilters();
    expect(component.filteredSessions().length).toBe(2);
  });

  it('falls back to plain text MVO input when /api/mvos returns null', () => {
    const { fixture, component } = setup({ mvos: null });
    component.openCreateModal();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('select#session-scope-mvo')).toBeNull();
    expect(el.querySelector('input#session-scope-mvo')).not.toBeNull();
  });

  it('renders MVO select dropdown when /api/mvos returns options and auto-suggests title', () => {
    const { fixture, component } = setup({
      mvos: [{ mvo: 'Іванчук М.І.', ledgerEntryCount: 18 }],
    });
    component.openCreateModal();
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('select#session-scope-mvo')).not.toBeNull();

    component.onMvoChange('Іванчук М.І.');
    expect(component.titleInput()).toContain('Інвентаризація — Іванчук М.І.');
  });

  it('creates a session and navigates to /inventory/:id', () => {
    const { component, router, spies } = setup();
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    component.openCreateModal();
    component.onTitleChange('Нова перевірка');
    component.onMvoChange('Іванчук М.І.');
    component.onSubaccountChange('1014');

    component.submitCreateSession(new Event('submit'));

    expect(spies.createSession).toHaveBeenCalledWith({
      title: 'Нова перевірка',
      scopeMvo: 'Іванчук М.І.',
      scopeSubaccount: '1014',
    });
    expect(navSpy).toHaveBeenCalledWith(['/inventory', 'new-session-42']);
  });
});
