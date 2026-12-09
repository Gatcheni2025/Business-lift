"""Exercise public shopper discovery on a fresh Android emulator in central Durban."""
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=20)


def check(package):
    end = time.monotonic() + 210
    last_tap = 0
    confirmed = False
    while time.monotonic() < end:
        # Send a fresh GPS fix after listeners register with Android.
        adb("emu", "geo", "fix", "31.0245", "-29.8579")
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/shopper.xml")
            tree = ET.fromstring(adb("exec-out", "cat", "/sdcard/shopper.xml"))
        except (subprocess.SubprocessError, ET.ParseError):
            time.sleep(2)
            continue
        for node in tree.iter("node"):
            if node.get("package") != package:
                continue
            labels = (node.get("content-desc", ""), node.get("text", ""))
            for label in labels:
                match = re.search(r'\b([1-9]\d*) businesses near you\b', label, re.I)
                if confirmed and match:
                    print("Signed app on Android displayed", match[1], "nearby businesses in Durban.")
                    return
            actions = {"Choose location", "Use my current location", "Confirm"}
            label = next((value.strip() for value in labels if value.strip() in actions), None)
            if label and node.get("enabled") == "true" and time.monotonic() - last_tap > 4:
                x1, y1, x2, y2 = map(int, re.findall(r'\d+', node.get("bounds")))
                adb("shell", "input", "tap", str((x1+x2)//2), str((y1+y2)//2))
                confirmed |= label == "Confirm"
                last_tap = time.monotonic()
                print("Tapped", label, flush=True)
                break
        time.sleep(2)
    raise RuntimeError("Could not confirm GPS and observe populated shopper results on the signed APK")


def check_home_chat(package, business):
    def live_nodes():
        adb("shell","uiautomator","dump","/sdcard/shopper.xml")
        tree=ET.fromstring(adb("exec-out","cat","/sdcard/shopper.xml"))
        return [n for n in tree.iter("node") if n.get("package")==package]

    def find_node(predicate):
        deadline=time.monotonic()+65
        while time.monotonic()<deadline:
            try:
                for node in live_nodes():
                    labels=(node.get("content-desc","")+"\n"+node.get("text","")).strip()
                    if predicate(node,labels):return node
            except (subprocess.SubprocessError,ET.ParseError):
                pass
            time.sleep(2)
        raise RuntimeError("Expected shopper control did not appear")

    def tap(node):
        x1,y1,x2,y2=map(int,re.findall(r'\d+',node.get("bounds")))
        adb("shell","input","tap",str((x1+x2)//2),str((y1+y2)//2))

    if not re.fullmatch(r"[A-Za-z0-9]+",business):raise ValueError("Unsupported test listing")
    search=find_node(lambda n,label:"Find shops & services" in label or n.get("class")=="android.widget.EditText")
    tap(search)
    adb("shell","input","text",business)
    time.sleep(1)
    adb("shell","input","keyevent","111")
    find_node(lambda n,label:business in label and n.get("class")!="android.widget.EditText")
    chat=find_node(lambda n,label:"Chat" in label.splitlines() and n.get("enabled")=="true")
    tap(chat)
    find_node(lambda n,label:"Sign in to chat" in label)
    print("Signed shopper APK opened in-app chat sign-in from",business,"without a published WhatsApp number.")


if __name__ == "__main__":
    try:
        check(sys.argv[1])
        if os.environ.get('CHAT_TEST_BUSINESS'):
            check_home_chat(sys.argv[1],os.environ['CHAT_TEST_BUSINESS'])
    finally:
        Path("shopper-screen.png").write_bytes(adb("exec-out", "screencap", "-p"))
