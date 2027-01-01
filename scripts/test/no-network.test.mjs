// That no test can reach a real model: a connection to anywhere but this machine is refused, also in a child process.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer, get } from "node:http";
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
	for (const args of [[443, OUTSIDE], [{ port: 443, host: OUTSIDE }], [443, "127.0.0.999"], [443, "::ffff:192.0.2.1"], [443, "2001:db8::1"]]) {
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

/** Runs `work` with the port of a server at `address`. */
async function serving(address, work) {
	const server = createServer((_request, response) => response.end("ok"));
	await new Promise((done) => server.listen(0, address, done));
	try {
		await work(server.address().port);
	} finally {
		server.close();
		server.closeAllConnections();
	}
}

const got = (...args) =>
	new Promise((done, failed) => get(...args, (response) => response.setEncoding("utf8").on("data", done)).on("error", failed));

it("lets a stand-in on this machine answer", () =>
	serving("127.0.0.1", async (port) => {
		for (const host of ["127.0.0.1", "localhost"]) assert.equal(await (await fetch(`http://${host}:${port}`)).text(), "ok");
		assert.equal(await got(`http://127.0.0.1:${port}`), "ok");
		for (const host of ["127.0.0.1", "localhost", "::ffff:127.0.0.1", undefined]) assert.equal(await got({ host, port }), "ok");
		for (const args of [[port], [String(port), "localhost"], [{ port }]]) {
			await new Promise((done, failed) => {
				const socket = connect(...args, () => done(socket.destroy())).on("error", failed);
			});
		}
	}));

it("takes localhost for this machine whatever a lookup says", () =>
	serving("127.0.0.1", async (port) => {
		const lookup = (_host, options, done) =>
			options.all ? done(null, [{ address: OUTSIDE, family: 4 }]) : done(null, OUTSIDE, 4);
		for (const autoSelectFamily of [true, false]) {
			assert.equal(await got({ host: "localhost", port, lookup, autoSelectFamily, agent: false }), "ok");
		}
	}));
