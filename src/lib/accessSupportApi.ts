// accessSupportApi.ts — Soporte de acceso desde el modo staff. Va con la sesión de la persona (el
// servidor rechaza la de la caja) y nunca recibe códigos, enlaces ni contraseñas: solo si ya se
// enviaron.

import { api } from '@/lib/api';
import type {
  AddSupportCaseDto,
  CallOutcome,
  FinishCallDto,
  SupportCaseDetail,
  SupportCaseList,
  SupportListParams,
  UpdateSupportCaseDto,
  UpdateSupportContactDto,
} from '@/types/accessSupport';

const BASE = '/access-support/cases';

export const accessSupportApi = {
  async list(params: SupportListParams): Promise<SupportCaseList> {
    const { data } = await api.get<SupportCaseList>(BASE, { params });
    return data;
  },

  async detail(customerId: string): Promise<SupportCaseDetail> {
    const { data } = await api.get<SupportCaseDetail>(`${BASE}/${customerId}`);
    return data;
  },

  async add(dto: AddSupportCaseDto): Promise<SupportCaseDetail> {
    const { data } = await api.post<SupportCaseDetail>(BASE, dto);
    return data;
  },

  async update(customerId: string, dto: UpdateSupportCaseDto): Promise<SupportCaseDetail> {
    const { data } = await api.patch<SupportCaseDetail>(`${BASE}/${customerId}`, dto);
    return data;
  },

  /** Registra la llamada y, si contestó, deja el caso completado o pendiente. */
  async finishCall(customerId: string, { result, note, followUpAt }: FinishCallDto): Promise<SupportCaseDetail> {
    const answered = result === 'entered' || result === 'still_pending';
    const outcome: CallOutcome = answered ? 'answered' : result;
    const { data } = await api.post<SupportCaseDetail>(`${BASE}/${customerId}/calls`, { outcome, note, followUpAt });
    const status = result === 'entered' ? 'done' : 'pending';
    return data.status === status ? data : accessSupportApi.update(customerId, { status });
  },

  /** Las tres siguientes exigen haber confirmado que se habla con el titular. */
  async updateContact(customerId: string, dto: UpdateSupportContactDto): Promise<SupportCaseDetail> {
    const { data } = await api.patch<SupportCaseDetail>(`${BASE}/${customerId}/contact`, {
      ...dto,
      identityConfirmed: true,
    });
    return data;
  },

  async sendLink(customerId: string): Promise<SupportCaseDetail> {
    const { data } = await api.post<SupportCaseDetail>(`${BASE}/${customerId}/link`, { identityConfirmed: true });
    return data;
  },

  async sendCode(customerId: string): Promise<SupportCaseDetail> {
    const { data } = await api.post<SupportCaseDetail>(`${BASE}/${customerId}/code`, { identityConfirmed: true });
    return data;
  },

  async unlock(customerId: string): Promise<SupportCaseDetail> {
    const { data } = await api.post<SupportCaseDetail>(`${BASE}/${customerId}/unlock`);
    return data;
  },
};
