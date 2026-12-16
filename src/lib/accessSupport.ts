// accessSupport.ts — Textos y reglas de pantalla de Soporte de acceso (Call Center, mig 238).
// Espejo de toniclife-next/src/lib/access-support.ts: un cambio de texto va en los dos.
//
// Qué problema tiene cada persona y cuál es el siguiente paso lo decide el API; aquí se dice en
// palabras de quien contesta el teléfono. La guía de WhatsApp lleva instrucciones, nunca códigos,
// enlaces personales ni contraseñas (el API tampoco los entrega).

import type {
  CallOutcome,
  CallResult,
  SupportCase,
  SupportProblem,
  SupportStatus,
  SupportStep,
  SupportSummary,
  SupportTimelineEntry,
  SupportView,
} from '@/types/accessSupport';

export const LOGIN_URL = 'www.toniclife.com/login';

type MainView = Exclude<SupportView, 'open'>;

export const VIEW_TABS: { view: MainView; label: string; count: keyof Omit<SupportSummary, 'byProblem'>; empty: string }[] = [
  { view: 'to_call', label: 'Por llamar', count: 'toCall', empty: 'No hay nadie por llamar.' },
  { view: 'pending', label: 'Pendientes', count: 'pending', empty: 'No hay pendientes.' },
  { view: 'urgent', label: 'Urgentes', count: 'urgent', empty: 'No hay casos urgentes.' },
  { view: 'done', label: 'Completados', count: 'done', empty: 'Todavía no hay completados en los últimos 30 días.' },
];

export const PROBLEM_LABEL: Record<SupportProblem, string> = {
  email_code: 'Confirmar su correo',
  password: 'Contraseña',
  password_unused: 'No ha entrado',
  manual: 'Agregado a mano',
};

export const PROBLEM_FILTERS: SupportProblem[] = ['email_code', 'password', 'password_unused', 'manual'];

/** Qué le pasa, en una frase que se puede leer mientras suena el teléfono. */
export function problemSentence(c: Pick<SupportCase, 'problem' | 'reason' | 'status' | 'enteredAfter'>): string {
  if (c.enteredAfter) return 'Ya pudo entrar por su cuenta. No hace falta llamarle.';
  switch (c.problem) {
    case 'email_code':
      return 'Escribió bien su contraseña, pero se quedó en la pantalla donde confirma su correo.';
    case 'password':
      return 'Intentó entrar y su contraseña no coincide.';
    case 'password_unused':
      return 'Creó su contraseña y todavía no ha entrado.';
    default:
      if (c.reason) return c.reason;
      return c.status === 'done'
        ? 'Sin problemas para entrar en los últimos 30 días.'
        : 'Una persona del equipo lo agregó a la lista.';
  }
}

/** Herramienta que resuelve el paso sugerido; null = se resuelve platicando. */
export type SupportTool = 'email' | 'link' | 'code' | 'unlock';

interface StepInfo {
  title: string;
  detail: string;
  tool: SupportTool | null;
}

const STEPS: Record<SupportStep, StepInfo> = {
  register_email: {
    title: 'Pídele su correo y regístralo',
    detail: 'No tiene correo en su cuenta. Regístralo y después mándale el enlace para crear su contraseña.',
    tool: 'email',
  },
  unlock: {
    title: 'Quita el bloqueo',
    detail: 'Se equivocó varias veces y su cuenta está bloqueada unos minutos. Si no recuerda su contraseña, mándale el enlace.',
    tool: 'unlock',
  },
  use_link: {
    title: 'Que abra el correo que ya le llegó',
    detail: 'Ya tiene un enlace vigente para crear su contraseña. Pídele que lo abra, también en correo no deseado. Al terminar entra directo, sin código.',
    tool: null,
  },
  use_google: {
    title: 'Que toque «Continuar con Google»',
    detail: `Su correo es de Gmail: no necesita código. Entra a ${LOGIN_URL} con su número y su contraseña y, en la pantalla «Vincular correo electrónico», toca «Continuar con Google».`,
    tool: null,
  },
  send_code: {
    title: 'Mándale el código y que lo escriba',
    detail: 'Debe tener abierta la pantalla «Escribe tu código». Le llega a su correo; el código anterior deja de servir.',
    tool: 'code',
  },
  send_link: {
    title: 'Mándale el enlace para crear su contraseña',
    detail: 'Le llega a su correo. Lo abre, escribe una contraseña nueva y entra, sin código.',
    tool: 'link',
  },
  guide_login: {
    title: 'Acompáñalo a entrar',
    detail: `Ya tiene contraseña. Pídele que abra ${LOGIN_URL} y escriba su número de distribuidor y su contraseña.`,
    tool: null,
  },
  none: { title: 'No hay nada por hacer', detail: 'El caso está completado.', tool: null },
};

