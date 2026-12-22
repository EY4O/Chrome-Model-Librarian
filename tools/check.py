"""Everything to run before a release: the unit tests, then the three browser suites, one after the other.

  python tools/check.py           (--unit: the unit tests only)

A push to main that changes manifest.json's version submits the extension to the Chrome Web Store, and GitHub runs
only the unit tests on the way: the browser suites need Edge and port 443, so they are run here, before the push.

The suites keep their throwaway profile, downloads and certificate in tests/out/tmp (ignored by git), not in the
system's temp folder. Needs what they need: Node 20+, Edge, Python with aiohttp, websockets and Pillow, openssl on
PATH (Git for Windows), and ports 443, 8211 and 9334 free on 127.0.0.1.
"""
import os
import pathlib
import socket
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SUITES = ["tests/e2e_features.py", "tests/e2e_gallery.py", "tests/e2e_characters.py"]
PORTS = [443, 8211, 9334]  # the staged sites, the fake Model Librarian, the browser's DevTools


def taken(port):
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def main():
    failed = []
    print("== node --test", flush=True)
    if subprocess.run(["node", "--test"], cwd=ROOT).returncode:
        failed.append("the unit tests")
    if "--unit" not in sys.argv[1:]:
        busy = [p for p in PORTS if taken(p)]
        if busy:
            print(f"\nThe browser suites weren't run: port {', '.join(map(str, busy))} on 127.0.0.1 is in use.")
            failed.append("the browser suites (not run)")
        else:
            out = ROOT / "tests" / "out"
            (out / "tmp").mkdir(parents=True, exist_ok=True)
            # (MLG_ML_DATA: the characters suite borrows the Gallery's code, which must never find a real data folder)
            env = dict(os.environ, TMP=str(out / "tmp"), TEMP=str(out / "tmp"), TMPDIR=str(out / "tmp"),
                       PYTHONDONTWRITEBYTECODE="1", MLG_ML_DATA=str(out / "no-ml-data"))
            for suite in SUITES:
                print(f"\n== {suite}", flush=True)
                if subprocess.run([sys.executable, suite], cwd=ROOT, env=env).returncode:
                    failed.append(suite)
    print("\n" + (f"FAILED: {', '.join(failed)}" if failed else "ALL PASSED"))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
