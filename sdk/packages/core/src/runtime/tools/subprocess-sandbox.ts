import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { basename } from "node:path";
import {
	augmentNodeCommandForDebug,
	withResolvedClineBuildEnv,
} from "@cline/shared";
import {
	MAX_NODE_TIMER_DELAY_MS,
	normalizeIdleTimeoutMs,
} from "./subprocess-sandbox-lifecycle";

interface SandboxCallMessage {
	type: "call";
	id: string;
	method: string;
	args: unknown;
}

interface SandboxResponseMessage {
	type: "response";
	id: string;
	ok: boolean;
	result?: unknown;
	error?: { message: string; stack?: string };
}

interface SandboxEventMessage {
	type: "event";
	name: string;
	payload?: unknown;
}

export interface SubprocessSandboxLauncher {
	command: string;
	/** Host-specific arguments placed before the bootstrap file path. */
	argsPrefix: string[];
}

export interface SubprocessSandboxOptions {
	/** A compiled host can dispatch a bootstrap with its embedded filesystem mounted. */
	launcher?: SubprocessSandboxLauncher;
	/** Inline script to execute via `node -e`. Mutually exclusive with {@link bootstrapFile}. */
	bootstrapScript?: string;
	/** Path to a JavaScript file to execute via `node <file>`. Mutually exclusive with {@link bootstrapScript}. */
	bootstrapFile?: string;
	/** Runtime executable for internal JavaScript helpers. Defaults to node/bun instead of packaged CLI binaries. */
	runtimeExecutable?: string;
	/**
	 * Shut down the child after this many milliseconds with no calls in flight.
	 * The next call starts a fresh child transparently. Disabled when omitted.
	 */
	idleTimeoutMs?: number;
	/**
	 * Unreference the child while no call is in flight and reference it again
	 * before a call is sent, so a pooled child does not keep the host alive.
	 */
	unrefWhenIdle?: boolean;
	name?: string;
	onEvent?: (event: { name: string; payload?: unknown }) => void;
}

export interface SandboxCallOptions {
	timeoutMs?: number;
}

type PendingRequest = {
	child: ChildProcess;
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
	timeout?: NodeJS.Timeout;
};

const SANDBOX_SHUTDOWN_GRACE_MS = 300;

function asError(value: unknown): Error {
	if (value instanceof Error) {
		return value;
	}
	return new Error(String(value));
}

function isChildRunning(child: ChildProcess): boolean {
	return child.exitCode === null && child.signalCode === null;
}

function isChildAvailable(child: ChildProcess): boolean {
	return isChildRunning(child) && child.connected;
}

export const KLYNT_JS_RUNTIME_PATH_ENV = "KLYNT_JS_RUNTIME_PATH";

function isRuntimeExecutable(value: string | undefined): boolean {
	const trimmed = value?.trim();
	if (!trimmed) {
		return false;
	}
	const name = basename(trimmed).toLowerCase();
	return (
		name === "node" ||
		name === "node.exe" ||
		name === "bun" ||
		name === "bun.exe"
	);
}

/**
 * Whether `execPath` is this process's own `bun build --compile` executable.
 * Such a binary can still act as the plain `bun` runtime for a child process
 * when spawned with `BUN_BE_BUN=1`, so packaged hosts (the desktop sidecar, a
 * compiled CLI) need neither node nor bun installed on the user's machine.
 */
export function isCompiledBunExecutable(
	execPath: string | undefined,
	host: { isBunRuntime?: boolean; selfExecPath?: string } = {},
): boolean {
	const isBunRuntime =
		host.isBunRuntime ??
		typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
	const selfExecPath = host.selfExecPath ?? process.execPath;
	return (
		isBunRuntime &&
		!!execPath &&
		execPath === selfExecPath &&
		!isRuntimeExecutable(execPath)
	);
}

export function resolveSubprocessRuntimeExecutable(
	options: {
		env?: NodeJS.ProcessEnv;
		execPath?: string;
		runtimeExecutable?: string;
		host?: { isBunRuntime?: boolean; selfExecPath?: string };
	} = {},
): string {
	const env = options.env ?? process.env;
	const explicit =
		options.runtimeExecutable?.trim() || env[KLYNT_JS_RUNTIME_PATH_ENV]?.trim();
	if (explicit) {
		return explicit;
	}

	const execPath = options.execPath?.trim() || process.execPath;
	if (isRuntimeExecutable(execPath)) {
		return execPath;
	}

	for (const candidate of [
		env.BUN_EXEC_PATH,
		env.npm_node_execpath,
		env.NODE,
	]) {
		const trimmed = candidate?.trim();
		if (trimmed && isRuntimeExecutable(trimmed)) {
			return trimmed;
		}
	}

	if (isCompiledBunExecutable(execPath, options.host)) return execPath;
	return "node";
}

