"""Host-level tests. A pseudo-terminal exercises the actual PySerial code without HW."""

import io
import os
import shutil
import struct
import subprocess as sp
import sys
import tempfile
import threading
import unittest
from pathlib import Path

import numpy as np

from rfmeasure.reduce import process
from rfmeasure.wire import (
    BUSY,
    FRAME,
    INFO,
    LATE,
    LED,
    PPS,
    READ,
    SIZE,
    SYNTH,
    finalize,
    frames,
    load_capture,
    mark_array,
    pps_table,
    receive,
    scan,
)


class USB:
    def __init__(self, data, rate=10000, valid=True):
        self.data = data
        self.rate = rate
        self.valid = valid

    def reset_input_buffer(self):
        self.buffer = io.BytesIO()

    def write(self, v):
        if v == b"INFO\n":
            self.buffer = io.BytesIO(INFO + b"\r\n")
        else:
            rate = self.rate
            step = 1000000 // rate
            n = rate * 5
            assert v == f"TEST 5 {rate}\n".encode()
            end = "END" if self.valid else "FAIL"
            self.buffer = io.BytesIO(
                f"RF81 BEGIN {n} {step} 1\n".encode()
                + self.data
                + f"RF81 {end} {(n + 31) // 32}\n".encode()
            )

    def readline(self):
        return self.buffer.readline()

    def read(self, n):
        return self.buffer.read(n)


def pattern_data(rate=10000, seconds=5, test=True):
    n = rate * seconds
    step = 1000000 // rate
    r = np.zeros(n, dtype=READ)
    r["flags"] = LED * mark_array(n, step) + (SYNTH if test else 0)
    r["us"] = np.arange(n) * step
    for c in range(8):
        r["v"][:, c] = (np.arange(n) + c * 997) & 0x7FFF
    return r


def binary(r, step=100):
    return b"".join(frames(r, step))


class WireTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = pattern_data()
        cls.device = binary(cls.raw)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.p = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_roundtrip_and_reject_selftest(self):
        m = receive(USB(self.device), self.p / "new", "C", 5, 10000, True)
        self.assertEqual(5, len(m["edges_ms"]))
        self.assertEqual(m["bad_samples"], 0)
        m, d = load_capture(self.p / "new")
        self.assertTrue(np.array_equal(d, self.raw))
        with self.assertRaises(ValueError):
            process(self.p / "new")
        with self.assertRaises(FileExistsError):
            receive(USB(self.device), self.p / "new", "C", 5, 10000, True)

    @unittest.skipUnless(shutil.which("cc"), "requires C compiler")
    def test_mcu_c_framing_and_timing(self):
        dest = self.p / "c"
        sp.run(
            [
                "cc",
                "-O2",
                "-Wall",
                "-Werror",
                str(Path(__file__).with_name("device_fixture.c")),
                "-o",
                str(dest),
            ],
            check=True,
        )
        for rate in (5000, 10000):
            data = sp.check_output([str(dest), str(rate)])
            self.assertEqual(binary(pattern_data(rate), 1000000 // rate), data)
            receive(USB(data, rate), self.p / str(rate), "C", 5, rate, True)

    @unittest.skipUnless(sys.platform == "linux", "linux PTY")
    def test_linux_serial(self):
        import pty
        import select

        import serial

        master, slave = pty.openpty()
        ok = []

        def stream():
            sock = USB(self.device)
            for _ in range(2):
                buf = b""
                while b"\n" not in buf:
                    if not select.select([master], [], [], 5)[0]:
                        return
                    buf += os.read(master, 64)
                sock.write(buf)
                data = sock.buffer.read()
                offset = 0
                while offset < len(data):
                    offset += os.write(master, data[offset : offset + 953])
            ok.append(True)

        try:
            with serial.Serial(os.ttyname(slave), 115200, timeout=3) as conn:
                thread = threading.Thread(target=stream, daemon=True)
                thread.start()
                m = receive(conn, self.p / "port", "C", 5, 10000, True)
                thread.join(4)
            self.assertEqual(ok, [True])
            self.assertEqual(m["samples"], 50000)
            self.assertEqual((self.p / "port/raw.rf8").read_bytes(), self.device)
        finally:
            os.close(slave)
            os.close(master)

    def test_corrupt_drop_repeat_order_and_end(self):
        x = self.device
        for j, d in enumerate(
            [
                x[:1000] + bytes([x[1000] ^ 1]) + x[1001:],
                x[:SIZE] + x[2 * SIZE :],
                x[:SIZE] + x,
                x[SIZE : 2 * SIZE] + x[:SIZE] + x[2 * SIZE :],
                x[:-1000],
                x,
            ]
        ):
            p = self.p / str(j)
            with self.assertRaises(ValueError):
                receive(USB(d, valid=j != 5), p, "C", 5, 10000, True)
            self.assertFalse((p / "session.json").exists())

    def test_bad_clock_led_flags_and_kind(self):
        for name in ["clock", "led", "bit", "kind", "tag", "timing"]:
            x = self.raw.copy()
            if name == "clock":
                x["us"][40] = 20000
            if name == "led":
                x["flags"][3000] |= LED
            if name == "bit":
                x["flags"][10] = 32768
            if name == "kind":
                x["flags"][50] = 0
            if name == "tag":
                x["v"][6, 5] = 0
            if name == "timing":
                x["us"][50] += 6
            f = self.p / name
            f.write_bytes(binary(x))
            with self.assertRaises(ValueError):
                scan(f, 5, 10000, "usb_test")

    def test_actual_file_edit_and_clipping(self):
        x = pattern_data(test=False)
        x["v"][:] = 9500
        x["flags"][100:107] |= BUSY
        x["flags"][200:209] |= FRAME
        x["us"][305] += 9
        x["flags"][305] |= LATE
        x["v"][402, 0] = 32767
        f = self.p / "raw.rf8"
        f.write_bytes(binary(x))
        finalize(self.p, "RC", 5, 10000, "capture")
        info, t, bands = process(self.p)
        self.assertEqual(info["invalid_adc_ms"], 3)
        self.assertEqual(info["quality"]["24"]["ms"]["bad_adc"], 4)
        self.assertEqual(info["quality"]["58"]["ms"]["bad_adc"], 3)
        self.assertTrue(np.isnan(bands["58"]["s_dbm"]).all())
        with f.open("ab") as g:
            g.write(b"q")
        with self.assertRaises(ValueError):
            load_capture(self.p)

    def test_pps_jitter_counts(self):
        x = pattern_data(test=False)
        for i in range(5):
            t = i * 10000 + i
            x["flags"][t : t + 50] |= PPS
        t = pps_table(x, 5, 10000)
        self.assertAlmostEqual(t[-1], 4000.4)
        for k in range(3):
            q = x.copy()
            if k == 0:
                q["flags"][20000:20100] &= 65535 - PPS
            if k == 1:
                q["flags"][39500:39600] |= PPS
            if k == 2:
                q["flags"][10005:10052] &= 65535 - PPS
            with self.assertRaises(ValueError):
                pps_table(q, 5, 10000)

    def test_binary_uf2_map(self):
        raw = (Path(__file__).parents[1] / "firmware/airlink-rf8.uf2").read_bytes()
        self.assertEqual(len(raw) % 512, 0)
        strings = b""
        for k in range(len(raw) // 512):
            page = raw[512 * k : 512 * k + 512]
            a, b, flags, addr, n, ix, pages, family = struct.unpack("<8I", page[:32])
            self.assertEqual(
                (a, b, n, ix, pages, family),
                (0x0A324655, 0x9E5D5157, 256, k, len(raw) // 512, 0xE48BFF56),
            )
            self.assertEqual(addr, 0x10000000 + 256 * k)
            self.assertEqual(struct.unpack("<I", page[-4:])[0], 0x0AB16F30)
            strings += page[32:288]
        self.assertIn(INFO, strings)
        self.assertIn(b"AirLink RF8", strings)
