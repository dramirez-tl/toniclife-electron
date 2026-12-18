// SupportTools.tsx — Lo que se puede hacer en la llamada: corregir correo y WhatsApp, mandar el
// enlace o el código y quitar el bloqueo. Nada se habilita hasta confirmar que habla el titular.

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useSendSupportCode,
  useSendSupportLink,
  useUnlockSupportAccount,
  useUpdateSupportContact,
} from '@/hooks/useAccessSupport';
import { dateTime, isLocked, stepInfo, toolBlock } from '@/lib/accessSupport';
import { getApiErrorMessage } from '@/lib/apiError';
import type { SupportCaseDetail } from '@/types/accessSupport';

interface ContactFieldProps {
  id: string;
  label: string;
  current: string | null;
  type: 'email' | 'tel';
  placeholder: string;
  disabled: boolean;
  saving: boolean;
  onSave: (value: string) => Promise<boolean>;
}

/** Muestra el dato y, al tocar «Corregir», el campo para cambiarlo. */
function ContactField({ id, label, current, type, placeholder, disabled, saving, onSave }: ContactFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-sm text-muted-foreground wrap-anywhere">{current ?? 'No tiene registrado'}</p>
        </div>
        <Button variant="outline" size="sm" disabled={disabled} onClick={() => setDraft(current ?? '')}>
          {current ? 'Corregir' : 'Registrar'}
        </Button>
      </div>
    );
  }
  return (
    <form
      className="space-y-1.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await onSave(draft.trim())) setDraft(null);
      }}
    >
      <Label htmlFor={id}>{label}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          type={type}
          autoComplete="off"
          autoFocus
          maxLength={type === 'email' ? 255 : 20}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="min-w-48 flex-1"
        />
        <Button type="submit" disabled={disabled || saving || !draft.trim() || draft.trim() === current}>
          {saving && <Loader2 className="animate-spin" />}
          Guardar
        </Button>
        <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

interface ToolRowProps {
  title: string;
  detail: string;
  action: string;
  suggested: boolean;
  disabled: boolean;
  pending: boolean;
  onClick: () => void;
}

function ToolRow({ title, detail, action, suggested, disabled, pending, onClick }: ToolRowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-48 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      <Button size="sm" variant={suggested ? 'default' : 'outline'} disabled={disabled || pending} onClick={onClick}>
        {pending && <Loader2 className="animate-spin" />}
        {action}
      </Button>
    </div>
  );
}

export function SupportTools({ item: c, confirmed }: { item: SupportCaseDetail; confirmed: boolean }) {
  const contact = useUpdateSupportContact(c.customerId);
  const link = useSendSupportLink(c.customerId);
  const code = useSendSupportCode(c.customerId);
  const unlock = useUnlockSupportAccount(c.customerId);
  const suggested = stepInfo(c.suggestedStep).tool;

  const run = async (action: () => Promise<unknown>, done: string, failed: string): Promise<boolean> => {
    try {
      await action();
      toast.success(done);
      return true;
    } catch (err) {
      toast.error(getApiErrorMessage(err, failed));
      return false;
    }
  };

  const linkBlock = toolBlock(c, 'link');
  const codeBlock = toolBlock(c, 'code');
  const linkDetail =
    linkBlock ??
    (c.account.linkExpiresAt
      ? `Ya tiene uno (sirve hasta el ${dateTime(c.account.linkExpiresAt)}). Si mandas otro, usa el más reciente.`
      : 'Le llega a su correo. Crea su contraseña y entra, sin código.');
  const codeDetail =
    codeBlock ??
    (c.account.codeSentAt
      ? `Ya se le mandó uno (${dateTime(c.account.codeSentAt)}). Si mandas otro, el anterior deja de servir.`
      : 'Le llega a su correo. Lo escribe en la pantalla «Escribe tu código».');

  return (
    <div className="space-y-4 divide-y divide-border *:not-last:pb-4">
      <ContactField
        id="support-email"
        label="Correo"
        current={c.email}
        type="email"
        placeholder="nombre@correo.com"
        disabled={!confirmed}
        saving={contact.isPending}
        onSave={(email) =>
          run(
            () => contact.mutateAsync({ email }),
            'Correo guardado. Ahora mándale el enlace para crear su contraseña.',
            'No se pudo guardar el correo.',
          )
        }
      />
      <ContactField
        id="support-phone"
        label="Celular con WhatsApp"
        current={c.phone}
        type="tel"
        placeholder="10 dígitos"
        disabled={!confirmed}
        saving={contact.isPending}
        onSave={(phone) =>
          run(() => contact.mutateAsync({ phone }), 'WhatsApp guardado', 'No se pudo guardar el teléfono.')
        }
      />
      <ToolRow
        title="Enlace para crear su contraseña"
        detail={linkDetail}
        action={c.account.linkExpiresAt ? 'Mandar otro' : 'Mandar enlace'}
        suggested={suggested === 'link'}
        disabled={!confirmed || !!linkBlock}
        pending={link.isPending}
        onClick={() =>
          void run(() => link.mutateAsync(), 'Enlace enviado a su correo', 'No se pudo mandar el enlace.')
        }
      />
      <ToolRow
        title="Código de 6 dígitos"
        detail={codeDetail}
        action="Mandar código"
        suggested={suggested === 'code'}
        disabled={!confirmed || !!codeBlock}
        pending={code.isPending}
        onClick={() =>
          void run(() => code.mutateAsync(), 'Código enviado a su correo', 'No se pudo mandar el código.')
        }
      />
      {isLocked(c) && c.account.lockedUntil && (
        <ToolRow
          title="Cuenta bloqueada"
          detail={`Por varios intentos fallidos. Se quita sola: ${dateTime(c.account.lockedUntil)}`}
          action="Quitar bloqueo"
          suggested={suggested === 'unlock'}
          disabled={!confirmed}
          pending={unlock.isPending}
          onClick={() =>
            void run(() => unlock.mutateAsync(), 'Bloqueo quitado: ya puede intentar de nuevo', 'No se pudo quitar el bloqueo.')
          }
        />
      )}
    </div>
  );
}
