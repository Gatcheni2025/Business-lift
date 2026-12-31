"""Configure generated Flutter wrappers without committing signing credentials."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
ANDROID_ID = "com.asiyedriver.asiye"
ANDROID_TEMPLATE_ID = "za.co.teyza.teyza_shopper"
IOS_ID = os.environ.get("TEYZA_IOS_BUNDLE_ID") or "za.co.teyza.shopper"
FIREBASE_API_KEY = "AIzaSyC0dFsNcfwuYUbdCN6K2xrG3Ycx6tPvl_U"
NATIVE_CONFIG = ROOT / "assets/config/firebase_native.json"


def configure_community_pose():
    """Bundled on-device face orientation, only in explicitly opted-in QA builds."""
    if os.environ.get("TEYZA_OWN_EVIDENCE_QA") != "1":
        return
    activity = ROOT / "android/app/src/main/kotlin/za/co/teyza/teyza_shopper/MainActivity.kt"
    source = activity.read_text()
    marker = 'za.co.teyza/community-pose'
    referral = '.setMethodCallHandler { call, result -> bridge.handle(call, result) }'
    if marker not in source:
        if source.count(referral) != 1:
            raise SystemExit("Unexpected existing MainActivity; refusing to install pose bridge.")
        source = source.replace(referral, referral + '\n        val poseBridge = CommunityPoseBridge(this)\n        io.flutter.plugin.common.MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "za.co.teyza/community-pose")\n            .setMethodCallHandler { call, result -> poseBridge.handle(call, result) }', 1)
        activity.write_text(source)
    activity.with_name("CommunityPoseBridge.kt").write_text((ROOT / "scripts/templates/CommunityPoseBridge.kt").read_text())
    gradle = ROOT / "android/app/build.gradle.kts"
    dependency = 'implementation("com.google.mlkit:face-detection:16.1.7")'
    g = gradle.read_text()
    if dependency not in g:
        gradle.write_text(g + "\n\ndependencies {\n    " + dependency + "\n}\n")

def configure_referral_install():
    """Use the official Play referrer; retain codes until accepted or dismissed."""
    activity = ROOT / "android/app/src/main/kotlin/za/co/teyza/teyza_shopper/MainActivity.kt"
    source = activity.read_text()
    marker = 'za.co.teyza/referral-install'
    if marker not in source:
        pattern = r'class MainActivity\s*:\s*FlutterActivity\(\)\s*(?:\{\s*\})?\s*$'
        replacement = '''class MainActivity: FlutterActivity() {
    override fun configureFlutterEngine(flutterEngine: io.flutter.embedding.engine.FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val bridge = ReferralInstallBridge(applicationContext)
        io.flutter.plugin.common.MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "za.co.teyza/referral-install")
            .setMethodCallHandler { call, result -> bridge.handle(call, result) }
    }
}
'''
        source,count = re.subn(pattern,lambda _:replacement,source)
        if count != 1:
            raise SystemExit("Unexpected generated MainActivity; refusing to replace existing native code.")
        activity.write_text(source)
    activity.with_name("ReferralInstallBridge.kt").write_text('''package za.co.teyza.teyza_shopper

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import io.flutter.plugin.common.MethodChannel

internal class ReferralInstallBridge(private val context: Context) {
    private val prefs = context.getSharedPreferences("teyza_install_invite", Context.MODE_PRIVATE)
    private val valid = Regex("^[a-f0-9]{32}$")
    fun handle(call: io.flutter.plugin.common.MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "acknowledge" -> {
                if (call.arguments == prefs.getString("code", null)) prefs.edit().remove("code").apply()
                result.success(null)
            }
            "read" -> read(result)
            else -> result.notImplemented()
        }
    }
    private fun read(result: MethodChannel.Result) {
        val saved = prefs.getString("code", null)
        if (prefs.getBoolean("resolved", false)) {
            result.success(saved?.takeIf { valid.matches(it) })
            return
        }
        val client = InstallReferrerClient.newBuilder(context).build()
        val main = Handler(Looper.getMainLooper())
        var done = false
        fun finish(code: String?, permanent: Boolean) {
            main.post {
                if (done) return@post
                done = true
                try { client.endConnection() } catch (_: Exception) {}
                if (permanent) {
                    // Store the code before returning it, including across process death.
                    val savedOk = prefs.edit().putBoolean("resolved", true).putString("code", code).commit()
                    result.success(if (savedOk) code else null)
                } else result.success(null)
            }
        }
        main.postDelayed({ finish(null, false) }, 6000)
        try {
            client.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(responseCode: Int) {
                    when(responseCode) {
                        InstallReferrerClient.InstallReferrerResponse.OK -> {
                            try {
                                val referrer = client.installReferrer.installReferrer
                                val uri = Uri.parse("https://teyza.co.za/?" + referrer)
                                val codes = uri.getQueryParameters("teyza_invite")
                                val code = codes.singleOrNull()?.takeIf { valid.matches(it) }
                                finish(code, true)
                            } catch (_: Exception) { finish(null, false) }
                        }
                        InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED -> finish(null, true)
                        else -> finish(null, false)
                    }
                }
                override fun onInstallReferrerServiceDisconnected() { finish(null, false) }
            })
        } catch (_: Exception) { finish(null, false) }
    }
}
''')

def android_launch_screen():
    """Keep native startup and the first Flutter frame on the same light canvas."""
    res = ROOT / "android/app/src/main/res"
    key = "{http://schemas.android.com/apk/res/android}"
    ET.register_namespace("android", "http://schemas.android.com/apk/res/android")
    colors = ET.Element("resources")
    ET.SubElement(colors, "color", {"name": "teyza_launch_background"}).text = "#F7F8F5"
    ET.SubElement(colors, "color", {"name": "teyza_launch_icon_background"}).text = "#EAF3EC"
    color_path = res / "values/teyza_launch_colors.xml"
    color_path.parent.mkdir(parents=True, exist_ok=True)
    ET.ElementTree(colors).write(color_path, encoding="utf-8", xml_declaration=True)
    for folder in ("drawable", "drawable-v21"):
        path = res / folder / "launch_background.xml"
        path.parent.mkdir(parents=True, exist_ok=True)
        background = ET.Element("layer-list")
        ET.SubElement(background, "item", {key + "drawable": "@color/teyza_launch_background"})
        # API 26+ resolves this launcher to adaptive-icon XML. Let Drawable
        # inflate either that XML or the older PNG instead of using BitmapDrawable.
        ET.SubElement(background, "item", {
            key + "drawable": "@mipmap/ic_launcher",
            key + "width": "64dp", key + "height": "64dp",
            key + "gravity": "center",
        })
        ET.ElementTree(background).write(path, encoding="utf-8", xml_declaration=True)
    for folder in ("values", "values-night", "values-v31", "values-night-v31"):
        path = res / folder / "styles.xml"
        path.parent.mkdir(parents=True, exist_ok=True)
        document = ET.parse(path).getroot() if path.exists() else ET.Element("resources")
        for name in ("LaunchTheme", "NormalTheme"):
            style = next((item for item in document.findall("style") if item.get("name") == name), None)
            if style is None:
                style = ET.SubElement(document, "style", {"name": name, "parent": "@android:style/Theme.Light.NoTitleBar"})
            values = {
                "android:windowBackground": "@drawable/launch_background" if name == "LaunchTheme" else "@color/teyza_launch_background",
                "android:statusBarColor": "@color/teyza_launch_background",
                "android:navigationBarColor": "@color/teyza_launch_background",
                "android:windowLightStatusBar": "true",
                "android:windowLightNavigationBar": "true",
            }
            if folder.endswith("v31") and name == "LaunchTheme":
                values.update({
                    "android:windowSplashScreenBackground": "@color/teyza_launch_background",
                    "android:windowSplashScreenAnimatedIcon": "@mipmap/ic_launcher",
                    "android:windowSplashScreenIconBackgroundColor": "@color/teyza_launch_icon_background",
                })
            for item_name, value in values.items():
                item = next((item for item in style.findall("item") if item.get("name") == item_name), None)
                if item is None:
                    item = ET.SubElement(style, "item", {"name": item_name})
                item.text = value
        ET.ElementTree(document).write(path, encoding="utf-8", xml_declaration=True)


def ios_launch_screen():
    path = ROOT / "ios/Runner/Base.lproj/LaunchScreen.storyboard"
    if not path.exists():
        return
    document = ET.parse(path)
    view = document.find(".//view[@key='view']")
    if view is None:
        raise SystemExit("Cannot locate the generated iOS launch view.")
    background = view.find("color[@key='backgroundColor']")
    if background is None:
        background = ET.SubElement(view, "color")
    background.attrib.clear()
    background.attrib.update({"key": "backgroundColor", "red": str(247 / 255),
        "green": str(248 / 255), "blue": str(245 / 255), "alpha": "1",
        "colorSpace": "custom", "customColorSpace": "sRGB"})
    for asset in document.findall(".//resources/image[@name='LaunchImage']"):
        asset.set("width", "96")
        asset.set("height", "96")
    document.write(path, encoding="utf-8", xml_declaration=True)


def native_app_id(platform):
    value = os.environ.get("TEYZA_FIREBASE_" + platform.upper() + "_APP_ID", "").strip()
    config = {}
    if not value:
        config = json.loads(NATIVE_CONFIG.read_text())
        if config.get("projectId") != "business-lift-3c19c":
            raise SystemExit("Unexpected bundled Firebase project.")
        value = config.get(platform + "AppId", "")
    if value and not re.fullmatch(r"1:983479810697:" + platform + r":[a-fA-F0-9]+", value):
        raise SystemExit("Use the existing project's native " + platform + " Firebase app ID.")
    if platform == 'android':
        encoded = os.environ.get('TEYZA_ANDROID_GOOGLE_SERVICES_JSON_BASE64', '')
        if encoded:
            try:
                return validate_android_sdk(encoded, expected_app_id='')
            except SystemExit:
                return ''
        # An opaque app ID cannot establish which Android package it belongs to.
        return value if config.get('androidPackageName') == ANDROID_ID else ''
    return value


def android(signing):
    if signing == 'signed':
        encoded = os.environ.get('TEYZA_ANDROID_GOOGLE_SERVICES_JSON_BASE64', '')
        if not encoded:
            raise SystemExit('Run CONNECT-PLAY-PACKAGE.ps1 before signing: the Play package needs its matching Firebase registration.')
        validate_android_sdk(encoded)
        verify_play_upload_key()
        verify_android_google_oauth_for_signed_release(encoded)
    path = ROOT / "android/app/src/main/AndroidManifest.xml"
    ET.register_namespace("android", "http://schemas.android.com/apk/res/android")
    tree = ET.parse(path)
    manifest = tree.getroot()
    key = "{http://schemas.android.com/apk/res/android}"
    for permission in ("INTERNET", "ACCESS_COARSE_LOCATION", "ACCESS_FINE_LOCATION", "CAMERA", "POST_NOTIFICATIONS"):
        name = "android.permission." + permission
        if not any(p.get(key + "name") == name for p in manifest.findall("uses-permission")):
            ET.SubElement(manifest, "uses-permission", {key + "name": name})
    # Teyza uses provider login, not advertising identifiers. Remove permissions
    # contributed by dependencies from the final merged manifest.
    tools = "{http://schemas.android.com/tools}"
    ET.register_namespace("tools", "http://schemas.android.com/tools")
    for name in (
        "com.google.android.gms.permission.AD_ID",
        "android.permission.ACCESS_ADSERVICES_AD_ID",
        "android.permission.ACCESS_ADSERVICES_ATTRIBUTION",
        "android.permission.ACCESS_ADSERVICES_CUSTOM_AUDIENCE",
        "android.permission.ACCESS_ADSERVICES_TOPICS",
    ):
        for existing in list(manifest.findall("uses-permission")):
            if existing.get(key + "name") == name:
                manifest.remove(existing)
        ET.SubElement(manifest, "uses-permission", {key + "name": name, tools + "node": "remove"})
    manifest.find("application").set(key + "label", "Teyza")
    # Google Maps Android SDK uses its own package/SHA-restricted mobile key.
    # A website HTTP-referrer key or Firebase Auth key must never be reused.
    maps_key = os.environ.get("TEYZA_GOOGLE_MAPS_ANDROID_KEY", "").strip()
    if maps_key:
        if not re.fullmatch(r"AIza[A-Za-z0-9_-]{30,80}", maps_key):
            raise SystemExit("Invalid native Android Maps key format.")
        ET.SubElement(manifest.find("application"), "meta-data",
            {key + "name": "com.google.android.geo.API_KEY", key + "value": maps_key})
    main = next((a for a in manifest.find("application").findall("activity")
                 if a.get(key + "name", "").endswith("MainActivity")), None)
    if main is None:
        raise SystemExit("Cannot locate the Android activity for Firebase browser return.")
    # Keep the generated Kotlin namespace; explicitly address its activity while
    # the installed applicationId follows the existing Play Console app.
    if main.get(key + 'name') == '.MainActivity':
        main.set(key + 'name', ANDROID_TEMPLATE_ID + '.MainActivity')
    # Flutter's empty task affinity separates the browser callback activity from
    # the app's task. Firebase's SDK must receive its own reCAPTCHA intent and
    # return to the same Flutter activity; do not intercept that URI in Dart.
    if main.get(key + "taskAffinity") == "":
        del main.attrib[key + "taskAffinity"]
    # A token-free return link opens the app after a website visit. It grants no
    # access and carries no payment reference; the server remains authoritative.
    existing_return = any(
        data.get(key + 'scheme') == 'teyza' and data.get(key + 'host') == 'open'
        for item in main.findall('intent-filter') for data in item.findall('data'))
    if not existing_return:
        intent = ET.SubElement(main, 'intent-filter')
        ET.SubElement(intent, 'action', {key + 'name': 'android.intent.action.VIEW'})
        ET.SubElement(intent, 'category', {key + 'name': 'android.intent.category.DEFAULT'})
        ET.SubElement(intent, 'category', {key + 'name': 'android.intent.category.BROWSABLE'})
        ET.SubElement(intent, 'data', {key + 'scheme': 'teyza', key + 'host': 'open'})
    # Narrow, verified HTTPS invitation links, not the whole website.
    for path_key,invite_path in (("path","/referral.html"),("path","/referrals.html"),("pathPrefix","/i/"),("path","/agent-native-owner.html")):
        verified_invite = any(data.get(key+'scheme')=='https' and data.get(key+'host')=='teyza.co.za' and data.get(key+path_key)==invite_path and item.get(key+'autoVerify')=='true' for item in main.findall('intent-filter') for data in item.findall('data'))
        if not verified_invite:
            intent=ET.SubElement(main,'intent-filter',{key+'autoVerify':'true'})
            ET.SubElement(intent,'action',{key+'name':'android.intent.action.VIEW'})
            ET.SubElement(intent,'category',{key+'name':'android.intent.category.DEFAULT'})
            ET.SubElement(intent,'category',{key+'name':'android.intent.category.BROWSABLE'})
            ET.SubElement(intent,'data',{key+'scheme':'https',key+'host':'teyza.co.za',key+path_key:invite_path})
    for name, value in [("firebase_messaging_auto_init_enabled", "false"),
                        ("firebase_analytics_collection_enabled", "false")]:
        ET.SubElement(manifest.find("application"), "meta-data", {key + "name": name, key + "value": value})
    ET.SubElement(manifest, "uses-feature", {key + "name": "android.hardware.camera", key + "required": "false"})
    tree.write(path, encoding="utf-8", xml_declaration=True)
    app_id = native_app_id("android")
    if app_id:
        # FirebaseInitProvider needs resources before Dart starts, including for
        # OS-displayed notifications when the app process is not running.
        resources = ET.Element("resources")
        for name, value in {"google_app_id":app_id, "google_api_key":FIREBASE_API_KEY,
                            "gcm_defaultSenderId":"983479810697", "project_id":"business-lift-3c19c",
                            "google_storage_bucket":"business-lift-3c19c.firebasestorage.app"}.items():
            ET.SubElement(resources, "string", {"name":name, "translatable":"false"}).text = value
        config = ROOT / "android/app/src/main/res/values/teyza_firebase.xml"
        config.parent.mkdir(parents=True, exist_ok=True)
        ET.ElementTree(resources).write(config, encoding="utf-8", xml_declaration=True)
    gradle = ROOT / "android/app/build.gradle.kts"
    source = gradle.read_text()
    expected = re.findall(r'applicationId\s*=\s*"([^"]+)"', source)
    if len(expected) != 1 or expected[0] not in (ANDROID_TEMPLATE_ID, ANDROID_ID):
        raise SystemExit("Unexpected generated Android application ID.")
    source = re.sub(r'applicationId\s*=\s*"[^"]+"', 'applicationId = "' + ANDROID_ID + '"', source)
    source = source.replace("minSdk = flutter.minSdkVersion", "minSdk = maxOf(24, flutter.minSdkVersion)")
    if signing != "test":
        replacement = "signingConfig = null // Unsigned preparation bundle; never a debug upload key."
        if signing == "signed":
            required = ["TEYZA_ANDROID_KEYSTORE_PATH", "TEYZA_ANDROID_STORE_PASSWORD",
                        "TEYZA_ANDROID_KEY_ALIAS", "TEYZA_ANDROID_KEY_PASSWORD"]
            if any(not os.environ.get(key) for key in required):
                raise SystemExit("Android upload signing configuration is incomplete.")
            config = '''
    signingConfigs {
        create("upload") {
            storeFile = file(System.getenv("TEYZA_ANDROID_KEYSTORE_PATH"))
            storePassword = System.getenv("TEYZA_ANDROID_STORE_PASSWORD")
            keyAlias = System.getenv("TEYZA_ANDROID_KEY_ALIAS")
            keyPassword = System.getenv("TEYZA_ANDROID_KEY_PASSWORD")
        }
    }
'''
            source = source.replace("    buildTypes {", config + "\n    buildTypes {", 1)
            replacement = 'signingConfig = signingConfigs.getByName("upload")'
        source, count = re.subn(r'signingConfig\s*=\s*signingConfigs\.getByName\("debug"\)',
                                replacement, source)
        if count != 1:
            raise SystemExit("Expected one Flutter template signing entry; refusing an ambiguous release.")
    dependency = 'implementation("com.android.installreferrer:installreferrer:2.2")'
    if dependency not in source:
        source += '\n\ndependencies {\n    ' + dependency + '\n}\n'
    gradle.write_text(source)
    configure_referral_install()
    configure_community_pose()
    android_launch_screen()
    print("Android identity:", ANDROID_ID, "| signing:", signing)


def validate_android_sdk(encoded, expected_app_id=None):
    try:
        sdk = json.loads(base64.b64decode(encoded, validate=True))
    except (ValueError, TypeError):
        raise SystemExit('Invalid saved Android Firebase SDK configuration.')
    if sdk.get('project_info', {}).get('project_id') != 'business-lift-3c19c':
        raise SystemExit('Android Firebase SDK belongs to another project.')
    clients = [c for c in sdk.get('client', []) if
               c.get('client_info', {}).get('android_client_info', {}).get('package_name') == ANDROID_ID]
    if len(clients) != 1:
        raise SystemExit('Android Firebase SDK does not match ' + ANDROID_ID + '. Run CONNECT-PLAY-PACKAGE.ps1.')
    app_id = clients[0]['client_info'].get('mobilesdk_app_id')
    expected = os.environ.get('TEYZA_FIREBASE_ANDROID_APP_ID', '').strip() if expected_app_id is None else expected_app_id
    if not isinstance(app_id, str) or not re.fullmatch(r'1:983479810697:android:[a-fA-F0-9]+', app_id):
        raise SystemExit('Android Firebase app ID is not from the Teyza project.')
    if expected and app_id != expected:
        raise SystemExit('Android Firebase app ID and saved SDK configuration differ. Run CONNECT-PLAY-PACKAGE.ps1.')
    return app_id



def _google_client(value):
    client = (value or '').strip()
    if not re.fullmatch(r'[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com', client):
        raise SystemExit('Teyza signed authentication requires a real Google OAuth client ID in GitHub Actions variables.')
    return client


def validate_android_google_oauth(encoded, web_client_id, upload_sha1):
    """Fail signed Android builds with missing or mismatched Google OAuth."""
    try:
        sdk = json.loads(base64.b64decode(encoded, validate=True))
    except (ValueError, TypeError, json.JSONDecodeError):
        raise SystemExit('Android Firebase SDK secret is not a valid google-services.json.')
    client_id = _google_client(web_client_id)
    sha1 = re.sub(r'[\s:]', '', (upload_sha1 or '')).lower()
    if not re.fullmatch(r'[0-9a-f]{40}', sha1):
        raise SystemExit('The Teyza upload certificate SHA-1 is missing or malformed.')
    if sdk.get('project_info', {}).get('project_id') != 'business-lift-3c19c':
        raise SystemExit('Google sign-in Firebase SDK belongs to another project.')
    clients = [c for c in sdk.get('client', []) if
        c.get('client_info', {}).get('android_client_info', {}).get('package_name') == ANDROID_ID]
    if len(clients) != 1:
        raise SystemExit('Google login Android package mismatch: expected ' + ANDROID_ID)
    oauth = clients[0].get('oauth_client', [])
    if not any(c.get('client_type') == 3 and
        c.get('client_id') == client_id for c in oauth):
        raise SystemExit('TEYZA_GOOGLE_WEB_CLIENT_ID is missing from the Firebase Android SDK OAuth clients. Download the refreshed google-services.json after registering Google sign-in.')
    if not any(c.get('client_type') == 1 and
        c.get('android_info', {}).get('package_name') == ANDROID_ID and
        re.sub(r'[\s:]', '', c.get('android_info', {}).get('certificate_hash', '')).lower() == sha1
        for c in oauth):
        raise SystemExit('Google login Android SHA-1 mismatch: register the existing upload key SHA-1 in Firebase, refresh Google SDK secret; also register the Play app-signing SHA-1 for installed Play builds.')
    return True


def verify_android_google_oauth_for_signed_release(encoded):
    required = ['TEYZA_ANDROID_KEYSTORE_PATH', 'TEYZA_ANDROID_KEY_ALIAS',
                'TEYZA_ANDROID_STORE_PASSWORD']
    if any(not os.environ.get(name) for name in required):
        raise SystemExit('Cannot verify Google sign-in without the existing Teyza upload keystore.')
    try:
        certificate = subprocess.check_output(['keytool', '-exportcert',
            '-keystore', os.environ['TEYZA_ANDROID_KEYSTORE_PATH'],
            '-alias', os.environ['TEYZA_ANDROID_KEY_ALIAS'],
            '-storepass:env', 'TEYZA_ANDROID_STORE_PASSWORD'],
            stderr=subprocess.DEVNULL)
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit('Cannot read the existing Teyza upload signing certificate.')
    sha1 = hashlib.sha1(certificate).hexdigest()
    validate_android_google_oauth(encoded, os.environ.get('TEYZA_GOOGLE_WEB_CLIENT_ID'), sha1)
    print('Signed Teyza Google login identity matched Firebase Android app, Web OAuth client, and upload certificate SHA-1.')
    # Public fingerprints are safe to compare with Firebase; never print the
    # keystore, private key, access tokens, or saved SDK credential contents.
    print('Teyza upload certificate SHA-1: ' + ':'.join(sha1[i:i+2].upper() for i in range(0, 40, 2)))
    play_sha1 = os.environ.get('TEYZA_PLAY_APP_SIGNING_CERT_SHA1', '').strip()
    if play_sha1:
        validate_android_google_oauth(encoded, os.environ.get('TEYZA_GOOGLE_WEB_CLIENT_ID'), play_sha1)
        print('Google Play app-signing SHA-1 also matches the Firebase Android OAuth clients.')
    else:
        print('Google Play-distributed Google sign-in is not certified: compare the Play app-signing SHA-1 with Firebase and set TEYZA_PLAY_APP_SIGNING_CERT_SHA1.')


def validate_ios_google_oauth(signing):
    """iOS Google client, web server client and Firebase app must be explicit."""
    if signing != 'signed':
        return
    _google_client(os.environ.get('TEYZA_GOOGLE_WEB_CLIENT_ID'))
    ios_client = _google_client(os.environ.get('TEYZA_GOOGLE_IOS_CLIENT_ID'))
    if ios_client == os.environ['TEYZA_GOOGLE_WEB_CLIENT_ID'].strip():
        raise SystemExit('Google iOS OAuth client must be distinct from the Web OAuth client.')
    app = native_app_id('ios')
    expected = json.loads(NATIVE_CONFIG.read_text()).get('iosAppId')
    if not app:
        raise SystemExit('Signed iOS build requires TEYZA_FIREBASE_IOS_APP_ID in the Firebase project.')
    if not expected or app != expected:
        raise SystemExit('Teyza iOS Firebase app ID mismatch. Verify GitHub variable TEYZA_FIREBASE_IOS_APP_ID against Firebase Your apps / za.co.teyza.shopper; do not use an app ID from another registration.')
    if IOS_ID != 'za.co.teyza.shopper':
        raise SystemExit('iOS Google/Apple authentication requires the registered Teyza bundle za.co.teyza.shopper.')
    if not os.environ.get('TEYZA_APPLE_TEAM_ID', '').strip():
        raise SystemExit('Signed iOS build requires the real Apple Developer Team ID.')
    return True


def verify_play_upload_key():
    expected = re.sub(r'[\s:]', '', os.environ.get('TEYZA_PLAY_UPLOAD_CERT_SHA256', '')).lower()
    if not re.fullmatch(r'[0-9a-f]{64}', expected):
        raise SystemExit('Run CONNECT-PLAY-PACKAGE.ps1 to confirm the existing com.asiyedriver.asiye Play upload certificate.')
    required = ['TEYZA_ANDROID_KEYSTORE_PATH', 'TEYZA_ANDROID_KEY_ALIAS', 'TEYZA_ANDROID_STORE_PASSWORD']
    if any(not os.environ.get(name) for name in required):
        raise SystemExit('The existing Play upload keystore configuration is incomplete.')
    try:
        certificate = subprocess.check_output(['keytool', '-exportcert',
            '-keystore', os.environ['TEYZA_ANDROID_KEYSTORE_PATH'],
            '-alias', os.environ['TEYZA_ANDROID_KEY_ALIAS'],
            '-storepass:env', 'TEYZA_ANDROID_STORE_PASSWORD'], stderr=subprocess.DEVNULL)
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit('Could not read the configured existing Play upload certificate.')
    actual = hashlib.sha256(certificate).hexdigest()
    if actual != expected:
        # Certificate hashes are public; do not print keystores, aliases or passwords.
        raise SystemExit(
            'The saved GitHub upload key does not match the existing Play upload certificate. '
            'Play upload certificate SHA-256: ' + expected.upper() + '; '
            'GitHub keystore certificate SHA-256: ' + actual.upper() + '. '
            'Verify the Upload key certificate under Play Console > App integrity. '
            'Restore the original keystore only after confirming the matching certificate; '
            'do not generate a new signing key or disable this check.')
    return expected


def ios(signing='unsigned'):
    validate_ios_google_oauth(signing)
    if not re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+){2,}", IOS_ID):
        raise SystemExit("TEYZA_IOS_BUNDLE_ID must be an Apple bundle identifier.")
    path = ROOT / "ios/Runner/Info.plist"
    with path.open("rb") as file:
        info = plistlib.load(file)
    info.update({
        "CFBundleDisplayName": "Teyza",
        "CFBundleName": "Teyza",
        "NSContactsUsageDescription": "Choose a contact to save privately in your Teyza business contacts. Only your selected contact is saved.",
        "NSCameraUsageDescription": "Take a profile picture, a shop or product photo, or capture private documents and a selfie for seller verification.",
        "NSPhotoLibraryUsageDescription": "Choose a profile photo, a business logo, a product photo or a private seller verification document.",
        "NSLocationWhenInUseUsageDescription": "Use your location to find nearby shops or, when you are at your shop, save its map pin. You can also enter a location manually.",
        "UIBackgroundModes": ["fetch", "remote-notification"],
        "FirebaseMessagingAutoInitEnabled": False,
        "FirebaseAnalyticsCollectionEnabled": False,
    })
    url_types = info.setdefault("CFBundleURLTypes", [])
    if not any("teyza" in item.get("CFBundleURLSchemes", []) for item in url_types if isinstance(item, dict)):
        url_types.append({"CFBundleTypeRole":"Viewer", "CFBundleURLSchemes":["teyza"]})
    app_id = native_app_id("ios")
    if app_id:
        info["TeyzaFirebaseAppId"] = app_id
        # Same encoded scheme used by Firebase iOS PhoneAuthProvider.swift.
        info.setdefault("CFBundleURLTypes", []).append({"CFBundleTypeRole":"Editor",
            "CFBundleURLSchemes":["app-" + app_id.replace(":", "-")]})
        delegate = ROOT / "ios/Runner/AppDelegate.swift"
        source = delegate.read_text()
        marker = "return super.application(application, didFinishLaunchingWithOptions: launchOptions)"
        if marker not in source:
            raise SystemExit("Cannot locate iOS startup to configure background push safely.")
        bootstrap = '''if FirebaseApp.app() == nil,
      let appId = Bundle.main.object(forInfoDictionaryKey: "TeyzaFirebaseAppId") as? String {
      let options = FirebaseOptions(googleAppID: appId, gcmSenderID: "983479810697")
      options.apiKey = "''' + FIREBASE_API_KEY + '''"
      options.projectID = "business-lift-3c19c"
      options.storageBucket = "business-lift-3c19c.firebasestorage.app"
      FirebaseApp.configure(options: options)
    }
    '''
        delegate.write_text("import FirebaseCore\n" + source.replace(marker, bootstrap + marker, 1))
    # iOS Maps SDK API key is restricted by the iOS app's bundle ID in Google Cloud.
    maps_key = os.environ.get("TEYZA_GOOGLE_MAPS_IOS_KEY", "").strip()
    if maps_key:
        if not re.fullmatch(r"AIza[A-Za-z0-9_-]{30,80}", maps_key):
            raise SystemExit("Invalid native iOS Maps key format.")
        delegate = ROOT / "ios/Runner/AppDelegate.swift"
        source = delegate.read_text()
        marker = "return super.application(application, didFinishLaunchingWithOptions: launchOptions)"
        if marker not in source:
            raise SystemExit("Could not configure iOS Google Maps startup.")
        source = "import GoogleMaps\n" + source.replace(
            marker, 'GMSServices.provideAPIKey("' + maps_key + '")\n    ' + marker, 1)
        delegate.write_text(source)
    ios_client = os.environ.get("TEYZA_GOOGLE_IOS_CLIENT_ID", "").strip()
    web_client = os.environ.get("TEYZA_GOOGLE_WEB_CLIENT_ID", "").strip()
    if ios_client and web_client:
        if not ios_client.endswith(".apps.googleusercontent.com"):
            raise SystemExit("Use the registered iOS Google OAuth client ID.")
        info["GIDClientID"] = ios_client
        info["GIDServerClientID"] = web_client
        info.setdefault("CFBundleURLTypes", []).append({"CFBundleTypeRole":"Editor", "CFBundleURLSchemes":[
            "com.googleusercontent.apps."+ios_client.split(".apps.googleusercontent.com")[0]]})
    with path.open("wb") as file:
        plistlib.dump(info, file, sort_keys=False)
    entitlements = ROOT / "ios/Runner/Runner.entitlements"
    with entitlements.open("wb") as file:
        plistlib.dump({"com.apple.developer.applesignin":["Default"], "aps-environment":"production", "com.apple.developer.associated-domains":["applinks:teyza.co.za"]}, file)
    project = ROOT / "ios/Runner.xcodeproj/project.pbxproj"
    source = project.read_text()
    source = re.sub(r"PRODUCT_BUNDLE_IDENTIFIER = [^;]+;",
                    lambda m: "PRODUCT_BUNDLE_IDENTIFIER = " + IOS_ID +
                    (".RunnerTests" if "RunnerTests" in m.group() else "") + ";", source)
    source = source.replace("INFOPLIST_FILE = Runner/Info.plist;",
        "INFOPLIST_FILE = Runner/Info.plist;\n\t\t\t\tCODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements;")
    source = re.sub(r"IPHONEOS_DEPLOYMENT_TARGET = [^;]+;", "IPHONEOS_DEPLOYMENT_TARGET = 15.0;", source)
    project.write_text(source)
    podfile = ROOT / "ios/Podfile"
    if podfile.exists():
        source = podfile.read_text()
        source = re.sub(r"#?\s*platform :ios, '[^']+'", "platform :ios, '15.0'", source)
        marker = "flutter_additional_ios_build_settings(target)"
        bypass = '''
    target.build_configurations.each do |config|
      config.build_settings['GCC_PREPROCESSOR_DEFINITIONS'] ||= ['$(inherited)']
      config.build_settings['GCC_PREPROCESSOR_DEFINITIONS'] << 'BYPASS_PERMISSION_LOCATION_ALWAYS=1'
    end'''
        source = source.replace(marker, marker + bypass, 1)
        podfile.write_text(source)
    ios_launch_screen()
    print("iOS bundle:", IOS_ID, "| Apple capability, Google OAuth configuration and owner camera access")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("platform", choices=["android", "ios"])
    parser.add_argument("--signing", choices=["test", "unsigned", "signed"], default="unsigned")
    args = parser.parse_args()
    if args.platform == "android":
        android(args.signing)
        if os.environ.get('GITHUB_ENV'):
            with open(os.environ['GITHUB_ENV'], 'a') as environment:
                environment.write('TEYZA_FIREBASE_ANDROID_APP_ID=' + native_app_id('android') + '\n')
    else:
        ios(args.signing)


    from configure_facebook import configure
    configure(ROOT,args.platform)
