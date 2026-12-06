(function(){
'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const PAL=['#0F766E','#4338CA','#0EA5E9','#F59E0B','#EC4899','#10B981','#8B5CF6','#EF4444','#64748B','#14B8A6'];
const state={sales:null,exp:null,source:'',charts:{},timer:null,view:null};

/* ---------- formatting ---------- */
const inr=n=>(n<0?'-':'')+'₹'+Math.abs(Math.round(n)).toLocaleString('en-IN');
function compact(n){const a=Math.abs(n),s=n<0?'-':'';if(a>=1e7)return s+'₹'+(a/1e7).toFixed(2)+' Cr';if(a>=1e5)return s+'₹'+(a/1e5).toFixed(2)+' L';return inr(n)}
const pct=n=>isFinite(n)?(n*100).toFixed(1)+'%':'n/a';
const mLabel=k=>{const[y,m]=k.split('-');return MONTHS[+m-1]+' '+y.slice(2)};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* ---------- parsing ---------- */
function parseCSV(text){
  text=text.replace(/^\uFEFF/,'');
  const delim=(text.split('\n')[0].match(/\t/g)||[]).length>(text.split('\n')[0].match(/,/g)||[]).length?'\t':',';
  const rows=[];let row=[],cell='',q=false;
  for(let i=0;i<text.length;i++){const c=text[i];
    if(q){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++}else q=false}else cell+=c}
    else if(c==='"')q=true;
    else if(c===delim){row.push(cell);cell=''}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}
    else cell+=c}
  if(cell!==''||row.length){row.push(cell);rows.push(row)}
  return rows.filter(r=>r.some(c=>String(c).trim()!==''));
}
function tableFromRows(rows){
  if(rows.length<2)throw new Error('The file needs a header row and at least one data row.');
  let hi=0;for(let i=0;i<Math.min(rows.length,10);i++){if(rows[i].filter(c=>String(c).trim()!=='').length>=2){hi=i;break}}
  const headers=rows[hi].map((h,i)=>String(h).trim()||('Column '+(i+1)));
  const data=rows.slice(hi+1).map(r=>{const o={};headers.forEach((h,i)=>o[h]=r[i]===undefined?'':r[i]);return o});
  return{headers,data};
}
async function readFile(file){
  const ext=file.name.split('.').pop().toLowerCase();
  if(ext==='csv'||ext==='tsv'||ext==='txt')return tableFromRows(parseCSV(await file.text()));
  const buf=await file.arrayBuffer();
  const wb=XLSX.read(buf,{type:'array',cellDates:true});
  const ws=wb.Sheets[wb.SheetNames[0]];
  return tableFromRows(XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:''}));
}
function parseDate(v){
  if(v instanceof Date&&!isNaN(v))return new Date(new Date(v.getTime()+120000).getFullYear(),new Date(v.getTime()+120000).getMonth(),new Date(v.getTime()+120000).getDate());
  if(typeof v==='number'&&v>20000&&v<80000){const d=new Date(Math.round((v-25569)*86400000));return new Date(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate())}
  const s=String(v).trim();if(!s)return null;
  let m=s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if(m)return mk(+m[1],+m[2],+m[3]);
  m=s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/);
  if(m){let d=+m[1],mo=+m[2],y=+m[3];if(y<100)y+=2000;if(mo>12&&d<=12){[d,mo]=[mo,d]}return mk(y,mo,d)}
  m=s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-,]*(\d{2,4})/);
  if(m){const mo=MONTHS.findIndex(x=>x.toLowerCase()===m[2].toLowerCase())+1;let y=+m[3];if(y<100)y+=2000;if(mo)return mk(y,mo,+m[1])}
  m=s.match(/^([A-Za-z]{3})[a-z]*[\s-,]+(\d{2,4})$/);
  if(m){const mo=MONTHS.findIndex(x=>x.toLowerCase()===m[1].toLowerCase())+1;let y=+m[2];if(y<100)y+=2000;if(mo)return mk(y,mo,1)}
  return null;
  function mk(y,mo,d){return(mo>=1&&mo<=12&&d>=1&&d<=31)?new Date(y,mo-1,d):null}
}
function parseAmt(v){
  if(typeof v==='number')return isFinite(v)?v:NaN;
  let s=String(v).trim();if(!s)return NaN;
  let neg=/^\(.*\)$/.test(s)||/^-/.test(s)||/\bcr\b/i.test(s)&&false;
  s=s.replace(/[₹$,\s()]|rs\.?|inr|-/gi,'');
  const n=parseFloat(s);return isNaN(n)?NaN:(neg?-n:n);
}
const RX={
  date:/date|dt\b|month|period|invoice\s*dt|voucher|posting/i,
  amount:/amount|amt|total|value|net|sales|revenue|debit|expense|cost|payment|taxable|gross/i,
  party:/customer|client|party|buyer|product|item|sku|particular|name|account\s*name/i,
  cat:/categor|head|ledger|nature|expense\s*type|type|group|account|particular|description|narration/i
};
function detect(ds,kind){
  const h=ds.headers,sample=ds.data.slice(0,50);
  const col=f=>h.map((x,i)=>({x,i,s:sample.filter(r=>f(r[x])).length})).sort((a,b)=>b.s-a.s)[0];
  let date=h.find(x=>/date/i.test(x))||h.find(x=>RX.date.test(x));
  if(!date){const c=col(v=>parseDate(v));if(c&&c.s>sample.length*.6)date=c.x}
  let amount=h.filter(x=>x!==date&&RX.amount.test(x));
  amount=amount.find(x=>/amount|amt/i.test(x))||amount.find(x=>/total|net|value/i.test(x))||amount[0];
  if(!amount){const c=h.filter(x=>x!==date).map(x=>({x,s:sample.filter(r=>!isNaN(parseAmt(r[x]))&&String(r[x]).trim()!=='').length})).sort((a,b)=>b.s-a.s)[0];if(c&&c.s>sample.length*.6)amount=c.x}
  const rest=h.filter(x=>x!==date&&x!==amount);
  const party=kind==='sales'?(rest.find(x=>RX.party.test(x))||''):'';
  const cat=kind==='exp'?(rest.find(x=>/categor|head|ledger|nature|expense\s*type/i.test(x))||rest.find(x=>RX.cat.test(x))||''):'';
  return{date:date||'',amount:amount||'',party,cat};
}
function records(key){
  const ds=state[key];if(!ds)return[];
  const{date,amount,party,cat}=ds.map,out=[];
  for(const r of ds.data){
    const d=parseDate(r[date]),a=parseAmt(r[amount]);
    if(!d||isNaN(a))continue;
    out.push({d,k:d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0'),a,
      p:(party&&String(r[party]).trim())||'',c:(cat&&String(r[cat]).trim())||''});
  }
  return out;
}

