"""Run one regression in Safari through an enabled local safaridriver."""
import argparse
import json
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("url")
parser.add_argument("--driver", default="http://127.0.0.1:8772")
args = parser.parse_args()
def request(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(args.driver + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as response:
        return json.load(response)["value"]

session = request("POST", "/session", {"capabilities": {"alwaysMatch": {"browserName": "safari"}}})
path = "/session/" + session["sessionId"]
try:
    request("POST", path + "/url", {"url": args.url})
    deadline = time.monotonic() + 140
    while time.monotonic() < deadline:
        status = request("POST", path + "/execute/sync", {"script":
            "return document.querySelector('#status')?.value", "args": []})
        if status in ("pass", "failure", "timeout"):
            print(request("POST", path + "/execute/sync", {"script":
                "return document.querySelector('#log').innerText", "args": []}))
            print("PYTHON_RUNNER", status)
            raise SystemExit(0 if status == "pass" else 1)
        time.sleep(0.5)
    raise SystemExit("Safari browser test timed out")
finally:
    request("DELETE", path)
