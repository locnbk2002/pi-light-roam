// That no test can reach a real model: a connection to anywhere but this machine is refused, also in a child process.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { connect } from "node:net";
import { it } from "node:test";
import { promisify } from "node:util";

const REFUSED = /may not connect to/;
// An address kept for documentation: nobody answers there, should the guard be gone.
const OUTSIDE = "192.0.2.1";
const MODEL = `https://${OUTSIDE}/v1/messages`;

it("refuses an address outside, however it is asked for", async () => {
	await assert.rejects(fetch(MODEL), ({ cause }) => REFUSED.test(cause.message));
	await assert.rejects(fetch("https://model.invalid/v1/messages"), ({ cause }) => REFUSED.test(cause.message));
	for (const args of [[443, OUTSIDE], [{ port: 443, host: OUTSIDE }]]) {
		const error = await new Promise((done) => connect(...args).once("error", done));
		assert.match(error.message, REFUSED);
	}
});

it("refuses it in the processes a test starts, and in theirs", async () => {
	const ask = `fetch(${JSON.stringify(MODEL)}).catch(({ cause }) => console.log(cause.message))`;
	const nested = `console.log(require("node:child_process").execFileSync(process.execPath, ["-e", ${JSON.stringify(ask)}], { encoding: "utf8" }))`;
	for (const code of [ask, nested]) {
		const { stdout } = await promisify(execFile)(process.execPath, ["-e", code]);
		assert.match(stdout, REFUSED);
	}
});

it("lets a stand-in on this machine answer", async () => {
	const server = createServer((_request, response) => response.end("ok"));
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	try {
		for (const host of ["127.0.0.1", "localhost"]) {
			assert.equal(await (await fetch(`http://${host}:${server.address().port}`)).text(), "ok");
		}
	} finally {
		server.close();
		server.closeAllConnections();
	}
});
