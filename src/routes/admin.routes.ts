import { Elysia } from "elysia";

/**
 * Minimal built-in FAQ editor so a business owner can configure predefined
 * answers with zero code, without depending on the Web Dashboard. In production
 * the Dashboard replaces this page but calls the same /api/.../faqs endpoints.
 */
function page(businessId: string): string {
  const bid = JSON.stringify(businessId);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chatbot FAQ Editor</title>
<style>
  body{font-family:system-ui,sans-serif;max-width:680px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
  h1{font-size:1.3rem}
  code{background:#f0f0f0;padding:.1rem .3rem;border-radius:4px}
  input,textarea{width:100%;margin:.3rem 0;padding:.5rem;border:1px solid #ccc;border-radius:6px;font:inherit}
  button{padding:.45rem .9rem;border:0;border-radius:6px;background:#2563eb;color:#fff;cursor:pointer;font:inherit}
  button.del{background:#ef4444;padding:.25rem .6rem;font-size:.8rem}
  ul{padding:0}
  li{list-style:none;border:1px solid #e5e5e5;border-radius:8px;padding:.6rem .8rem;margin:.5rem 0}
  .q{font-weight:600}.a{color:#444;margin:.2rem 0 .4rem;white-space:pre-wrap}
</style>
</head>
<body>
<h1>FAQ Editor <small>— <code id="bizlabel"></code></small></h1>
<p>Add the questions your customers ask and the exact answers the bot should give. No coding needed.</p>
<ul id="list"></ul>
<h3>Add a question &amp; answer</h3>
<input id="q" placeholder="Question (e.g. What are your opening hours?)">
<textarea id="a" rows="2" placeholder="Answer (e.g. We are open 9am-6pm, Mon-Sat.)"></textarea>
<button id="addBtn">Add FAQ</button>
<script>
  const businessId = ${bid};
  document.getElementById('bizlabel').textContent = businessId;
  const listEl = document.getElementById('list');
  async function load(){
    const r = await fetch('/api/businesses/' + encodeURIComponent(businessId) + '/faqs');
    const j = await r.json();
    const faqs = j.faqs || [];
    listEl.innerHTML = faqs.map(function(f){
      return '<li><div class="q"></div><div class="a"></div><button class="del" data-id="' + f.id + '">Delete</button></li>';
    }).join('');
    const items = listEl.querySelectorAll('li');
    faqs.forEach(function(f, i){
      items[i].querySelector('.q').textContent = f.question;
      items[i].querySelector('.a').textContent = f.answer;
    });
  }
  async function add(){
    const q = document.getElementById('q'), a = document.getElementById('a');
    if(!q.value.trim() || !a.value.trim()) return;
    await fetch('/api/businesses/' + encodeURIComponent(businessId) + '/faqs', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({question:q.value, answer:a.value})
    });
    q.value=''; a.value=''; load();
  }
  async function del(id){
    await fetch('/api/faqs/' + encodeURIComponent(id), {method:'DELETE'});
    load();
  }
  document.getElementById('addBtn').addEventListener('click', add);
  listEl.addEventListener('click', function(e){
    const btn = e.target.closest('button.del');
    if(btn) del(btn.getAttribute('data-id'));
  });
  load();
</script>
</body>
</html>`;
}

export const adminRoutes = new Elysia().get("/admin", ({ query, set }) => {
  set.headers["content-type"] = "text/html; charset=utf-8";
  const businessId =
    typeof query.businessId === "string" && query.businessId ? query.businessId : "biz_demo_salon";
  return page(businessId);
});
