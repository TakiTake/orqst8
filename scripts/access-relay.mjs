// Temporary, unprivileged callback only. No token exchange, logs, sessions or storage.
import { CompactEncrypt, importJWK } from "jose";

const encoder = new TextEncoder();
export default {
  async fetch(request, env) {
    const headers = {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    };
    const deny = () =>
      new Response("Verification unavailable.", { status: 400, headers });
    try {
      const url = new URL(request.url);
      const query = url.searchParams;
      if (
        request.method !== "GET" ||
        url.origin !== env.ORIGIN ||
        url.pathname !== "/auth/callback" ||
        !(Number(env.EXPIRES) > Date.now() / 1000) ||
        request.url.length > 8192 ||
        query.getAll("state").length !== 1 ||
        query.getAll("code").length !== 1 ||
        !query.get("code") ||
        [...query.keys()].some((k) => !["code", "state", "iss"].includes(k))
      )
        return deny();
      const hash = await crypto.subtle.digest(
        "SHA-256",
        encoder.encode(query.get("state")),
      );
      if (
        [...new Uint8Array(hash)]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("") !== env.STATE_HASH
      )
        return deny();
      const key = await importJWK(JSON.parse(env.PUBLIC_KEY), "RSA-OAEP-256");
      const sealed = await new CompactEncrypt(encoder.encode(request.url))
        .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM" })
        .encrypt(key);
      // Clear the query from the visible history entry. The page has no external resources.
      const nonce = crypto.randomUUID();
      headers["Content-Type"] = "text/html; charset=utf-8";
      headers["Content-Security-Policy"] +=
        "; script-src 'nonce-" +
        nonce +
        "'; style-src 'nonce-" +
        nonce +
        "'; base-uri 'none'; form-action 'none'";
      return new Response(
        `<!doctype html><html lang="ja"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>orqst8 検証</title>
<script nonce="${nonce}">history.replaceState(null,"","/done")</script>
<style nonce="${nonce}">
body{font:1rem/1.6 system-ui;margin:1rem auto;padding:0 1rem;max-width:32rem;color:#15273b}
h1{font-size:1.4rem}
button,textarea{font:inherit;width:100%;box-sizing:border-box;border-radius:.5rem;padding:.65rem}
button{background:#124a78;color:white;border:0;margin:.3rem 0;min-height:48px}
textarea{font:16px/1.4 monospace;overflow-wrap:anywhere}
</style>
<h1>orqst8 検証</h1>
<p>暗号文をコピーして、Cloud Shell の入力待ち画面に一度だけ貼り付けてください。共有しないでください。</p>
<button id="copy" type="button">暗号文を全文コピー</button>
<p id="feedback" role="status">コピーできない場合は下の欄で全選択してください。</p>
<label for="sealed">暗号文（折り返し表示）</label>
<textarea id="sealed" rows="6" readonly spellcheck="false" autocomplete="off" autocapitalize="off" translate="no">${sealed}</textarea>
<button id="select" type="button">暗号文を全選択</button>
<script nonce="${nonce}">
const field = document.getElementById("sealed");
const feedback = document.getElementById("feedback");
function selectAll() {
  field.focus();
  field.select();
  field.setSelectionRange(0, field.value.length);
  feedback.textContent = "選択範囲を確認し、端末の「コピー」を押してください。";
}
document.getElementById("select").onclick = selectAll;
document.getElementById("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(field.value);
    feedback.textContent = "暗号文を全文コピーしました。";
  } catch {
    selectAll();
    feedback.textContent = "自動コピーに失敗しました。暗号文を長押しして「すべてを選択」→「コピー」を押してください。";
  }
};
</script></html>`,
        { headers },
      );
    } catch {
      return deny();
    }
  },
};
