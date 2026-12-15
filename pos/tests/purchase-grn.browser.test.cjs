const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const mock = String.raw`
(function(){
  const db = {stock:5,reserved:2,invoice:null,invoiceLines:[],grns:[],grnLines:[],calls:[],supplier:{id:'supplier-1',name:'Staging Supplier',active:true},product:{id:'product-1',sku:'SKU-001',name:'Test Product',barcode:'123456789',purchase_price:10,fulfillment_type:'own_stock'}};
  function rows(table,filters,inFilters,limit){
    let a=[];
    if(table==='profiles')a=[{id:'admin-test',role:'admin'}];
    if(table==='pos_staff')a=[];
    if(table==='suppliers')a=[db.supplier];
    if(table==='products')a=[db.product];
    if(table==='purchase_invoice_lines')a=db.invoiceLines.slice();
    if(table==='purchase_invoices')a=db.invoice?[db.invoice]:[];
    if(table==='purchase_grns')a=db.grns.slice();
    if(table==='purchase_grn_lines')a=db.grnLines.slice();
    for(const [k,v] of filters)a=a.filter(x=>x[k]===v);
    for(const [k,vs] of inFilters)a=a.filter(x=>vs.includes(x[k]));
    if(limit!=null)a=a.slice(0,limit);
    return a;
  }
  function query(table){
    const filters=[],inFilters=[];let limit=null;
    return {
      select(){return this;},eq(k,v){filters.push([k,v]);return this;},in(k,v){inFilters.push([k,v]);return this;},order(){return this;},limit(n){limit=n;return this;},
      maybeSingle(){return Promise.resolve({data:rows(table,filters,inFilters,limit)[0]||null,error:null});},
      single(){return Promise.resolve({data:rows(table,filters,inFilters,limit)[0]||null,error:null});},
      then(resolve,reject){return Promise.resolve({data:rows(table,filters,inFilters,limit),error:null}).then(resolve,reject);}
    };
  }
  window.__mockDb=db;
  window.__mockSb={
    auth:{getSession:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null}),signOut:async()=>({error:null}),signInWithPassword:async()=>({data:{session:{user:{id:'admin-test',email:'admin@test.invalid'}}},error:null})},
    from:query,
    rpc:async(name,args)=>{
      db.calls.push({name,args});
      if(name==='pos_save_purchase_invoice'){
        db.invoice={id:'invoice-1',supplier_id:args.p_supplier_id,invoice_number:args.p_invoice_number,invoice_date:args.p_invoice_date,received_date:args.p_received_date,status:'draft',verification_status:'pending',invoice_total:args.p_invoice_total};
        db.invoiceLines=args.p_lines.map((x,i)=>({id:'invoice-line-'+(i+1),invoice_id:'invoice-1',product_id:x.product_id,product_name_snapshot:db.product.name,barcode_snapshot:db.product.barcode,quantity_ordered:x.quantity_ordered,quantity_received:0,unit_cost:x.unit_cost,vat_rate:x.vat_rate}));
        return {data:{invoice_id:'invoice-1',invoice_total:args.p_invoice_total,stock_changed:false},error:null};
      }
      if(name==='pos_create_grn'){
        const id='grn-1';db.grns=[{id:id,grn_number:1,purchase_invoice_id:'invoice-1',received_date:args.p_received_date,is_final_delivery:args.p_is_final_delivery,status:'draft',verification_status:'pending',verification_notes:null}];
        db.grnLines=args.p_lines.map(x=>({grn_id:id,purchase_invoice_line_id:x.invoice_line_id,quantity_received:x.quantity_received,unit_cost_received:x.unit_cost_received,vat_rate_received:x.vat_rate_received}));
        return {data:{grn_id:id,line_count:db.grnLines.length,stock_changed:false},error:null};
      }
      if(name==='pos_verify_grn'){db.grns[0].status='verified';db.grns[0].verification_status='matched';return {data:{grn_id:args.p_grn_id,verification_status:'matched',stock_changed:false},error:null};}
      if(name==='pos_post_grn'){db.grns[0].status='posted';db.grns[0].verification_status='matched';db.stock+=db.grnLines.reduce((s,x)=>s+x.quantity_received,0);return {data:{grn_id:args.p_grn_id,status:'posted',units_added:db.grnLines.reduce((s,x)=>s+x.quantity_received,0),products_updated:1,stock_changed:true},error:null};}
      return {data:{},error:null};
    }
  };
})();`;
let server;
test('Purchase & GRN browser workflow and responsive layouts',{timeout:120000},async t=>{
  server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(url.pathname==='/supabase.js'){res.writeHead(200,{'content-type':'application/javascript'});res.end('const sb = window.__mockSb;');return;}
    if(url.pathname==='/vendor/supabase-2.110.1.js'){res.writeHead(200,{'content-type':'application/javascript'});res.end('/* Supabase SDK stubbed for isolated UI test */');return;}
    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));
    if(!file.startsWith(root+path.sep)&&file!==root){res.writeHead(403);res.end();return;}
    fs.readFile(file,(err,buf)=>{if(err){res.writeHead(404);res.end('Not found');return;}const ext=path.extname(file);res.writeHead(200,{'content-type':ext==='.css'?'text/css':ext==='.js'?'application/javascript':'text/html'});res.end(buf);});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    page.setDefaultTimeout(8000);page.setDefaultNavigationTimeout(8000);
    page.on('pageerror',e=>console.log('PAGEERROR',e.message));page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE_ERROR',m.text());});
    console.log('BROWSER_TEST: initial page');
    await page.addInitScript({content:mock});
    await page.goto('http://127.0.0.1:'+port+'/pos/purchase-grn.html');
    await page.locator('#pi-supplier').waitFor();
    assert.match(await page.locator('h2').first().innerText(),/Purchase & GRN/);
    await page.locator('#pi-supplier').selectOption('supplier-1');
    await page.locator('#pi-number').fill('TEST-INV-001');
    await page.locator('#pi-product').fill('SKU-001');
    await page.locator('#pi-qty').fill('10');
    await page.locator('#pi-cost').fill('10');
    await page.locator('#pi-vat').fill('5');
    await page.locator('#pi-add').click();
    assert.match(await page.locator('#pi-lines').innerText(),/Test Product/);
    assert.match(await page.locator('#pi-total').innerText(),/105\.00/);
    await page.locator('#pi-save').click();console.log('BROWSER_TEST: invoice saved');
    await page.locator('#pi-grn').waitFor();
    assert.match(await page.locator('#pos-message').innerText(),/Stock has not changed/);
    await page.locator('#pi-grn').click();
    await page.locator('.grn-qty').fill('4');
    await page.locator('#grn-create').click();
    await page.locator('#grn-verify').waitFor();
    await page.locator('#grn-verify').click();
    await page.locator('#grn-post').waitFor();
    page.on('dialog',d=>d.accept());
    await page.locator('#grn-post').click();console.log('BROWSER_TEST: GRN posted');
    await page.locator('#grn-manage').getByText(/Posted\./).waitFor();
    const result=await page.evaluate(()=>({calls:window.__mockDb.calls.map(x=>x.name),stock:window.__mockDb.stock,grn:window.__mockDb.grns[0]}));
    assert.deepEqual(result.calls,['pos_save_purchase_invoice','pos_create_grn','pos_verify_grn','pos_post_grn']);
    assert.equal(result.stock,9);
    assert.equal(result.grn.status,'posted');
    await t.test('mobile 390px layout loads without horizontal overflow',async()=>{
      await page.setViewportSize({width:390,height:844});await page.reload();await page.locator('#pi-supplier').waitFor();
      const sizes=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
      assert.ok(sizes.scroll<=sizes.width+1,JSON.stringify(sizes));
    });
    await t.test('tablet 768px layout loads',async()=>{
      await page.setViewportSize({width:768,height:1024});await page.reload();await page.locator('#pi-supplier').waitFor();
      assert.equal(await page.locator('#pi-save').isVisible(),true);
    });
    await t.test('desktop layout loads',async()=>{
      await page.setViewportSize({width:1440,height:900});await page.reload();await page.locator('#pi-supplier').waitFor();
      assert.equal(await page.locator('#pi-save').isVisible(),true);
    });
  }finally{await browser.close();server.closeAllConnections();server.close();}
});
