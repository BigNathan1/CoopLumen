'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { useSetDisplayName } from '@/hooks/useCommunityMembers';
import styles from './MemberDisplayNameEditor.module.css';

/** Mirrors the API's limit (`DISPLAY_NAME_MAX_LENGTH`). */
export const DISPLAY_NAME_MAX_LENGTH = 32;

export interface MemberDisplayNameEditorProps {
  communityId: string;
  /** Address of the member whose name is edited. */
  address: string;
  /** The member's current display name, if any. */
  currentName?: string | null;
  /** True when the signed-in user is this member: they may set or clear the name. */
  isSelf: boolean;
  /** True when the signed-in user is an admin: they may only clear another member's name. */
  isAdmin: boolean;
}

/**
 * Lets members edit their own display name and admins clear someone else's.
 * Renders nothing for anyone who can do neither, mirroring the API's rules.
 */
export function MemberDisplayNameEditor({
  communityId,
  address,
  currentName,
  isSelf,
  isAdmin,
}: MemberDisplayNameEditorProps) {
  const { setDisplayName, submitting, error } = useSetDisplayName(communityId);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(currentName ?? '');

  if (!isSelf && !(isAdmin && currentName)) return null;

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    const updated = await setDisplayName(address, trimmed);
    if (updated) setEditing(false);
  }

  async function clear() {
    const updated = await setDisplayName(address, null);
    if (updated) {
      setValue('');
      setEditing(false);
    }
  }

  if (!isSelf) {
    return (
      <div className={styles.actions}>
        <Button
          variant="ghost"
          size="sm"
          isLoading={submitting}
          loadingLabel="Clearing name"
          onClick={clear}
        >
          Clear name
        </Button>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
    );
  }

  if (!editing) {
    return (
      <div className={styles.actions}>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setValue(currentName ?? '');
            setEditing(true);
          }}
        >
          {currentName ? 'Edit name' : 'Set name'}
        </Button>
        {currentName && (
          <Button
            variant="ghost"
            size="sm"
            isLoading={submitting}
            loadingLabel="Clearing name"
            onClick={clear}
          >
            Clear name
          </Button>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={save}>
      <Input
        label="Display name"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        maxLength={DISPLAY_NAME_MAX_LENGTH}
        autoComplete="nickname"
        helperText={`Shown instead of your address in this community. Up to ${DISPLAY_NAME_MAX_LENGTH} characters.`}
        error={error ?? undefined}
        required
      />
      <div className={styles.actions}>
        <Button type="submit" size="sm" isLoading={submitting} loadingLabel="Saving name">
          Save
        </Button>
        <Button variant="secondary" size="sm" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
