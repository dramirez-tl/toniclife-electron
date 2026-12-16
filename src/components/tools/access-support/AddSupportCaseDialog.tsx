// AddSupportCaseDialog.tsx — Agregar a la lista a alguien que llamó o escribió pidiendo ayuda.

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAddSupportCase } from '@/hooks/useAccessSupport';
import { getApiErrorMessage } from '@/lib/apiError';
import type { SupportCaseDetail } from '@/types/accessSupport';

const EMPTY = { customerNumber: '', reason: '', urgent: false };

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (added: SupportCaseDetail) => void;
}

export function AddSupportCaseDialog({ open, onOpenChange, onAdded }: Props) {
  const [values, setValues] = useState(EMPTY);
  const add = useAddSupportCase();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const added = await add.mutateAsync({
        customerNumber: values.customerNumber,
        reason: values.reason.trim() || undefined,
        urgent: values.urgent || undefined,
      });
      setValues(EMPTY);
      onAdded(added);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'No se pudo agregar. Inténtalo de nuevo.'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Agregar a la lista</DialogTitle>
            <DialogDescription>Para alguien que pidió ayuda para entrar y no aparece en la lista.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="support-number">Número de distribuidor</Label>
            <Input
              id="support-number"
              inputMode="numeric"
              autoComplete="off"
              maxLength={18}
              value={values.customerNumber}
              onChange={(e) => setValues((v) => ({ ...v, customerNumber: e.target.value.replace(/\D/g, '') }))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="support-reason">¿Qué le pasa? (opcional)</Label>
            <Textarea
              id="support-reason"
              maxLength={300}
              rows={3}
              placeholder="Por ejemplo: cambió de correo y no puede entrar"
              value={values.reason}
              onChange={(e) => setValues((v) => ({ ...v, reason: e.target.value }))}
            />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="support-urgent"
              checked={values.urgent}
              onCheckedChange={(checked) => setValues((v) => ({ ...v, urgent: checked === true }))}
            />
            <Label htmlFor="support-urgent">Es urgente</Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!values.customerNumber || add.isPending}>
              {add.isPending && <Loader2 className="animate-spin" />}
              Agregar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
