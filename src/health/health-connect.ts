/**
 * iOS and web fallback. Health Connect is Android only, so this file must never import
 * react-native-health-connect. Metro picks health-connect.android.ts on Android instead.
 */
import { Platform } from 'react-native';

import type { HealthConnectStatus } from './health-connect.types';
import {
  HEALTH_METRICS,
  type HealthMetricKey,
  type HealthReadReport,
  type PermissionReport,
  type PermissionState,
} from './health-data.types';
import { emptyResult } from './normalize';

export const isHealthConnectSupported = false;

function unsupportedReport(): PermissionReport {
  return {
    states: Object.fromEntries(HEALTH_METRICS.map((m) => [m, 'unsupported'])) as Record<HealthMetricKey, PermissionState>,
    error: null,
    checkedAt: new Date().toISOString(),
  };
}

export async function getPermissionReport(): Promise<PermissionReport> {
  return unsupportedReport();
}

export async function requestHealthPermissions(): Promise<PermissionReport> {
  return unsupportedReport();
}

export async function readHealthData(_states: Record<HealthMetricKey, PermissionState>): Promise<HealthReadReport> {
  const now = new Date().toISOString();
  return {
    window: { start: now, end: now },
    metrics: Object.fromEntries(HEALTH_METRICS.map((m) => [m, emptyResult(m, 'unsupported')])) as HealthReadReport['metrics'],
    dailySteps: null,
    dailyStepsError: null,
    readAt: now,
  };
}

export async function getHealthConnectStatus(): Promise<HealthConnectStatus> {
  return {
    platform: Platform.OS,
    availability: 'unsupported-platform',
    sdkStatus: null,
    sdkStatusLabel: 'Not applicable',
    initialized: false,
    error: null,
    checkedAt: new Date().toISOString(),
  };
}
