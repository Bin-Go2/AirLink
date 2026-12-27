"""Read selected samples of NIST's public mds2-2731 records without retaining RF payloads.

python3 tools/o4_nist.py CACHE index   # HDF5 headers (~53 MB). Requires h5py.
python3 tools/o4_nist.py CACHE measure # 720 x 12 MB, NumPy only after index
python3 tools/o4_iq.py CACHE           # aggregate power-only features and held-out metrics

All 720 planned selections are in results/o4_iq_plan.json. Completed byte
ranges are documented in docs/o4_iq_sources.csv. Indexing a local copy
is supported by placing the unmodified .h5 files under CACHE.
Data provenance: https://doi.org/10.18434/mds2-2731 NIST TN 2237 §2, §§3–4.
"""

from pathlib import Path
from hashlib import sha256
import argparse
from concurrent.futures import ThreadPoolExecutor
import subprocess
import io
import json
import re
import time
import tempfile
import threading
import numpy as np

H5 = ("2_4ghz_indoor", "2_4ghz_outdoor", "5ghz_indoor", "5ghz_outdoor")
ROOT = "https://data.nist.gov/od/ds/ark:/88434/mds2-2731/"
SIZE = 21_600_072_448
STRIDE = 120_000_000
N = 180
HEAD = SIZE - STRIDE * N
SAMPLE_BYTES = STRIDE // 10  # 100 ms including both I and Q
RATE = 30_000_000
FFT = 3000

_gate = threading.Lock()
_start = 0.0


def throttle(extra=0):
    global _start
    while True:
        with _gate:
            now = time.monotonic()
            if extra:
                _start = max(_start, now + extra)
                return
            remaining = _start - now
            if remaining <= 0:
                _start = now + 1.8
                return
        time.sleep(remaining)


def read_exact(cache, name, start, n):
    if not (start >= 0 and start + n <= SIZE and n > 0 and name in H5):
        raise ValueError("unexpected byte range")
    path = cache / (name + ".h5")
    if path.exists():
        if path.stat().st_size != SIZE:
            raise ValueError(f"{path} file size mismatch")
        with path.open("rb") as f:
            f.seek(start)
            value = f.read(n)
            if len(value) != n:
                raise IOError("short local read")
            return value
    end = start + n - 1
    with tempfile.TemporaryDirectory() as d:
        h = Path(d) / "headers"
        for attempt in range(5):
            if attempt:
                time.sleep(1.6**attempt)
            throttle()
            reply = subprocess.run(
                [
                    "curl",
                    "-sSL",
                    "--fail",
                    "--proto",
                    "=https",
                    "--proto-redir",
                    "=https",
                    "--connect-timeout",
                    "16",
                    "--max-time",
                    "100",
                    "-D",
                    str(h),
                    "--max-filesize",
                    str(n),
                    "-r",
                    f"{start}-{end}",
                    ROOT + name + ".h5",
                ],
                capture_output=True,
            )
            ranges = re.findall(
                r"^content-range:\s*bytes\s+(\d+-\d+/\d+)",
                h.read_text("latin-1") if h.is_file() else "",
                re.I | re.M,
            )
            if h.is_file() and re.search(
                r"^HTTP/\S+ 429", h.read_text("latin-1"), re.M
            ):
                backoff = re.search(
                    r"^retry-after:\s*(\d+)", h.read_text("latin-1"), re.I | re.M
                )
                seconds = max(90 * (1 + attempt), int(backoff[1]) if backoff else 0)
                print("Rate limit. Backing off for", seconds, "s", flush=True)
                throttle(seconds)
            if h.is_file() and re.search(
                r"^HTTP/\S+ 5\d\d", h.read_text("latin-1"), re.M
            ):
                seconds = min(300, 30 * 2**attempt)
                print(
                    "Data server unavailable. Backoff in seconds", seconds, flush=True
                )
                throttle(seconds)
            if (
                reply.returncode == 0
                and len(reply.stdout) == n
                and ranges
                and ranges[-1] == f"{start}-{end}/{SIZE}"
            ):
                return reply.stdout
        raise IOError(
            f"Could not validate HTTPS range for {name} {start}..{end}: {reply.stderr[:180]}"
        )