/**
 * Node added `--use-system-ca` in v23.8.0 and backported it to v22.15.0;
 * every later major (24+) has it. Bun supports the flag natively.
 */
export function nodeVersionSupportsSystemCa(version: string): boolean {
	const [major, minor] = version
		.split(".")
		.map((part) => Number.parseInt(part, 10));
	if (!Number.isFinite(major)) return false;
	if (major >= 24) return true;
	if (major === 23) return (minor ?? 0) >= 8;
	return major === 22 && (minor ?? 0) >= 15;
}

const systemCaSupportByExecutable = new Map<string, boolean>();

/**
 * Whether the runtime executable accepts `--use-system-ca`. When the resolved
 * runtime is the host's own Node process, its running version is checked
 * directly; other runtimes (for example the `node` on PATH used by the VS Code
 * extension, whose execPath is Electron) are probed once and cached. A failed
 * probe means the flag is omitted, preserving the pre-flag behavior
 * (bundled CA plus the NODE_EXTRA_CA_CERTS wrapper in apps/cli/bin).
 */
export function runtimeSupportsSystemCa(executable: string): boolean {
	const hostIsNode =
		typeof (globalThis as { Bun?: unknown }).Bun === "undefined";
	if (hostIsNode && executable === process.execPath) {
		return nodeVersionSupportsSystemCa(process.versions.node);
	}
	const cached = systemCaSupportByExecutable.get(executable);
	if (cached !== undefined) return cached;
	let supported = false;
	try {
		execFileSync(executable, ["--use-system-ca", "-e", ""], {
			stdio: "ignore",
			timeout: 10_000,
			windowsHide: true,
		});
		supported = true;
	} catch {
		supported = false;
	}
	systemCaSupportByExecutable.set(executable, supported);
	return supported;
}

export function buildSubprocessSandboxCommand(
	args: string[],
	options: {
		env?: NodeJS.ProcessEnv;
		execArgv?: string[];
		name?: string;
		execPath?: string;
		runtimeExecutable?: string;
		launcher?: SubprocessSandboxLauncher;
	} = {},
): string[] {
	if (options.launcher) {
		return [options.launcher.command, ...options.launcher.argsPrefix, ...args];
	}
	const runtimeExecutable = resolveSubprocessRuntimeExecutable({
		env: options.env,
		execPath: options.execPath,
		runtimeExecutable: options.runtimeExecutable,
	});
	// Plain Bun mode does not retain compiled execArgv. Node runtimes from
	// v22.15/v23.8 accept the same flag, so sandboxed fetches trust custom
	// system CAs without NODE_USE_SYSTEM_CA or launchctl workarounds.
	const useSystemCa =
		isCompiledBunExecutable(runtimeExecutable) ||
		runtimeSupportsSystemCa(runtimeExecutable);
	const runtimeArgs = useSystemCa ? ["--use-system-ca", ...args] : args;
	return augmentNodeCommandForDebug([runtimeExecutable, ...runtimeArgs], {
		env: options.env,
		execArgv: options.execArgv,
		debugRole: options.name === "plugin-sandbox" ? "plugin-sandbox" : "sandbox",
	});
}

export class SubprocessSandbox {
	private readonly options: SubprocessSandboxOptions;
	private readonly idleTimeoutMs: number | undefined;
	private process: ChildProcess | null = null;
	private requestCounter = 0;
	private readonly pending = new Map<string, PendingRequest>();
	private idleTimer: NodeJS.Timeout | undefined;
	private readonly shutdowns = new Map<ChildProcess, Promise<void>>();

	constructor(options: SubprocessSandboxOptions) {
		this.options = options;
		this.idleTimeoutMs = normalizeIdleTimeoutMs(options.idleTimeoutMs);
		if (
			options.idleTimeoutMs !== undefined &&
			this.idleTimeoutMs === undefined
		) {
			throw new RangeError(
				`idleTimeoutMs must be an integer between 1 and ${MAX_NODE_TIMER_DELAY_MS}`,
			);
		}
	}

	private get processLabel(): string {
		return this.options.name ?? "sandbox";
	}

	private clearPendingRequest(id: string): PendingRequest | undefined {
		const pending = this.pending.get(id);
		if (!pending) {
			return undefined;
		}
		this.pending.delete(id);
		if (pending.timeout) {
			clearTimeout(pending.timeout);
		}
		this.armIdleTimer(pending.child);
		return pending;
	}

