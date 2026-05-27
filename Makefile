.PHONY: dev prod restart install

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
