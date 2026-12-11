"""Serve an installed runner and regression scripts with cross-origin isolation."""
import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("site", type=Path)
parser.add_argument("--tests", type=Path, default=Path(__file__).resolve().parents[1] / "tests")
parser.add_argument("--port", type=int, default=8770)
args = parser.parse_args()
class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        translated = Path(super().translate_path(path))
        directory = Path(self.directory)
        if translated.is_relative_to(directory / "tests"):
            return str(args.tests / translated.relative_to(directory / "tests"))
        return str(translated)

    def do_POST(self):
        if self.path != "/result":
            self.send_error(404)
            return
        size = int(self.headers.get("Content-Length", "0"))
        if size <= 0 or size > 32768:
            self.send_error(400)
            return
        try:
            result = json.loads(self.rfile.read(size))
            print(json.dumps(result), flush=True)
        except (ValueError, UnicodeError):
            self.send_error(400)
            return
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

ThreadingHTTPServer(("127.0.0.1", args.port),
                    partial(Handler, directory=str(args.site.resolve()))).serve_forever()
