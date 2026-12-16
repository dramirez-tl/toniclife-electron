// SupportCaseRow.tsx — Una persona en la lista de llamadas.

import { Clock, Phone, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { OUTCOME_LABEL, PROBLEM_LABEL, dateTime, isFollowUpDue, timeAgo } from '@/lib/accessSupport';
import { cn } from '@/lib/utils';
import type { SupportCase } from '@/types/accessSupport';

interface Props {
  item: SupportCase;
  selected: boolean;
  now: number;
  onSelect: () => void;
}

export function SupportCaseRow({ item: c, selected, now, onSelect }: Props) {
  const due = isFollowUpDue(c, now);
  const place = c.branchName ?? c.countryCode;
  const when = c.status === 'done' ? c.closedAt : c.problemAt;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'block w-full border-l-4 border-l-transparent px-4 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none',
        selected && 'border-l-primary bg-primary/10 hover:bg-primary/10',
      )}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 truncate font-medium text-foreground">{c.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(when, now)}</span>
      </span>
      <span className="mt-0.5 block truncate text-sm text-muted-foreground">
        #{c.customerNumber}
        {place ? ` · ${place}` : ''}
      </span>
      <span className="mt-2 flex flex-wrap items-center gap-1.5">
        {c.urgent && c.status !== 'done' && (
          <Badge variant="destructive">
            <TriangleAlert /> Urgente
          </Badge>
        )}
        <Badge variant="info">{PROBLEM_LABEL[c.problem]}</Badge>
        {c.enteredAfter && <Badge variant="outline">Entró por su cuenta</Badge>}
        {c.reopened && <Badge variant="warning">Volvió a fallar</Badge>}
        {!c.phone && <Badge variant="warning">Sin teléfono</Badge>}
        {!c.email && <Badge variant="warning">Sin correo</Badge>}
      </span>
      {(c.callAttempts > 0 || (c.followUpAt && c.status !== 'done')) && (
        <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {c.callAttempts > 0 && (
            <span className="inline-flex items-center gap-1">
              <Phone className="size-3.5 shrink-0" />
              {c.callAttempts === 1 ? '1 llamada' : `${c.callAttempts} llamadas`}
              {c.lastCallOutcome ? ` · ${OUTCOME_LABEL[c.lastCallOutcome]}` : ''}
            </span>
          )}
          {c.followUpAt && c.status !== 'done' && (
            <span className={cn('inline-flex items-center gap-1', due && 'font-medium text-amber-800')}>
              <Clock className="size-3.5 shrink-0" />
              {due ? 'Toca llamarle: ' : 'Llamar: '}
              {dateTime(c.followUpAt)}
            </span>
          )}
        </span>
      )}
    </button>
  );
}