export const stepInfo = (step: SupportStep): StepInfo => STEPS[step];

const GUIDES: Record<SupportStep, string[]> = {
  register_email: ['Para que puedas entrar necesitamos registrar tu correo electrónico. Respóndenos cuando puedas hablar y te llamamos.'],
  unlock: [`Entra a ${LOGIN_URL} con tu número de distribuidor y tu contraseña.`, 'Si no la recuerdas, avísanos y te mandamos un correo para crear una nueva.'],
  use_link: ['Abre el correo de Tonic Life que te llegó (búscalo también en correo no deseado).', 'Toca el botón y crea tu contraseña.', 'Al terminar entras directo a tu cuenta.'],
  use_google: [
    `Entra a ${LOGIN_URL} con tu número de distribuidor y tu contraseña.`,
    'En la pantalla «Vincular correo electrónico» toca «Continuar con Google» y elige tu cuenta.',
    'Listo: así no necesitas ningún código.',
  ],
  send_code: [
    `Entra a ${LOGIN_URL} con tu número de distribuidor y tu contraseña.`,
    'En la pantalla «Vincular correo electrónico» escribe tu correo y toca «Enviar código de verificación».',
    'Abre tu correo, busca el código de 6 dígitos (también en correo no deseado) y escríbelo en la misma pantalla.',
  ],
  send_link: [
    `Entra a ${LOGIN_URL} y toca «¿Olvidaste tu contraseña?».`,
    'Escribe tu correo electrónico.',
    'Abre el correo que te llega (búscalo también en correo no deseado) y crea tu contraseña nueva.',
  ],
  guide_login: [`Entra a ${LOGIN_URL}.`, 'Escribe tu número de distribuidor y la contraseña que creaste.'],
  none: [`Puedes entrar en ${LOGIN_URL} con tu número de distribuidor y tu contraseña.`],
};

/** Mensaje listo para WhatsApp según el paso sugerido. Quien atiende lo revisa antes de mandarlo. */
export function whatsAppGuide(c: Pick<SupportCase, 'customerNumber' | 'suggestedStep'>): string {
  const steps = GUIDES[c.suggestedStep];
  const body = steps.length === 1 ? steps[0] : steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
  return `Hola, te escribimos de Tonic Life para ayudarte a entrar a tu cuenta. Tu número de distribuidor es ${c.customerNumber}.\n\n${body}\n\nNunca nos compartas tu contraseña ni tu código.`;
}

export function supportWhatsAppUrl(
  c: Pick<SupportCase, 'customerNumber' | 'suggestedStep' | 'whatsappNumber'>,
): string | null {
  return c.whatsappNumber
    ? `https://wa.me/${c.whatsappNumber}?text=${encodeURIComponent(whatsAppGuide(c))}`
    : null;
}

export const STATUS_LABEL: Record<SupportStatus, string> = {
  to_call: 'Por llamar',
  pending: 'Pendiente',
  done: 'Completado',
};

export const OUTCOME_LABEL: Record<CallOutcome, string> = {
  answered: 'Contestó',
  no_answer: 'No contestó',
  wrong_number: 'Número equivocado',
  call_later: 'Pidió que le llamen después',
};

export const CALL_RESULT_TOAST: Record<CallResult, string> = {
  entered: 'Caso completado',
  still_pending: 'Quedó en Pendientes',
  no_answer: 'Llamada anotada: quedó en Pendientes',
  wrong_number: 'Llamada anotada: quedó en Pendientes',
  call_later: 'Llamada anotada: quedó en Pendientes',
};

const TIMELINE_LABEL: Record<string, string> = {
  opened: 'Se agregó a la lista',
  reopened: 'Volvió a Por llamar',
  note: 'Nota',
  pending: 'Quedó pendiente',
  done: 'Completado',
  urgent_on: 'Marcado urgente',
  urgent_off: 'Ya no es urgente',
  email_changed: 'Correo corregido',
  phone_changed: 'WhatsApp corregido',
  link_sent: 'Enlace enviado',
  code_sent: 'Código enviado',
  unlocked: 'Bloqueo quitado',
  login: 'Entró a su cuenta',
  login_google: 'Entró con Google',
  login_email_linked: 'Confirmó su correo y entró',
  google_linked: 'Vinculó su cuenta de Google',
  login_requires_email_link: 'Llegó a la pantalla para confirmar su correo',
  login_failed: 'Intentó entrar y no pudo',
  password_reset: 'Creó su contraseña',
};

