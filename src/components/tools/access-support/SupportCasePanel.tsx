// SupportCasePanel.tsx — La persona con la que se está hablando, en el orden de la llamada:
// teléfono → qué le pasa y qué hacer → confirmar que es el titular → herramientas → cómo terminó.

import { useState } from 'react';
import { ArrowRight, Copy, MessageCircle, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useSupportCase, useUpdateSupportCase } from '@/hooks/useAccessSupport';
import {
  STATUS_LABEL,
  dateTime,
  longDate,
  problemSentence,
  stepInfo,
  supportWhatsAppUrl,
  timeAgo,
  timelineText,
} from '@/lib/accessSupport';
import { getApiErrorMessage } from '@/lib/apiError';
import { displayPhone } from '@/lib/phone';
import { cn } from '@/lib/utils';
import type { SupportCaseDetail } from '@/types/accessSupport';
import { SupportCallResult } from './SupportCallResult';
import { SupportTools } from './SupportTools';

interface Props {
  customerId: string;
  now: number;
  /** null = no hay otra persona después de esta. */
  onNext: (() => void) | null;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  );
}

export function SupportCasePanel({ customerId, now, onNext }: Props) {
  const { data, isPending, error, refetch } = useSupportCase(customerId);
  return (
    <div className="h-full overflow-y-auto">
      {data ? (
        <PanelBody item={data} now={now} onNext={onNext} />
      ) : isPending ? (
        <div className="space-y-4 p-6">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        <div className="space-y-3 p-6">
          <p className="text-sm">{getApiErrorMessage(error, 'No se pudo abrir el caso.')}</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Intentar de nuevo
          </Button>
        </div>
      )}
    </div>
  );
}

function PanelBody({ item: c, now, onNext }: { item: SupportCaseDetail } & Omit<Props, 'customerId'>) {
  const [confirmed, setConfirmed] = useState(false);
  const update = useUpdateSupportCase(c.customerId);
  const step = stepInfo(c.suggestedStep);
  const whatsApp = supportWhatsAppUrl(c);
  const place = [c.branchName, c.countryCode].filter(Boolean).join(' · ');

  const toggleUrgent = async () => {
    try {
      await update.mutateAsync({ urgent: !c.urgent });
      toast.success(c.urgent ? 'Ya no está marcado como urgente' : 'Marcado como urgente');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'No se pudo guardar. Inténtalo de nuevo.'));
    }
  };

  const copyPhone = async () => {
    try {
      await navigator.clipboard.writeText(c.whatsappNumber ?? '');
      toast.success('Número copiado');
    } catch {
      toast.error('No se pudo copiar el número.');
    }
  };
  const openWhatsApp = async (url: string) => {
    const result = await window.toniclife.shell.openExternal(url);
    if (!result.ok) toast.error('No se pudo abrir WhatsApp.');
  };

  return (
    <div className="@container p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold wrap-anywhere">{c.name}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            #{c.customerNumber}
            {place && ` · ${place}`}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant="outline">{STATUS_LABEL[c.status]}</Badge>
            {c.reopened && <Badge variant="warning">Volvió a fallar</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {c.whatsappNumber ? (
            <Button title="Copiar el número" onClick={() => void copyPhone()}>
              <Copy /> {displayPhone(c.whatsappNumber)}
            </Button>
          ) : (
            <Badge variant="warning">{c.phone ? `Teléfono incompleto: ${c.phone}` : 'Sin teléfono'}</Badge>
          )}
          {whatsApp && (
            <Button
              variant="outline"
              title="Abre WhatsApp con las instrucciones escritas"
              onClick={() => void openWhatsApp(whatsApp)}
            >
              <MessageCircle /> WhatsApp
            </Button>
          )}
          <Button
            variant={c.urgent ? 'destructive' : 'outline'}
            aria-pressed={c.urgent}
            disabled={update.isPending}
            onClick={() => void toggleUrgent()}
          >
            <TriangleAlert /> {c.urgent ? 'Urgente' : 'Marcar urgente'}
          </Button>
          <Button variant="ghost" disabled={!onNext} onClick={onNext ?? undefined}>
            Siguiente persona <ArrowRight />
          </Button>
        </div>
      </header>

      <div className="mt-6 grid gap-x-10 gap-y-8 @4xl:grid-cols-[3fr_2fr]">
        <div className="space-y-8">
          <Section title="Qué le pasa">
            <p className="text-sm">
              {problemSentence(c)}
              {c.problemAt && (
                <span className="text-muted-foreground">
                  {' '}
                  {timeAgo(c.problemAt, now).replace(/^h/, 'H')}
                  {c.tries > 1 ? `, ${c.tries} intentos.` : '.'}
                </span>
              )}
            </p>
            {c.reason && c.problem !== 'manual' && <p className="text-sm text-muted-foreground">Anotado: {c.reason}</p>}
            {c.status !== 'done' && (
              <div className="rounded-lg bg-primary/10 p-4">
                <p className="font-medium">{step.title}</p>
                <p className="mt-1 text-sm">{step.detail}</p>
              </div>
            )}
          </Section>

          <Section title="Confirma que es el titular">
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact label="Nombre completo">{c.name}</Fact>
              <Fact label="Fecha de nacimiento">
                {c.identity.birthDate ? longDate(c.identity.birthDate.slice(0, 10)) : 'No registrada'}
              </Fact>
              <Fact label="Última compra">
                {c.identity.lastPurchaseAt
                  ? [longDate(c.identity.lastPurchaseAt), c.identity.lastPurchaseBranch].filter(Boolean).join(', ')
                  : 'Sin compras'}
              </Fact>
            </dl>
            <p className="text-sm text-muted-foreground">Pídele sus datos; no se los leas tú.</p>
            <div className="flex items-center gap-2">
              <Checkbox
                id="support-identity"
                checked={confirmed}
                onCheckedChange={(checked) => setConfirmed(checked === true)}
              />
              <Label htmlFor="support-identity">Ya confirmé que hablo con el titular</Label>
            </div>
          </Section>

          <Section title="Herramientas">
            {!confirmed && (
              <p className="text-sm text-muted-foreground">Se activan al confirmar que hablas con el titular.</p>
            )}
            <SupportTools item={c} confirmed={confirmed} />
          </Section>
        </div>

        <div className="space-y-8">
          <Section title="¿Cómo terminó la llamada?">
            <SupportCallResult item={c} />
          </Section>

          <Section title="Historial">
            {c.timeline.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin movimientos en los últimos 30 días.</p>
            ) : (
              <ol className="max-h-96 space-y-3 overflow-y-auto pr-2">
                {c.timeline.map((entry, i) => {
                  const text = timelineText(entry);
                  return (
                    <li
                      key={`${entry.at}-${entry.type}-${i}`}
                      className={cn('border-l-2 pl-3 text-sm', text.byPerson ? 'border-l-border' : 'border-l-primary')}
                    >
                      <p className="font-medium">{text.title}</p>
                      {text.detail && <p className="whitespace-pre-line wrap-anywhere">{text.detail}</p>}
                      <p className="text-xs text-muted-foreground">
                        {dateTime(entry.at)}
                        {entry.by && ` · ${entry.by}`}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
