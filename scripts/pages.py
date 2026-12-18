"""Upload the checked static release to an existing Pages project from GitHub Actions."""

import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen


def check_project(project, target, public_url, repository, repository_id):
    if project.get("production_branch") != "main":
        raise ValueError("Set the Pages production branch to main")
    # Direct Upload projects have no Git source.
    source = project.get("source")
    if source is not None:
        if source.get("type") != "github":
            raise ValueError("Expected a GitHub or Direct Upload project")
        config = source.get("config") or {}
        linked = f"{config.get('owner', '')}/{config.get('repo_name', '')}"
        if linked.lower() != repository.lower() or (
            config.get("repo_id") is not None
            and str(config["repo_id"]) != repository_id
        ):
            raise ValueError("The Pages project must link to the Actions repository")
        if config.get("production_branch", "main") != "main":
            raise ValueError("Set the Git production branch to main")
        automatic_builds_off = config.get("deployments_enabled") is False or (
            config.get("production_deployments_enabled") is False
            and config.get("preview_deployment_setting") == "none"
        )
        if not automatic_builds_off:
            raise ValueError(
                "Disable automatic production and preview deployments in Pages "
                "under Settings > Build > Branch control"
            )
    if target == "production":
        domains = [project["subdomain"], *(project.get("domains") or [])]
        if public_url.removesuffix("/") not in {f"https://{host}" for host in domains}:
            raise ValueError(
                "PLAYER_PUBLIC_URL must identify a domain on this Pages project"
            )


def deploy(target):
    env = os.environ
    enabled = env.get("DEPLOY_ENABLED")
    if (
        env.get("GITHUB_REF") != "refs/heads/main"
        or env.get("GITHUB_EVENT_NAME") not in {"push", "workflow_dispatch"}
        or enabled not in {"preview", "true"}
        or (target == "production" and enabled != "true")
    ):
        raise ValueError("Deployment is disabled for this event")
    branch = {"preview": "preview", "production": "main"}[target]
    account = env["CLOUDFLARE_ACCOUNT_ID"]
    name = env["CLOUDFLARE_PROJECT_NAME"]
    if not re.fullmatch(r"[a-f0-9]{32}", account) or not re.fullmatch(
        r"[a-z0-9-]+", name
    ):
        raise ValueError("Invalid Pages account ID or project name")
    request = Request(
        f"https://api.cloudflare.com/client/v4/accounts/{account}/pages/projects/{name}",
        headers={"Authorization": "Bearer " + env["CLOUDFLARE_API_TOKEN"]},
    )
    with urlopen(request, timeout=20) as response:
        project = json.load(response)["result"]
    check_project(
        project,
        target,
        env.get("PLAYER_PUBLIC_URL", ""),
        env.get("GITHUB_REPOSITORY", ""),
        env.get("GITHUB_REPOSITORY_ID", ""),
    )
    with tempfile.TemporaryDirectory() as temp:
        output = Path(temp) / "deployment.jsonl"
        subprocess.run(
            [
                "wrangler",
                "pages",
                "deploy",
                str(Path("dist").resolve()),
                "--project-name",
                name,
                "--branch",
                branch,
                "--commit-hash",
                env.get("PAGES_COMMIT_SHA", env["GITHUB_SHA"]),
                "--commit-message",
                f"GitHub Actions run {env['GITHUB_RUN_ID']}",
            ],
            cwd=temp,
            check=True,
            env=dict(
                env,
                WRANGLER_OUTPUT_FILE_PATH=str(output),
                WRANGLER_SEND_METRICS="false",
            ),
        )
        records = [json.loads(line) for line in output.read_text().splitlines()]
        result = next(
            item for item in records if item["type"] == "pages-deploy-detailed"
        )
    url = result["url"].rstrip("/")
    if (
        result["environment"] != target
        or result["pages_project"] != name
        or not re.fullmatch(
            r"https://[a-z0-9-]+\." + re.escape(project["subdomain"]), url
        )
    ):
        raise ValueError("Unexpected deployment result")
    with open(env["GITHUB_OUTPUT"], "a") as out:
        print(f"url={url}/", file=out)
    with open(env["GITHUB_STEP_SUMMARY"], "a") as summary:
        print(f"Pages {target} deployment at {url}/", file=summary)


if __name__ == "__main__":
    deploy(sys.argv[1])
