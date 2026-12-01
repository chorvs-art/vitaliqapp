package expo.modules.vitaliqdevicesource

import android.annotation.SuppressLint
import android.content.Context
import android.health.connect.DeviceDataSource
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.os.Build
import android.os.OutcomeReceiver
import android.os.ext.SdkExtensions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Exposes one framework call: the synthetic package name (SPN) Health Connect uses as the
 * DataOrigin of steps it counts itself with this phone's own step sensor.
 *
 * Official reference (developer.android.com, Health Connect "Track steps"): from the June 2026
 * update, built-in steps carry a device-specific SPN such as `com.android.healthconnect.phone.j…`,
 * which "must not" be hard-coded; read it from HealthConnectManager.getCurrentDeviceDataSource().
 * The call needs Android 14 with SDK extension 22, and at least one Health Connect read permission.
 *
 * Resolves the SPN string, or null whenever it cannot be obtained (older Android, missing
 * extension, no read permission, any error). A null result means "not verified": the JS side then
 * never treats an SPN-shaped origin as the phone.
 */
class VitaliqDeviceSourceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VitaliqDeviceSource")

    AsyncFunction("getCurrentDeviceDataOrigin") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null || !isSupported()) {
        promise.resolve(null)
        return@AsyncFunction
      }
      fetchCurrentDeviceDataOrigin(context, promise)
    }
  }

  private fun isSupported(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
      SdkExtensions.getExtensionVersion(Build.VERSION_CODES.UPSIDE_DOWN_CAKE) >= 22

  // Guarded by isSupported(): Android 14 plus SDK extension 22, as the steps guide requires.
  @SuppressLint("NewApi")
  private fun fetchCurrentDeviceDataOrigin(context: Context, promise: Promise) {
    val manager = context.getSystemService(HealthConnectManager::class.java)
    if (manager == null) {
      promise.resolve(null)
      return
    }
    try {
      manager.getCurrentDeviceDataSource(
        context.mainExecutor,
        object : OutcomeReceiver<DeviceDataSource, HealthConnectException> {
          override fun onResult(result: DeviceDataSource) {
            promise.resolve(result.deviceDataOrigin.packageName)
          }

          override fun onError(error: HealthConnectException) {
            promise.resolve(null)
          }
        },
      )
    } catch (e: Throwable) {
      promise.resolve(null)
    }
  }
}
