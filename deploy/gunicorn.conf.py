"""Optional gunicorn config: gunicorn -c deploy/gunicorn.conf.py src.web.app:app"""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
bind = f"{os.environ.get('HOST', '0.0.0.0')}:{os.environ.get('PORT', '8888')}"
workers = int(os.environ.get("GUNICORN_WORKERS", "2"))
timeout = int(os.environ.get("GUNICORN_TIMEOUT", "120"))
chdir = str(ROOT)
pythonpath = str(ROOT)
wsgi_app = "src.web.app:app"
accesslog = os.environ.get("ACCESS_LOG_FILE", str(ROOT / "logs" / "access.log"))
errorlog = os.environ.get("ERROR_LOG_FILE", str(ROOT / "logs" / "error.log"))
loglevel = os.environ.get("LOG_LEVEL", "info")
reload = os.environ.get("ENV", "production") == "development"
