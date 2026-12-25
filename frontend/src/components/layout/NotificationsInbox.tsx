'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from '@/hooks/useLocale';
import { useWallet } from '@/hooks/useWallet';
import { getNotificationHref, useNotifications, type Notification } from '@/hooks/useNotifications';
import styles from './NotificationsInbox.module.css';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Highest count shown in the badge; anything above renders as `99+`. */
const BADGE_MAX = 99;

function BellIcon() {
  return (
    <svg
      className={styles.bellIcon}
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function formatTimestamp(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Header bell with an unread badge and a dropdown of recent notifications.
 *
 * Renders nothing until a wallet is connected. The panel is a labelled dialog
 * that traps Tab focus, closes on Escape or an outside click and returns focus
 * to the bell. Opening an item marks it read and follows its link.
 */
export function NotificationsInbox() {
  const { connected } = useWallet();
  return connected ? <InboxPanel /> : null;
}

function InboxPanel() {
  const { t, locale } = useTranslation();
  const {
    notifications,
    unreadCount,
    available,
    isLoading,
    error,
    actionError,
    markingAll,
    markRead,
    markAllRead,
    refresh,
  } = useNotifications();

  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const panelId = useId();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;

    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;

      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const firstEl = focusable[0];
      const lastEl = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === firstEl || active === panelRef.current)) {
        event.preventDefault();
        lastEl.focus();
      } else if (!event.shiftKey && active === lastEl) {
        event.preventDefault();
        firstEl.focus();
      }
    };

    const onPointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        close(false);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, close]);

  const handleOpenItem = (item: Notification) => {
    if (item.read_at === null) void markRead(item.id);
    close(false);
  };

  const badgeText = unreadCount > BADGE_MAX ? `${BADGE_MAX}+` : String(unreadCount);
  const buttonLabel =
    unreadCount > 0
      ? t('notifications.openWithUnread', { count: unreadCount })
      : t('notifications.open');

  const hasLoadedOnce = notifications.length > 0;
  const showLoading = isLoading && !hasLoadedOnce;
  const showError = Boolean(error) && !hasLoadedOnce;
  const showEmpty = !showLoading && !showError && notifications.length === 0;

  // No notifications API on this server yet: show nothing rather than an error.
  if (!available) return null;

  return (
    <div className={styles.wrapper} ref={wrapperRef}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.bellButton}
        aria-label={buttonLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <BellIcon />
        {unreadCount > 0 && (
          <span className={styles.badge} data-testid="notifications-badge" aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className={styles.backdrop} aria-hidden="true" onClick={() => close(false)} />
          <div
            id={panelId}
            ref={panelRef}
            className={styles.panel}
            role="dialog"
            aria-labelledby={titleId}
            tabIndex={-1}
          >
            <div className={styles.panelHeader}>
              <h2 id={titleId} className={styles.panelTitle}>
                {t('notifications.title')}
              </h2>
              <div className={styles.headerActions}>
                <button
                  type="button"
                  className={styles.markAllButton}
                  onClick={() => void markAllRead()}
                  disabled={unreadCount === 0 || markingAll}
                >
                  {t('notifications.markAllRead')}
                </button>
                <button
                  type="button"
                  className={styles.closeButton}
                  aria-label={t('common.close')}
                  onClick={() => close(true)}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
            </div>

            {actionError && (
              <p className={styles.actionError} role="alert">
                {t('notifications.actionFailed')}
              </p>
            )}

            <div className={styles.panelBody} aria-busy={showLoading}>
              {showLoading && (
                <div className={styles.skeletonList} role="status">
                  <span className={styles.srOnly}>{t('notifications.loading')}</span>
                  <div className={styles.skeletonRow} aria-hidden="true" />
                  <div className={styles.skeletonRow} aria-hidden="true" />
                  <div className={styles.skeletonRow} aria-hidden="true" />
                </div>
              )}

              {showError && (
                <div className={styles.stateBox} role="alert">
                  <p className={styles.errorText}>{t('notifications.error')}</p>
                  <button type="button" className={styles.retryButton} onClick={refresh}>
                    {t('common.retry')}
                  </button>
                </div>
              )}

              {showEmpty && <div className={styles.stateBox}>{t('notifications.empty')}</div>}

              {hasLoadedOnce && (
                <ul className={styles.list}>
                  {notifications.map((item) => {
                    const unread = item.read_at === null;
                    const time = formatTimestamp(item.created_at, locale);
                    return (
                      <li
                        key={item.id}
                        className={[styles.item, unread ? styles.itemUnread : '']
                          .filter(Boolean)
                          .join(' ')}
                      >
                        <Link
                          href={getNotificationHref(item)}
                          className={styles.itemLink}
                          onClick={() => handleOpenItem(item)}
                        >
                          {unread ? (
                            <span className={styles.unreadDot} aria-hidden="true" />
                          ) : (
                            <span className={styles.readSpacer} aria-hidden="true" />
                          )}
                          <span className={styles.itemContent}>
                            {unread && (
                              <span className={styles.srOnly}>{t('notifications.unread')}: </span>
                            )}
                            <span className={styles.itemTitle}>{item.title}</span>
                            {item.body && <span className={styles.itemBody}>{item.body}</span>}
                            {time && (
                              <time className={styles.itemTime} dateTime={item.created_at}>
                                {time}
                              </time>
                            )}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
