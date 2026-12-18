// AccessSupportTool.tsx — Soporte de acceso (Call Center, 16-dic-2026): a quién llamar porque no
// ha podido entrar a su cuenta, qué le pasa y cómo resolverlo en la misma llamada. Es la misma
// lista que Admin › Soporte de acceso: lo que se hace aquí se ve allá y al revés.

import { useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSupportCases } from '@/hooks/useAccessSupport';
import { PROBLEM_FILTERS, PROBLEM_LABEL, VIEW_TABS, isModulePending, nextCaseId } from '@/lib/accessSupport';
import { getApiErrorMessage } from '@/lib/apiError';
import type { SupportProblem } from '@/types/accessSupport';
import { AddSupportCaseDialog } from './AddSupportCaseDialog';
import { SupportCasePanel } from './SupportCasePanel';
import { SupportCaseRow } from './SupportCaseRow';

const PAGE_SIZE = 25;
const SEARCH_DELAY_MS = 300;

export function AccessSupportTool() {
  const [tab, setTab] = useState(VIEW_TABS[0]);
  const [problem, setProblem] = useState<SupportProblem | 'all'>('all');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  /** La persona abierta y su lugar en la lista, para saber quién sigue cuando salga de ella. */
  const [selected, setSelected] = useState<{ id: string; index: number } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(search.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  // «Hace 5 min» y «Toca llamarle» dependen de la hora.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const list = useSupportCases({
    view: tab.view,
    problem: problem === 'all' ? undefined : problem,
    search: term || undefined,
    page,
    limit: PAGE_SIZE,
  });
  const rows = list.data?.data ?? [];
  const summary = list.data?.summary;
  const totalPages = list.data?.totalPages ?? 1;
  const filtered = problem !== 'all' || !!term;
  const nextId = selected ? nextCaseId(rows.map((r) => r.customerId), selected.id, selected.index) : null;

  if (isModulePending(list.error)) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        Soporte de acceso todavía no está activado. Avisa a Sistemas.
      </p>
    );
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-[22rem_1fr]">
      <aside className="flex min-h-0 flex-col border-r border-border bg-background">
        <div className="space-y-2 border-b border-border p-3">
          <Tabs
            value={tab.view}
            onValueChange={(view) => {
              setTab(VIEW_TABS.find((t) => t.view === view) ?? VIEW_TABS[0]);
              setPage(1);
              setSelected(null);
            }}
          >
            <TabsList className="grid w-full grid-cols-2 gap-1">
              {VIEW_TABS.map((t) => (
                <TabsTrigger key={t.view} value={t.view}>
                  {t.label}
                  {summary && <span className="tabular-nums text-muted-foreground">{summary[t.count]}</span>}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Número, nombre, correo o teléfono"
              aria-label="Buscar en la lista"
              maxLength={80}
              className="pl-9"
            />
          </div>
          <div className="flex gap-2">
            <Select
              value={problem}
              onValueChange={(value) => {
                setProblem(value as SupportProblem | 'all');
                setPage(1);
              }}
            >
              <SelectTrigger className="min-w-0 flex-1" aria-label="Filtrar por problema">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los problemas</SelectItem>
                {PROBLEM_FILTERS.map((p) => (
                  <SelectItem key={p} value={p}>
                    {PROBLEM_LABEL[p]}
                    {summary ? ` (${summary.byProblem[p]})` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={() => setAdding(true)} title="Agregar a alguien que pidió ayuda">
              <Plus /> Agregar
            </Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.isPending ? (
            <div className="space-y-4 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : list.isError && !list.data ? (
            <div className="space-y-3 p-4">
              <p className="text-sm">{getApiErrorMessage(list.error, 'No se pudo cargar la lista.')}</p>
              <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
                Intentar de nuevo
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              {filtered ? 'Nadie coincide con lo que buscas en esta pestaña.' : tab.empty}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((row, index) => (
                <li key={row.customerId}>
                  <SupportCaseRow
                    item={row}
                    now={now}
                    selected={row.customerId === selected?.id}
                    onSelect={() => setSelected({ id: row.customerId, index })}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-sm text-muted-foreground">
            <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Anterior
            </Button>
            <span className="tabular-nums">
              {page} de {totalPages}
            </span>
            <Button variant="ghost" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
              Siguiente
            </Button>
          </div>
        )}
      </aside>

      <main className="min-h-0 bg-background">
        {selected ? (
          <SupportCasePanel
            key={selected.id}
            customerId={selected.id}
            now={now}
            onNext={
              nextId
                ? () => setSelected({ id: nextId, index: Math.max(0, rows.findIndex((r) => r.customerId === nextId)) })
                : null
            }
          />
        ) : (
          <div className="grid h-full place-items-center p-8 text-center text-muted-foreground">
            Elige a una persona de la lista para ver qué le pasa y cómo ayudarle.
          </div>
        )}
      </main>

      <AddSupportCaseDialog
        open={adding}
        onOpenChange={setAdding}
        onAdded={(added) => {
          setAdding(false);
          setSelected({ id: added.customerId, index: 0 });
        }}
      />
    </div>
  );
}
