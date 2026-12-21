import { translateSchemaMessage } from './i18n';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

export function translateFieldErrors(
  errors: Record<string, string>,
  locale: string
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors).map(([path, message]) => [
      path,
      translateSchemaMessage(message, locale),
    ])
  );
}

/**
 * Maps a field-to-message validation result onto react-hook-form while keeping
 * unknown backend paths at the form level. The shared `Form` wrapper owns the
 * focus and ARIA wiring; this helper only has to place the messages.
 */
export function setSchemaFieldErrors<TValues extends FieldValues>(
  setError: UseFormSetError<TValues>,
  errors: Record<string, string>,
  knownFields?: readonly string[]
): string | undefined {
  let firstField: string | undefined;

  for (const [path, message] of Object.entries(errors)) {
    if (!path || path === 'requestBody' || (knownFields && !knownFields.includes(path))) {
      setError('root' as Path<TValues>, { type: 'validation', message });
      continue;
    }

    setError(path as Path<TValues>, { type: 'validation', message });
    firstField ??= path;
  }

  return firstField;
}
