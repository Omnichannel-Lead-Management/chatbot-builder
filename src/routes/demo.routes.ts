import { Elysia } from "elysia";

/**
 * Built-in web chat widget — lets you talk to the bot like a real website
 * visitor (the "web chat widget" channel from the proposal). It POSTs to the
 * same /chat endpoint the Routing service uses, keeps one messenger_id for the
 * session so multi-turn flows work, and renders quick replies as buttons.
 *
 * Open http://localhost:3003/demo?businessId=<id>
 */
function page(businessId: string): string {
  const bid = JSON.stringify(businessId);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat with the bot</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:520px;margin:1.5rem auto;padding:0 1rem;color:#1a1a1a}
  h2{font-size:1.1rem} small{color:#666;font-weight:400}
  #log{border:1px solid #e5e5e5;border-radius:10px;height:62vh;overflow-y:auto;padding:1rem;background:#fafafa}
  .row{display:flex;margin:.4rem 0}
  .row.user{justify-content:flex-end}
  .bubble{max-width:76%;padding:.5rem .8rem;border-radius:14px;white-space:pre-wrap;line-height:1.35}
  .user .bubble{background:#2563eb;color:#fff;border-bottom-right-radius:3px}
  .bot .bubble{background:#fff;border:1px solid #e0e0e0;border-bottom-left-radius:3px}
  .qr{display:flex;flex-wrap:wrap;gap:.4rem;margin:.2rem 0 .6rem}
  .qr button{border:1px solid #2563eb;background:#fff;color:#2563eb;border-radius:16px;padding:.3rem .7rem;cursor:pointer;font:inherit}
  .esc{font-size:.8rem;color:#b45309;text-align:center;margin:.4rem}
  #bar{display:flex;gap:.5rem;margin-top:.6rem}
  #msg{flex:1;padding:.6rem;border:1px solid #ccc;border-radius:8px;font:inherit}
  #send{padding:.6rem 1rem;border:0;border-radius:8px;background:#2563eb;color:#fff;cursor:pointer;font:inherit}
</style>
</head>
<body>
<h2>Chat with the bot <small id="who"></small></h2>
<div id="log"></div>
<div id="bar">
  <input id="msg" placeholder='Type a message… e.g. "what are your prices?"' autocomplete="off">
  <button id="send">Send</button>
</div>
<script>
  const businessId = ${bid};
  const messengerId = 'web_' + Math.random().toString(36).slice(2, 10);
  document.getElementById('who').textContent = '(' + businessId + ')';
  const log = document.getElementById('log');
  const input = document.getElementById('msg');

  function bubble(text, who){
    const row = document.createElement('div'); row.className = 'row ' + who;
    const b = document.createElement('div'); b.className = 'bubble'; b.textContent = text;
    row.appendChild(b); log.appendChild(row); log.scrollTop = log.scrollHeight;
  }
  function quickReplies(options){
    const wrap = document.createElement('div'); wrap.className = 'qr';
    options.forEach(function(o){
      const btn = document.createElement('button'); btn.textContent = o.label;
      btn.addEventListener('click', function(){ wrap.remove(); send(o.value || o.label); });
      wrap.appendChild(btn);
    });
    log.appendChild(wrap); log.scrollTop = log.scrollHeight;
  }
  async function send(text){
    const t = (text || '').trim(); if(!t) return;
    bubble(t, 'user'); input.value = ''; input.disabled = true;
    try{
      const r = await fetch('/chat', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          message: t, messenger_id: messengerId, business_id: businessId, platform: 'web',
          platform_capabilities: {quick_replies:true, url_buttons:false, lists:false, max_quick_replies:3}
        })
      });
      const j = await r.json();
      (j.messages || []).forEach(function(m){
        bubble(m.text, 'bot');
        if(m.type === 'interactive' && m.quick_replies && m.quick_replies.length) quickReplies(m.quick_replies);
      });
      if(j.escalated){
        const e = document.createElement('div'); e.className = 'esc';
        e.textContent = '— handed off to a human agent —'; log.appendChild(e);
      }
    }catch(err){ bubble('[network error: ' + err + ']', 'bot'); }
    input.disabled = false; input.focus();
  }
  document.getElementById('send').addEventListener('click', function(){ send(input.value); });
  input.addEventListener('keydown', function(e){ if(e.key === 'Enter') send(input.value); });
  bubble('👋 Send a message to start — try "what are your prices?" or "where are you located?"', 'bot');
</script>
</body>
</html>`;
}

export const demoRoutes = new Elysia().get("/demo", ({ query, set }) => {
  set.headers["content-type"] = "text/html; charset=utf-8";
  const businessId =
    typeof query.businessId === "string" && query.businessId ? query.businessId : "biz_demo_salon";
  return page(businessId);
});