	private clearIdleTimer(): void {
		if (!this.idleTimer) {
			return;
		}
		clearTimeout(this.idleTimer);
		this.idleTimer = undefined;
	}

	private hasPendingRequests(child: ChildProcess): boolean {
		for (const pending of this.pending.values()) {
			if (pending.child === child) {
				return true;
			}
		}
		return false;
	}

	private syncChildRef(child: ChildProcess): void {
		if (!this.options.unrefWhenIdle || !isChildAvailable(child)) {
			return;
		}
		if (this.hasPendingRequests(child)) {
			child.ref();
		} else {
			child.unref();
		}
	}

	/**
	 * The parent is the sole idle-lifecycle authority. A matching child-side
	 * deadline can fire just before this timer and drop a newly dispatched RPC.
	 * Children should independently handle only parent IPC disconnection.
	 */
	private armIdleTimer(child: ChildProcess): void {
		if (this.process !== child) {
			return;
		}
		this.syncChildRef(child);
		this.clearIdleTimer();
		if (
			this.idleTimeoutMs === undefined ||
			!isChildAvailable(child) ||
			this.hasPendingRequests(child)
		) {
			return;
		}

		const timer = setTimeout(() => {
			if (this.idleTimer === timer) {
				this.idleTimer = undefined;
			}
			if (
				this.process !== child ||
				!isChildAvailable(child) ||
				this.hasPendingRequests(child)
			) {
				return;
			}
			this.shutdownProcess(child).catch(() => {
				// Best-effort idle cleanup. Process exit still rejects any request
				// that raced with shutdown, though the pending guard above prevents
				// normal calls from being interrupted.
			});
		}, this.idleTimeoutMs);
		timer.unref();
		this.idleTimer = timer;
	}

