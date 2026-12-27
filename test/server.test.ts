// Tests for the Linear Issues board server logic: access control, API key storage (never exposed in state),
// branch slugging/validation, and real git branch + worktree creation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { BoardKind } from "../contract.ts";
import { isSafeBranchName, slugifyBranchName } from "../linear-api.ts";
import { linearIssuesPlugin } from "../plugin.ts";
import boardServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof BoardKind>;
beforeEach(async () => {
	k = await kindServer({ name: linearIssuesPlugin.name, root: ROOT, server: boardServer }, BoardKind, context);
});
afterEach(() => k.close());

it("slugifies and validates git branch names safely", () => {
	assert.equal(slugifyBranchName("ENG-42", "Fix Login Timeout!"), "eng-42-fix-login-timeout");
	assert.equal(isSafeBranchName("eng-42-fix-login"), true);
	assert.equal(isSafeBranchName("feature/eng-42"), true);
	assert.equal(isSafeBranchName("--exec=bad"), false);
	assert.equal(isSafeBranchName("bad..branch"), false);
	assert.equal(isSafeBranchName("bad branch"), false);
});

it("lets an Editor configure the API key and default folder without exposing the key", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi);
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		await until(ref.configured!, (v) => v === false, within("initially unconfigured", ctx));
		await ref.setApiKey!({ apiKey: "lin_api_test_secret" }, ctx);
		await ref.setDefaultFolder!({ folder: "/tmp/my-repo" }, ctx);
		await until(ref.configured!, (v) => v === true, within("configured", ctx));
		await until(ref.defaultFolder!, (v) => v === "/tmp/my-repo", within("default folder", ctx));
		await ref.clearApiKey!(ctx);
		await until(ref.configured!, (v) => v === false, within("cleared", ctx));
	});
});

it("lets a Viewer read state but not configure or create branches", async () => {
	const ann = await k.person("Ann");
	const board = await k.thingIn(k.pi);
	await k.role(k.pi, board, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, board, async (ref, ctx) => {
		assert.equal(ref.setApiKey, undefined);
		assert.equal(ref.createBranch, undefined);
		await until(ref.configured!, (v) => v === false, within("configured", ctx));
	});
});

it("creates a git branch and a git worktree in a real repository", async () => {
	const tempRoot = mkdtempSync(path.join(tmpdir(), "pi-linear-test-"));
	const repoDir = path.join(tempRoot, "demo-repo");
	try {
		execFileSync("git", ["init", repoDir]);
		execFileSync("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
		execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"]);
		writeFileSync(path.join(repoDir, "README.md"), "hello\n");
		execFileSync("git", ["-C", repoDir, "add", "."]);
		execFileSync("git", ["-C", repoDir, "commit", "-m", "initial"]);

		const ann = await k.person("Ann");
		const board = await k.thingIn(k.pi);
		await k.role(k.pi, board, { kind: "person", person: ann.person }, "participant");
		await k.holding(ann, k.pi, board, async (ref, ctx) => {
			const listing = await ref.listFolders!({ path: tempRoot }, ctx);
			assert.equal(listing.error, "");
			const demoEntry = listing.entries.find((entry) => entry.name === "demo-repo");
			assert.ok(demoEntry !== undefined);
			assert.equal(demoEntry.isGitRepo, true);

			const infoBefore = await ref.getRepoInfo!({ folder: repoDir }, ctx);
			assert.equal(infoBefore.valid, true);
			assert.equal(infoBefore.dirtyCount, 0);
			assert.ok(infoBefore.branches.length >= 1);

			const res = await ref.createBranch!(
				{
					folder: repoDir,
					branch: "eng-101-test-branch",
					mode: "branch",
					issue: {
						issueId: "issue-101",
						identifier: "ENG-101",
						title: "Test branch",
						url: "https://linear.app/test/issue/ENG-101",
						projectName: "Core",
					},
				},
				ctx,
			);
			assert.equal(res.created, true);
			assert.equal(res.branch, "eng-101-test-branch");
			await until(ref.links!, (list) => list.some((item) => item.issueId === "issue-101"), within("linked", ctx));
			await ref.unlinkIssue!({ issueId: "issue-101" }, ctx);
			await until(ref.links!, (list) => list.length === 0, within("unlinked", ctx));
			const headBranch = execFileSync("git", ["-C", repoDir, "rev-parse", "--abbrev-ref", "HEAD"], {
				encoding: "utf8",
			}).trim();
			assert.equal(headBranch, "eng-101-test-branch");

			const wtRes = await ref.createBranch!({ folder: repoDir, branch: "eng-102-worktree", mode: "worktree" }, ctx);
			assert.equal(wtRes.created, true);
			assert.equal(wtRes.mode, "worktree");
			assert.ok(wtRes.folder.includes("demo-repo-eng-102-worktree"));
		});
	} finally {
		rmSync(tempRoot, { recursive: true, force: true });
	}
});
