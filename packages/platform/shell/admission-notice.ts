import { HttpErrorResponse } from '@angular/common/http';

export interface AdmissionNotice {
  title: string;
  detail: string;
}

/** Distinguish registration policy from unavailable servers and unrelated workspace refusals. */
export function admissionNotice(error: unknown): AdmissionNotice | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 403) return null;
  const problem = error.error as { type?: string; code?: string } | null;
  switch (problem?.code ?? problem?.type) {
    case 'admission-pending':
    case 'approval-required':
      return {
        title: $localize`Approval required`,
        detail: $localize`An operator needs to approve your account. Check again after approval.`,
      };
    case 'admission-closed':
      return {
        title: $localize`Registration is closed`,
        detail: $localize`Contact the operator if you already have an account here.`,
      };
    case 'admission-denied':
      return {
        title: $localize`Access was declined`,
        detail: $localize`Contact the operator if you think this decision was a mistake.`,
      };
    case 'admission-required':
      return {
        title: $localize`Registration is restricted`,
        detail: $localize`Contact the operator for an invitation or permission to join.`,
      };
    default:
      return null;
  }
}
