#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.hermes/node/bin:$PATH"
url='http://127.0.0.1:4177/manga#'
is_inkfold_running() {
  curl --silent --fail --max-time 2 'http://127.0.0.1:4177/manga/leaf.svg' | cmp -s - public/manga/leaf.svg
}
if is_inkfold_running; then
  open "$url"
  exit
fi
if ! command -v node >/dev/null; then
  echo 'Inkfold needs Node.js 22 or later.'
  exit 1
fi
export PORT=4177
node server.js &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for attempt in {1..40}; do
  if is_inkfold_running; then
    open "$url"
    echo 'Leave this window open while reading. Press Control-C to stop Inkfold.'
    wait "$server"
    exit
  fi
  sleep 0.25
done
echo 'Could not start Inkfold on port 4177.'
exit 1
