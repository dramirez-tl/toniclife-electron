// accessSupport.ts — Contrato de /access-support/cases (mig 238). Espejo de
// toniclife-next/src/types/accessSupport.ts.

export type SupportProblem = 'email_code' | 'password' | 'password_unused' | 'manual';
export type SupportStatus = 'to_call' | 'pending' | 'done';
export type SupportView = 'to_call' | 'pending' | 'urgent' | 'done' | 'open';
export type CallOutcome = 'answered' | 'no_answer' | 'wrong_number' | 'call_later';
export type SupportStep =
  | 'register_email'
  | 'unlock'
  | 'use_link'
  | 'use_google'
  | 'send_code'
  | 'send_link'
  | 'guide_login'
  | 'none';

export interface SupportCase {
  customerId: string;
  customerNumber: string;
  name: string;
  countryCode: string | null;
  branchName: string | null;
  phone: string | null;
  /** Lada + número, solo dígitos. */
  whatsappNumber: string | null;
  email: string | null;
  isGmail: boolean;
  problem: SupportProblem;
  problemAt: string | null;
  tries: number;
  status: SupportStatus;
  urgent: boolean;
  /** Entró por su cuenta con el caso abierto. */
  enteredAfter: boolean;
  /** Estaba completado y volvió a tener problemas. */
  reopened: boolean;
  reason: string | null;
  followUpAt: string | null;
  callAttempts: number;
  lastCallAt: string | null;
  lastCallOutcome: CallOutcome | null;
  closedAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  suggestedStep: SupportStep;
  account: {
    needsEmailLink: boolean;
    hasOwnPassword: boolean;
    googleLinked: boolean;
    lockedUntil: string | null;
    linkExpiresAt: string | null;
    codeSentAt: string | null;
  };
}

export interface SupportTimelineEntry {
  at: string;
  type: string;
  detail: string | null;
  by: string | null;
}

export interface SupportCaseDetail extends SupportCase {
  identity: {
    birthDate: string | null;
    lastPurchaseAt: string | null;
    lastPurchaseBranch: string | null;
  };
  timeline: SupportTimelineEntry[];
}

export interface SupportSummary {
  toCall: number;
  pending: number;
  urgent: number;
  done: number;
  byProblem: Record<SupportProblem, number>;
}

export interface SupportCaseList {
  data: SupportCase[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: SupportSummary;
}

export interface SupportListParams {
  view: SupportView;
  problem?: SupportProblem;
  search?: string;
  page?: number;
  limit?: number;
}

export interface AddSupportCaseDto {
  customerNumber: string;
  reason?: string;
  urgent?: boolean;
}

export interface UpdateSupportCaseDto {
  status?: SupportStatus;
  urgent?: boolean;
  followUpAt?: string | null;
  note?: string;
}

export interface UpdateSupportContactDto {
  email?: string;
  phone?: string;
}

/** Cómo terminó la llamada, tal como lo elige quien atiende. */
export type CallResult = 'entered' | 'still_pending' | 'no_answer' | 'wrong_number' | 'call_later';

export interface FinishCallDto {
  result: CallResult;
  note?: string;
  followUpAt?: string;
}
