import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

let stage = "DEPENDENCIES";
let Failure;
function check(ok, name) {
  if (!ok) throw new Failure(name);
}
function stty(...args) {
  const result = spawnSync("stty", args, {
    stdio: ["inherit", "pipe", "ignore"],
    encoding: "utf8",
    env: { PATH: process.env.PATH, LC_ALL: "C" },
  });
  check(result.status === 0, "TTY_STTY");
  return result.stdout.trim();
}
function hidden() {
  const flags = stty("-a").split(/[;\s]+/);
  check(flags.includes("-echo") && flags.includes("-echonl"), "TTY_ECHO");
}
function secureTerminal() {
  check(
    process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY,
    "TTY_PRIVATE",
  );
  const saved = stty("-g");
  process.once("exit", () => {
    try {
      stty(saved);
    } catch {
      console.error("STOP TTY_RESTORE");
      process.exitCode = 1;
    }
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGTSTP"]) {
    process.once(signal, () => {
      console.error("STOP INTERRUPTED");
      process.exit(1);
    });
  }
  stty("-echo", "-echonl");
  hidden();
}
async function run() {
  const api = await import("./verify-access.mjs");
  Failure = api.Failure;
  const session = await import("./access-session.mjs");
  const args = process.argv.slice(2);
  check(
    !args.length ||
      (args.length === 1 && ["--preflight", "--session"].includes(args[0])) ||
      (args.length === 2 && args[0] === "--token"),
    "ARGUMENTS",
  );
  stage = "TTY";
  secureTerminal();
  let lines;
  async function read(name, prompt) {
    lines ??= createInterface({ input: process.stdin, terminal: false })[
      Symbol.asyncIterator
    ]();
    stage = name;
    hidden();
    console.error(prompt);
    const line = await lines.next();
    check(!line.done, name + "_EOF");
    return line.value;
  }
  function timeout(ms, code) {
    return setTimeout(() => {
      console.error("STOP " + code);
      process.exit(1);
    }, ms);
  }
  const readSealed = () =>
    read(
      "RELAY",
      "Use the copy button. Paste only the complete ciphertext as one line and press Enter (hidden).",
    );
  if (args[0] === "--token") {
    stage = "SESSION_UNAVAILABLE";
    const timer = timeout(300000, "SESSION_TIMEOUT");
    try {
      await session.submit(args[1], async () => {
        const input = await readSealed();
        stage = "SESSION_CHECK_A";
        return input;
      });
    } finally {
      clearTimeout(timer);
      process.stdin.pause();
    }
    return;
  }
  const {
    ACCESS_ISSUER: issuer,
    ACCESS_CLIENT: client,
    ORQ_VERIFY_HOST: host,
  } = process.env;
  api.validateHost(host);
  stage = "METADATA";
  await api.metadata(issuer, client);
  if (args[0] === "--preflight") {
    console.error("Preflight OK (TTY, inputs, public discovery only)");
    return;
  }
  stage = "SETUP_KEY";
  const relay = await api.prepare(host);
  stage = "SETUP_WRITE";
  mkdirSync(".access-check", { recursive: true, mode: 0o700 });
  const file = ".access-check/" + relay.config.name + ".json";
  try {
    writeFileSync(file, JSON.stringify(relay.config, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    check(error.code !== "EEXIST", "SETUP_EXISTS");
    throw error;
  }
  const timer = timeout(900000, "RELAY_TIMEOUT");
  let login;
  try {
    console.error("Relay config ready:", file);
    console.error(
      "Temporary redirect:",
      relay.config.vars.ORIGIN + "/auth/callback",
    );
    check(
      (await read(
        "READY",
        "After deploying the relay in a second terminal, type READY here.",
      )) === "READY",
      "READY_INPUT",
    );
    stage = "RELAY_OPEN";
    const flow = await relay.launch(issuer, client);
    login = timeout(300000, "LOGIN_TIMEOUT");
    async function finish(redeem) {
      const secret = await read(
        "SECRET",
        "Enter client secret locally (hidden).",
      );
      stage = "TOKEN";
      process.stdout.write((await redeem(secret)) + "\n");
    }
    if (args[0] === "--session") {
      stage = "SESSION_SETUP";
      await session.serve(relay.config.name, flow, finish);
    } else {
      console.error("Open privately within five minutes:", flow.url);
      await finish(await flow.open(await readSealed()));
    }
  } finally {
    clearTimeout(timer);
    clearTimeout(login);
    process.stdin.pause();
  }
}
try {
  await run();
} catch (error) {
  console.error(
    "STOP " + (Failure && error instanceof Failure ? error.message : stage),
  );
  process.exitCode = 1;
}
