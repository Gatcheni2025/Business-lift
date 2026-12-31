package za.co.teyza.teyza_shopper

import android.graphics.BitmapFactory
import android.app.Activity
import android.view.WindowManager
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetectorOptions
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

// Bundled on-device ML Kit detector. It does not identify people, and this
// bridge never uploads pictures, stores templates, or returns a biometric ID.
internal class CommunityPoseBridge(private val activity: Activity) {
    private var secureDepth = 0
    fun handle(call: MethodCall, result: MethodChannel.Result) {
        if (call.method == "secureScreen") {
            val protect = call.arguments as? Boolean
            if (protect == null) { result.error("invalid", "Invalid screen state.", null); return }
            secureDepth = if (protect) (secureDepth + 1).coerceAtMost(20) else (secureDepth - 1).coerceAtLeast(0)
            if (secureDepth > 0) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            result.success(null)
            return
        }
        if (call.method != "analyzePortrait") {
            result.notImplemented()
            return
        }
        val bytes = call.arguments as? ByteArray
        if (bytes == null || bytes.size !in 100..2_000_000) {
            result.error("invalid", "Retake the photo.", null)
            return
        }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth < 100 || bounds.outHeight < 100 ||
            bounds.outWidth.toLong() * bounds.outHeight.toLong() > 5_000_000L) {
            result.error("invalid", "Retake the photo.", null)
            return
        }
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        if (bitmap == null) {
            result.error("invalid", "Retake the photo.", null)
            return
        }
        val detector = FaceDetection.getClient(
            FaceDetectorOptions.Builder()
                .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
                .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_NONE)
                .setContourMode(FaceDetectorOptions.CONTOUR_MODE_NONE)
                .setMinFaceSize(0.15f).build()
        )
        detector.process(InputImage.fromBitmap(bitmap, 0))
            .addOnSuccessListener { faces ->
                val one = faces.singleOrNull()
                result.success(mapOf(
                    "faces" to faces.size,
                    "yaw" to one?.headEulerAngleY?.toDouble(),
                    "pitch" to one?.headEulerAngleX?.toDouble(),
                    "roll" to one?.headEulerAngleZ?.toDouble(),
                    "widthPx" to one?.boundingBox?.width()
                ))
            }
            .addOnFailureListener { result.error("detector", "Movement could not be checked. Retake the selfie.", null) }
            .addOnCompleteListener { detector.close(); bitmap.recycle() }
    }
}
