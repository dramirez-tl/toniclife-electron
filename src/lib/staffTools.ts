// staffTools.ts — Herramientas del modo staff que se abren en su propia ventana
// (Call Center, 16-dic-2026). Lógica PURA: qué herramientas hay y a quién le tocan.
//
// Para sumar una herramienta: agregarla a STAFF_TOOLS con su permiso y ponerle
// pantalla en screens/StaffToolsScreen.tsx. El permiso aquí solo decide si se
// ENSEÑA; quien autoriza de verdad es el servidor en cada petición.

/** Valor de `?window=` con el que el mismo build pinta las herramientas. */
export const STAFF_TOOLS_WINDOW = 'staff-tools';

/** Lo único que la ventana necesita saber de quien entró al modo staff. */
export interface StaffToolsSession {
  userId: string;
  fullName: string;
  accessToken: string;
}

export type StaffToolId = 'access-support';

export interface StaffTool {
  id: StaffToolId;
  label: string;
  permission: string;
}

export const STAFF_TOOLS: readonly StaffTool[] = [
  { id: 'access-support', label: 'Soporte de acceso', permission: 'access_support:manage' },
];

interface TokenClaims {
  roles: string[];
  permissions: string[];
}

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** Roles y permisos que trae el token. Ilegible = ninguno (no se enseña nada). */
function tokenClaims(accessToken: string | null | undefined): TokenClaims {
  try {
    const body = (accessToken ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(body)) as { roles?: unknown; permissions?: unknown };
    return { roles: texts(claims.roles), permissions: texts(claims.permissions) };
  } catch {
    return { roles: [], permissions: [] };
  }
}

/** Mismo criterio que el PermissionsGuard del API: super_admin todo; `modulo:*` cubre el módulo. */
function grants({ roles, permissions }: TokenClaims, required: string): boolean {
  if (roles.includes('super_admin')) return true;
  const moduleWide = `${required.split(':')[0]}:*`;
  return permissions.some((p) => p === required || p === moduleWide || p === '*:*');
}

/** Herramientas de quien está en modo staff, en el orden en que se enseñan. */
export function staffToolsFor(accessToken: string | null | undefined): StaffTool[] {
  const claims = tokenClaims(accessToken);
  return STAFF_TOOLS.filter((tool) => grants(claims, tool.permission));
}
