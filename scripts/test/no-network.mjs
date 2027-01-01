// Loaded first into the Node processes of a test run: they may connect to this machine only. Models in tests are
// stand-ins here, so a test that would reach a real one, or anything else outside, fails instead. It guards against
// accidents and is no sandbox: it reaches every Node process that inherits the environment, as Pi Roam's servers, its
// session workers and the CLI do, but not a browser or another program. The scenes of mac-install.test.mjs start with an
// empty environment; they have no network at all.
import { BlockList, isIP, Socket } from "node:net";
import { env } from "node:process";

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");
/** Whether `host` is an address of this machine's loopback; also an IPv4 one written as IPv6. */
const isLoopback = (host) => isIP(host) !== 0 && loopback.check(host, isIP(host) === 4 ? "ipv4" : "ipv6");

/** What `localhost` stands for here, whatever a lookup of the caller's or the system's says. */
function lookup(_host, options, done) {
	const addresses = [{ address: "127.0.0.1", family: 4 }, { address: "::1", family: 6 }];
	const wanted = addresses.filter(({ family }) => !options.family || options.family === family);
	if (options.all) done(null, wanted);
	else done(null, wanted[0].address, wanted[0].family);
}

const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
	// As Node takes them: (options), (path) or (port, host), each with a callback, or all in one array from its own callers.
	const given = Array.isArray(args[0]) ? args[0] : args;
	const [first, second] = given;
	let to = first;
	if (typeof first !== "object" || first === null) {
		const port = typeof first === "number" || (typeof first === "string" && first !== "" && !Number.isNaN(Number(first)));
		to = port ? { port: first, host: typeof second === "string" ? second : undefined } : { path: first };
	}
	const host = to.host || "localhost";
	if (to.path || isLoopback(host)) return connect.apply(this, args);
	if (typeof host === "string" && host.toLowerCase() === "localhost") {
		const done = given.findLast((one) => typeof one === "function");
		return connect.call(this, { ...to, host, lookup }, done);
	}
	const refused = new Error(`A test may not connect to ${host}:${to.port}: use a stand-in on 127.0.0.1`);
	console.error(refused.message);
	this.connecting = true;
	process.nextTick(() => this.destroy(Object.assign(refused, { code: "ECONNREFUSED" })));
	return this;
};

// The Node processes started from here.
const load = `--import=${import.meta.url}`;
const options = env.NODE_OPTIONS ?? "";
if (!options.includes(load)) env.NODE_OPTIONS = `${options} ${load}`.trim();
