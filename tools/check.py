"""Everything to run before a release: the unit tests, then the four browser suites, side by side.

  python tools/check.py           (--unit: the unit tests only)

A push to main that changes manifest.json's version submits the extension to the Chrome Web Store, and GitHub runs
only the unit tests on the way: the browser suites need Edge and port 443, so they are run here, before the push.

The suites keep their throwaway profile, downloads and certificate in tests/out/tmp (ignored by git), not in the
system's temp folder. Each runs in a lane of its own (ML_LANE, see tests/e2e_util.py), and what it says is kept in
tests/out/check-<suite>.log and shown when all are through. Needs what they need: Node 20+, Edge, Python with aiohttp,
websockets and Pillow, openssl on PATH (Git for Windows), and, for lanes 0 to 3, port 443 free on 127.0.0.1 to .4, and
8211 to 8214 and 9334 to 9337 on 127.0.0.1.
"""
import os
import pathlib
import socket
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SUITES = ["tests/e2e_features.py", "tests/e2e_gallery.py", "tests/e2e_characters.py", "tests/e2e_sites.py"]
# each lane's staged sites, its fake Model Librarian (the pictures and sites suites have none), and its browser's DevTools
PORTS = [at for n in range(len(SUITES)) for at in ((f"127.0.0.{1 + n}", 443), ("127.0.0.1", 8211 + n), ("127.0.0.1", 9334 + n))]


def taken(at):
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(at) == 0


def main():
    failed = []
    print("== node --test", flush=True)
    if subprocess.run(["node", "--test"], cwd=ROOT).returncode:
        failed.append("the unit tests")
    if "--unit" not in sys.argv[1:]:
        busy = [p for p in PORTS if taken(p)]
        if busy:
            print(f"\nThe browser suites weren't run: {', '.join(f'{host}:{port}' for host, port in busy)} is in use.")
            failed.append("the browser suites (not run)")
        else:
            out = ROOT / "tests" / "out"
            (out / "tmp").mkdir(parents=True, exist_ok=True)
            # (MLG_ML_DATA: the characters suite borrows the Gallery's code, which must never find a real data folder)
            env = dict(os.environ, TMP=str(out / "tmp"), TEMP=str(out / "tmp"), TMPDIR=str(out / "tmp"),
                       PYTHONDONTWRITEBYTECODE="1", MLG_ML_DATA=str(out / "no-ml-data"))
            print("\nThe browser suites are running, side by side…", flush=True)
            logs = [out / f"check-{pathlib.Path(suite).stem}.log" for suite in SUITES]
            runs = []
            for n, (suite, log) in enumerate(zip(SUITES, logs)):
                with open(log, "wb") as f:
                    runs.append(subprocess.Popen([sys.executable, suite], cwd=ROOT, env=dict(env, ML_LANE=str(n), PYTHONIOENCODING="utf-8"), stdout=f, stderr=subprocess.STDOUT))
            codes = [r.wait() for r in runs]
            for suite, log, code in zip(SUITES, logs, codes):
                print(f"\n== {suite}\n{log.read_text(encoding='utf-8', errors='replace').rstrip()}", flush=True)
                if code:
                    failed.append(suite)
    print("\n" + (f"FAILED: {', '.join(failed)}" if failed else "ALL PASSED"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
