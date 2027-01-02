export function page() {
  const nonce = crypto.randomUUID();
  return new Response(
    `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>orqst8 Sandbox</title>
<style nonce="${nonce}">body{font:16px/1.6 system-ui;max-width:44rem;margin:auto;padding:1rem;background:#101722;color:white}button,input{font:inherit;padding:.6rem;margin:.25rem;max-width:95%}pre{white-space:pre-wrap;overflow-wrap:anywhere}button{background:#8fe3cd;border:none;border-radius:.4rem}button:disabled{opacity:.45}</style>
<h1>Sandbox · 合成データ専用</h1>
<button id="inspect">更新</button><button id="pause">停止・失効</button>
<pre id="state"></pre>
<label>レビュー済み branch SHA <input id="sha" autocomplete="off" autocapitalize="none"></label>
<button id="apply">停止のまま登録</button>
<p>再開 → 作成 → 停止 → 許可 → 再開 → CLI 実行 → 更新 → 承認 → 停止</p>
<button id="resume">再開</button><button id="create">作成</button>
<button id="issue">この1件を10分間許可</button><button id="approve">成果を承認</button>
<p role="status" id="status"></p>
<script nonce="${nonce}">
const el=id=>document.getElementById(id)
let data,busy=false
function controls(){
 const p=data?.plan,t=data?.tasks[0],w=data?.window
 const enabled={inspect:true,pause:true,apply:p?.status==='create'&&el('sha').value===p.sha,
 resume:p?.status==='registered'&&p.paused&&!w?.revoked&&!w?.expired,create:p&&!p.paused&&!t,
 issue:p?.paused&&t?.status==='queued'&&!w,approve:t?.status==='review'&&!p.paused}
 for(const b of document.querySelectorAll('button'))b.disabled=busy||!enabled[b.id]
}
async function post(op){
 const r=await fetch('/',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,task:data?.tasks[0]?.id,sha:el('sha').value,contentHash:data?.plan.contentHash})})
 if(!r.ok)throw Error()
 return (await r.json()).value
}
async function act(op){
 busy=true;controls()
 try{
 if(op!=='inspect')await post(op)
 data=await post('inspect')
 el('state').textContent=JSON.stringify(data,null,2)
 el('status').textContent='更新済み'
 }catch{data=null;el('state').textContent='';el('status').textContent='停止して設定と認証を再確認してください'}
 finally{busy=false;controls()}
}
for(const b of document.querySelectorAll('button'))b.onclick=()=>act(b.id)
el('sha').oninput=controls
act('inspect')
</script></html>`,
    {
      headers: {
        "Content-Type": "text/html;charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      },
    },
  );
}
