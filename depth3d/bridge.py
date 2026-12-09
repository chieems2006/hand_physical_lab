"""Cau noi camera 3D cho Hand Physics Lab.

Doc anh do sau tu camera 3D (Orbbec Astra / Astra Pro, ASUS Xtion, Kinect qua OpenNI2,
hoac Intel RealSense) va gui sang trinh duyet qua WebSocket tren 127.0.0.1.

    python bridge.py                 # tu chon thiet bi
    python bridge.py --check         # chi kiem tra ket noi thiet bi roi thoat
    python bridge.py --backend mock  # du lieu gia lap, de thu khi khong co camera

Khong can thu vien ngoai cho WebSocket. Backend OpenNI2 chi can thu muc SDK co
OpenNI2.dll (depth3d/OpenNI2); backend RealSense can `pip install pyrealsense2`.
Chi chap nhan ket noi tu trang localhost, anh do sau khong roi khoi may.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import ctypes
import glob
import hashlib
import json
import math
import os
import platform
import re
import struct
import subprocess
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = 1
MAGIC = b"D3DF"
HEADER = struct.Struct("<4sIdHHHH")  # magic, seq, timestamp(ms, epoch), width, height, flags, reserved
WS_GUID = b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
ORIGIN_OK = re.compile(r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$")
FLAG_REGISTERED = 1


def log(msg: str) -> None:
    print(time.strftime("[%H:%M:%S] ") + msg, flush=True)


# --------------------------------------------------------------------------- device check

def check_devices(port: int) -> dict:
    """Danh sach camera 3D dang cam (USB), tinh trang driver, thu vien SDK."""
    report: dict = {"verdict": "unknown", "devices": [], "openni": {"found": False, "dll": None}}
    if sys.platform == "win32":
        ps1 = os.path.join(HERE, "check-devices.ps1")
        try:
            out = subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ps1, "-Json", "-BridgePort", "0"],
                capture_output=True, text=True, timeout=30,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            report = json.loads(out.stdout.strip().splitlines()[-1])
        except Exception as exc:  # noqa: BLE001
            report["error"] = f"check-devices.ps1 failed: {exc}"
    else:
        try:
            out = subprocess.run(["lsusb"], capture_output=True, text=True, timeout=10).stdout
            vendors = {"2bc5": "Orbbec", "1d27": "PrimeSense / ASUS Xtion", "8086": "Intel RealSense",
                       "045e": "Microsoft Kinect", "2b03": "Stereolabs ZED", "03e7": "Luxonis OAK"}
            for line in out.splitlines():
                m = re.search(r"ID ([0-9a-f]{4}):([0-9a-f]{4}) (.*)", line)
                if m and m.group(1) in vendors and (m.group(1) not in ("8086", "045e") or re.search("RealSense|Kinect|Xbox", line, re.I)):
                    report["devices"].append({"name": m.group(3), "vendor": vendors[m.group(1)], "vid": m.group(1).upper(),
                                              "pid": m.group(2).upper(), "role": "depth", "code": 0, "ok": True, "problem": "OK"})
            report["verdict"] = "ok" if report["devices"] else "no_device"
        except Exception as exc:  # noqa: BLE001
            report["error"] = f"lsusb failed: {exc}"
    report.pop("bridge", None)
    report["sdk"] = {
        "python": platform.python_version(),
        "python64": struct.calcsize("P") == 8,
        "openni_runtime": bool(find_openni_dll()),
        "pyrealsense2": module_available("pyrealsense2"),
    }
    dll = find_openni_dll()
    report["openni"] = {"found": bool(dll), "dll": dll}
    report["checkedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    return report


def module_available(name: str) -> bool:
    import importlib.util
    return importlib.util.find_spec(name) is not None


def find_openni_dll(explicit: str | None = None) -> str | None:
    lib = "OpenNI2.dll" if sys.platform == "win32" else ("libOpenNI2.dylib" if sys.platform == "darwin" else "libOpenNI2.so")
    roots = [explicit, os.environ.get("OPENNI2_REDIST64"), os.environ.get("OPENNI2_REDIST"),
             os.path.join(HERE, "OpenNI2"), r"C:\Program Files\OpenNI2", r"C:\Program Files\Orbbec", "/usr/lib", "/usr/local/lib"]
    want64 = struct.calcsize("P") == 8
    for root in filter(None, roots):
        if os.path.isfile(root):
            return root
        if not os.path.isdir(root):
            continue
        hits = glob.glob(os.path.join(root, "**", lib), recursive=True)
        if hits:
            hits.sort(key=lambda p: (0 if (("64" in p) == want64) else 1, len(p)))
            return hits[0]
    return None


# --------------------------------------------------------------------------- capture backends

class Backend:
    name = "base"
    info: dict

    def open(self) -> None: ...
    def read(self) -> tuple[int, int, bytes, int] | None: ...  # width, height, uint16 mm little-endian, flags
    def close(self) -> None: ...


class _OniDevInfo(ctypes.Structure):
    _fields_ = [("uri", ctypes.c_char * 256), ("vendor", ctypes.c_char * 256), ("name", ctypes.c_char * 256),
                ("usbVendorId", ctypes.c_uint16), ("usbProductId", ctypes.c_uint16)]


class _OniVideoMode(ctypes.Structure):
    _fields_ = [("pixelFormat", ctypes.c_int), ("resolutionX", ctypes.c_int), ("resolutionY", ctypes.c_int), ("fps", ctypes.c_int)]


class _OniFrame(ctypes.Structure):
    _fields_ = [("dataSize", ctypes.c_int), ("data", ctypes.c_void_p), ("sensorType", ctypes.c_int), ("timestamp", ctypes.c_uint64),
                ("frameIndex", ctypes.c_int), ("width", ctypes.c_int), ("height", ctypes.c_int), ("videoMode", _OniVideoMode),
                ("croppingEnabled", ctypes.c_int), ("cropOriginX", ctypes.c_int), ("cropOriginY", ctypes.c_int), ("stride", ctypes.c_int)]


_ONI = {"lib": None, "dll": None}


class OpenNIBackend(Backend):
    """Orbbec Astra / Astra Pro / Astra S, ASUS Xtion, Kinect (OpenNI2).
    Goi thang OpenNI2.dll bang ctypes, khong can goi Python nao them."""
    name = "openni"
    SENSOR_DEPTH, PIXEL_DEPTH_1_MM = 3, 100
    PROP_VIDEO_MODE, PROP_MIRRORING, PROP_HFOV, PROP_VFOV, PROP_REGISTRATION = 3, 7, 1, 2, 5

    def __init__(self, dll_path: str | None, width: int, height: int, fps: int):
        self.dll_path, self.width, self.height, self.fps = dll_path, width, height, fps
        self.dev = self.stream = None
        self.info = {}

    def _err(self, what: str) -> RuntimeError:
        detail = (self.oni.oniGetExtendedError() or b"").decode(errors="replace").strip()
        return RuntimeError(f"{what}{': ' + detail if detail else ''}")

    def open(self) -> None:
        dll = find_openni_dll(self.dll_path)
        if not dll:
            raise RuntimeError("openni_dll_missing")
        if _ONI["lib"] is None:
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(os.path.dirname(dll))
            lib = ctypes.CDLL(dll)
            lib.oniGetExtendedError.restype = ctypes.c_char_p
            if lib.oniInitialize(2002) != 0:
                raise RuntimeError("openni_init_failed: " + (lib.oniGetExtendedError() or b"").decode(errors="replace"))
            _ONI.update(lib=lib, dll=dll)
        oni = self.oni = _ONI["lib"]
        devs, n = ctypes.POINTER(_OniDevInfo)(), ctypes.c_int()
        if oni.oniGetDeviceList(ctypes.byref(devs), ctypes.byref(n)) != 0 or n.value == 0:
            raise RuntimeError("openni_no_device")
        info = devs[0]
        name, vendor = info.name.decode(errors="replace"), info.vendor.decode(errors="replace")
        self.dev = ctypes.c_void_p()
        if oni.oniDeviceOpen(info.uri, ctypes.byref(self.dev)) != 0:
            self.dev = None
            raise self._err("openni_open_failed")
        oni.oniReleaseDeviceList(devs)
        self.stream = ctypes.c_void_p()
        if oni.oniDeviceCreateStream(self.dev, self.SENSOR_DEPTH, ctypes.byref(self.stream)) != 0:
            self.stream = None
            raise self._err("openni_no_depth_stream")
        vm = _OniVideoMode(self.PIXEL_DEPTH_1_MM, self.width, self.height, self.fps)
        mode_note = ""
        if oni.oniStreamSetProperty(self.stream, self.PROP_VIDEO_MODE, ctypes.byref(vm), ctypes.sizeof(vm)) != 0:
            mode_note = f"video mode {self.width}x{self.height}@{self.fps} rejected; using default"
        off = ctypes.c_int(0)
        oni.oniStreamSetProperty(self.stream, self.PROP_MIRRORING, ctypes.byref(off), 4)
        registered, reg_note = False, ""
        if oni.oniDeviceIsImageRegistrationModeSupported(self.dev, 1):
            mode = ctypes.c_int(1)  # depth -> color
            registered = oni.oniDeviceSetProperty(self.dev, self.PROP_REGISTRATION, ctypes.byref(mode), 4) == 0
            reg_note = "" if registered else "registration failed"
        else:
            reg_note = "registration not supported"
        if oni.oniStreamStart(self.stream) != 0:
            raise self._err("openni_start_failed")
        fov = []
        for prop in (self.PROP_HFOV, self.PROP_VFOV):
            v, sz = ctypes.c_float(), ctypes.c_int(4)
            ok = oni.oniStreamGetProperty(self.stream, prop, ctypes.byref(v), ctypes.byref(sz)) == 0
            fov.append(round(math.degrees(v.value), 2) if ok and v.value > 0 else None)
        self.arr = (ctypes.c_void_p * 1)(self.stream)
        self.info = {"backend": self.name, "name": name, "vendor": vendor, "registered": registered,
                     "registrationNote": reg_note, "modeNote": mode_note, "hfovDeg": fov[0], "vfovDeg": fov[1],
                     "depthUnitMm": 1.0, "dll": dll}

    def read(self):
        oni, idx = self.oni, ctypes.c_int()
        if oni.oniWaitForAnyStream(self.arr, 1, ctypes.byref(idx), 2000) != 0:
            raise RuntimeError("depth_timeout")
        fp = ctypes.POINTER(_OniFrame)()
        if oni.oniStreamReadFrame(self.stream, ctypes.byref(fp)) != 0:
            raise self._err("depth_read_failed")
        try:
            f = fp.contents
            w, h = f.width, f.height
            row = w * 2
            stride = f.stride or row
            if stride == row:
                data = ctypes.string_at(f.data, row * h)
            else:
                data = b"".join(ctypes.string_at(f.data + y * stride, row) for y in range(h))
        finally:
            oni.oniFrameRelease(fp)
        return w, h, data, FLAG_REGISTERED if self.info.get("registered") else 0

    def close(self) -> None:
        oni = _ONI["lib"]
        if oni is not None:
            if self.stream:
                oni.oniStreamStop(self.stream)
                oni.oniStreamDestroy(self.stream)
            if self.dev:
                oni.oniDeviceClose(self.dev)
        self.stream = self.dev = None


class RealSenseBackend(Backend):
    """Intel RealSense D4xx/L5xx. Chi mo luong do sau de trinh duyet van dung duoc camera mau;
    goi kem thong so noi/ngoai de trinh duyet tu chieu do sau sang khung anh mau."""
    name = "realsense"

    def __init__(self, width: int, height: int, fps: int):
        self.width, self.height, self.fps = width, height, fps
        self.pipe = None
        self.info = {}

    def open(self) -> None:
        import pyrealsense2 as rs  # type: ignore

        ctx = rs.context()
        if len(ctx.query_devices()) == 0:
            raise RuntimeError("realsense_no_device")
        dev = ctx.query_devices()[0]
        self.pipe = rs.pipeline(ctx)
        cfg = rs.config()
        cfg.enable_stream(rs.stream.depth, self.width, self.height, rs.format.z16, self.fps)
        prof = self.pipe.start(cfg)
        depth_sensor = prof.get_device().first_depth_sensor()
        unit_mm = depth_sensor.get_depth_scale() * 1000.0
        dprof = prof.get_stream(rs.stream.depth).as_video_stream_profile()
        di = dprof.get_intrinsics()
        calib = {"depth": {"w": di.width, "h": di.height, "fx": di.fx, "fy": di.fy, "cx": di.ppx, "cy": di.ppy}}
        try:  # thong so camera mau, khong can mo luong mau
            for s in dev.query_sensors():
                for p in s.get_stream_profiles():
                    if p.stream_type() == rs.stream.color and p.format() in (rs.format.rgb8, rs.format.yuyv, rs.format.bgr8):
                        vp = p.as_video_stream_profile()
                        if vp.width() == 640 and vp.height() == 480:
                            ci = vp.get_intrinsics()
                            ex = dprof.get_extrinsics_to(vp)
                            calib["color"] = {"w": ci.width, "h": ci.height, "fx": ci.fx, "fy": ci.fy, "cx": ci.ppx, "cy": ci.ppy}
                            calib["extrinsics"] = {"R": list(ex.rotation), "t": list(ex.translation)}
                            raise StopIteration
        except StopIteration:
            pass
        name = dev.get_info(rs.camera_info.name)
        serial = dev.get_info(rs.camera_info.serial_number)
        self.info = {"backend": self.name, "name": name, "vendor": "Intel", "serial": serial,
                     "registered": False, "registrationNote": "" if "color" in calib else "no color calibration",
                     "depthUnitMm": unit_mm, "calib": calib,
                     "hfovDeg": math.degrees(2 * math.atan(calib.get("color", calib["depth"])["w"] / (2 * calib.get("color", calib["depth"])["fx"])))}

    def read(self):
        frames = self.pipe.wait_for_frames(2000)
        d = frames.get_depth_frame()
        return d.get_width(), d.get_height(), bytes(d.get_data()), 0

    def close(self) -> None:
        try:
            self.pipe and self.pipe.stop()
        except Exception:  # noqa: BLE001
            pass
        self.pipe = None


class MockBackend(Backend):
    """Mat phang 0.9 m voi mot 'ban tay' tron di chuyen o 0.5 m (de thu duong truyen)."""
    name = "mock"

    def __init__(self, width: int, height: int, fps: int):
        self.width, self.height, self.fps = width, height, fps
        self.info = {}

    def open(self) -> None:
        import array
        self.array = array
        self.t0 = time.time()
        self.info = {"backend": self.name, "name": "Mock depth camera", "vendor": "simulated", "registered": True,
                     "registrationNote": "", "depthUnitMm": 1.0, "hfovDeg": 60.0}

    def read(self):
        time.sleep(1 / self.fps)
        w, h = self.width, self.height
        t = time.time() - self.t0
        cx, cy, r = w * (0.5 + 0.25 * math.sin(t)), h * 0.55, h * 0.12
        z = int(500 + 120 * math.sin(t * 0.7))
        row_bg = self.array.array("H", [900]) * w
        out = self.array.array("H")
        for y in range(h):
            dy = y - cy
            if abs(dy) < r:
                half = math.sqrt(r * r - dy * dy)
                x0, x1 = max(0, int(cx - half)), min(w, int(cx + half))
                row = self.array.array("H", row_bg)
                row[x0:x1] = self.array.array("H", [z]) * (x1 - x0)
                out.extend(row)
            else:
                out.extend(row_bg)
        return w, h, out.tobytes(), FLAG_REGISTERED


# --------------------------------------------------------------------------- capture thread

class Capture:
    def __init__(self, args, loop: asyncio.AbstractEventLoop, notify):
        self.args, self.loop, self.notify = args, loop, notify
        self.backend: Backend | None = None
        self.latest: bytes | None = None
        self.seq = 0
        self.streaming = False
        self.error = ""
        self.device: dict = {}
        self.fps = 0.0
        self.stop_flag = threading.Event()
        self.thread = threading.Thread(target=self.run, daemon=True)

    def candidates(self) -> list[Backend]:
        a = self.args
        mk = {
            "openni": lambda: OpenNIBackend(a.openni_path, a.width, a.height, a.fps),
            "realsense": lambda: RealSenseBackend(a.width, a.height, a.fps),
            "mock": lambda: MockBackend(a.width, a.height, a.fps),
        }
        if a.backend != "auto":
            return [mk[a.backend]()]
        order = []
        if module_available("pyrealsense2"):
            order.append("realsense")
        if find_openni_dll(a.openni_path):
            order.append("openni")
        return [mk[n]() for n in order]

    def set_state(self, streaming: bool, error: str = "") -> None:
        changed = streaming != self.streaming or error != self.error
        self.streaming, self.error = streaming, error
        if changed:
            self.loop.call_soon_threadsafe(self.notify, "status")

    def run(self) -> None:
        while not self.stop_flag.is_set():
            backends = self.candidates()
            if not backends:
                self.set_state(False, "no_sdk")
                self.stop_flag.wait(3)
                continue
            errors = []
            for b in backends:
                try:
                    b.open()
                    self.backend, self.device = b, b.info
                    break
                except ModuleNotFoundError as exc:
                    errors.append(f"{b.name}: module_missing ({exc.name})")
                except Exception as exc:  # noqa: BLE001
                    errors.append(f"{b.name}: {exc}")
                    try:
                        b.close()
                    except Exception:  # noqa: BLE001
                        pass
            if not self.backend:
                msg = "; ".join(errors)
                if msg != self.error:
                    log("Chua mo duoc camera do sau: " + msg)
                self.set_state(False, msg)
                self.stop_flag.wait(3)
                continue
            log(f"Dang truyen do sau tu {self.device.get('name')} ({self.backend.name}), "
                f"canh chinh phan cung: {'co' if self.device.get('registered') else 'khong'}")
            self.set_state(True, "")
            times: list[float] = []
            try:
                while not self.stop_flag.is_set():
                    w, h, data, flags = self.backend.read()
                    self.seq += 1
                    now = time.time()
                    times.append(now)
                    while times and now - times[0] > 1.0:
                        times.pop(0)
                    self.fps = len(times)
                    self.latest = HEADER.pack(MAGIC, self.seq, now * 1000.0, w, h, flags, 0) + data
                    self.loop.call_soon_threadsafe(self.notify, "frame")
            except Exception as exc:  # noqa: BLE001
                log(f"Mat ket noi camera do sau: {exc}")
                self.set_state(False, f"{self.backend.name}: {exc}")
            finally:
                self.backend.close()
                self.backend = None
                self.latest = None
            self.stop_flag.wait(1)


# --------------------------------------------------------------------------- minimal WebSocket server

class Client:
    def __init__(self, writer: asyncio.StreamWriter):
        self.writer = writer
        self.wake = asyncio.Event()
        self.want_status = True
        self.sent_seq = 0


class Bridge:
    def __init__(self, args):
        self.args = args
        self.clients: set[Client] = set()
        self.check: dict | None = None
        self.checking = False

    def status(self) -> dict:
        c = self.capture
        return {"type": "status", "version": VERSION, "streaming": c.streaming, "error": c.error,
                "device": c.device if c.streaming else {}, "fps": c.fps, "check": self.check,
                "backendRequested": self.args.backend, "port": self.args.port}

    def notify(self, kind: str) -> None:
        for cl in self.clients:
            if kind == "status":
                cl.want_status = True
            cl.wake.set()

    async def run_check(self) -> None:
        if self.checking:
            return
        self.checking = True
        try:
            self.check = await asyncio.to_thread(check_devices, self.args.port)
        finally:
            self.checking = False
        self.notify("status")

    async def serve(self) -> None:
        loop = asyncio.get_running_loop()
        self.capture = Capture(self.args, loop, self.notify)
        # Giu cong truoc: neu da co cau noi khac dang chay thi thoat ma khong dung toi camera.
        server = await asyncio.start_server(self.handle, "127.0.0.1", self.args.port)
        self.capture.thread.start()
        asyncio.create_task(self.run_check())
        log(f"Cau noi camera 3D: ws://127.0.0.1:{self.args.port}/  (Ctrl+C de tat)")
        async with server:
            await server.serve_forever()

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 5)
        except Exception:  # noqa: BLE001
            writer.close()
            return
        lines = head.decode("latin-1").split("\r\n")
        path = lines[0].split(" ")[1] if len(lines[0].split(" ")) > 1 else "/"
        hdr = {k.strip().lower(): v.strip() for k, v in (l.split(":", 1) for l in lines[1:] if ":" in l)}
        origin = hdr.get("origin", "")
        if origin and not ORIGIN_OK.match(origin):
            writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            await writer.drain()
            writer.close()
            return
        if hdr.get("upgrade", "").lower() != "websocket":
            body = json.dumps(self.status() if path.startswith("/status") else {"ok": True}).encode()
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nCache-Control: no-store\r\n"
                         + f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode() + body)
            await writer.drain()
            writer.close()
            return
        key = hdr.get("sec-websocket-key", "").encode()
        accept = base64.b64encode(hashlib.sha1(key + WS_GUID).digest()).decode()
        writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())
        await writer.drain()
        client = Client(writer)
        self.clients.add(client)
        log(f"Trinh duyet da ket noi ({len(self.clients)})")
        sender = asyncio.create_task(self.sender(client))
        try:
            await self.receiver(reader, client)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            self.clients.discard(client)
            sender.cancel()
            try:
                writer.close()
            except Exception:  # noqa: BLE001
                pass
            log(f"Trinh duyet ngat ket noi ({len(self.clients)})")

    @staticmethod
    def frame(payload: bytes, opcode: int) -> bytes:
        n = len(payload)
        if n < 126:
            head = struct.pack("!BB", 0x80 | opcode, n)
        elif n < 65536:
            head = struct.pack("!BBH", 0x80 | opcode, 126, n)
        else:
            head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
        return head + payload

    async def sender(self, client: Client) -> None:
        w = client.writer
        while True:
            await client.wake.wait()
            client.wake.clear()
            if client.want_status:
                client.want_status = False
                w.write(self.frame(json.dumps(self.status()).encode(), 1))
            data, seq = self.capture.latest, self.capture.seq
            # Bo khung neu trinh duyet doc cham, luon gui khung moi nhat.
            if data and seq != client.sent_seq and w.transport.get_write_buffer_size() < 2_000_000:
                client.sent_seq = seq
                w.write(self.frame(data, 2))
            await w.drain()

    async def receiver(self, reader: asyncio.StreamReader, client: Client) -> None:
        while True:
            b0, b1 = await reader.readexactly(2)
            opcode, n = b0 & 0x0F, b1 & 0x7F
            if n == 126:
                n = struct.unpack("!H", await reader.readexactly(2))[0]
            elif n == 127:
                n = struct.unpack("!Q", await reader.readexactly(8))[0]
            if n > 1_000_000:
                return
            mask = await reader.readexactly(4) if b1 & 0x80 else b"\0\0\0\0"
            data = bytes(c ^ mask[i % 4] for i, c in enumerate(await reader.readexactly(n)))
            if opcode == 8:
                client.writer.write(self.frame(b"", 8))
                return
            if opcode == 9:
                client.writer.write(self.frame(data, 10))
                continue
            if opcode != 1:
                continue
            try:
                msg = json.loads(data)
            except ValueError:
                continue
            if msg.get("type") == "check":
                asyncio.create_task(self.run_check())
            client.want_status = True
            client.wake.set()


def install_modules() -> None:
    """pyrealsense2 cho Intel RealSense. OpenNI2 (Orbbec/Xtion/Kinect) dung thang OpenNI2.dll, khong can cai."""
    vids = {d.get("vid") for d in check_devices(0).get("devices", [])}
    need = []
    if "8086" in vids:
        need.append(("pyrealsense2", "pyrealsense2"))
    for mod, pkg in need:
        if module_available(mod):
            continue
        log(f"Dang cai thu vien {pkg} ...")
        r = subprocess.run([sys.executable, "-m", "pip", "install", "--user", "--disable-pip-version-check", pkg])
        if r.returncode != 0:
            log(f"Khong cai duoc {pkg}. Thu tu chay: {sys.executable} -m pip install {pkg}")


def main() -> None:
    ap = argparse.ArgumentParser(description="Hand Physics Lab - cau noi camera 3D")
    ap.add_argument("--port", type=int, default=8766)
    ap.add_argument("--backend", choices=["auto", "openni", "realsense", "mock"], default="auto")
    ap.add_argument("--openni-path", help="Thu muc chua OpenNI2.dll (mac dinh: tu tim trong depth3d/OpenNI2)")
    ap.add_argument("--width", type=int, default=640)
    ap.add_argument("--height", type=int, default=480)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--check", action="store_true", help="Chi kiem tra thiet bi, in JSON roi thoat")
    ap.add_argument("--install", action="store_true", help="Cai thu vien Python can cho camera dang cam roi chay")
    args = ap.parse_args()
    if args.install:
        install_modules()
    if args.check:
        print(json.dumps(check_devices(args.port), indent=2, ensure_ascii=True))
        return
    for attempt in range(2):
        try:
            asyncio.run(Bridge(args).serve())
            return
        except KeyboardInterrupt:
            return
        except OSError as exc:
            if attempt == 0 and port_busy(exc) and take_over_port(args.port):
                continue
            log(f"Khong mo duoc cong {args.port}: {exc}.")
            log("Cong nay dang bi mot chuong trinh khac (khong phai cau noi camera 3D) su dung. "
                "Dong chuong trinh do hoac chay voi --port <cong khac>.")
            sys.exit(1)


def port_busy(exc: OSError) -> bool:
    return getattr(exc, "winerror", None) == 10048 or exc.errno in (48, 98, 10048)


def port_owner_pids(port: int) -> list[int]:
    """PID dang LISTEN o 127.0.0.1:<port> / 0.0.0.0:<port> (Windows: netstat, khac: lsof)."""
    pids: set[int] = set()
    try:
        if os.name == "nt":
            out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True, timeout=10).stdout
            for line in out.splitlines():
                parts = line.split()
                # socket lang nghe: dia chi dich 0.0.0.0:0 / [::]:0 (Windows doi khi bao trang thai CLOSED thay vi LISTENING)
                if len(parts) >= 5 and parts[1].endswith(f":{port}") and (parts[3].upper() == "LISTENING" or parts[2] in ("0.0.0.0:0", "[::]:0")):
                    pids.add(int(parts[4]))
        else:
            out = subprocess.run(["lsof", "-t", f"-iTCP:{port}", "-sTCP:LISTEN"], capture_output=True, text=True, timeout=10).stdout
            pids.update(int(x) for x in out.split() if x.isdigit())
    except Exception:
        pass
    pids.discard(os.getpid())
    return sorted(pids)


def process_cmdline(pid: int) -> str:
    try:
        if os.name == "nt":
            ps = f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine"
            return subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True, timeout=15).stdout.strip()
        with open(f"/proc/{pid}/cmdline", "rb") as f:
            return f.read().replace(bytes(1), b" ").decode(errors="replace")
    except Exception:
        return ""


def take_over_port(port: int) -> bool:
    """Neu cong dang bi mot cau noi camera 3D cu giu (vd chay ngam, khong co cua so) thi tat no de
    cua so nay chay thay. Khong dong vao chuong trinh khac."""
    pids = port_owner_pids(port)
    if not pids:
        return False
    olds = [p for p in pids if "bridge.py" in process_cmdline(p)]
    if len(olds) != len(pids):
        return False
    for pid in olds:
        log(f"Cong {port} dang bi cau noi camera 3D cu giu (PID {pid}, co the dang chay ngam). Tat no de chay o cua so nay...")
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True, timeout=10)
            else:
                os.kill(pid, 15)
        except Exception as exc:
            log(f"Khong tat duoc PID {pid}: {exc}")
            return False
    for _ in range(30):  # cho he dieu hanh nha cong (toi da ~3 s)
        if not port_owner_pids(port):
            return True
        time.sleep(0.1)
    return not port_owner_pids(port)


if __name__ == "__main__":
    main()
