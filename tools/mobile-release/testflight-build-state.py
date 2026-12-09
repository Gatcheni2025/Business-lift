"""Read the exact TestFlight build and print Apple's processing and beta states."""
import base64
import json
import os
import sys
import time
import urllib.parse
import urllib.request

import jwt


def lookup():
    key = os.environ["TEYZA_ASC_PRIVATE_KEY"].strip()
    if not key.startswith("-----BEGIN"):
        key = base64.b64decode(key, validate=True).decode()
    now = int(time.time())
    token = jwt.encode(
        {"iss": os.environ["TEYZA_ASC_ISSUER_ID"].strip(), "iat": now,
         "exp": now + 300, "aud": "appstoreconnect-v1"},
        key, algorithm="ES256", headers={"kid": os.environ["TEYZA_ASC_KEY_ID"].strip()},
    )
    query = urllib.parse.urlencode({
        "filter[app]": os.environ["APPLE_APP_ID"],
        "filter[version]": os.environ["BUILD_NUMBER"],
        "include": "preReleaseVersion,buildBetaDetail",
    })
    request = urllib.request.Request("https://api.appstoreconnect.apple.com/v1/builds?" + query,
                                     headers={"Authorization": "Bearer " + token})
    with urllib.request.urlopen(request, timeout=30) as response:
        result = json.load(response)
    included = {(row["type"], row["id"]): row["attributes"] for row in result.get("included", [])}
    for row in result["data"]:
        def related(name):
            rel = row.get("relationships", {}).get(name, {}).get("data") or {}
            return included.get((rel.get("type"), rel.get("id")), {})
        version = related("preReleaseVersion")
        if version.get("version") == os.environ["APP_VERSION"] and version.get("platform") == "IOS":
            if row["attributes"].get("expired"):
                raise SystemExit("Apple reports this build has expired.")
            state = row["attributes"]["processingState"]
            beta = related("buildBetaDetail")
            print("Apple build", os.environ["APP_VERSION"], os.environ["BUILD_NUMBER"], state,
                  "internal:", beta.get("internalBuildState"), "external:", beta.get("externalBuildState"), flush=True)
            if state in {"INVALID", "FAILED"}:
                raise SystemExit("Apple processing failed for this build.")
            return state
    print("Build is not visible in App Store Connect yet.", flush=True)
    return None


if __name__ == "__main__":
    if sys.argv[1] == "check":
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("present=" + str(lookup() is not None).lower(), file=output)
    elif sys.argv[1] == "wait":
        for _ in range(90):
            if lookup() == "VALID":
                break
            time.sleep(30)
        else:
            raise SystemExit("Timed out waiting for Apple's processing status.")
