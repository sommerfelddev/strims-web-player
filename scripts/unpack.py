"""Verify and extract a static player release into a new directory."""

import hashlib
import re
import sys
import tarfile
from pathlib import Path


def unpack(release: Path, destination: Path):
    archive = release / "strims-player.tar.gz"
    with archive.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    if (release / "SHA256SUMS").read_text().strip() != f"{digest}  {archive.name}":
        raise ValueError("Release checksum mismatch")
    # Keep extracted files flat. Pages must never discover executable functions.
    allowed = {
        "index.html",
        "404.html",
        "LICENSE",
        "source.tar.gz",
        "_headers",
        "vercel.json",
        ".nojekyll",
        "favicon.svg",
        "donation.png",
        "icon-180.png",
        "icon-192.png",
        "icon-512.png",
        "manifest.webmanifest",
    }
    names = set()
    with tarfile.open(archive, "r:gz") as bundle:
        for member in bundle:
            if member.isdir() and member.name == ".":
                continue
            name = member.name.removeprefix("./")
            if not member.isfile() or name in names or member.size > 25 * 1024**2:
                raise ValueError("Invalid release member")
            if name not in allowed and not re.fullmatch(
                r"[\w-]+\.[0-9a-f]{12}\.(js|css|wasm|js\.LICENSE\.txt)", name
            ):
                raise ValueError("Unexpected release file")
            names.add(name)
        if (
            not {"index.html", "404.html", "LICENSE", "source.tar.gz", "_headers"}
            <= names
        ):
            raise ValueError("Incomplete static release")
        for suffix in (".js", ".css", ".wasm"):
            if not any(name.endswith(suffix) for name in names):
                raise ValueError("Missing application assets")
        destination.mkdir(parents=True)
        bundle.extractall(destination, filter="data")
    print(f"Verified release {digest}")


if __name__ == "__main__":
    unpack(Path(sys.argv[1]), Path(sys.argv[2]))
