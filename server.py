#!/usr/bin/env python3
"""Static file server for Viewshed Viewer, plus POST /state and POST /default
sinks that write state.json and default-location.json in this folder (both
gitignored, never deployed). Run: python3 server.py [PORT]"""
import http.server
import socketserver
import json
import os
import sys

DIR = os.path.dirname(os.path.abspath(__file__))
STATE_FILE = os.path.join(DIR, 'state.json')
DEFAULT_FILE = os.path.join(DIR, 'default-location.json')
SINKS = {'/state': STATE_FILE, '/default': DEFAULT_FILE}
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIR, **kwargs)

    def do_POST(self):
        target = SINKS.get(self.path.rstrip('/'))
        if target:
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length)
            try:
                json.loads(body)  # validate before touching disk
                with open(target, 'wb') as f:
                    f.write(body)
                self.send_response(204)
            except Exception:
                self.send_response(400)
            self.end_headers()
        else:
            self.send_response(404)
            self.end_headers()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('', PORT), Handler) as httpd:
    print(f'serving {DIR} on http://localhost:{PORT}/  (state -> {STATE_FILE})')
    httpd.serve_forever()
