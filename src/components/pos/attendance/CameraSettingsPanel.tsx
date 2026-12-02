// «Cámara» del Checador de la caja (2.5.2, igual que en la app de las tabletas):
// elegir cuál cámara usa este equipo y si la vista va como espejo. Se guarda en
// el equipo. El espejo solo cambia lo que se ve: la foto se manda como la ve la
// cámara.

import { Check, RefreshCw, RotateCcw, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { cn } from '@/lib/utils';
import {
  chosenCameraMissing,
  isAutomatic,
  type CameraOption,
  type CameraPrefs,
} from '@/lib/attendanceCamera';

interface CameraSettingsPanelProps {
  options: CameraOption[];
  prefs: CameraPrefs;
  /** La cámara que está encendida en este momento (deviceId). */
  activeDeviceId: string | null;
  onChange: (prefs: CameraPrefs) => void;
  onRescan: () => void;
  onReset: () => void;
  disabled?: boolean;
}

export function CameraSettingsPanel({
  options,
  prefs,
  activeDeviceId,
  onChange,
  onRescan,
  onReset,
  disabled = false,
}: CameraSettingsPanelProps) {
  const missing = chosenCameraMissing(options, prefs);

  const row = (
    key: string,
    label: string,
    selected: boolean,
    inUse: boolean,
    onPick: () => void,
  ) => (
    <button
      key={key}
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-60',
        selected
          ? 'border-primary bg-primary/5 font-semibold text-foreground'
          : 'border-border bg-background text-foreground hover:bg-muted',
      )}
    >
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-full border',
          selected ? 'border-primary bg-primary text-primary-foreground' : 'border-muted-foreground/40',
        )}
      >
        {selected && <Check className="size-3" />}
      </span>
      <span className="min-w-0 flex-1 break-words leading-snug">{label}</span>
      {inUse && (
        <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
          En uso
        </span>
      )}
    </button>
  );

  return (
    <div
      className="space-y-2.5 rounded-xl border bg-muted/40 p-3"
      data-testid="attendance-camera-settings"
    >
      <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
        <Video className="size-4 text-primary" />
        Cámara de este equipo
      </div>

      <div role="radiogroup" aria-label="Cámara que usa el checador" className="space-y-1.5">
        {row(
          'auto',
          'Automática',
          prefs.deviceId === null,
          false,
          () => onChange({ ...prefs, deviceId: null, label: null }),
        )}
        {options.map((o) =>
          row(o.deviceId, o.label, prefs.deviceId === o.deviceId, activeDeviceId === o.deviceId, () =>
            onChange({ ...prefs, deviceId: o.deviceId, label: o.label }),
          ),
        )}
        {options.length === 0 && (
          <p className="px-1 text-[11px] text-muted-foreground">
            Windows no reporta ninguna cámara conectada.
          </p>
        )}
      </div>

      {missing && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-800">
          La cámara elegida ({prefs.label ?? 'sin nombre'}) no está conectada. Mientras vuelve se usa otra.
        </p>
      )}

      <div className="flex items-start gap-2">
        <Checkbox
          id="attendance-mirror"
          checked={prefs.mirror}
          disabled={disabled}
          onCheckedChange={(v) => onChange({ ...prefs, mirror: v === true })}
        />
        {/* <label> a secas: el Label del POS acomoda su contenido en fila. */}
        <label htmlFor="attendance-mirror" className="min-w-0 cursor-pointer text-xs leading-snug">
          <span className="block font-semibold text-foreground">Verme como en un espejo</span>
          <span className="block text-[11px] text-muted-foreground">
            Solo cambia cómo te ves en pantalla; la foto se guarda como la ve la cámara.
          </span>
        </label>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={onRescan} disabled={disabled}>
          <RefreshCw className="size-3.5" />
          Volver a buscar cámaras
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 text-xs"
          onClick={onReset}
          disabled={disabled || isAutomatic(prefs)}
        >
          <RotateCcw className="size-3.5" />
          Restablecer
        </Button>
      </div>
    </div>
  );
}