/** Lo que hizo la persona (entrar, fallar…) se distingue de lo que hizo el equipo. */
const PERSON_EVENTS = new Set([
  'login',
  'login_google',
  'login_email_linked',
  'google_linked',
  'login_requires_email_link',
  'login_failed',
  'password_reset',
]);

export interface TimelineText {
  title: string;
  detail: string | null;
  byPerson: boolean;
}

export function timelineText({ type, detail }: Pick<SupportTimelineEntry, 'type' | 'detail'>): TimelineText {
  const byPerson = PERSON_EVENTS.has(type);
  if (type === 'call') {
    // detail = `resultado|nota`; la nota puede traer el mismo separador.
    const [outcome, ...rest] = (detail ?? '').split('|');
    const label = OUTCOME_LABEL[outcome as CallOutcome];
    return { title: label ? `Llamada: ${label.toLowerCase()}` : 'Llamada', detail: rest.join('|') || null, byPerson };
  }
  // El motivo técnico del intento fallido no le sirve a quien atiende.
  return { title: TIMELINE_LABEL[type] ?? 'Movimiento', detail: byPerson ? null : detail, byPerson };
}

/** Motivo por el que no se puede mandar algo a su correo; null = sí se puede. */
export function toolBlock(c: Pick<SupportCase, 'email' | 'account'>, tool: 'link' | 'code'): string | null {
  if (!c.email) return 'Primero registra su correo.';
  if (tool === 'code' && !c.account.needsEmailLink) return 'Su correo ya está confirmado: no necesita código.';
  return null;
}

export const isLocked = (c: Pick<SupportCase, 'account'>, now = Date.now()): boolean =>
  !!c.account.lockedUntil && Date.parse(c.account.lockedUntil) > now;

/** La hora de volver a llamar ya llegó. */
export const isFollowUpDue = (c: Pick<SupportCase, 'followUpAt' | 'status'>, now = Date.now()): boolean =>
  c.status !== 'done' && !!c.followUpAt && Date.parse(c.followUpAt) <= now;

/** Valor para `<input type="datetime-local">` en la hora de la computadora de quien atiende. */
export function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function followUpPresets(now = new Date()): { label: string; value: string }[] {
  const inOneHour = new Date(now.getTime() + 60 * 60_000);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 10, 0);
  return [
    { label: 'En 1 hora', value: toLocalInput(inOneHour) },
    { label: 'Mañana 10:00', value: toLocalInput(tomorrow) },
  ];
}

/** Persona que sigue en la lista. Si la actual ya salió (se completó), ocupa su lugar la siguiente. */
export function nextCaseId(ids: readonly string[], currentId: string, lastIndex: number): string | null {
  const at = ids.indexOf(currentId);
  if (at >= 0) return ids[at + 1] ?? null;
  return ids[Math.min(Math.max(lastIndex, 0), ids.length - 1)] ?? null;
}

/** El API avisa así que falta la migración 238 en la base de datos. */
export function isModulePending(err: unknown): boolean {
  const e = err as { response?: { data?: { code?: unknown } } } | null;
  return e?.response?.data?.code === 'ACCESS_SUPPORT_PENDING';
}

// ----- Fechas: siempre en hora del Centro, como en la web -----

const ZONE = 'America/Mexico_City';

/** '16 de diciembre de 2026'. Una fecha sola ('1980-05-01') no cambia de día. */
export const longDate = (value: string): string =>
  new Date(value.length === 10 ? `${value}T18:00:00Z` : value).toLocaleDateString('es-MX', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: ZONE,
  });

export const dateTime = (value: string): string =>
  new Date(value).toLocaleString('es-MX', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: ZONE,
  });

/** 'hace 5 min', 'hace 3 h', 'hace 2 días'. */
export function timeAgo(value: string | null, now: number): string {
  if (!value) return '';
  const minutes = Math.floor(Math.max(0, now - Date.parse(value)) / 60_000);
  if (minutes < 1) return 'hace un momento';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'hace 1 día' : `hace ${days} días`;
}