	start(): void {
		if (this.process && isChildAvailable(this.process)) {
			return;
		}
		const unavailableChild = this.process;
		this.process = null;
		this.clearIdleTimer();
		if (unavailableChild && isChildRunning(unavailableChild)) {
			this.shutdownProcess(unavailableChild).catch(() => {
				// Best-effort cleanup of a child whose IPC channel closed before
				// its process-exit event reached the parent.
			});
		}

		const args = this.options.bootstrapFile
			? [this.options.bootstrapFile]
			: ["-e", this.options.bootstrapScript ?? ""];

		const command = buildSubprocessSandboxCommand(args, {
			name: this.options.name,
			runtimeExecutable: this.options.runtimeExecutable,
			launcher: this.options.launcher,
		});
		const executable =
			command[0] ?? resolveSubprocessRuntimeExecutable(this.options);
		const env = { ...withResolvedClineBuildEnv(process.env) };
		if (this.options.launcher) delete env.BUN_BE_BUN;
		else if (isCompiledBunExecutable(executable)) env.BUN_BE_BUN = "1";
		const child = spawn(executable, command.slice(1), {
			stdio: ["ignore", "ignore", "pipe", "ipc"],
			env,
			// Prevent a console window from flashing on Windows.
			windowsHide: true,
		});
		this.process = child;
		let stderrBuffer = "";
		const appendStderr = (chunk: string) => {
			const next = stderrBuffer + chunk;
			// Keep only a small tail so errors include useful context
			// without unbounded memory growth.
			stderrBuffer = next.length > 4000 ? next.slice(-4000) : next;
		};
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => {
			appendStderr(chunk);
		});
		child.on("message", (message) => {
			this.onMessage(
				child,
				message as SandboxResponseMessage | SandboxEventMessage,
			);
		});
		child.on("error", (error) => {
			this.failPendingForProcess(
				child,
				new Error(
					`${this.processLabel} process error: ${asError(error).message}`,
				),
			);
		});
		child.on("exit", (code, signal) => {
			if (this.process === child) {
				this.process = null;
				this.clearIdleTimer();
			}
			const stderrDetail = stderrBuffer.trim();
			this.failPendingForProcess(
				child,
				new Error(
					`${this.options.name ?? "sandbox"} process exited (code=${String(code)}, signal=${String(signal)})${stderrDetail ? `: ${stderrDetail}` : ""}`,
				),
			);
		});
		this.armIdleTimer(child);
	}

	async call<TResult = unknown>(
		method: string,
		args: unknown,
		options: SandboxCallOptions = {},
	): Promise<TResult> {
		this.start();
		const child = this.process;
		if (!child || !isChildAvailable(child)) {
			throw new Error(`${this.processLabel} process is not available`);
		}
		this.clearIdleTimer();

		const id = `req_${++this.requestCounter}`;
		const message: SandboxCallMessage = {
			type: "call",
			id,
			method,
			args,
		};

		return await new Promise<TResult>((resolve, reject) => {
			const pending: PendingRequest = {
				child,
				resolve: (value) => resolve(value as TResult),
				reject,
			};
			if ((options.timeoutMs ?? 0) > 0) {
				pending.timeout = setTimeout(() => {
					const entry = this.clearPendingRequest(id);
					if (!entry) {
						return;
					}
					this.shutdownProcess(entry.child).catch(() => {
						// Best-effort process shutdown after timeout.
					});
					entry.reject(
						new Error(
							`${this.processLabel} call timed out after ${options.timeoutMs}ms: ${method}`,
						),
					);
				}, options.timeoutMs);
			}
			this.pending.set(id, pending);
			this.syncChildRef(child);
			try {
				child.send(message, (error) => {
					if (!error) {
						return;
					}
					const entry = this.clearPendingRequest(id);
					if (!entry) {
						return;
					}
					entry.reject(
						new Error(
							`${this.processLabel} failed to send call "${method}": ${asError(error).message}`,
						),
					);
				});
			} catch (error) {
				// send() throws synchronously when the message is not
				// serializable (e.g. cyclic structures). Cancel the pending
				// entry so the timeout timer above never fires — otherwise it
				// would shut down the sandbox process out from under unrelated
				// in-flight calls. Reject with the original error so callers
				// can classify it (see isSerializationError in plugin-sandbox).
				this.clearPendingRequest(id);
				reject(asError(error));
			}
		});
	}

	async shutdown(): Promise<void> {
		this.clearIdleTimer();
		const child = this.process;
		const inFlightShutdowns = [...this.shutdowns.values()];
		if (child) {
			inFlightShutdowns.push(this.shutdownProcess(child));
		}
		if (inFlightShutdowns.length === 0) {
			this.failPending(new Error(`${this.processLabel} shutdown`));
			return;
		}
		await Promise.all(inFlightShutdowns);
	}

	private shutdownProcess(child: ChildProcess): Promise<void> {
		const existing = this.shutdowns.get(child);
		if (existing) {
			return existing;
		}
		if (this.process === child) {
			this.process = null;
			this.clearIdleTimer();
		}

		const shutdown = this.terminateProcess(child).finally(() => {
			if (this.shutdowns.get(child) === shutdown) {
				this.shutdowns.delete(child);
			}
		});
		this.shutdowns.set(child, shutdown);
		return shutdown;
	}

	private async terminateProcess(child: ChildProcess): Promise<void> {
		if (!isChildRunning(child)) {
			this.failPendingForProcess(
				child,
				new Error(`${this.processLabel} shutdown`),
			);
			return;
		}
		await new Promise<void>((resolve) => {
			const timeout = setTimeout(() => {
				try {
					child.kill("SIGKILL");
				} catch {
					// Ignore kill failures.
				}
				resolve();
			}, SANDBOX_SHUTDOWN_GRACE_MS);
			child.once("exit", () => {
				clearTimeout(timeout);
				resolve();
			});
			try {
				child.kill("SIGTERM");
			} catch {
				clearTimeout(timeout);
				resolve();
			}
		});
		this.failPendingForProcess(
			child,
			new Error(`${this.processLabel} shutdown`),
		);
	}

	private onMessage(
		child: ChildProcess,
		message: SandboxResponseMessage | SandboxEventMessage,
	): void {
		if (!message) {
			return;
		}
		if (message.type === "event") {
			if (
				this.process === child &&
				typeof message.name === "string" &&
				message.name.length > 0
			) {
				this.options.onEvent?.({
					name: message.name,
					payload: message.payload,
				});
			}
			return;
		}
		if (message.type !== "response" || !message.id) {
			return;
		}
		const matchingPending = this.pending.get(message.id);
		if (!matchingPending || matchingPending.child !== child) {
			return;
		}
		const pending = this.clearPendingRequest(message.id);
		if (!pending) {
			return;
		}
		if (message.ok) {
			pending.resolve(message.result);
			return;
		}
		pending.reject(
			new Error(message.error?.message || `${this.processLabel} call failed`),
		);
	}

	private failPendingForProcess(child: ChildProcess, error: Error): void {
		for (const [id, pending] of this.pending.entries()) {
			if (pending.child !== child) {
				continue;
			}
			this.pending.delete(id);
			if (pending.timeout) {
				clearTimeout(pending.timeout);
			}
			pending.reject(error);
		}
	}

	private failPending(error: Error): void {
		for (const [id, pending] of this.pending.entries()) {
			this.pending.delete(id);
			if (pending.timeout) {
				clearTimeout(pending.timeout);
			}
			pending.reject(error);
		}
	}
}
