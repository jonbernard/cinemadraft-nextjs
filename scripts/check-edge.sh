#!/usr/bin/env bash
# The Cloudflare edge checks that curl can run (spec: "Checks after Phase 1a").
# Not covered: Clerk's test event and the browser sign-in — those need a human.
#
#   bash scripts/check-edge.sh https://cinemadraft.com /films/arrival-329865 /api/ical /api/live/oscars/stream
#
# One PASS/FAIL line per check; exits 1 if any failed. Read-only except the one
# POST to /api/revalidate, which carries no secret and so changes nothing.
set -u

if [ $# -ne 4 ]; then
  echo "usage: $0 <origin> <film-path> <ical-path> <stream-path>" >&2
  exit 2
fi
ORIGIN=${1%/}; FILM=$2; ICAL=$3; STREAM=$4
FAILED=0
TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT

# headers_of <curl args...>: response headers, lowercased, CR stripped.
headers_of() { curl -s -o /dev/null -D - "$@" | tr -d '\r' | tr '[:upper:]' '[:lower:]'; }
status_of() { printf '%s\n' "$1" | awk 'NR==1 {print $2}'; }
header() { printf '%s\n' "$2" | sed -n "s/^$1: //p" | head -1; }

# check <name> <ok:0|1> <detail>
check() {
  if [ "$2" = 1 ]; then echo "PASS  $1"; else echo "FAIL  $1  ($3)"; FAILED=1; fi
}

# /  — served by Cloudflare, dynamic, and never cached for a session cookie.
H=$(headers_of "$ORIGIN/")
[ "$(header server "$H")" = cloudflare ] && ok=1 || ok=0
check "/ server: cloudflare" $ok "server: $(header server "$H")"
[ "$(header cf-cache-status "$H")" = dynamic ] && ok=1 || ok=0
check "/ cf-cache-status: DYNAMIC" $ok "got: $(header cf-cache-status "$H")"
H=$(headers_of -H 'Cookie: __session=x' "$ORIGIN/")
# Absent is a failure too: no header means the request never met the cache.
CS=$(header cf-cache-status "$H")
{ [ -n "$CS" ] && [ "$CS" != hit ]; } && ok=1 || ok=0
check "/ with a session cookie is never HIT" $ok "got: $(header cf-cache-status "$H")"

# Cached assets: the second request must be a HIT.
second_hit() { # <name> <url>
  headers_of "$2" >/dev/null
  H=$(headers_of "$2")
  [ "$(header cf-cache-status "$H")" = hit ] && ok=1 || ok=0
  check "$1 second request is a HIT" $ok "got: $(header cf-cache-status "$H")"
}
second_hit "/robots.txt" "$ORIGIN/robots.txt"
OG=$(curl -s "$ORIGIN$FILM" | grep -o '<meta[^>]*og:image[^>]*>' | head -1 \
  | sed -n 's/.*content="\([^"]*\)".*/\1/p' | sed 's/&amp;/\&/g')
if [ -n "$OG" ]; then second_hit "film og:image" "$OG"; else check "film og:image" 0 "no og:image meta on $FILM"; fi

# Bots: AI scrapers blocked, link-preview fetchers let through.
# Via Cloudflare, not the old host: Vercel already 403s GPTBot by itself.
H=$(headers_of -A 'GPTBot/1.2' "$ORIGIN$FILM")
S=$(status_of "$H")
{ [ "$S" = 403 ] && [ "$(header server "$H")" = cloudflare ]; } && ok=1 || ok=0
check "GPTBot is 403 from Cloudflare" $ok "got: $S, server: $(header server "$H")"
# Warm the CDN with a browser first, so the bot below is served what a browser
# left there. og:image must be in <head> (before </head>), not appended to <body>.
curl -s -o /dev/null -A 'Mozilla/5.0' "$ORIGIN$FILM"
S=$(status_of "$(headers_of -A 'facebookexternalhit/1.1' "$ORIGIN$FILM")")
BODY=$(curl -s -A 'facebookexternalhit/1.1' "$ORIGIN$FILM")
{ [ "$S" = 200 ] && [[ $BODY == *'</head>'* ]] && [[ ${BODY%%</head>*} == *og:image* ]]; } && ok=1 || ok=0
check "facebookexternalhit is 200 with og:image before </head>" $ok "status $S"

# iCal: a calendar client must get a calendar.
H=$(headers_of "$ORIGIN$ICAL")
{ [ "$(status_of "$H")" = 200 ] && header content-type "$H" | grep -q '^text/calendar'; } && ok=1 || ok=0
check "iCal is 200 text/calendar" $ok "status $(status_of "$H"), $(header content-type "$H")"

# /api/revalidate answers with the app's own 404, not a Cloudflare page.
S=$(curl -s -o "$TMP" -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "$ORIGIN/api/revalidate")
[ "$S" = 404 ] && [ "$(cat "$TMP")" = "not found" ] && ok=1 || ok=0
check "POST /api/revalidate is the app's 404 'not found'" $ok "status $S, body: $(head -c 60 "$TMP")"

# Stream: event-stream, or 204 when the show is off air. --max-time ends it.
H=$(curl -sN --max-time 5 -o /dev/null -D - "$ORIGIN$STREAM" | tr -d '\r' | tr '[:upper:]' '[:lower:]')
{ [ "$(status_of "$H")" = 204 ] || header content-type "$H" | grep -q '^text/event-stream'; } && ok=1 || ok=0
check "stream is text/event-stream or 204" $ok "status $(status_of "$H"), $(header content-type "$H")"

# The staging host hands everything to the apex.
H=$(headers_of "https://next.cinemadraft.com/")
{ [ "$(status_of "$H")" = 308 ] && [ "$(header location "$H")" = "https://cinemadraft.com/" ]; } && ok=1 || ok=0
check "next.cinemadraft.com 308s to the apex" $ok "status $(status_of "$H"), location $(header location "$H")"

exit $FAILED
