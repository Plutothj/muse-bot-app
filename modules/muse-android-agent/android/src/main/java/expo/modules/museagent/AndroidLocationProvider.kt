package expo.modules.museagent

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Geocoder
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.util.Log
import expo.modules.kotlin.Promise
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * GMS-free native Android location provider.
 *
 * Why this exists alongside `expo-location`:
 * `expo-location` routes through Google Play Services (`FusedLocationProviderClient`),
 * whose Wi-Fi/Cell network location backend is blocked or dead on mainland China ROMs
 * (Samsung One UI China, Xiaomi, Huawei, OPPO, Vivo). Indoors, satellite GPS has no
 * fix and GMS fails silently until timeout — which made Muse fail to locate the user
 * over and over again.
 *
 * Android's built-in `LocationManager` routes through the ROM's own system network
 * location provider (Tencent/Baidu/Amap NLP on mainland devices), plus GPS/BeiDou and
 * the OS Fused provider on Android 12+. Racing all enabled providers concurrently yields
 * an indoor fix in ~0.5–2s without requiring GMS.
 */
object AndroidLocationProvider {
  private const val TAG = "MuseLocation"
  private const val GOOD_ACCURACY_METERS = 100f
  private const val SETTLE_WINDOW_MS = 2_500L
  private const val MAX_LAST_KNOWN_AGE_MS = 30 * 60 * 1000L

  @Volatile
  private var watchListener: LocationListener? = null

  @Volatile
  private var watchManager: LocationManager? = null

  @Volatile
  var lastFix: Map<String, Any?>? = null
    private set

  private fun hasFine(context: Context): Boolean =
    context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

  private fun hasCoarse(context: Context): Boolean =
    context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

  private fun hasBackground(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return hasFine(context) || hasCoarse(context)
    return context.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED
  }

  private fun hasAnyLocationPermission(context: Context): Boolean =
    hasFine(context) || hasCoarse(context)

  private fun isProviderAvailable(manager: LocationManager, provider: String): Boolean =
    try {
      manager.allProviders.contains(provider) && manager.isProviderEnabled(provider)
    } catch (_: Throwable) {
      false
    }

