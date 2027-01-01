// Linux Cloud Shell. Trust only processes under the same private Unix account.
// B submits ciphertext only. Client secret, exchange and verified subject stay in A.
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { createServer, createConnection } from "node:net";
import { once } from "node:events";
import { Failure } from "./verify-access.mjs";

function paths(name) {
  if (!/^orqst8-verify-[a-f0-9]{16}$/.test(name))
    throw new Failure("SESSION_NAME");
  const dir = "/tmp/" + name + "-" + process.getuid();
  return { dir, path: dir + "/input.sock" };
}

export async function serve(name, flow, finish) {
  const { dir, path } = paths(name);
  mkdirSync(dir, { mode: 0o700 }); // Exclusive. Never reuse a stale socket or follow a symlink.
  function cleanup() {
    try {
      unlinkSync(path);
    } catch {}
    try {
      rmdirSync(dir);
    } catch {}
  }
  process.once("exit", cleanup);
  const server = createServer({ allowHalfOpen: true });
  server.maxConnections = 1;
  let busy = false;
  try {
    server.listen(path);
    await once(server, "listening");
    chmodSync(path, 0o600);
    console.error("Session ready. Use verify:access:token in B.");
    console.error("Open privately within five minutes:", flow.url);
    await new Promise((resolve, reject) => {
      server.on("error", reject);
      server.on("connection", (socket) => {
        socket.on("error", () => socket.destroy());
        if (busy) return socket.destroy();
        let input = "";
        socket.setEncoding("utf8");
        socket.setTimeout(30000, () => socket.destroy());
        socket.on("data", (chunk) => {
          input += chunk;
          if (input.length > 16384) socket.destroy();
        });
        socket.once("end", async () => {
          if (busy || socket.destroyed) return socket.destroy();
          busy = true;
          socket.setTimeout(0);
          let redeem;
          try {
            redeem = await flow.open(input, true);
          } catch (error) {
            if (
              error instanceof Failure &&
              ["RELAY_SHAPE", "RELAY_DECRYPT"].includes(error.message)
            ) {
              busy = false;
              socket.end(error.message);
              return;
            }
            socket.end("STOP");
            reject(error);
            return;
          }
          // Never reopen after acceptance, including disconnection or ambiguous exchange.
          server.close();
          socket.write("ACCEPTED\n");
          try {
            await finish(redeem);
            socket.end("OK");
            resolve();
          } catch (error) {
            socket.end("STOP");
            reject(error);
          }
        });
      });
    });
  } finally {
    if (server.listening) server.close();
    cleanup();
    process.off("exit", cleanup);
  }
}

function checkOwner(file, mode, kind) {
  const stat = lstatSync(file);
  if (
    !stat[kind]() ||
    stat.uid !== process.getuid() ||
    (stat.mode & 0o777) !== mode
  )
    throw new Failure("SESSION_PERMISSIONS");
}

export async function submit(name, read) {
  const { dir, path } = paths(name);
  checkOwner(dir, 0o700, "isDirectory");
  checkOwner(path, 0o600, "isSocket");
  const sealed = await read();
  checkOwner(dir, 0o700, "isDirectory");
  checkOwner(path, 0o600, "isSocket");
  const socket = createConnection(path);
  try {
    socket.end(sealed);
    let reply = "";
    for await (const chunk of socket) {
      reply += chunk;
      if (reply === "ACCEPTED\n") console.error("Continue in terminal A.");
      if (reply.length > 64) throw new Failure("SESSION_STOP");
    }
    if (["RELAY_SHAPE", "RELAY_DECRYPT"].includes(reply))
      throw new Failure(reply + "_RETRY");
    if (reply !== "ACCEPTED\nOK") throw new Failure("SESSION_CHECK_A");
    console.error("Verified in terminal A.");
  } finally {
    socket.destroy();
  }
}
