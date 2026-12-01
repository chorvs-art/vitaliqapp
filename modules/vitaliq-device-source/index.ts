import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type NativeModule = { getCurrentDeviceDataOrigin(): Promise<string | null> };

/**
 * Optional on purpose: a binary built before this module existed simply has no native side, and
 * then the phone's step-counter origin stays unverified rather than crashing.
 */
const native = Platform.OS === 'android' ? requireOptionalNativeModule<NativeModule>('VitaliqDeviceSource') : null;

/** True when the installed binary contains the native module. */
export const deviceSourceAvailable = native !== null;

/**
 * The DataOrigin package name Health Connect gives steps counted by this phone itself, as reported
 * by the system. Null when the system cannot report it.
 */
export async function getCurrentDeviceDataOrigin(): Promise<string | null> {
  if (!native) return null;
  try {
    const v = await native.getCurrentDeviceDataOrigin();
    return typeof v === 'string' && v.length > 0 ? v : null;
  } catch {
    return null;
  }
}
