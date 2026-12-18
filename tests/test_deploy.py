"""Deployment checks use temporary archives and never contact Cloudflare."""

import hashlib
import io
import json
import os
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import pages
from scripts.unpack import unpack


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.env = {
            "DEPLOY_ENABLED": "preview",
            "GITHUB_REF": "refs/heads/main",
            "GITHUB_EVENT_NAME": "push",
            "GITHUB_REPOSITORY": "example/player",
            "GITHUB_REPOSITORY_ID": "12345",
            "GITHUB_SHA": "a" * 40,
            "GITHUB_RUN_ID": "42",
            "CLOUDFLARE_ACCOUNT_ID": "b" * 32,
            "CLOUDFLARE_API_TOKEN": "fixture",
            "CLOUDFLARE_PROJECT_NAME": "player",
            "PLAYER_PUBLIC_URL": "https://player.example.com/",
            "GITHUB_OUTPUT": str(self.root / "output"),
            "GITHUB_STEP_SUMMARY": str(self.root / "summary"),
        }
        self.project = {
            "production_branch": "main",
            "subdomain": "player.pages.dev",
            "domains": ["player.example.com"],
            "source": {
                "type": "github",
                "config": {
                    "owner": "Example",
                    "repo_name": "player",
                    "repo_id": "12345",
                    "production_branch": "main",
                    "deployments_enabled": True,
                    "production_deployments_enabled": False,
                    "preview_deployment_setting": "none",
                },
            },
        }

    def test_denied_events_never_contact_pages(self):
        for changes in (
            {"DEPLOY_ENABLED": "false"},
            {"GITHUB_REF": "refs/heads/other"},
            {"GITHUB_EVENT_NAME": "pull_request"},
            {"DEPLOY_ENABLED": "preview"},
        ):
            with (
                patch.dict(
                    os.environ,
                    self.env | {"DEPLOY_ENABLED": "true"} | changes,
                    clear=True,
                ),
                patch.object(pages, "urlopen") as request,
            ):
                with self.assertRaises(ValueError):
                    pages.deploy("production")
                request.assert_not_called()

    def check_project(self, project):
        pages.check_project(
            project,
            "production",
            self.env["PLAYER_PUBLIC_URL"],
            self.env["GITHUB_REPOSITORY"],
            self.env["GITHUB_REPOSITORY_ID"],
        )

    def test_allow_disabled_git_builds_and_existing_direct_upload(self):
        self.check_project(self.project)
        source = self.project["source"]
        config = source["config"] | {
            "deployments_enabled": False,
            "production_deployments_enabled": True,
            "preview_deployment_setting": "all",
        }
        self.check_project(self.project | {"source": source | {"config": config}})
        self.check_project(self.project | {"source": None})
        self.check_project({k: v for k, v in self.project.items() if k != "source"})

    def test_reject_wrong_projects(self):
        for changes in (
            {"production_branch": "preview"},
            {"source": {"type": "github"}},
            {"source": {"type": "gitlab"}},
            {"source": {}},
            {"domains": ["example.com"]},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.check_project(self.project | changes)

    def test_reject_wrong_repository_or_automatic_builds_before_upload(self):
        source = self.project["source"]
        for changes in (
            {"owner": "other"},
            {"repo_name": "other"},
            {"repo_id": "999"},
            {"production_branch": "other"},
            {"production_deployments_enabled": True},
            {"production_deployments_enabled": None},
            {"preview_deployment_setting": "all"},
            {"preview_deployment_setting": "custom"},
            {"preview_deployment_setting": None},
        ):
            config = source["config"] | changes
            project = self.project | {"source": source | {"config": config}}
            response = io.StringIO(json.dumps({"result": project}))
            with (
                self.subTest(changes=changes),
                patch.dict(os.environ, self.env, clear=True),
                patch.object(pages, "urlopen", return_value=response),
                patch.object(pages.subprocess, "run") as wrangler,
            ):
                with self.assertRaises(ValueError):
                    pages.deploy("preview")
                wrangler.assert_not_called()

    def test_deploy_branch_and_unique_url(self):
        for target, branch in (("preview", "preview"), ("production", "main")):

            def wrangler(args, *, env, target=target, branch=branch, **kwargs):
                self.assertEqual(args[:3], ["wrangler", "pages", "deploy"])
                self.assertEqual(args[args.index("--branch") + 1], branch)
                result = {
                    "type": "pages-deploy-detailed",
                    "pages_project": "player",
                    "environment": target,
                    "url": "https://1234.player.pages.dev",
                }
                Path(env["WRANGLER_OUTPUT_FILE_PATH"]).write_text(json.dumps(result))

            response = io.StringIO(json.dumps({"result": self.project}))
            with (
                patch.dict(os.environ, self.env, clear=True),
                patch.object(pages, "urlopen", return_value=response),
                patch.object(pages.subprocess, "run", side_effect=wrangler),
            ):
                pages.deploy(target)
                self.assertIn(
                    "url=https://1234.player.pages.dev/\n",
                    (self.root / "output").read_text(),
                )
            self.env["GITHUB_EVENT_NAME"] = "workflow_dispatch"
            self.env["DEPLOY_ENABLED"] = "true"

    def test_release_checks_before_extraction(self):
        archive = self.root / "strims-player.tar.gz"
        checksum = self.root / "SHA256SUMS"
        for name in (
            "_worker.js",
            "../index.html",
            "functions/handler.js",
            "index.html",
        ):
            with tarfile.open(archive, "w:gz") as bundle:
                bundle.addfile(tarfile.TarInfo(name))
            checksum.write_text("invalid")
            with self.assertRaisesRegex(ValueError, "checksum"):
                unpack(self.root, self.root / "site")
            checksum.write_text(
                hashlib.sha256(archive.read_bytes()).hexdigest() + "  " + archive.name
            )
            with self.assertRaisesRegex(ValueError, "Incomplete|Unexpected"):
                unpack(self.root, self.root / "site")
            self.assertFalse((self.root / "site").exists())