def remote_header(inputs):
    cache, name, i = inputs
    p = cache / "headers" / f"{name}_{i:03}.bin"
    if not p.is_file() or p.stat().st_size != HEAD:
        chunk = read_exact(cache, name, STRIDE * i, HEAD)
        p.write_bytes(chunk)
    return p


class Metadata(io.RawIOBase):
    """HDF5 cannot silently read zeros from missing sections."""

    def __init__(self, cache, name):
        self.cache = cache
        self.name = name
        self.pos = 0

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = [0, self.pos, SIZE][whence] + offset
        return self.pos

    def readinto(self, b):
        i, a = divmod(self.pos, STRIDE)
        if i > N or a + len(b) > HEAD:
            raise IOError(f"non-metadata read {self.pos} {len(b)}")
        p = remote_header((self.cache, self.name, i))
        b[:] = p.read_bytes()[a : a + len(b)]
        self.pos += len(b)
        return len(b)


def index(cache, workers):
    import h5py

    (cache / "headers").mkdir(parents=True, exist_ok=True)
    tasks = [
        (cache, name, i)
        for name in H5
        if not (cache / (name + ".h5")).is_file()
        for i in range(N)
    ]
    with ThreadPoolExecutor(workers) as ex:
        for i, _ in enumerate(ex.map(remote_header, tasks)):
            if i % 30 == 0:
                print("validated header regions", i + 1, "/", len(tasks), flush=True)
    # Each 10-minute block uses every 100-ms position exactly once, predetermined
    # by a fixed seed. This does not assume RF-sample clock alignment across files.
    rng = np.random.Generator(np.random.PCG64(2237))
    tenth = np.concatenate([rng.permutation(10) for _ in range(N // 10)])
    rows = []
    for name in H5:
        local = cache / (name + ".h5")
        with h5py.File(local if local.is_file() else Metadata(cache, name), "r") as f:
            keys = sorted(f.keys())
            if len(keys) != N:
                raise ValueError("capture count changed")
            for i, k in enumerate(keys):
                d = f[k]
                if (
                    d.shape != (60_000_000,)
                    or d.dtype != np.dtype("<i2")
                    or d.chunks is not None
                    or d.compression is not None
                    or d.id.get_storage_size() != STRIDE
                ):
                    raise ValueError((k, d.shape, d.dtype, d.chunks))
                at = d.id.get_offset()
                if not 0 <= at - i * STRIDE <= HEAD:
                    raise ValueError((i, k, at))
                pos = int(tenth[i])
                rows.append(
                    dict(
                        file=name,
                        index=i,
                        key=k,
                        base=at,
                        offset_ms=100 * pos,
                        start=at + pos * SAMPLE_BYTES,
                        nbytes=SAMPLE_BYTES,
                    )
                )
        print(name, keys[:2], keys[-2:])
    (cache / "index.json").write_text(json.dumps(rows, indent=1))


def extract(raw):
    """Power only. 0 dB relative to a unit complex exponential after /32768."""
    ints = np.frombuffer(raw, dtype="<i2")
    if ints.size != SAMPLE_BYTES // 2:
        raise ValueError("incorrect IQ block length")
    scaled = ints.astype(np.float64) / 32768.0
    z = scaled.view(np.complex128).reshape(-1, FFT)

    # Rectangular time windows. In each 1-MHz group include both endpoint bins
    # with half weights so f and -f enter the central 20 MHz symmetrically.
    def bands(x, norm):
        f = np.fft.fft(x, axis=1)
        p = (f.real * f.real + f.imag * f.imag) / (FFT * norm)
        p = np.roll(p, FFT // 2, axis=1)
        b = p.reshape(len(p), 30, 100).sum(axis=-1)
        b += 0.5 * (np.roll(p[:, ::100], -1, axis=1) - p[:, ::100])
        return b, p[:, FFT // 2]

    bands30, dc = bands(z, FFT)
    # Parseval cross-check; a 50% duty waveform does not get half the time weight twice.
    if not np.allclose(
        bands30.sum(axis=1),
        (z.real * z.real + z.imag * z.imag).mean(axis=1),
        atol=1e-17,
        rtol=1e-9,
    ):
        raise ValueError("spectral integration failed power conservation")
    hann = np.hanning(FFT)
    tapered, _ = bands(z * hann, np.dot(hann, hann))
    # ADC saturation and absent data flags. Consecutive zero complex pairs are
    # suspicious only when long, not for individual quantized zeros.
    peak = np.maximum(np.max(np.abs(z.real), axis=1), np.max(np.abs(z.imag), axis=1))
    zero = np.flatnonzero(z.ravel() == 0)
    zero_runs = (
        np.split(zero, np.flatnonzero(np.diff(zero) != 1) + 1) if len(zero) else []
    )
    max_zero = max((len(x) for x in zero_runs), default=0)
    missing = np.zeros(len(z), dtype=bool)
    for segment in zero_runs:
        if len(segment) >= 300:
            missing[segment[0] // FFT : segment[-1] // FFT + 1] = True
    return dict(
        bands=bands30,
        dc=dc,
        hann=tapered[:, 5:25].sum(axis=1),
        peak=peak,
        missing=missing,
        max_zero=max_zero,
    )


def measure_one(args):
    cache, row = args
    tag = "" if "segment" not in row else f"_{int(row['segment']):02}"
    path = (
        cache
        / ("long_power" if tag else "power")
        / f"{row['file']}_{row['index']:03}{tag}.npz"
    )
    if path.is_file():
        with np.load(path, allow_pickle=False) as record:
            if (
                str(record["key"]) == row["key"]
                and record["start"] == row["start"]
                and record["bands"].shape == (1000, 30)
            ):
                return path
    raw = read_exact(cache, row["file"], row["start"], row["nbytes"])
    record = extract(raw)
    tmp = path.with_suffix(".part.npz")
    np.savez(
        tmp,
        **record,
        sha256=sha256(raw).hexdigest(),
        key=row["key"],
        start=row["start"],
    )
    tmp.replace(path)
    return path


def use_plan(cache):
    plan = Path(__file__).resolve().parents[1] / "results/o4_iq_plan.json"
    cache.mkdir(parents=True, exist_ok=True)
    path = cache / "index.json"
    if path.is_file() and json.loads(path.read_text()) != json.loads(plan.read_text()):
        raise ValueError("Cache contains a different index.")
    if not path.is_file():
        path.write_bytes(plan.read_bytes())


def measure(cache, workers, upto=N):
    (cache / "power").mkdir(parents=True, exist_ok=True)
    rows = json.loads((cache / "index.json").read_text())
    if len(rows) != 4 * N:
        raise ValueError("Capture count changed")
    if not 1 <= upto <= N:
        raise ValueError("Expected a prefix from 1 to 180 entries per file.")
    rows = [r for r in rows if r["index"] < upto]
    failures = []
    abort = threading.Event()

    # One row per file and then the next minute. No time synchronization assumed.
    def try_one(row):
        if abort.is_set():
            return
        try:
            return measure_one((cache, row))
        except (OSError, ValueError, subprocess.SubprocessError) as err:
            if len(failures) >= 1:
                abort.set()
            failures.append((row["file"], row["index"], str(err)))
            print("error", failures[-1], flush=True)

    with ThreadPoolExecutor(workers) as ex:
        for i, _ in enumerate(ex.map(try_one, sorted(rows, key=lambda d: d["index"]))):
            if i % 20 == 0 and not abort.is_set():
                print("indexed samples", i + 1, "/", len(rows), flush=True)
    if failures:
        raise RuntimeError(f"{len(failures)} ranges failed. Re-run command to retry.")
    print("complete", len(rows))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cache", type=Path)
    p.add_argument("phase", choices=("index", "measure", "plan"))
    p.add_argument("--workers", type=int, choices=(1, 2, 3, 4), default=2)
    p.add_argument(
        "--upto",
        type=int,
        default=N,
        help="measure only: first N captures of each file, default 180",
    )
    a = p.parse_args()
    if a.phase == "plan":
        use_plan(a.cache)
    elif a.phase == "index":
        index(a.cache, a.workers)
    else:
        measure(a.cache, a.workers, a.upto)
