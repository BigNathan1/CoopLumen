/**
 * The community settings the backend accepts (`communitySettingsSchema` in
 * backend/src/api/schemas/community.ts). The server rejects any other key, so
 * this list is the whole editable surface.
 */
export type InviteMode = 'open' | 'request';

export interface CommunitySettings {
  ltvLimit?: number;
  inviteMode?: InviteMode;
  threshold?: number;
  loanLimit?: number;
  quorum?: number;
  votingPeriodDays?: number;
}

/** Form values: every field is text so a blank input can mean "not set". */
export interface CommunitySettingsFormValues {
  ltvLimit: string;
  inviteMode: '' | InviteMode;
  threshold: string;
  loanLimit: string;
  quorum: string;
  votingPeriodDays: string;
}

export type NumericSettingKey = Exclude<keyof CommunitySettings, 'inviteMode'>;

interface NumericRule {
  key: NumericSettingKey;
  min: number;
  max?: number;
  integer?: boolean;
}

export const NUMERIC_RULES: readonly NumericRule[] = [
  { key: 'ltvLimit', min: 0, max: 1 },
  { key: 'threshold', min: 1, max: 20, integer: true },
  { key: 'loanLimit', min: 0 },
  { key: 'quorum', min: 0, max: 1 },
  { key: 'votingPeriodDays', min: 1, max: 365, integer: true },
];

export type SettingsErrorKind =
  | { kind: 'number' }
  | { kind: 'whole' }
  | { kind: 'range'; min: number; max: number }
  | { kind: 'min'; min: number };

export type CommunitySettingsParseResult =
  | { success: true; settings: CommunitySettings }
  | { success: false; errors: Partial<Record<keyof CommunitySettings, SettingsErrorKind>> };

/** Turns the stored settings object into form values, ignoring keys the page does not edit. */
export function toFormValues(settings: unknown): CommunitySettingsFormValues {
  const source =
    typeof settings === 'object' && settings !== null ? (settings as Record<string, unknown>) : {};
  const text = (key: NumericSettingKey): string =>
    typeof source[key] === 'number' ? String(source[key]) : '';
  return {
    ltvLimit: text('ltvLimit'),
    inviteMode:
      source.inviteMode === 'open' || source.inviteMode === 'request' ? source.inviteMode : '',
    threshold: text('threshold'),
    loanLimit: text('loanLimit'),
    quorum: text('quorum'),
    votingPeriodDays: text('votingPeriodDays'),
  };
}

/**
 * Validates form values against the same bounds as the backend schema and
 * builds the `settings` object to send. Blank fields are left out.
 */
export function parseSettings(values: CommunitySettingsFormValues): CommunitySettingsParseResult {
  const settings: CommunitySettings = {};
  const errors: Partial<Record<keyof CommunitySettings, SettingsErrorKind>> = {};

  for (const rule of NUMERIC_RULES) {
    const raw = values[rule.key].trim();
    if (raw === '') continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      errors[rule.key] = { kind: 'number' };
    } else if (rule.integer && !Number.isInteger(value)) {
      errors[rule.key] = { kind: 'whole' };
    } else if (value < rule.min || (rule.max !== undefined && value > rule.max)) {
      errors[rule.key] =
        rule.max === undefined
          ? { kind: 'min', min: rule.min }
          : { kind: 'range', min: rule.min, max: rule.max };
    } else {
      settings[rule.key] = value;
    }
  }

  if (values.inviteMode) settings.inviteMode = values.inviteMode;

  return Object.keys(errors).length > 0 ? { success: false, errors } : { success: true, settings };
}
