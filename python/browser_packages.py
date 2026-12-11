"""Load the browser detector packages on the Python worker."""
import io

from _wasm_torch_runtime import http_get


_YOLO26_RELEASE = "https://github.com/ultralytics/assets/releases/download/v8.4.0/"
# Ultralytics publishes the same preset weights here with CORS on the redirect and asset.
_YOLO26_BROWSER_RELEASE = "https://huggingface.co/Ultralytics/YOLO26/resolve/45588070f19053475015dd860367c7780dd34b2a/"
_YOLO26_PRESETS = {"yolo26n.pt", "yolo26n-seg.pt", "yolo26n-pose.pt", "yolo26s-pose.pt"}


def model_session():
    import requests

    class ModelDownloadAdapter(requests.adapters.BaseAdapter):
        def send(self, request, **kwargs):
            url = request.url
            name = url.removeprefix(_YOLO26_RELEASE)
            if name in _YOLO26_PRESETS:
                print(f"[detector] Fetching preset weights {name}", flush=True)
                url = _YOLO26_BROWSER_RELEASE + name
            status, data = http_get(url)
            if status != 200 and name in _YOLO26_PRESETS:
                print(f"[detector] Preset weights returned HTTP {status}. Trying {name} on this server.", flush=True)
                status, data = http_get(name)
            if name in _YOLO26_PRESETS:
                print(f"[detector] Preset weights request finished with HTTP {status}", flush=True)
            if not status:
                raise requests.ConnectionError(f"Browser could not fetch {url}", request=request)
            response = requests.Response()
            response.request = request
            response.url = request.url
            response.status_code = status
            response.raw = io.BytesIO(data)
            response.headers["Content-Length"] = str(len(data))
            return response

        def close(self):
            pass

    session = requests.Session()
    session.mount("https://", ModelDownloadAdapter())
    return session
