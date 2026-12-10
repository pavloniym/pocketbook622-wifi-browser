CIVET_VERSION := 1.16
CIVET := .deps/civetweb-$(CIVET_VERSION)
DEFINES := -DNO_SSL -DNO_CGI -DNO_CACHING
COMMON := -Ibuild -I$(CIVET)/include -I$(CIVET)/src $(DEFINES)
SOURCES := src/server.c $(CIVET)/src/civetweb.c

.PHONY: preview pocketbook
preview: build/pocketbook-preview
pocketbook: $(CIVET)/include/civetweb.h build/assets.h
	./scripts/build-pocketbook.sh

$(CIVET)/include/civetweb.h:
	mkdir -p .deps
	curl -fsSL https://codeload.github.com/civetweb/civetweb/tar.gz/refs/tags/v$(CIVET_VERSION) -o .deps/civetweb.tar.gz
	echo 'f0e471c1bf4e7804a6cfb41ea9d13e7d623b2bcc7bc1e2a4dd54951a24d60285  .deps/civetweb.tar.gz' | shasum -a 256 -c
	tar -xzf .deps/civetweb.tar.gz -C .deps

build/assets.h: scripts/embed.py web/index.html web/style.css web/app.js web/library.js
	mkdir -p build
	python3 scripts/embed.py $@ web

build/pocketbook-preview: src/preview.c src/server.c src/server.h $(CIVET)/include/civetweb.h build/assets.h
	$(CC) -std=gnu99 -O2 -Wall -Wextra $(COMMON) $(SOURCES) src/preview.c -pthread -o $@