  private fun isServicesEnabled(manager: LocationManager): Boolean {
    return try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        manager.isLocationEnabled
      } else {
        isProviderAvailable(manager, LocationManager.GPS_PROVIDER) ||
          isProviderAvailable(manager, LocationManager.NETWORK_PROVIDER)
      }
    } catch (_: Throwable) {
      false
    }
  }

  fun getProvidersState(context: Context?): Map<String, Any?> {
    if (context == null) {
      return mapOf(
        "servicesEnabled" to false,
        "gpsEnabled" to false,
        "networkEnabled" to false,
        "fusedEnabled" to false,
        "passiveEnabled" to false,
        "fineGranted" to false,
        "coarseGranted" to false,
        "backgroundGranted" to false,
        "watching" to false,
      )
    }
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    val fusedName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) LocationManager.FUSED_PROVIDER else "fused"
    return mapOf(
      "servicesEnabled" to (manager?.let { isServicesEnabled(it) } ?: false),
      "gpsEnabled" to (manager?.let { isProviderAvailable(it, LocationManager.GPS_PROVIDER) } ?: false),
      "networkEnabled" to (manager?.let { isProviderAvailable(it, LocationManager.NETWORK_PROVIDER) } ?: false),
      "fusedEnabled" to (manager?.let { isProviderAvailable(it, fusedName) } ?: false),
      "passiveEnabled" to (manager?.let { isProviderAvailable(it, LocationManager.PASSIVE_PROVIDER) } ?: false),
      "fineGranted" to hasFine(context),
      "coarseGranted" to hasCoarse(context),
      "backgroundGranted" to hasBackground(context),
      "watching" to (watchListener != null),
    )
  }

  private fun isValidLocation(loc: Location?): Boolean {
    if (loc == null) return false
    if (!loc.latitude.isFinite() || !loc.longitude.isFinite()) return false
    if (loc.latitude == 0.0 && loc.longitude == 0.0) return false
    return true
  }

  private fun toMap(loc: Location, source: String): Map<String, Any?> {
    val ageMs = (System.currentTimeMillis() - loc.time).coerceAtLeast(0L)
    return mapOf(
      "ok" to true,
      "lat" to loc.latitude,
      "lng" to loc.longitude,
      "accuracy" to (if (loc.hasAccuracy()) loc.accuracy.toDouble() else null),
      "timestamp" to loc.time,
      "ageMs" to ageMs,
      "provider" to (loc.provider ?: "unknown"),
      "source" to source,
    )
  }

  /**
   * Scans every Android LocationManager provider's cache and picks the freshest,
   * sharpest valid coordinate.
   */
  @SuppressLint("MissingPermission")
  fun getLastKnownLocation(context: Context?, maxAgeMs: Long = MAX_LAST_KNOWN_AGE_MS): Map<String, Any?>? {
    if (context == null || !hasAnyLocationPermission(context)) return null
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null

    val candidates = mutableListOf<Location>()
    val providers = mutableListOf<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      providers.add(LocationManager.FUSED_PROVIDER)
    }
    providers.add(LocationManager.NETWORK_PROVIDER)
    providers.add(LocationManager.GPS_PROVIDER)
    providers.add(LocationManager.PASSIVE_PROVIDER)

    for (provider in providers) {
      try {
        if (!manager.allProviders.contains(provider)) continue
        val loc = manager.getLastKnownLocation(provider)
        if (isValidLocation(loc)) candidates.add(loc!!)
      } catch (_: Throwable) {
        // Provider unavailable or permission narrowed; continue with others.
      }
    }

    if (candidates.isEmpty()) return null
    val now = System.currentTimeMillis()
    val withinAge = candidates.filter { (now - it.time) <= maxAgeMs }
    val pool = if (withinAge.isNotEmpty()) withinAge else candidates

    // Prefer recent fixes first; break ties by tighter accuracy.
    val best = pool.maxWithOrNull(
      compareBy<Location> { it.time / 60_000L }
        .thenByDescending { if (it.hasAccuracy()) it.accuracy else 9999f }
        .thenBy { it.time },
    ) ?: return null

    val map = toMap(best, "last_known")
    lastFix = map
    return map
  }

  /**
   * Actively races all enabled native providers (Fused + Network + GPS) in parallel.
   *
   * Resolves immediately on the first accurate fix (<= 100m); if a coarser fix
   * lands first, waits up to 2.5s for a sharper provider before returning it.
   */
  @SuppressLint("MissingPermission")
  fun getFreshLocation(context: Context?, timeoutMs: Long, promise: Promise) {
    if (context == null) {
      promise.resolve(mapOf("ok" to false, "code" to "NO_CONTEXT", "message" to "原生上下文不可用"))
      return
    }
    if (!hasAnyLocationPermission(context)) {
      promise.resolve(mapOf("ok" to false, "code" to "PERMISSION_REQUIRED", "message" to "未授予位置权限"))
      return
    }
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
    if (manager == null) {
      promise.resolve(mapOf("ok" to false, "code" to "NO_MANAGER", "message" to "系统定位服务不可用"))
      return
    }
    if (!isServicesEnabled(manager)) {
      promise.resolve(mapOf("ok" to false, "code" to "SERVICES_DISABLED", "message" to "系统「位置信息」总开关未开启"))
      return
    }

    val targetProviders = mutableListOf<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isProviderAvailable(manager, LocationManager.FUSED_PROVIDER)) {
      targetProviders.add(LocationManager.FUSED_PROVIDER)
    }
    if (isProviderAvailable(manager, LocationManager.NETWORK_PROVIDER)) {
      targetProviders.add(LocationManager.NETWORK_PROVIDER)
    }
    if (hasFine(context) && isProviderAvailable(manager, LocationManager.GPS_PROVIDER)) {
      targetProviders.add(LocationManager.GPS_PROVIDER)
    }

    if (targetProviders.isEmpty()) {
      val cached = getLastKnownLocation(context)
      if (cached != null) {
        promise.resolve(cached)
      } else {
        promise.resolve(mapOf("ok" to false, "code" to "NO_PROVIDERS", "message" to "没有可用的定位源（请检查系统定位与网络定位设置）"))
      }
      return
    }

    val lock = Any()
    val handler = Handler(Looper.getMainLooper())
    val settled = AtomicBoolean(false)
    val signals = mutableListOf<CancellationSignal>()
    val legacyListeners = mutableListOf<LocationListener>()
    var bestLocation: Location? = null
    var settleRunnable: Runnable? = null
    var timeoutRunnable: Runnable? = null

    fun cleanup() {
      settleRunnable?.let { handler.removeCallbacks(it) }
      timeoutRunnable?.let { handler.removeCallbacks(it) }
      for (signal in signals) {
        try {
          signal.cancel()
        } catch (_: Throwable) {
        }
      }
      for (listener in legacyListeners) {
        try {
          manager.removeUpdates(listener)
        } catch (_: Throwable) {
        }
      }
    }

    fun finishWith(payload: Map<String, Any?>) {
      if (!settled.compareAndSet(false, true)) return
      handler.post { cleanup() }
      promise.resolve(payload)
    }

    fun consider(loc: Location?) {
      if (!isValidLocation(loc) || settled.get()) return
      val candidate = loc!!
      synchronized(lock) {
        val prev = bestLocation
        val isBetter = prev == null ||
          (candidate.hasAccuracy() && (!prev.hasAccuracy() || candidate.accuracy < prev.accuracy)) ||
          candidate.time > prev.time + 5_000L
        if (isBetter) bestLocation = candidate

        val accuracy = if (candidate.hasAccuracy()) candidate.accuracy else 999f
        if (accuracy <= GOOD_ACCURACY_METERS) {
          val map = toMap(candidate, "native_live")
          lastFix = map
          finishWith(map)
          return
        }

        // Coarse fix arrived: hold briefly in case GPS or Wi-Fi beats it.
        if (settleRunnable == null) {
          val runnable = Runnable {
            val chosen = bestLocation
            if (chosen != null) {
              val map = toMap(chosen, "native_live")
              lastFix = map
              finishWith(map)
            }
          }
          settleRunnable = runnable
          handler.postDelayed(runnable, SETTLE_WINDOW_MS)
        }
      }
    }

    val hardTimeout = Runnable {
      val chosen = bestLocation
      if (chosen != null) {
        val map = toMap(chosen, "native_live")
        lastFix = map
        finishWith(map)
        return@Runnable
      }
      val cached = getLastKnownLocation(context)
      if (cached != null) {
        finishWith(cached)
        return@Runnable
      }
      finishWith(
        mapOf(
          "ok" to false,
          "code" to "TIMEOUT",
          "message" to "在 ${timeoutMs / 1000} 秒内未获取到新坐标",
          "providers" to targetProviders,
        ),
      )
    }
    timeoutRunnable = hardTimeout
    handler.postDelayed(hardTimeout, timeoutMs.coerceIn(3_000L, 25_000L))

    handler.post {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        for (provider in targetProviders) {
          try {
            val signal = CancellationSignal()
            signals.add(signal)
            manager.getCurrentLocation(provider, signal, context.mainExecutor) { location ->
              consider(location)
            }
          } catch (error: Throwable) {
            Log.w(TAG, "getCurrentLocation($provider) failed", error)
          }
        }
      } else {
        for (provider in targetProviders) {
          try {
            val listener = object : LocationListener {
              override fun onLocationChanged(location: Location) {
                consider(location)
              }
              @Deprecated("Deprecated in Android API")
              override fun onStatusChanged(p: String?, status: Int, extras: Bundle?) {}
              override fun onProviderEnabled(p: String) {}
              override fun onProviderDisabled(p: String) {}
            }
            legacyListeners.add(listener)
            manager.requestLocationUpdates(provider, 1_000L, 0f, listener, Looper.getMainLooper())
          } catch (error: Throwable) {
            Log.w(TAG, "requestLocationUpdates($provider) failed", error)
          }
        }
      }
    }
  }

  /**
   * Low-power distance-gated native watcher.
   *
   * Listens on FUSED (Android 12+) or NETWORK + PASSIVE with a spatial gate
   * (default >= 80m, >= 60s) so location changes trigger proactive sensing without
   * continuous GPS drain or GMS dependency.
   */
  @SuppressLint("MissingPermission")
  fun startWatch(
    context: Context?,
    minDistanceMeters: Float,
    minTimeMs: Long,
    onLocation: (Map<String, Any?>) -> Unit,
  ): Boolean {
    if (context == null || !hasAnyLocationPermission(context)) return false
    val manager = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
    if (!isServicesEnabled(manager)) return false

    stopWatch()

    val listener = object : LocationListener {
      override fun onLocationChanged(location: Location) {
        if (!isValidLocation(location)) return
        val map = toMap(location, "native_watch")
        lastFix = map
        onLocation(map)
      }
      @Deprecated("Deprecated in Android API")
      override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
      override fun onProviderEnabled(provider: String) {}
      override fun onProviderDisabled(provider: String) {}
    }

    val safeTime = minTimeMs.coerceAtLeast(30_000L)
    val safeDistance = minDistanceMeters.coerceAtLeast(50f)
    val providers = mutableListOf<String>()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isProviderAvailable(manager, LocationManager.FUSED_PROVIDER)) {
      providers.add(LocationManager.FUSED_PROVIDER)
    } else if (isProviderAvailable(manager, LocationManager.NETWORK_PROVIDER)) {
      providers.add(LocationManager.NETWORK_PROVIDER)
    }
    if (isProviderAvailable(manager, LocationManager.PASSIVE_PROVIDER)) {
      providers.add(LocationManager.PASSIVE_PROVIDER)
    }
    if (providers.isEmpty() && hasFine(context) && isProviderAvailable(manager, LocationManager.GPS_PROVIDER)) {
      providers.add(LocationManager.GPS_PROVIDER)
    }
    if (providers.isEmpty()) return false

    // Mark listener handle before posting so a rapid stopWatch() cancels cleanly.
    watchListener = listener
    watchManager = manager
    Handler(Looper.getMainLooper()).post {
      if (watchListener !== listener) return@post
      var registered = false
      for (provider in providers) {
        try {
          manager.requestLocationUpdates(provider, safeTime, safeDistance, listener, Looper.getMainLooper())
          registered = true
        } catch (error: Throwable) {
          Log.w(TAG, "watch($provider) failed", error)
        }
      }
      if (!registered && watchListener === listener) {
        watchListener = null
        watchManager = null
      }
    }
    return true
  }

  fun stopWatch() {
    val listener = watchListener
    val manager = watchManager
    watchListener = null
    watchManager = null
    if (listener != null && manager != null) {
      Handler(Looper.getMainLooper()).post {
        try {
          manager.removeUpdates(listener)
        } catch (_: Throwable) {
        }
      }
    }
  }

  /**
   * Native Android Geocoder fallback when backend/Amap is unreachable.
   * Never throws; returns null when geocoder service is absent on the ROM.
   */
  @Suppress("DEPRECATION")
  fun reverseGeocodeNative(context: Context?, lat: Double, lng: Double): Map<String, Any?>? {
    if (context == null || !Geocoder.isPresent()) return null
    return try {
      val geocoder = Geocoder(context, Locale.CHINA)
      val results = geocoder.getFromLocation(lat, lng, 1)
      val first = results?.firstOrNull() ?: return null
      val city = first.locality ?: first.adminArea ?: ""
      val district = first.subLocality ?: ""
      val address = first.getAddressLine(0) ?: listOfNotNull(first.adminArea, first.locality, first.subLocality, first.thoroughfare, first.featureName).joinToString("")
      mapOf(
        "found" to true,
        "city" to city,
        "district" to district,
        "address" to address,
        "poiName" to (first.featureName ?: first.thoroughfare ?: district),
      )
    } catch (_: Throwable) {
      null
    }
  }
}
