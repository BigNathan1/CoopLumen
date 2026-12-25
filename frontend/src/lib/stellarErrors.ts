import { isApiError } from './api';
import type { MessageVars } from './i18n';

export type Translator = (key: string, vars?: MessageVars) => string;

export interface StellarErrorAction {
  label: string;
  kind: 'link' | 'retry';
  href?: string;
}

export interface ResolvedStellarError {
  message: string;
  code?: string;
  action?: StellarErrorAction;
  isTranslated: boolean;
}

export interface ResolveStellarErrorOptions {
  communityId?: string;
}

type ActionSpec =
  | { kind: 'retry'; labelKey: string }
  | { kind: 'link'; labelKey: string; route: 'profile' | 'tokens' };

interface ErrorSpec {
  messageKey: string;
  action?: ActionSpec;
}

const ERROR_SPECS: Record<string, ErrorSpec> = {
  INSUFFICIENT_BALANCE: {
    messageKey: 'errors.stellar.INSUFFICIENT_BALANCE',
    action: { kind: 'link', labelKey: 'errors.actions.topUpXlm', route: 'profile' },
  },
  op_low_reserve: {
    messageKey: 'errors.stellar.op_low_reserve',
    action: { kind: 'link', labelKey: 'errors.actions.topUpXlm', route: 'profile' },
  },
  op_underfunded: {
    messageKey: 'errors.stellar.op_underfunded',
    action: { kind: 'link', labelKey: 'errors.actions.viewBalances', route: 'profile' },
  },
  op_no_trust: {
    messageKey: 'errors.stellar.op_no_trust',
    action: { kind: 'link', labelKey: 'errors.actions.addTrustline', route: 'tokens' },
  },
  op_src_no_trust: {
    messageKey: 'errors.stellar.op_src_no_trust',
    action: { kind: 'link', labelKey: 'errors.actions.addTrustline', route: 'tokens' },
  },
  op_line_full: {
    messageKey: 'errors.stellar.op_line_full',
    action: { kind: 'link', labelKey: 'errors.actions.updateTrustline', route: 'tokens' },
  },
  op_not_authorized: {
    messageKey: 'errors.stellar.op_not_authorized',
  },
  op_src_not_authorized: {
    messageKey: 'errors.stellar.op_src_not_authorized',
  },
  op_no_destination: {
    messageKey: 'errors.stellar.op_no_destination',
  },
  op_already_exists: {
    messageKey: 'errors.stellar.op_already_exists',
  },
  op_bad_auth: {
    messageKey: 'errors.stellar.op_bad_auth',
  },
  tx_bad_seq: {
    messageKey: 'errors.stellar.tx_bad_seq',
    action: { kind: 'retry', labelKey: 'errors.actions.retry' },
  },
  tx_too_late: {
    messageKey: 'errors.stellar.tx_too_late',
    action: { kind: 'retry', labelKey: 'errors.actions.retry' },
  },
  tx_bad_auth: {
    messageKey: 'errors.stellar.tx_bad_auth',
  },
  tx_insufficient_fee: {
    messageKey: 'errors.stellar.tx_insufficient_fee',
    action: { kind: 'retry', labelKey: 'errors.actions.retry' },
  },
  tx_internal_error: {
    messageKey: 'errors.stellar.tx_internal_error',
    action: { kind: 'retry', labelKey: 'errors.actions.retry' },
  },
  NETWORK_ERROR: {
    messageKey: 'errors.stellar.NETWORK_ERROR',
    action: { kind: 'retry', labelKey: 'errors.actions.retry' },
  },
  TIMEOUT: {
    messageKey: 'errors.stellar.TIMEOUT',
    action: { kind: 'retry', labelKey: 'errors.actions.retry' },
  },
};

const CODE_ALIASES: Record<string, string> = {
  tx_insufficient_balance: 'INSUFFICIENT_BALANCE',
  NO_TRUSTLINE: 'op_src_no_trust',
  no_trustline: 'op_src_no_trust',
  UNDERFUNDED: 'op_underfunded',
  LOW_RESERVE: 'op_low_reserve',
  BAD_SEQ: 'tx_bad_seq',
  TX_BAD_SEQ: 'tx_bad_seq',
  TX_TOO_LATE: 'tx_too_late',
  TX_BAD_AUTH: 'tx_bad_auth',
  TX_INSUFFICIENT_FEE: 'tx_insufficient_fee',
  TX_INTERNAL_ERROR: 'tx_internal_error',
  OP_NO_TRUST: 'op_no_trust',
  OP_SRC_NO_TRUST: 'op_src_no_trust',
  OP_LINE_FULL: 'op_line_full',
  OP_NOT_AUTHORIZED: 'op_not_authorized',
  OP_SRC_NOT_AUTHORIZED: 'op_src_not_authorized',
  OP_NO_DESTINATION: 'op_no_destination',
  OP_UNDERFUNDED: 'op_underfunded',
  OP_LOW_RESERVE: 'op_low_reserve',
  OP_ALREADY_EXISTS: 'op_already_exists',
  OP_BAD_AUTH: 'op_bad_auth',
};

function extractErrorFields(error: unknown): { code?: string; message?: string } {
  if (isApiError(error)) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof Error) {
    const withCode = error as Error & { code?: unknown };
    return {
      code: typeof withCode.code === 'string' ? withCode.code : undefined,
      message: error.message,
    };
  }
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown; message?: unknown };
    return {
      code: typeof candidate.code === 'string' ? candidate.code : undefined,
      message: typeof candidate.message === 'string' ? candidate.message : undefined,
    };
  }
  if (typeof error === 'string') {
    return { message: error };
  }
  return {};
}

function buildAction(
  spec: ActionSpec | undefined,
  t: Translator,
  options?: ResolveStellarErrorOptions
): StellarErrorAction | undefined {
  if (!spec) return undefined;

  if (spec.kind === 'retry') {
    return { kind: 'retry', label: t(spec.labelKey) };
  }

  const href =
    spec.route === 'tokens' && options?.communityId
      ? `/communities/${options.communityId}/tokens`
      : '/profile';

  return { kind: 'link', label: t(spec.labelKey), href };
}

/**
 * Translates a backend/Stellar error code into a localized message and optional
 * next-step action. Unknown codes fall back to the server message as-is.
 */
export function resolveStellarError(
  error: unknown,
  t: Translator,
  options?: ResolveStellarErrorOptions
): ResolvedStellarError {
  const { code, message } = extractErrorFields(error);
  const canonicalCode = code ? (CODE_ALIASES[code] ?? code) : undefined;
  const spec = canonicalCode ? ERROR_SPECS[canonicalCode] : undefined;

  if (spec) {
    return {
      message: t(spec.messageKey),
      code: canonicalCode,
      action: buildAction(spec.action, t, options),
      isTranslated: true,
    };
  }

  const fallbackMessage = message && message.trim() ? message : t('errors.generic');
  return {
    message: fallbackMessage,
    code,
    isTranslated: false,
  };
}
