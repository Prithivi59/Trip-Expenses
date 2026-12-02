import json
import os
import tempfile
import threading
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_FILE = os.path.join(BASE_DIR, "trip-data.json")
LOCK = threading.Lock()


def load_store():
    if not os.path.exists(DATA_FILE):
        return {"version": 0, "updatedAt": None, "data": None}
    try:
        with open(DATA_FILE, "r", encoding="utf-8") as f:
            obj = json.load(f)
        if isinstance(obj, dict) and "version" in obj:
            return obj
    except Exception:
        pass
    return {"version": 0, "updatedAt": None, "data": None}


def save_store(store):
    fd, tmp_path = tempfile.mkstemp(prefix="trip-data-", suffix=".tmp", dir=BASE_DIR)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(store, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, DATA_FILE)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


class TripSyncHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    def end_headers(self):
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/state":
            with LOCK:
                store = load_store()
            self.send_json(HTTPStatus.OK, store)
            return
        if path == "/":
            self.path = "/trip-expenses.html"
        super().do_GET()

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path != "/api/state":
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length)
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON"})
            return

        data = body.get("data") if isinstance(body, dict) else None
        if not isinstance(data, dict) or not isinstance(data.get("trips"), list):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid state payload"})
            return

        with LOCK:
            current = load_store()
            next_store = {
                "version": int(current.get("version", 0)) + 1,
                "updatedAt": datetime.now(timezone.utc).isoformat(),
                "data": {
                    "activeTripId": data.get("activeTripId", ""),
                    "trips": data["trips"],
                },
            }
            save_store(next_store)
        self.send_json(HTTPStatus.OK, next_store)

    def log_message(self, format, *args):
        pass


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("0.0.0.0", port), TripSyncHandler)
    print(f"Trip Expense App sync server running on http://0.0.0.0:{port}")
    server.serve_forever()
