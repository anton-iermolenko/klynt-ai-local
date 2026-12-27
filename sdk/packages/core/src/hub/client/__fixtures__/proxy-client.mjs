import { NodeHubClient } from "../../../../dist/hub/index.js";

const url = process.env.KLYNT_TEST_HUB_URL;
const authorization = process.env.KLYNT_TEST_HUB_AUTHORIZATION;
if (!url || !authorization) {
	throw new Error("Missing KLYNT_TEST_HUB_URL or KLYNT_TEST_HUB_AUTHORIZATION");
}

const client = new NodeHubClient({
	url,
	resolveConnectionHeaders: () => ({ Authorization: authorization }),
});

try {
	await client.connect();
	console.log(`connected under ${process.versions.bun ? "Bun" : "Node"}`);
} catch (error) {
	console.error(error instanceof Error ? error.stack : String(error));
	process.exitCode = 1;
} finally {
	client.close();
}
