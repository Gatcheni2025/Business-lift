#!/usr/bin/env python3
"""Candidate isolated image worker. Not a public upload handler.
Run with a minimal environment, separate OS identity, no DB or signing secrets,
no network except a configured local ClamAV Unix socket, hard process timeout,
memory/CPU limits and private temporary storage. Only normalized bytes go to
stdout; diagnostics never contain input, filename or scanner signature names.
"""
import argparse
import io
import os
from pathlib import Path
import resource
import socket
import stat
import struct
import sys
import time
import warnings

MAX_BYTES = 10 * 1024 * 1024
MAX_PIXELS = 20_000_000
MAX_EDGE = 6000
MIN_EDGE = 320
FORMATS = ('JPEG', 'PNG')

class EvidenceError(Exception):
    pass

def require(ok, code):
    if not ok:
        raise EvidenceError(code)

def clamd_command(path, command, chunks=(), timeout=12):
    """Local Unix socket only. Bounded total time, framing and response."""
    path = Path(path)
    require(path.is_absolute() and path.exists() and stat.S_ISSOCK(path.stat().st_mode),
            'SCANNER_UNAVAILABLE')
    deadline = time.monotonic() + timeout
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            def remaining():
                left = deadline - time.monotonic()
                require(left > 0, 'SCANNER_UNAVAILABLE')
                sock.settimeout(left)
            remaining()
            sock.connect(str(path))
            remaining()
            sock.sendall(b'z' + command + b'\0')
            for chunk in chunks:
                remaining()
                sock.sendall(struct.pack('>I', len(chunk)) + chunk)
            if command == b'INSTREAM':
                remaining()
                sock.sendall(b'\0' * 4)
            answer = bytearray()
            while len(answer) < 4096:
                remaining()
                part = sock.recv(min(512, 4096-len(answer)))
                if not part:
                    break
                answer.extend(part)
                if b'\0' in answer:
                    break
            require(answer.count(0) == 1 and answer.endswith(b'\0'), 'SCANNER_UNAVAILABLE')
            return bytes(answer[:-1])
    except (OSError, TimeoutError):
        raise EvidenceError('SCANNER_UNAVAILABLE') from None

def scan_local(path, data):
    require(0 < len(data) <= MAX_BYTES, 'FILE_SIZE')
    # Detect outdated or missing signature data before every upload.
    version = clamd_command(path, b'VERSION')
    import re
    from datetime import datetime, timezone
    require(re.fullmatch(rb'ClamAV [^/\r\n]+/\d+/[^/\r\n]+', version) is not None,
            'SCANNER_SIGNATURES_UNAVAILABLE')
    try:
        stamp = datetime.strptime(version.rsplit(b'/', 1)[1].decode('ascii').strip(),
                                  '%a %b %d %H:%M:%S %Y').replace(tzinfo=timezone.utc)
        age = (datetime.now(timezone.utc)-stamp).total_seconds()
    except (ValueError, UnicodeError):
        raise EvidenceError('SCANNER_SIGNATURES_UNAVAILABLE') from None
    require(-600 <= age <= 72*3600, 'SCANNER_SIGNATURES_UNAVAILABLE')
    reply = clamd_command(path, b'INSTREAM',
                          (data[i:i+65536] for i in range(0, len(data), 65536)))
    if reply == b'stream: OK':
        return True
    if reply.endswith(b' FOUND'):
        raise EvidenceError('FILE_REJECTED')
    raise EvidenceError('SCANNER_UNAVAILABLE')

def normalize(data, declared_mime, scanner):
    """Verify actual image, scan input/output, discard metadata and raw file.
    Test injection is only callable in Python; the CLI has no bypass option.
    """
    from PIL import Image, ImageOps, ImageFile, PngImagePlugin
    require(isinstance(data, bytes) and 0 < len(data) <= MAX_BYTES, 'FILE_SIZE')
    require(declared_mime in ('image/jpeg', 'image/png'), 'FILE_TYPE')
    expected = 'JPEG' if declared_mime == 'image/jpeg' else 'PNG'
    require(data.startswith(b'\xff\xd8\xff' if expected == 'JPEG' else b'\x89PNG\r\n\x1a\n'),
            'FILE_TYPE')
    require(scanner(data) is True, 'SCANNER_UNAVAILABLE')
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    ImageFile.LOAD_TRUNCATED_IMAGES = False
    PngImagePlugin.MAX_TEXT_CHUNK = 256 * 1024
    PngImagePlugin.MAX_TEXT_MEMORY = 1024 * 1024
    def validate(im):
        require(im.format == expected and getattr(im, 'n_frames', 1) == 1, 'FILE_TYPE')
        w,h = im.size
        require(MIN_EDGE <= min(w,h) and max(w,h) <= MAX_EDGE and w*h <= MAX_PIXELS,
                'IMAGE_DIMENSIONS')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data), formats=FORMATS) as im:
                validate(im)
                im.verify()
            with Image.open(io.BytesIO(data), formats=FORMATS) as im:
                validate(im)
                im.load()
                oriented = ImageOps.exif_transpose(im)
                rgba = oriented.convert('RGBA')
                # New pixels only; no EXIF, ICC, XMP, comments or source filename.
                clean = Image.new('RGB', rgba.size, (255,255,255))
                clean.paste(rgba, mask=rgba.getchannel('A'))
                out = io.BytesIO()
                clean.save(out, format='JPEG', quality=95, subsampling=0,
                           optimize=False, exif=b'')
                normalized = out.getvalue()
    except EvidenceError:
        raise
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombWarning,
            Image.DecompressionBombError, MemoryError):
        raise EvidenceError('IMAGE_INVALID') from None
    require(0 < len(normalized) <= MAX_BYTES, 'NORMALIZED_FILE_SIZE')
    require(scanner(normalized) is True, 'SCANNER_UNAVAILABLE')
    return normalized

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--mime', choices=['image/jpeg','image/png'], required=True)
    ap.add_argument('--clamd-socket', required=True)
    args = ap.parse_args()
    # Supplement, not replace, external service isolation.
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    resource.setrlimit(resource.RLIMIT_CPU,(15,15))
    resource.setrlimit(resource.RLIMIT_AS,(512*1024*1024,512*1024*1024))
    os.umask(0o077)
    data = sys.stdin.buffer.read(MAX_BYTES+1)
    result = normalize(data,args.mime,lambda b:scan_local(args.clamd_socket,b))
    sys.stdout.buffer.write(result)

if __name__ == '__main__':
    try:
        main()
    except EvidenceError as e:
        print(str(e),file=sys.stderr)
        raise SystemExit(2)
    except Exception:
        print('EVIDENCE_WORKER_UNAVAILABLE',file=sys.stderr)
        raise SystemExit(3)
