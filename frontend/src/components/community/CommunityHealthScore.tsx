'use client';

import React from 'react';
import useSWR from 'swr';

import { fetcher } from '@/lib/swr';

import styles from './CommunityHealthScore.module.css';

export interface CommunityHealth {
  score: number | null;
  activityScore: number | null;
  repaymentRate: number | null;
  participationRate: number | null;
  activeMembers: number;
  participatingMembers: number;
  recentTransactions: number;
  windowDays: number;
}

interface Props {
  communityId: string;
}

interface MetricProps {
  label: string;
  value: number | null;
  description: string;
}

function Metric({
  label,
  value,
  description,
}: MetricProps): React.JSX.Element {
  return (
    <div className={styles.metric}>
      <div className={styles.metricHeader}>
        <span className={styles.metricLabel}>{label}</span>

        <span className={styles.metricValue}>
          {value === null ? 'Not available' : `${value}%`}
        </span>
      </div>

      {value !== null ? (
        <div
          className={styles.progressTrack}
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
        >
          <div
            className={styles.progressFill}
            style={{ width: `${value}%` }}
          />
        </div>
      ) : (
        <p className={styles.unavailable}>{description}</p>
      )}

      <p className={styles.metricDescription}>{description}</p>
    </div>
  );
}

export function CommunityHealthScore({
  communityId,
}: Props): React.JSX.Element {
  const { data, error, isLoading } = useSWR<CommunityHealth>(
    communityId
      ? `/api/v1/communities/${encodeURIComponent(communityId)}/health`
      : null,
    fetcher
  );

  if (isLoading) {
    return (
      <section
        className={styles.container}
        aria-labelledby="community-health-heading"
      >
        <h2 id="community-health-heading" className={styles.heading}>
          Community Health
        </h2>

        <p role="status" className={styles.status}>
          Loading community health metrics...
        </p>
      </section>
    );
  }

  if (error) {
    return (
      <section
        className={styles.container}
        aria-labelledby="community-health-heading"
      >
        <h2 id="community-health-heading" className={styles.heading}>
          Community Health
        </h2>

        <p role="alert" className={styles.error}>
          Community health information is currently unavailable.
        </p>
      </section>
    );
  }

  if (!data) {
    return (
      <section
        className={styles.container}
        aria-labelledby="community-health-heading"
      >
        <h2 id="community-health-heading" className={styles.heading}>
          Community Health
        </h2>

        <p className={styles.status}>
          No community health information is available yet.
        </p>
      </section>
    );
  }

  return (
    <section
      className={styles.container}
      aria-labelledby="community-health-heading"
    >
      <div className={styles.header}>
        <div>
          <h2 id="community-health-heading" className={styles.heading}>
            Community Health
          </h2>

          <p className={styles.subtitle}>
            Community performance over the previous {data.windowDays} days.
          </p>
        </div>

        <div
          className={styles.score}
          aria-label={
            data.score === null
              ? 'Community health score unavailable'
              : `Community health score ${data.score} out of 100`
          }
        >
          <span className={styles.scoreValue}>
            {data.score === null ? '—' : data.score}
          </span>

          <span className={styles.scoreLabel}>/ 100</span>
        </div>
      </div>

      {data.score === null && (
        <p className={styles.status} role="status">
          More community activity is required to calculate a health score.
        </p>
      )}

      <div className={styles.metrics}>
        <Metric
          label="Activity"
          value={data.activityScore}
          description={`${data.recentTransactions} transactions in the last ${data.windowDays} days`}
        />

        <Metric
          label="Repayment"
          value={data.repaymentRate}
          description="Percentage of matured loan amounts repaid"
        />

        <Metric
          label="Participation"
          value={data.participationRate}
          description={`${data.participatingMembers} of ${data.activeMembers} active members participated`}
        />
      </div>

      <p className={styles.footer}>
        Calculated from recorded community activity, membership and loan data.
      </p>
    </section>
  );
}