/* ---------- input handling ---------- */
function showError(m){const e=$('#errorBox');e.textContent=m;e.hidden=!m}
function setDs(key,ds,label){
  ds.map=detect(ds,key);ds.label=label;state[key]=ds;
  const box=key==='sales'?'#dropSales':'#dropExp',nm=key==='sales'?'#nameSales':'#nameExp';
  $(box).classList.add('ok');$(nm).textContent=label+' · '+ds.data.length+' rows';
}
function renderMapping(){
  const box=$('#mapping');if(!state.sales&&!state.exp){box.hidden=true;return}
  const mk=(key,title)=>{const ds=state[key];if(!ds)return'';
    const sel=(f,lab,opt)=>`<label>${lab}<select data-k="${key}" data-f="${f}">${opt?'<option value="">(none)</option>':''}${ds.headers.map(h=>`<option ${ds.map[f]===h?'selected':''}>${esc(h)}</option>`).join('')}</select></label>`;
    return`<div class="map-box"><h3>${title} columns</h3>${sel('date','Date')}${sel('amount','Amount')}${key==='sales'?sel('party','Customer / product',1):sel('cat','Expense category',1)}</div>`};
  box.innerHTML=mk('sales','Sales')+mk('exp','Expense');box.hidden=false;
  $$('#mapping select').forEach(s=>s.onchange=()=>{state[s.dataset.k].map[s.dataset.f]=s.value;tryBuild()});
}
function tryBuild(){
  showError('');
  if(!state.sales||!state.exp){$('#dashboard').hidden=true;return}
  const s=records('sales'),e=records('exp');
  if(!s.length)return showError('No valid rows found in the sales data. Check the Date and Amount columns in the mapping below.');
  if(!e.length)return showError('No valid rows found in the expense data. Check the Date and Amount columns in the mapping below.');
  state.view={s,e};render(true);
}
async function handleFile(key,file){
  if(!file)return;
  try{state.source='';setDs(key,await readFile(file),file.name);renderMapping();tryBuild()}
  catch(err){showError('Could not read '+file.name+': '+err.message)}
}
function bindDrop(id,input,key){
  const d=$(id),f=$(input);
  d.onclick=()=>f.click();d.onkeydown=e=>{if(e.key==='Enter'||e.key===' ')f.click()};
  f.onchange=()=>handleFile(key,f.files[0]);
  ['dragover','dragenter'].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.add('over')}));
  ['dragleave','drop'].forEach(ev=>d.addEventListener(ev,e=>{e.preventDefault();d.classList.remove('over')}));
  d.addEventListener('drop',e=>handleFile(key,e.dataTransfer.files[0]));
}
bindDrop('#dropSales','#fileSales','sales');bindDrop('#dropExp','#fileExp','exp');
$$('.tab').forEach(t=>t.onclick=()=>{$$('.tab').forEach(x=>x.classList.toggle('active',x===t));
  $('#panel-upload').hidden=t.dataset.tab!=='upload';$('#panel-sheets').hidden=t.dataset.tab!=='sheets'});

