.PHONY: dev prod restart install render-burning-ship render-burning-ship-preview render-burning-ship-lite

ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))

dev:
	$(ROOT)/scripts/run-dev.sh

prod:
	$(ROOT)/scripts/run-prod.sh

restart:
	$(ROOT)/scripts/restart-prod.sh

install:
	python3 -m venv $(ROOT)/.venv
	$(ROOT)/.venv/bin/pip install -r $(ROOT)/requirements.txt

install-dev:
	$(ROOT)/.venv/bin/pip install -r $(ROOT)/requirements-dev.txt

render-burning-ship-preview:
	$(ROOT)/.venv/bin/pip install -q -r $(ROOT)/requirements-dev.txt
	$(ROOT)/.venv/bin/python $(ROOT)/scripts/render-burning-ship.py --preview

render-burning-ship-lite:
	$(ROOT)/.venv/bin/pip install -q -r $(ROOT)/requirements-dev.txt
	$(ROOT)/.venv/bin/python $(ROOT)/scripts/render-burning-ship.py --lite --frames 3000 --fps 15 --jobs 16 --output $(ROOT)/static/assets/burning-ship-lite.webm

render-burning-ship:
	$(ROOT)/.venv/bin/pip install -q -r $(ROOT)/requirements-dev.txt
	$(ROOT)/.venv/bin/python $(ROOT)/scripts/render-burning-ship.py
