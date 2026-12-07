#!/bin/sh
# PRIME MONIR • Maya v7.5 U2 — bgutil PO-token provider সার্ভার চালিয়ে তারপর বট।
#
# yt-dlp-র bgutil:http প্রোভাইডার PO টোকেনের জন্য loopback-এ চলা সার্ভার
# চায় (ডিফল্ট http://127.0.0.1:4416)। সার্ভার ইমেজে বেক করা থাকে
# (/opt/pot-server/build/main.js — Dockerfile-এ npm ci + npx tsc)।
# সার্ভার unauthenticated, তাই শুধু লুপব্যাকেই বাঁধা হয় — কখনো 0.0.0.0 নয়।
#
# সার্ভার OPTIONAL: চালু না হলে (বেক করা নেই / পোর্ট ব্যস্ত / ক্র্যাশ)
# বট তবু বুট হয় — yt-dlp তখন PO-token ছাড়া চলে, আগের মতোই
# (কুকি + client rotation তখনো কাজ করে; চেইনের অন্য প্রোভাইডাররা
# ফলব্যাক দেয়)। PO_TOKEN_SERVER_URL বাইরের ঠিকানা হলে (দ্বিতীয়
# Railway সার্ভিস) লোকাল সার্ভার চালানো হয় না — বাইরেরটাই ব্যবহৃত হয়।
set -u

POT_SERVER_DIR="/opt/pot-server"
POT_SERVER_URL="${PO_TOKEN_SERVER_URL:-http://127.0.0.1:4416}"
POT_PORT="4416"

case "$POT_SERVER_URL" in
    http://127.0.0.1:*|http://localhost:*)
        POT_PORT=$(printf '%s' "$POT_SERVER_URL" | sed -e 's#^http://[^:]*:##' -e 's#/.*$##')
        case "$POT_PORT" in ''|*[!0-9]*) POT_PORT="4416" ;; esac
        if [ -f "$POT_SERVER_DIR/build/main.js" ]; then
            (node "$POT_SERVER_DIR/build/main.js" --host 127.0.0.1 --port "$POT_PORT" > /tmp/pot-server.log 2>&1 &)
            i=0
            until curl -fsS "http://127.0.0.1:${POT_PORT}/ping" >/dev/null 2>&1 || [ "$i" -ge 30 ]; do
                sleep 0.5
                i=$((i + 1))
            done
            if curl -fsS "http://127.0.0.1:${POT_PORT}/ping" >/dev/null 2>&1; then
                echo "[BOOT] POT server up on 127.0.0.1:${POT_PORT}"
            else
                echo "[BOOT] POT server did NOT start (continuing without PO-token server)"
            fi
        else
            echo "[BOOT] POT server not baked in image (continuing without PO-token server)"
        fi
        ;;
    *)
        echo "[BOOT] PO_TOKEN_SERVER_URL is external — no local POT server started"
        ;;
esac

exec npm run start