/* ---------- google sheets ---------- */
function sheetUrl(link){
  const m=String(link).match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);if(!m)return null;
  const g=String(link).match(/[#?&]gid=(\d+)/);
  return`https://docs.google.com/spreadsheets/d/${m[1]}/gviz/tq?tqx=out:csv${g?'&gid='+g[1]:''}`;
}
async function fetchSheet(link,name){
  const u=sheetUrl(link);if(!u)throw new Error(name+': this does not look like a Google Sheets link.');
  let txt;
  try{const r=await fetch(u);if(!r.ok)throw new Error('http '+r.status);txt=await r.text()}
  catch(e){throw new Error(name+': could not read the sheet. Check that it is shared as "Anyone with the link can view".')}
  if(/^\s*<(!doctype|html)/i.test(txt))throw new Error(name+': the sheet is not public. Set sharing to "Anyone with the link can view".');
  return tableFromRows(parseCSV(txt));
}
async function loadSheets(auto){
  const st=$('#sheetStatus');showError('');
  try{
    st.textContent='Fetching…';
    const[s,e]=await Promise.all([fetchSheet($('#urlSales').value,'Sales sheet'),fetchSheet($('#urlExp').value,'Expense sheet')]);
    const keep=auto&&state.sales&&state.exp;
    const old={s:keep&&state.sales.map,e:keep&&state.exp.map};
    setDs('sales',s,'Google Sheet');setDs('exp',e,'Google Sheet');
    if(keep){Object.keys(old.s).forEach(k=>{if(s.headers.includes(old.s[k])||old.s[k]==='')state.sales.map[k]=old.s[k]});Object.keys(old.e).forEach(k=>{if(e.headers.includes(old.e[k])||old.e[k]==='')state.exp.map[k]=old.e[k]})}
    $('#nameSales').textContent=$('#nameExp').textContent='';
    state.source='Google Sheets · updated '+new Date().toLocaleTimeString('en-IN');
    renderMapping();tryBuild();st.textContent='Updated '+new Date().toLocaleTimeString('en-IN');
  }catch(err){st.textContent='';showError(err.message)}
}
$('#btnFetch').onclick=()=>loadSheets(false);
$('#chkAuto').onchange=e=>{clearInterval(state.timer);if(e.target.checked){state.timer=setInterval(()=>loadSheets(true),60000)}};

/* ---------- aggregate + render ---------- */
function aggregate(){
  const{s,e}=state.view;
  const all=[...new Set([...s,...e].map(r=>r.k))].sort();
  const fromSel=$('#fromMonth'),toSel=$('#toMonth'),catSel=$('#catFilter');
  return{all,fromSel,toSel,catSel};
}
function fillFilters(all,cats,reset){
  const f=$('#fromMonth'),t=$('#toMonth'),c=$('#catFilter');
  const pf=f.value,pt=t.value,pc=c.value;
  const opts=all.map(k=>`<option value="${k}">${mLabel(k)}</option>`).join('');
  f.innerHTML=opts;t.innerHTML=opts;
  f.value=!reset&&all.includes(pf)?pf:all[0];t.value=!reset&&all.includes(pt)?pt:all[all.length-1];
  c.innerHTML='<option value="">All categories</option>'+cats.map(x=>`<option>${esc(x)}</option>`).join('');
  c.value=!reset&&cats.includes(pc)?pc:'';
}
function render(reset){
  const{s,e}=state.view;
  const all=[...new Set([...s,...e].map(r=>r.k))].sort();
  const cats=[...new Set(e.map(r=>r.c||'Uncategorised'))].sort();
  if(reset||!$('#fromMonth').options.length)fillFilters(all,cats,reset);else fillFilters(all,cats,false);
  $('#dashboard').hidden=false;
  $('#sourceTag').textContent=state.source||('Files · '+state.sales.label+' + '+state.exp.label);
  update();
}
function update(){
  const{s,e}=state.view;
  let from=$('#fromMonth').value,to=$('#toMonth').value,cat=$('#catFilter').value;
  if(from>to)[from,to]=[to,from];
  const fs=s.filter(r=>r.k>=from&&r.k<=to),fe=e.filter(r=>r.k>=from&&r.k<=to&&(!cat||(r.c||'Uncategorised')===cat));
  const months=[];{let[y,m]=from.split('-').map(Number);const[ty,tm]=to.split('-').map(Number);
    while(y<ty||(y===ty&&m<=tm)){months.push(y+'-'+String(m).padStart(2,'0'));m++;if(m>12){m=1;y++}}}
  const sv={},ev={};months.forEach(k=>{sv[k]=0;ev[k]=0});
  fs.forEach(r=>sv[r.k]+=r.a);fe.forEach(r=>ev[r.k]+=r.a);
  const rows=months.map(k=>({k,sales:sv[k],exp:ev[k],profit:sv[k]-ev[k]}));
  const tS=rows.reduce((a,r)=>a+r.sales,0),tE=rows.reduce((a,r)=>a+r.exp,0),tP=tS-tE;
  const group=(arr,f)=>{const m={};arr.forEach(r=>{const k=f(r);m[k]=(m[k]||0)+r.a});return Object.entries(m).sort((a,b)=>b[1]-a[1])};
  const topParty=group(fs,r=>r.p||'Unspecified'),catArr=group(fe,r=>r.c||'Uncategorised');
  const hasParty=topParty.some(x=>x[0]!=='Unspecified');
  state.out={rows,tS,tE,tP,topParty,catArr,from,to,cat};
  // KPIs
  const last=rows[rows.length-1],prev=rows[rows.length-2];
  const mom=(a,b)=>b&&b.sales!==undefined?null:null;
  const chg=(a,b)=>b?((a-b)/Math.abs(b)):NaN;
  const trend=(v,inv)=>{if(!isFinite(v))return'';const good=inv?v<0:v>0;return`<span class="${good?'up':'down'}">${v>0?'▲':'▼'} ${Math.abs(v*100).toFixed(1)}%</span> vs previous month`};
  const kp=[
    ['Total sales',compact(tS),prev?trend(chg(last.sales,prev.sales)):months.length+' month(s)','#0F766E'],
    ['Total expenses',compact(tE),prev?trend(chg(last.exp,prev.exp),true):(cat?'Filtered: '+esc(cat):'All categories'),'#F59E0B'],
    ['Net profit',compact(tP),prev?trend(chg(last.profit,prev.profit)):'Sales minus expenses',tP>=0?'#059669':'#DC2626'],
    ['Profit margin',pct(tS?tP/tS:NaN),'Net profit / sales','#4338CA'],
    ['Expense ratio',pct(tS?tE/tS:NaN),'Expenses / sales','#0EA5E9'],
    ['Avg monthly sales',compact(months.length?tS/months.length:0),'Over '+months.length+' month(s)','#8B5CF6']
  ];
  $('#kpis').innerHTML=kp.map(k=>`<div class="kpi" style="--c:${k[3]}"><div class="kpi-l">${k[0]}</div><div class="kpi-v">${k[1]}</div><div class="kpi-s">${k[2]}</div></div>`).join('');
  // charts
  const C=state.charts;Object.values(C).forEach(c=>c&&c.destroy());
  Chart.defaults.font.family="'Inter',system-ui,sans-serif";Chart.defaults.color='#64748B';
  const axis={ticks:{callback:v=>compact(v)},grid:{color:'rgba(15,23,42,.06)'}};
  const tip={callbacks:{label:c=>' '+c.dataset.label+': '+inr(c.parsed.y??c.parsed.x??c.parsed)}};
  const labels=rows.map(r=>mLabel(r.k));
  C.t=new Chart($('#chTrend'),{data:{labels,datasets:[
    {type:'bar',label:'Sales',data:rows.map(r=>r.sales),backgroundColor:'#0F766E',borderRadius:6},
    {type:'bar',label:'Expenses',data:rows.map(r=>r.exp),backgroundColor:'#F59E0B',borderRadius:6},
    {type:'line',label:'Profit',data:rows.map(r=>r.profit),borderColor:'#4338CA',backgroundColor:'#4338CA',tension:.3,pointRadius:3}]},
    options:{maintainAspectRatio:false,scales:{y:axis,x:{grid:{display:false}}},plugins:{tooltip:tip,legend:{position:'bottom'}}}});
  const topN=catArr.slice(0,7);const rest=catArr.slice(7).reduce((a,x)=>a+x[1],0);if(rest>0)topN.push(['Others',rest]);
  C.e=new Chart($('#chExp'),{type:'doughnut',data:{labels:topN.map(x=>x[0]),datasets:[{data:topN.map(x=>Math.max(x[1],0)),backgroundColor:PAL,borderWidth:2,borderColor:'#fff'}]},
    options:{maintainAspectRatio:false,cutout:'62%',plugins:{legend:{position:'right'},tooltip:{callbacks:{label:c=>' '+c.label+': '+inr(c.parsed)+' ('+pct(c.parsed/tE)+')'}}}}});
  const tp=topParty.slice(0,8);
  $('#topBadge').textContent=hasParty?'top 8 by sales':'add a customer column';
  C.p=new Chart($('#chTop'),{type:'bar',data:{labels:tp.map(x=>x[0]),datasets:[{label:'Sales',data:tp.map(x=>x[1]),backgroundColor:'#4338CA',borderRadius:6}]},
    options:{indexAxis:'y',maintainAspectRatio:false,scales:{x:axis,y:{grid:{display:false}}},plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>' '+inr(c.parsed.x)}}}}});
  let run=0;
  C.c=new Chart($('#chCum'),{type:'line',data:{labels,datasets:[{label:'Cumulative profit',data:rows.map(r=>run+=r.profit),borderColor:'#0F766E',backgroundColor:'rgba(15,118,110,.14)',fill:true,tension:.3,pointRadius:3}]},
    options:{maintainAspectRatio:false,scales:{y:axis,x:{grid:{display:false}}},plugins:{legend:{display:false},tooltip:tip}}});
  // table
  $('#tbl').innerHTML='<thead><tr><th>Month</th><th>Sales</th><th>Expenses</th><th>Profit</th><th>Margin</th></tr></thead><tbody>'+
    rows.map(r=>`<tr><td>${mLabel(r.k)}</td><td>${inr(r.sales)}</td><td>${inr(r.exp)}</td><td class="${r.profit<0?'down':''}">${inr(r.profit)}</td><td>${pct(r.sales?r.profit/r.sales:NaN)}</td></tr>`).join('')+
    `</tbody><tfoot><tr><td>Total</td><td>${inr(tS)}</td><td>${inr(tE)}</td><td>${inr(tP)}</td><td>${pct(tS?tP/tS:NaN)}</td></tr></tfoot>`;
  // insights
  const best=[...rows].sort((a,b)=>b.profit-a.profit)[0],worst=[...rows].sort((a,b)=>a.profit-b.profit)[0];
  const ins=[];
  if(rows.length>1){ins.push(`Best month for profit: <b>${mLabel(best.k)}</b> (${inr(best.profit)}). Weakest: <b>${mLabel(worst.k)}</b> (${inr(worst.profit)}).`)}
  if(catArr[0]&&tE>0)ins.push(`Largest expense head: <b>${esc(catArr[0][0])}</b>, ${pct(catArr[0][1]/tE)} of expenses (${inr(catArr[0][1])}).`);
  if(hasParty&&topParty[0]&&tS>0)ins.push(`Top customer or product: <b>${esc(topParty[0][0])}</b>, ${pct(topParty[0][1]/tS)} of sales.${topParty[0][1]/tS>.4?' That is a high concentration.':''}`);
  ins.push(tP>=0?`Overall the period shows a profit margin of <b>${pct(tS?tP/tS:NaN)}</b>.`:`Expenses exceed sales by <b>${inr(-tP)}</b> in this period.`);
  $('#insights').innerHTML='<h2>Key observations</h2><ul>'+ins.map(i=>'<li>'+i+'</li>').join('')+'</ul>';
}
['#fromMonth','#toMonth','#catFilter'].forEach(id=>$(id).onchange=update);

