// Safe git repo inspection, branch creation, and worktree management on the server machine.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { BranchMode, BranchResult, RepoInfo } from "./contract.ts";
import { isSafeBranchName } from "./linear-api.ts";

const execFileAsync = promisify(execFile);

/** Expands a leading `~` to the user's home directory. */
export function expandHomePath(input: string): string {
	const trimmed = input.trim();
	if (trimmed === "~") return homedir();
	if (trimmed.startsWith("~/")) return path.join(homedir(), trimmed.slice(2));
	return trimmed;
}

async function runGit(args: string[], cwd: string): Promise<string> {
	const { stdout } = await execFileAsync("git", args, {
		cwd,
		timeout: 20_000,
		maxBuffer: 1024 * 1024,
	});
	return stdout.trim();
}

async function refExists(repoRoot: string, ref: string): Promise<boolean> {
	try {
		await runGit(["show-ref", "--verify", "--quiet", ref], repoRoot);
		return true;
	} catch {
		return false;
	}
}

/** Inspects a repository folder: current branch, uncommitted change count, and local branches. */
export async function inspectGitRepo(folder: string): Promise<RepoInfo> {
	const trimmed = folder.trim();
	if (trimmed === "") {
		return { valid: false, repoRoot: "", currentBranch: "", dirtyCount: 0, branches: [], error: "" };
	}
	const expandedFolder = path.resolve(expandHomePath(trimmed));
	if (!existsSync(expandedFolder)) {
		return {
			valid: false,
			repoRoot: "",
			currentBranch: "",
			dirtyCount: 0,
			branches: [],
			error: `Folder not found: ${expandedFolder}`,
		};
	}

	let repoRoot: string;
	try {
		repoRoot = await runGit(["rev-parse", "--show-toplevel"], expandedFolder);
	} catch {
		return {
			valid: false,
			repoRoot: "",
			currentBranch: "",
			dirtyCount: 0,
			branches: [],
			error: "Not a git repository.",
		};
	}

	let currentBranch = "";
	try {
		currentBranch = await runGit(["rev-parse", "--abbrev-ref", "HEAD"], repoRoot);
	} catch {
		currentBranch = "(detached)";
	}

	let dirtyCount = 0;
	try {
		const statusOut = await runGit(["status", "--porcelain"], repoRoot);
		dirtyCount = statusOut === "" ? 0 : statusOut.split("\n").length;
	} catch {
		dirtyCount = 0;
	}

	let branches: string[] = [];
	try {
		const branchesOut = await runGit(["for-each-ref", "--format=%(refname:short)", "refs/heads/"], repoRoot);
		branches =
			branchesOut === ""
				? []
				: branchesOut
						.split("\n")
						.map((b) => b.trim())
						.filter((b) => b.length > 0)
						.slice(0, 50);
	} catch {
		branches = [];
	}

	return {
		valid: true,
		repoRoot,
		currentBranch,
		dirtyCount,
		branches,
		error: "",
	};
}

/** Creates (or checks out) a branch or worktree for a Linear issue in the given repository folder. */
export async function createGitBranch(input: {
	folder: string;
	branch: string;
	mode?: BranchMode;
	baseBranch?: string;
}): Promise<BranchResult> {
	const branch = input.branch.trim();
	if (!isSafeBranchName(branch)) {
		throw new Error(`Invalid branch name: "${branch}".`);
	}

	const mode: BranchMode = input.mode ?? "branch";
	const expandedFolder = path.resolve(expandHomePath(input.folder));
	if (!existsSync(expandedFolder)) {
		throw new Error(`Folder does not exist: ${expandedFolder}`);
	}

	let repoRoot: string;
	try {
		repoRoot = await runGit(["rev-parse", "--show-toplevel"], expandedFolder);
	} catch {
		throw new Error(`Not a git repository: ${expandedFolder}`);
	}

	const baseBranch = (input.baseBranch ?? "").trim();
	if (baseBranch !== "" && !isSafeBranchName(baseBranch)) {
		throw new Error(`Invalid base branch name: "${baseBranch}".`);
	}

	const branchExists = await refExists(repoRoot, `refs/heads/${branch}`);

	if (mode === "worktree") {
		const repoName = path.basename(repoRoot);
		const safeSlug = branch.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
		const worktreePath = path.join(path.dirname(repoRoot), `${repoName}-${safeSlug}`);
		if (existsSync(worktreePath)) {
			return {
				branch,
				folder: worktreePath,
				created: false,
				mode,
				message: `Worktree already exists at ${worktreePath}.`,
			};
		}
		if (branchExists) {
			await runGit(["worktree", "add", worktreePath, branch], repoRoot);
			return {
				branch,
				folder: worktreePath,
				created: false,
				mode,
				message: `Checked out existing branch "${branch}" in worktree ${worktreePath}.`,
			};
		}
		const args = ["worktree", "add", "-b", branch, worktreePath];
		if (baseBranch !== "") args.push(baseBranch);
		await runGit(args, repoRoot);
		return {
			branch,
			folder: worktreePath,
			created: true,
			mode,
			message: `Created branch "${branch}" in worktree ${worktreePath}.`,
		};
	}

	if (branchExists) {
		await runGit(["checkout", branch], repoRoot);
		return {
			branch,
			folder: repoRoot,
			created: false,
			mode,
			message: `Switched to existing branch "${branch}" in ${repoRoot}.`,
		};
	}

	const args = ["checkout", "-b", branch];
	if (baseBranch !== "") args.push(baseBranch);
	await runGit(args, repoRoot);
	return {
		branch,
		folder: repoRoot,
		created: true,
		mode,
		message: `Created and switched to branch "${branch}" in ${repoRoot}.`,
	};
}
