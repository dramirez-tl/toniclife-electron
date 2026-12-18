import { describe, expect, it } from 'vitest';
import { staffToolsFor } from './staffTools';

/** Token con la forma de un JWT (base64url, sin firma real). */
const token = (claims: unknown) =>
  `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`;
const ids = (claims: unknown) => staffToolsFor(token(claims)).map((t) => t.id);

describe('herramientas según la cuenta', () => {
  it('se enseñan con el permiso, con el del módulo completo o a super_admin', () => {
    expect(ids({ roles: ['call_center'], permissions: ['access_support:manage'] })).toEqual(['access-support']);
    expect(ids({ roles: ['x'], permissions: ['access_support:*'] })).toEqual(['access-support']);
    expect(ids({ roles: ['super_admin'], permissions: [] })).toEqual(['access-support']);
  });

  it('sin el permiso no se enseña, aunque el rol sea de Call Center', () => {
    expect(ids({ roles: ['call_center'], permissions: ['pos:read', 'access_support:read'] })).toEqual([]);
    expect(ids({ roles: ['operaciones'] })).toEqual([]);
  });

  it('nombres con acentos en el token no estorban', () => {
    expect(ids({ email: 'ñandú@ejemplo.test', roles: ['super_admin'] })).toHaveLength(1);
  });

  it('sin token o con uno ilegible no hay herramientas', () => {
    expect(staffToolsFor(null)).toEqual([]);
    expect(staffToolsFor('no-es-un-token')).toEqual([]);
    expect(staffToolsFor('a.b.c')).toEqual([]);
  });
});