/* ---------- exports ---------- */
function stamp(){return new Date().toISOString().slice(0,10)}
function download(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}
$('#btnCSV').onclick=()=>{const o=state.out;if(!o)return;
  const lines=['Month,Sales,Expenses,Profit,Margin %',...o.rows.map(r=>[mLabel(r.k),r.sales,r.exp,r.profit,r.sales?(r.profit/r.sales*100).toFixed(2):''].join(',')),['Total',o.tS,o.tE,o.tP,o.tS?(o.tP/o.tS*100).toFixed(2):''].join(',')];
  download('sales-expense-summary-'+stamp()+'.csv',new Blob([lines.join('\n')],{type:'text/csv'}))};
$('#btnXLSX').onclick=()=>{const o=state.out;if(!o)return;
  const wb=XLSX.utils.book_new();
  const sum=[['Month','Sales','Expenses','Profit','Margin %'],...o.rows.map(r=>[mLabel(r.k),r.sales,r.exp,r.profit,r.sales?+(r.profit/r.sales*100).toFixed(2):null]),['Total',o.tS,o.tE,o.tP,o.tS?+(o.tP/o.tS*100).toFixed(2):null]];
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(sum),'Monthly summary');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Customer / product','Sales','% of sales'],...o.topParty.map(x=>[x[0],x[1],o.tS?+(x[1]/o.tS*100).toFixed(2):null])]),'Top customers');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Expense category','Amount','% of expenses'],...o.catArr.map(x=>[x[0],x[1],o.tE?+(x[1]/o.tE*100).toFixed(2):null])]),'Expense categories');
  XLSX.writeFile(wb,'sales-expense-dashboard-'+stamp()+'.xlsx')};
