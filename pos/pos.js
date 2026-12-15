(function(){
'use strict';
const view=document.getElementById("view"),title=document.getElementById("title"),crumb=document.getElementById("crumb");
let currentUser=null,currentRole=null;
const money=n=>"AED "+Number(n||0).toFixed(2);
const esc=v=>String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateKey=d=>{const x=new Date(d);return x.getFullYear()+"-"+String(x.getMonth()+1).padStart(2,"0")+"-"+String(x.getDate()).padStart(2,"0");};
async function data(q){const r=await q;if(r.error)throw r.error;return r.data;}
async function login(error){view.innerHTML='<section class="panel" style="max-width:430px;margin:40px auto"><h2>FZ POS sign in</h2><p class="muted">Sign in with an assigned manager, cashier or admin account.</p><form id="pos-login"><p><input name="email" type="email" placeholder="Email" required></p><p><input name="password" type="password" placeholder="Password" required></p><button class="btn">Sign in</button></form><p class="muted" id="pos-login-error">'+esc(error||"")+'</p></section>';document.getElementById("pos-login").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{const r=await sb.auth.signInWithPassword({email:f.get("email"),password:f.get("password")});if(r.error)throw r.error;await boot();}catch(x){document.getElementById("pos-login-error").textContent=x.message;}};}
async function boot(){try{const sr=await sb.auth.getSession(),session=sr.data.session;if(!session){await login();return;}currentUser=session.user;
 const p=await data(sb.from("profiles").select("role").eq("id",session.user.id).maybeSingle());
 const s=await data(sb.from("pos_staff").select("staff_role,active").eq("user_id",session.user.id).maybeSingle());
 if(!(p&&p.role==="admin")&&!(s&&s.active&&["manager","cashier"].includes(s.staff_role))){await sb.auth.signOut();await login("This account is not assigned to FZ POS.");return;}
 currentRole=p&&p.role==="admin"?"Admin":s.staff_role==="manager"?"Manager":"Cashier";
 const badge=document.querySelector(".preview");if(badge)badge.textContent=currentRole.toUpperCase()+" · LIVE DATA";
 await page("Dashboard");
 }catch(e){view.innerHTML='<section class="panel"><h2>FZ POS could not load</h2><p class="muted">'+esc(e.message)+'</p></section>';}}
async function dashboard(){
 view.innerHTML='<div class="intro"><h2>Shop overview</h2><p class="muted">Single-shop operations · AED currency · Shared FZ Cart inventory</p></div><div class="cards"><div class="card"><small>Today sales</small><strong>Loading…</strong></div><div class="card"><small>Gross profit</small><strong>Loading…</strong></div><div class="card"><small>Low stock</small><strong>Loading…</strong></div><div class="card"><small>90+ day stock</small><strong>Loading…</strong></div></div><div class="panel"><p class="muted">Loading live shop data…</p></div>';
 try{
  const today=dateKey(new Date());
  const session=await data(sb.from("pos_register_sessions").select("id,opening_cash,opened_at,status").eq("cashier_id",currentUser.id).eq("status","open").maybeSingle());
  let salesTotal=0,profit=null,lowStock=null,aged=null,inventory=null;
  if(currentRole==="Admin"||currentRole==="Manager"){
   const report=await data(sb.rpc("pos_get_management_reports",{p_from:today,p_to:today}));
   salesTotal=report.sales.grand_total;profit=report.sales.gross_profit;lowStock=report.inventory.low_stock_products;aged=report.inventory.aging_90_plus_units;inventory=report.inventory;
  }else{
   const start=new Date();start.setHours(0,0,0,0);const end=new Date(start);end.setDate(end.getDate()+1);
   const rows=await data(sb.from("pos_sales").select("grand_total").eq("status","completed").gte("created_at",start.toISOString()).lt("created_at",end.toISOString()));
   salesTotal=(rows||[]).reduce((a,x)=>a+Number(x.grand_total||0),0);
  }
  view.innerHTML='<div class="intro"><h2>Shop overview</h2><p class="muted">Single-shop operations · AED currency · Shared FZ Cart inventory</p></div><div class="cards"><div class="card"><small>Today sales</small><strong>'+money(salesTotal)+'</strong><small>Completed POS sales</small></div><div class="card"><small>Gross profit</small><strong>'+(profit==null?"Restricted":money(profit))+'</strong><small>'+(profit==null?"Manager / Admin only":"Net sales less saved COGS")+'</small></div><div class="card"><small>Low stock products</small><strong>'+(lowStock==null?"Restricted":lowStock)+'</strong><small>'+(lowStock==null?"Manager / Admin only":"At or below minimum stock")+'</small></div><div class="card"><small>90+ day stock</small><strong>'+(aged==null?"Restricted":aged+" units")+'</strong><small>'+(aged==null?"Manager / Admin only":"Posted GRN FIFO layers")+'</small></div></div><div class="grid"><div class="panel"><h3>Register status</h3><p class="muted">'+(session?"Register is open since "+esc(new Date(session.opened_at).toLocaleString())+" · Opening cash "+money(session.opening_cash):"No open register shift for your account.")+'</p><button class="btn" id="go-billing">Open POS Billing</button></div><div class="panel"><h3>Inventory controls</h3><p class="muted">GRN receipts create FIFO age layers. Legacy stock remains unaged. Reservations from online FZ Cart orders stay protected from POS sales and stock-outs.</p><button class="btn secondary" id="go-aging">View Aging Stock</button></div></div>'+(inventory?'<div class="panel"><h3>Current stock position</h3><div class="cards"><div class="card"><small>On hand</small><strong>'+inventory.on_hand_units+'</strong></div><div class="card"><small>Reserved</small><strong>'+inventory.reserved_units+'</strong></div><div class="card"><small>Available</small><strong>'+inventory.available_units+'</strong></div><div class="card"><small>Valuation</small><strong>'+money(inventory.valuation)+'</strong></div></div><p class="muted">Inventory valuation is current at dashboard load time.</p></div>':'');
  document.getElementById("go-billing").onclick=()=>location.href="pos-billing.html";
  document.getElementById("go-aging").onclick=()=>location.href="aging-stock.html";
 }catch(e){view.insertAdjacentHTML("afterbegin",'<div class="notice"><b>Live dashboard data unavailable:</b> '+esc(e.message)+'</div>');}
}
async function page(name){title.textContent=name;crumb.textContent=name.toUpperCase();if(name==="Dashboard"){await dashboard();return;}const descriptions={"Products":"Shared FZ Cart product catalogue. Use Product Register to manage SKU, barcode, cost, selling price and POS availability.","Product Register":"Create products and bulk import CSV with duplicate validation. New products remain storefront drafts.","Purchase History":"Permanent supplier invoice and GRN history, including verification and posting status."};view.innerHTML='<div class="intro"><h2>'+esc(name)+'</h2><p class="muted">'+esc(descriptions[name]||"FZ POS module")+'</p></div><div class="panel empty"><b>Open the module</b><p class="muted">Use the navigation to open the dedicated workspace.</p></div>';}
document.getElementById("nav").addEventListener("click",e=>{const b=e.target.closest("button[data-page]");if(!b)return;const routes={"POS Billing":"pos-billing.html","Products":"product-register.html","Product Register":"product-register.html","Stock Movement":"stock-movement.html","Purchase & GRN":"purchase-grn.html","Stock Out":"stock-out.html","Aging Stock":"aging-stock.html","Suppliers":"suppliers.html","Purchase History":"purchase-history.html","Reports & GP":"reports.html","Staff & Shifts":"staff-shifts.html","Settings":"settings.html"};if(routes[b.dataset.page]){location.href=routes[b.dataset.page];return;}document.querySelectorAll("#nav button").forEach(x=>x.classList.remove("active"));b.classList.add("active");page(b.dataset.page);});
boot();
})();