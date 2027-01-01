// Loaded first into every Node process of a test run: it may connect to this machine only. Models in tests are stand-ins
// here, so a test that would reach a real one, or anything else outside, fails instead. It guards against accidents: a
// program that is not Node is not held back.
import { Socket } from "node:net";
import { env } from "node:process";

const HERE = /^(localhost|127(\.\d+){3}|::1|::ffff:127(\.\d+){3})$/i;

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
	// As Node takes them: (options), (path), (port, host), or all of them in one array from its own callers.
	const [first, second] = Array.isArray(args[0]) ? args[0] : args;
	const named = Number.isNaN(Number(first)) ? { path: first } : { port: first, host: second };
	const to = typeof first === "object" && first !== null ? first : named;
	const host = typeof to.host === "string" ? to.host : "localhost";
	if (to.path || HERE.test(host)) return connect.apply(this, args);
	const refused = new Error(`A test may not connect to ${host}:${to.port}: use a stand-in on 127.0.0.1`);
	console.error(refused.message);
	this.connecting = true;
	process.nextTick(() => this.destroy(Object.assign(refused, { code: "ECONNREFUSED" })));
	return this;
};

// The processes started from here: servers, session workers and the CLI.
const load = `--import=${import.meta.url}`;
const options = env.NODE_OPTIONS ?? "";
if (!options.includes(load)) env.NODE_OPTIONS = `${options} ${load}`.trim();