$('#btnPDF').onclick=()=>{if(!state.out)return;Object.values(state.charts).forEach(c=>c&&c.resize());setTimeout(()=>window.print(),150)};
window.addEventListener('beforeprint',()=>Object.values(state.charts).forEach(c=>c&&c.resize()));

/* ---------- sample + reset ---------- */
function sample(){
  let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  const cust=['Apex Traders','Bluefin Retail','Crown Foods','Delta Engineering','Evergreen Pharma','Falcon Logistics','Globe Textiles','Horizon Realty'];
  const cats=[['Salaries',.34],['Raw materials',.26],['Rent',.08],['Marketing',.09],['Utilities',.05],['Professional fees',.04],['Travel',.04],['Repairs',.03]];
  const sd=[],ed=[];
  for(let i=0;i<12;i++){
    const d0=new Date(2025,11+i,1),y=d0.getFullYear(),m=d0.getMonth();
    const base=1800000*(1+i*.035)*(m===9||m===10?1.25:1)*(.92+rnd()*.16);
    for(let j=0;j<14;j++){const w=(j%8===0?1.7:j%8===1?1.4:1)*(.4+rnd());const n=14;
      sd.push({'Invoice Date':`${String(1+Math.floor(rnd()*27)).padStart(2,'0')}/${String(m+1).padStart(2,'0')}/${y}`,'Invoice No':`INV-${y%100}${String(m+1).padStart(2,'0')}-${j+1}`,'Customer':cust[(j+i)%8],'Amount':Math.round(base/n*w/1.1/100)*100})}
    const cost=base*(.66+rnd()*.08);
    cats.forEach(([c,share])=>{for(let k=0;k<2;k++)ed.push({'Date':`${String(1+Math.floor(rnd()*27)).padStart(2,'0')}/${String(m+1).padStart(2,'0')}/${y}`,'Category':c,'Vendor':'Vendor '+(k+1),'Amount':Math.round(cost*share/2*(.85+rnd()*.3)/100)*100})});
  }
  const mkDs=(h,d)=>({headers:h,data:d});
  setDs('sales',mkDs(['Invoice Date','Invoice No','Customer','Amount'],sd),'sample-sales.csv');
  setDs('exp',mkDs(['Date','Category','Vendor','Amount'],ed),'sample-expenses.csv');
  state.source='Sample data (synthetic)';renderMapping();tryBuild();
}
$('#btnSample').onclick=()=>{$$('.tab')[0].click();sample()};
$('#btnReset').onclick=()=>{clearInterval(state.timer);$('#chkAuto').checked=false;state.sales=state.exp=null;state.source='';state.view=null;state.out=null;
  Object.values(state.charts).forEach(c=>c&&c.destroy());
  ['#dropSales','#dropExp'].forEach(i=>$(i).classList.remove('ok'));$('#nameSales').textContent=$('#nameExp').textContent='No file chosen';
  ['#fileSales','#fileExp','#urlSales','#urlExp'].forEach(i=>$(i).value='');$('#sheetStatus').textContent='';
  $('#mapping').hidden=true;$('#dashboard').hidden=true;showError('')};
window.SEDash={sample,state};
})();
