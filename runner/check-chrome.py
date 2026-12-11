"""Run one named regression with the installed Chrome, recording its console."""
import argparse
import subprocess
import tempfile
import time
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("chrome")
parser.add_argument("url")
parser.add_argument("log", type=Path)
parser.add_argument("--timeout", type=int, default=150)
args = parser.parse_args()
with tempfile.TemporaryDirectory(dir=args.log.parent) as profile, args.log.open("w") as log:
    browser = subprocess.Popen([args.chrome, "--headless=new", "--enable-logging=stderr",
                                f"--user-data-dir={profile}", "--no-first-run", args.url],
                               stdout=log, stderr=subprocess.STDOUT)
    try:
        deadline = time.monotonic() + args.timeout
        with args.log.open(errors="replace") as reader:
            while time.monotonic() < deadline and browser.poll() is None:
                for line in reader:
                    if "INFO:CONSOLE" in line:
                        print(line.rstrip(), flush=True)
                        if '"PYTHON_RUNNER pass"' in line:
                            raise SystemExit(0)
                        if any(f'"PYTHON_RUNNER {state}"' in line for state in ("failure", "timeout")):
                            raise SystemExit(1)
                time.sleep(0.25)
        raise SystemExit("Chrome exited or reached the regression timeout")
    finally:
        if browser.poll() is None:
            browser.terminate()
            browser.wait(timeout=15)
