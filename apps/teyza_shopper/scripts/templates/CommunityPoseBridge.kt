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
        if (call.method == "analyzePreview") {
            analyzePreview(call, result)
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
                    "widthPx" to one?.boundingBox?.width(),
                    "centerX" to one?.boundingBox?.exactCenterX()?.toDouble()?.div(bitmap.width),
                    "centerY" to one?.boundingBox?.exactCenterY()?.toDouble()?.div(bitmap.height),
                    "widthRatio" to one?.boundingBox?.width()?.toDouble()?.div(bitmap.width),
                    "heightRatio" to one?.boundingBox?.height()?.toDouble()?.div(bitmap.height)
                ))
            }
            .addOnFailureListener { result.error("detector", "Movement could not be checked. Retake the selfie.", null) }
            .addOnCompleteListener { detector.close(); bitmap.recycle() }
    }
    // Single transient frame. No file, face template or network request.
    private fun analyzePreview(call: MethodCall, result: MethodChannel.Result) {
        val bytes = call.argument<ByteArray>("bytes")
        val w = call.argument<Int>("width")
        val h = call.argument<Int>("height")
        val rotation = call.argument<Int>("rotation")
        if (bytes == null || w == null || h == null || rotation == null ||
            w !in 160..2400 || h !in 160..2400 || w % 2 != 0 || h % 2 != 0 ||
            w.toLong() * h.toLong() > 3_000_000L || bytes.size != w * h * 3 / 2 ||
            rotation !in listOf(0,90,180,270)) {
            result.error("frame", "Live guide unavailable for this camera format.", null)
            return
        }
        val uprightW = if (rotation == 90 || rotation == 270) h else w
        val uprightH = if (rotation == 90 || rotation == 270) w else h
        val input = InputImage.fromByteArray(bytes,w,h,rotation,InputImage.IMAGE_FORMAT_NV21)
        val detector = FaceDetection.getClient(FaceDetectorOptions.Builder()
            .setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_ACCURATE)
            .setLandmarkMode(FaceDetectorOptions.LANDMARK_MODE_NONE)
            .setContourMode(FaceDetectorOptions.CONTOUR_MODE_NONE)
            .setMinFaceSize(0.15f).build())
        detector.process(input).addOnSuccessListener { faces ->
            val one = faces.singleOrNull()
            val box = one?.boundingBox
            result.success(mapOf(
                "faces" to faces.size,
                "yaw" to one?.headEulerAngleY?.toDouble(),
                "pitch" to one?.headEulerAngleX?.toDouble(),
                "roll" to one?.headEulerAngleZ?.toDouble(),
                "widthPx" to box?.width(),
                "centerX" to box?.exactCenterX()?.toDouble()?.div(uprightW),
                "centerY" to box?.exactCenterY()?.toDouble()?.div(uprightH),
                "widthRatio" to box?.width()?.toDouble()?.div(uprightW),
                "heightRatio" to box?.height()?.toDouble()?.div(uprightH)
            ))
        }.addOnFailureListener {
            result.error("detector", "Live face guidance could not read the frame.", null)
        }.addOnCompleteListener { detector.close() }
    }

}
