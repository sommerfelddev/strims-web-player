"""Run the Pages emulator and both server templates on loopback with a temporary certificate."""

import os
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path


def verify(server, folder, site):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    address = f"127.0.0.1:{port}"
    env = dict(
        os.environ,
        LOCAL_TLS_TEST="1",
        NODE_EXTRA_CA_CERTS=str(folder / "cert.pem"),
        PLAYER_DIST=str(site),
        PLAYER_ROOT=str(site),
        PLAYER_DOMAIN=address,
        XDG_CONFIG_HOME=str(folder),
        XDG_DATA_HOME=str(folder),
    )
    if server == "pages":
        env["WRANGLER_SEND_METRICS"] = "false"
        env["CLOUDFLARE_CF_FETCH_ENABLED"] = "false"
        env["WRANGLER_HIDE_BANNER"] = "true"
        command = [
            "wrangler",
            "pages",
            "dev",
            str(site),
            "--cwd",
            str(folder),
            "--compatibility-date",
            "2026-12-08",
            "--ip",
            "127.0.0.1",
            "--port",
            str(port),
            "--local-protocol",
            "https",
            "--https-cert-path",
            str(folder / "cert.pem"),
            "--https-key-path",
            str(folder / "key.pem"),
            "--log-level",
            "warn",
        ]
    elif server == "caddy":
        template = Path("deploy/Caddyfile").read_text()
        config = folder / "Caddyfile"
        config.write_text(
            "{\n admin off\n auto_https off\n persist_config off\n}\n"
            + template.replace(
                "{$PLAYER_DOMAIN} {",
                "{$PLAYER_DOMAIN} {\n"
                f" bind 127.0.0.1\n tls {folder}/cert.pem {folder}/key.pem",
            )
        )
        command = ["caddy", "run", "--config", str(config)]
    else:
        mime = Path(shutil.which("nginx")).resolve().parents[1] / "conf/mime.types"
        template = Path("deploy/nginx.conf").read_text()
        template = (
            template.replace("listen 443", f"listen {address}")
            .replace("/etc/ssl/player/fullchain.pem", str(folder / "cert.pem"))
            .replace("/etc/ssl/player/privkey.pem", str(folder / "key.pem"))
            .replace("/srv/player/current", str(site))
            .replace("include mime.types;", f"include {mime};")
        )
        config = folder / "nginx.conf"
        config.write_text(
            "daemon off; pid nginx.pid; error_log stderr; events {}\n"
            "http { access_log off; client_body_temp_path body; proxy_temp_path proxy;\n"
            "fastcgi_temp_path fastcgi; uwsgi_temp_path uwsgi; scgi_temp_path scgi;\n"
            + template
            + "}\n"
        )
        command = ["nginx", "-p", str(folder), "-c", str(config), "-e", "stderr"]

    print(f"Testing {server}", flush=True)
    process = subprocess.Popen(command, env=env)
    try:
        for _ in range(400):
            if process.poll() is not None:
                raise RuntimeError(f"{server} failed to start")
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                    break
            except OSError:
                time.sleep(0.05)
        subprocess.run(
            ["just", "verify-deployment", f"https://{address}/"], env=env, check=True
        )
    finally:
        process.terminate()
        process.wait(timeout=10)


with tempfile.TemporaryDirectory() as temp:
    folder = Path(temp)
    site = folder / "release"
    subprocess.run(["python3", "scripts/unpack.py", "release", site], check=True)
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
            "-keyout",
            folder / "key.pem",
            "-out",
            folder / "cert.pem",
        ],
        check=True,
        stderr=subprocess.DEVNULL,
    )
    for server in ("pages", "caddy", "nginx"):
        verify(server, folder, site)
