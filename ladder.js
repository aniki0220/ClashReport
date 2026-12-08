/* 天梯流派頁面：讀取每天產生的 ladder.json，網址帶 #ladder 時顯示。沿用 app.js 的 el 與 dayMs。 */
const membersTitle=document.title;
const ladderDataUrl=['localhost','127.0.0.1'].includes(location.hostname)
  ?'ladder/ladder.json'
  :'https://raw.githubusercontent.com/aniki0220/ClashReport/ladder-data/ladder.json';
const armyLink=code=>'https://link.clashofclans.com/tw?action=CopyArmy&army='+code;
const seriesStyle=[['#f1d18a',''],['#86d4c1','7 4'],['#b8abed','2 4'],['#f2a07b','11 4 2 4'],['#8fc7ff','16 6']];
let ladderData,ladderCohort=50,ladderRequested=false,openType=null;

function html(tag,props={},...children){
  const n=document.createElement(tag);
  for(const [key,value] of Object.entries(props))key in n?n[key]=value:n.setAttribute(key,value);
  n.append(...children);
  return n;
}
function svg(tag,attributes,text){
  const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attributes))n.setAttribute(key,value);
  if(text!=null)n.textContent=text;
  return n;
}
const unitName=id=>ladderData.units[id]?.name??'#'+id;
const typeName=type=>type.split('-').map(unitName).join(' ＋ ');
const ratio=(n,d)=>d?Math.round(n/d*100):0;
function unitIcon(id){
  const img=html('img',{src:ladderData.units[id]?.icon??'',alt:'',width:40,height:40,loading:'lazy'});
  img.onerror=()=>{img.style.visibility='hidden';};
  return img;
}
function unitList(title,entries){
  return html('div',{},html('h4',{textContent:title}),html('ul',{},
    ...entries.map(([id,count])=>html('li',{},unitIcon(id),html('span',{textContent:unitName(id)}),html('b',{textContent:'×'+count})))));
}
function armyDetail(entry){
  const army=ladderData.types[entry.type];
  const copy=html('button',{type:'button',className:'army-copy',textContent:'複製配兵連結'});
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(armyLink(army.code));copy.textContent='已複製';}
    catch{copy.textContent='複製失敗，請長按「在遊戲中開啟配兵」';}
  };
  return html('div',{className:'army'},
    unitList('兵種',army.troops),unitList('法術',army.spells),
    html('div',{className:'army-actions'},
      html('a',{href:armyLink(army.code),target:'_blank',rel:'noopener noreferrer',className:'army-open',textContent:'在遊戲中開啟配兵'}),copy),
    html('p',{className:'army-users',textContent:entry.players.length
      ?'主力使用者：'+entry.players.map(p=>'#'+p.rank+' '+p.name).join('、')
      :'沒有人以它為主力'}));
}
function changeBadge(change){
  if(change===null)return html('span',{className:'change',textContent:'—'});
  const direction=change>0?'up':change<0?'down':'';
  return html('span',{className:'change '+direction,textContent:(change>0?'▲ ':change<0?'▼ ':'')+Math.abs(change).toFixed(1)});
}
function renderTypes(){
  const summary=ladderData.summary[ladderCohort];
  const most=Math.max(1,...summary.types.map(t=>t.players.length));
  el('ladder-period').textContent='近 7 個傳奇日 · '+summary.attacks.toLocaleString('zh-TW')+' 場進攻';
  const header=html('li',{className:'type-head','aria-hidden':'true'},
    html('span',{textContent:'流派'}),html('span',{textContent:'主力人數'}),html('span',{textContent:'三星率'}),html('span',{textContent:'使用率週增減'}));
  const rows=summary.types.filter(t=>t.players.length||t.attacks>=summary.attacks*0.03).map(entry=>{
    const open=openType===entry.type;
    const button=html('button',{type:'button',className:'type-row','aria-expanded':String(open)},
      html('span',{className:'type-name'},
        html('span',{className:'type-icons'},...entry.type.split('-').map(id=>unitIcon(id))),
        html('span',{textContent:typeName(entry.type)})),
      html('span',{className:'type-players'},
        html('span',{className:'bar'},html('i',{style:'width:'+entry.players.length/most*100+'%'})),
        html('b',{textContent:entry.players.length+' 人'}),html('small',{textContent:ratio(entry.players.length,summary.players)+'%'})),
      html('span',{className:'type-triple'},html('small',{textContent:'三星 '}),ratio(entry.triples,entry.attacks)+'%'),
      html('span',{className:'type-change'},changeBadge(entry.change)));
    button.onclick=()=>{
      openType=open?null:entry.type;
      renderTypes();
      document.querySelector('.type-row[data-type="'+entry.type+'"]').focus();
    };
    button.dataset.type=entry.type;
    return html('li',{},button,...(open?[armyDetail(entry)]:[]));
  });
  el('ladder-types').replaceChildren(header,...rows);
}
function renderTrend(){
  const days=ladderData.days;
  const top=ladderData.summary[ladderCohort].types.slice().sort((a,b)=>b.attacks-a.attacks).slice(0,5).map(t=>t.type);
  const series=top.map(type=>days.map(d=>ratio(d[ladderCohort].types[type]?.attacks??0,d[ladderCohort].attacks)));
  el('ladder-legend').replaceChildren(...top.map((type,i)=>{
    const swatch=svg('svg',{width:34,height:10,'aria-hidden':'true'});
    swatch.append(svg('line',{x1:0,y1:5,x2:34,y2:5,stroke:seriesStyle[i][0],'stroke-width':3,'stroke-dasharray':seriesStyle[i][1]}));
    return html('span',{},swatch,html('span',{textContent:typeName(type)+' '+series[i].at(-1)+'%'}));
  }));

  const box=el('ladder-chart');
  const width=Math.max(300,box.clientWidth||1100),height=280,left=40,right=12,topPad=12,bottom=28;
  const max=Math.ceil(Math.max(10,...series.flat())/10)*10;
  const x=i=>left+(width-left-right)*(days.length>1?i/(days.length-1):0.5);
  const y=v=>topPad+(height-topPad-bottom)*(1-v/max);
  const chart=svg('svg',{width,height,role:'img','aria-label':'主要流派每日使用率折線圖，數字見下方表格'});
  for(let v=0;v<=max;v+=max<=40?10:20){
    chart.append(svg('line',{x1:left,x2:width-right,y1:y(v),y2:y(v),stroke:'#30424b'}),
      svg('text',{x:left-6,y:y(v)+4,'text-anchor':'end'},v+'%'));
  }
  const step=Math.max(1,Math.ceil(days.length/(width<600?4:8)));
  days.forEach((d,i)=>{
    if((days.length-1-i)%step===0)chart.append(svg('text',{x:x(i),y:height-8,'text-anchor':i===days.length-1?'end':'middle'},d.day.slice(5).replace('-','/')));
  });
  series.forEach((values,i)=>{
    chart.append(svg('polyline',{points:values.map((v,d)=>x(d)+','+y(v)).join(' '),fill:'none',stroke:seriesStyle[i][0],
      'stroke-width':2.5,'stroke-dasharray':seriesStyle[i][1],'stroke-linejoin':'round'}));
  });
  days.forEach((d,i)=>{
    const band=svg('rect',{x:x(i)-(width-left-right)/days.length/2,y:topPad,width:(width-left-right)/days.length,height:height-topPad-bottom,fill:'transparent'});
    band.append(svg('title',{},[d.day,...top.map((type,s)=>typeName(type)+' '+series[s][i]+'%')].join('\n')));
    chart.append(band);
  });
  box.replaceChildren(chart);

  const head=html('tr',{},html('th',{textContent:'傳奇日'}),...top.map(type=>html('th',{textContent:typeName(type)})));
  const body=days.map((d,i)=>html('tr',{},html('td',{textContent:d.day}),...series.map(v=>html('td',{textContent:v[i]+'%'})))).reverse();
  document.querySelector('#ladder-table .scroll').replaceChildren(html('table',{},html('thead',{},head),html('tbody',{},...body)));
}
function renderLadder(){
  if(!ladderData)return;
  renderTypes();
  renderTrend();
}
async function loadLadder(){
  ladderRequested=true;
  const status=el('ladder-status');
  try{
    const response=await fetch(ladderDataUrl,{cache:'no-cache',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('HTTP '+response.status);
    ladderData=await response.json();
    const updated=new Date(ladderData.updated);
    const stale=Date.now()-updated.getTime()>2*dayMs;
    status.className=stale?'stale':'';
    status.textContent=(stale?'資料已超過兩天沒有更新。':'')+'資料更新：'+updated.toLocaleString('zh-TW',{timeZone:'Asia/Taipei',hour12:false});
    renderLadder();
  }catch(error){
    ladderRequested=false;
    status.textContent='天梯資料讀取失敗：'+error.message+'。重新整理頁面可再試一次。';
  }
}
function showPage(){
  const ladder=location.hash==='#ladder';
  document.querySelector('main:not(#ladder-view)').hidden=ladder;
  el('ladder-view').hidden=!ladder;
  document.title=ladder?membersTitle.replace('成員表現','天梯流派'):membersTitle;
  document.querySelector('.preview-controls').hidden=ladder;
  for(const [id,current] of [['nav-members',!ladder],['nav-ladder',ladder]]){
    const link=el(id);
    current?link.setAttribute('aria-current','page'):link.removeAttribute('aria-current');
  }
  if(!ladder)return;
  if(ladderData)renderLadder();
  else if(!ladderRequested)loadLadder();
}
for(const button of document.querySelectorAll('#ladder-cohorts button')){
  button.onclick=()=>{
    ladderCohort=Number(button.dataset.cohort);
    for(const other of button.parentNode.children)other.setAttribute('aria-pressed',String(other===button));
    renderLadder();
  };
}
window.addEventListener('hashchange',showPage);
window.addEventListener('resize',()=>{if(location.hash==='#ladder'&&ladderData)renderTrend();});
showPage();
