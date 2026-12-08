/* 部落戰 / CWL 催刀通知：查 Supercell 官方 API（預設經 RoyaleAPI 代理），在提醒時間把還沒打完的成員發到 Discord。
   node notify/war.mjs                            檢查戰況並發送通知，由 GitHub Actions 每小時執行
   node notify/war.mjs status [#TAG] [--missing]  在終端機顯示目前戰況
   狀態檔 state = {wars:{'<部落tag>|<endTime>':{endTime,sent:['start','12h',...]}},error:string|null}
   sent 是該場戰爭已處理的提醒點，error 是上次發出的錯誤訊息，兩者都用來避免重複通知。 */
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';

const discordLimit=1900;
const dayMs=86400000;
const stateNames={notInWar:'未在戰爭中',preparation:'準備日',inWar:'進攻日',warEnded:'已結束'};
const taipei=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const enc=encodeURIComponent;

export class WarError extends Error{
  constructor(message,status,reason,retryAfter){super(message);Object.assign(this,{status,reason,retryAfter});}
}
function normTag(tag){
  const clean=tag.trim().toUpperCase().replaceAll('O','0');
  return clean.startsWith('#')?clean:'#'+clean;
}
export function config(env){
  const list=(value,fallback)=>(value||fallback).split(',').map(item=>item.trim()).filter(Boolean);
  const hours=[...new Set(list(env.NOTIFY_HOURS,'3').map(Number))].sort((a,b)=>b-a);
  if(!hours.every(h=>h>0))throw new WarError('NOTIFY_HOURS 須為逗號分隔的正數，例如 3 或 12,3');
  const roleId=(env.NOTIFY_ROLE_ID||'').trim();
  if(roleId&&!/^\d+$/.test(roleId))throw new WarError('NOTIFY_ROLE_ID 須為 Discord 身分組的數字 ID');
  const key=(env.COC_API_KEY||'').trim();
  if(!key)throw new WarError('找不到 COC_API_KEY，請設定 developer.clashofclans.com 建立的金鑰。');
  return {key,base:(env.COC_API_BASE||'https://cocproxy.royaleapi.dev/v1').replace(/\/+$/,''),
    tags:list(env.CLAN_TAGS,'#9092U0LL').map(normTag),hours,onStart:env.NOTIFY_ON_START==='1',
    dryRun:env.DRY_RUN==='1',webhook:env.DISCORD_WEBHOOK_URL||'',roleId,everyone:env.NOTIFY_EVERYONE==='1',
    statePath:env.STATE_FILE||fileURLToPath(new URL('state.json',import.meta.url))};
}
const gameTime=raw=>new Date(String(raw).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)/,'$1-$2-$3T$4:$5:$6'));
function local(date){
  const part=Object.fromEntries(taipei.formatToParts(date).map(p=>[p.type,p.value]));
  return `${part.month}/${part.day} ${part.hour}:${part.minute}`;
}
function duration(ms){
  if(ms<=0)return '0 分';
  const h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000);
  return h?`${h} 小時 ${m} 分`:`${m} 分`;
}
async function api(path,cfg){
  const res=await fetch(cfg.base+path,{headers:{Authorization:'Bearer '+cfg.key,Accept:'application/json'},signal:AbortSignal.timeout(20000)})
    .catch(e=>{throw new WarError('連線失敗 '+(e.cause?.code||e.message));});
  if(res.ok)return res.json();
  const body=await res.json().catch(()=>({}));
  throw new WarError(`API 錯誤 ${res.status} ${body.reason??''}: ${body.message??''}`,res.status,body.reason,res.headers.get('retry-after'));
}
// 先查一般部落戰；不在戰爭中或戰爭紀錄未公開時改查 CWL。label 為 null 表示沒有戰爭。
async function fetchWars(tag,cfg){
  let war=null,hidden=false;
  try{war=await api(`/clans/${enc(tag)}/currentwar`,cfg);}
  catch(e){if(e.status===403&&e.reason==='accessDenied')hidden=true;else throw e;}
  if(['preparation','inWar','warEnded'].includes(war?.state))return {label:'部落戰',wars:[war]};
  const group=await api(`/clans/${enc(tag)}/currentwar/leaguegroup`,cfg).catch(e=>{if(e.status===404)return null;throw e;});
  if(!group){
    if(hidden)throw new WarError('戰爭紀錄未公開，且不在 CWL 中，無法查詢');
    return {label:null,wars:[]};
  }
  // 從最後一輪往回找我方那場，收集準備日與進攻日，遇到進攻日或已結束就停；#0 是還沒開始的輪次
  const wars=[];
  for(const round of [...(group.rounds??[])].reverse()){
    let own=null;
    for(const warTag of round.warTags??[]){
      if(warTag==='#0')continue;
      const cwl=await api('/clanwarleagues/wars/'+enc(warTag),cfg);
      if(cwl.clan.tag===tag||cwl.opponent.tag===tag){own=cwl;break;}
    }
    if(['inWar','preparation'].includes(own?.state))wars.unshift(own);
    if(['inWar','warEnded'].includes(own?.state))break;
  }
  return {label:'CWL',wars,group};
}
// 成員依地圖位置排名 1..N（CWL 的 mapPosition 可能不連續）
function sides(war,tag,label){
  const [us,them]=war.clan.tag===tag?[war.clan,war.opponent]:[war.opponent,war.clan];
  const per=war.attacksPerMember||(label==='CWL'?1:2);
  const rows=byMap(us).map((member,i)=>({rank:i+1,member,left:per-used(member)}));
  const size=war.teamSize||rows.length;
  return {us,them,per,size,total:size*per,rows,missing:rows.filter(row=>row.left>0)};
}
const byMap=side=>[...(side.members??[])].sort((a,b)=>(a.mapPosition??0)-(b.mapPosition??0));
const used=member=>member.attacks?.length??0;
const leftTotal=rows=>rows.reduce((sum,row)=>sum+row.left,0);
// 只在進攻日：沒發過開戰通知就加 start；剩餘時數不超過提醒點且沒發過就加 '<h>h'
export function dueEvents(war,sent,hours,onStart,now){
  if(war.state!=='inWar')return [];
  const left=(gameTime(war.endTime)-now)/3600000;
  return [...(onStart?['start']:[]),...hours.filter(h=>left<=h).map(h=>h+'h')].filter(event=>!sent.includes(event));
}
const md=text=>String(text).replace(/[\r\n]+/g,' ').replace(/[\\*_~`|<>\[\]]/g,'\\$&');
function message(war,tag,label,event,now){
  const {us,them,total,missing}=sides(war,tag,label),end=gameTime(war.endTime);
  const deadline=Math.floor(end.getTime()/1000);
  const scoreboard=[us,them].map((side,index)=>({
    name:index===0?'我方':'對手',
    value:`**${md(side.name)}**\n⭐ ${side.stars??0} 星 · ${(side.destructionPercentage??0).toFixed(1)}%\n⚔️ ${side.attacks??0} / ${total} 次進攻`,
    inline:true
  }));
  const roster=missing.map(({rank,member,left})=>
    `\`#${String(rank).padStart(2,'0')}\` **${md(String(member.name).slice(0,32))}** · TH${member.townhallLevel??'?'} · 剩 **${left}** 刀`);
  const rosterFields=[];
  for(let i=0;i<roster.length;i+=8){
    rosterFields.push({
      name:i===0?`📋 待進攻 · ${missing.length} 人，剩 ${leftTotal(missing)} 刀`:'📋 待進攻（續）',
      value:roster.slice(i,i+8).join('\n')
    });
  }
  if(!roster.length)rosterFields.push({name:'📋 進攻進度',value:'全員已打完'});
  return {
    title:`⚔️ ${label} · ${event==='start'?'進攻日開始':'催刀提醒'}`,
    description:`⏳ **剩餘 ${duration(end-now)}** · <t:${deadline}:R>\n🏁 台灣時間 ${local(end)} 截止`,
    color:label==='CWL'?0xe6c780:0x56b8a4,
    fields:[...scoreboard,...rosterFields]
  };
}
function warLines(war,tag,label,missingOnly,now){
  const {us,them,per,size,total,rows,missing}=sides(war,tag,label);
  const start=gameTime(war.startTime),end=gameTime(war.endTime);
  const lines=['='.repeat(64),`[${label}] ${us.name} (${us.tag})  vs  ${them.name} (${them.tag})`,
    `狀態：${stateNames[war.state]??war.state}    規模：${size} v ${size}    每人 ${per} 刀`];
  if(war.state==='preparation')return [...lines,`距離開戰：${duration(start-now)}（開戰 ${local(start)}，結束 ${local(end)}）`];
  const opponentRank=new Map(byMap(them).map((member,i)=>[member.tag,i+1]));
  lines.push(war.state==='inWar'?`剩餘時間：${duration(end-now)}（結束 ${local(end)}）`:`結束時間：${local(end)}`,
    `比分：${us.stars??0} 星 ${(us.destructionPercentage??0).toFixed(2)}%  vs  ${them.stars??0} 星 ${(them.destructionPercentage??0).toFixed(2)}%`,
    `進攻次數：我方 ${us.attacks??0}/${total}    對手 ${them.attacks??0}/${total}`,
    '-'.repeat(64),`${'#'.padStart(3)} ${'TH'.padStart(3)}  ${'已打'.padEnd(5)} 成員 / 每刀結果`);
  for(const {rank,member,left} of missingOnly?missing:rows){
    const hits=(member.attacks??[]).map(hit=>`打#${opponentRank.get(hit.defenderTag)??'?'} ${hit.stars}星${hit.destructionPercentage}%`).join('  ');
    lines.push(`${String(rank).padStart(3)} ${String(member.townhallLevel??0).padStart(3)}  ${used(member)}/${String(per).padEnd(3)} ${member.name}${hits?'  '+hits:''}${left>0?`  <- 剩 ${left} 刀`:''}`);
  }
  return [...lines,'-'.repeat(64),`尚未打完：${missing.length} 人，共剩 ${leftTotal(missing)} 刀`];
}
// Discord 單則上限 2000 字，依行切段
function chunks(text){
  const parts=[''];
  for(const line of text.split('\n')){
    if(parts.at(-1)&&parts.at(-1).length+line.length+1>discordLimit)parts.push('');
    parts[parts.length-1]+=line+'\n';
  }
  return parts;
}
// 正式通知的第一段可標記全頻道或指定身分組。
async function send(message,cfg,mention=false){
  const everyone=mention&&cfg.everyone;
  const role=mention&&!everyone&&cfg.roleId;
  const payloads=typeof message==='string'
    ?chunks(message).map(content=>({content}))
    :[{embeds:[message]}];
  for(const [i,payload] of payloads.entries()){
    const ping=i===0&&(everyone?'@everyone':role?`<@&${role}>`:'');
    if(ping)payload.content=[ping,payload.content].filter(Boolean).join('\n');
    payload.allowed_mentions={parse:everyone&&i===0?['everyone']:[],roles:role&&i===0?[role]:[]};
    if(cfg.dryRun){console.log('----- [DRY_RUN] Discord 訊息 -----\n'+JSON.stringify(payload,null,2));continue;}
    const res=await fetch(cfg.webhook,{method:'POST',headers:{'Content-Type':'application/json','User-Agent':'war-notify'},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(20000)});
    if(!res.ok)throw Error('Discord HTTP '+res.status);
  }
}
function loadState(path){
  let saved=null;
  try{saved=JSON.parse(readFileSync(path,'utf8'));}
  catch(e){if(e.code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
  return {wars:saved?.wars??{},error:saved?.error??null};
}
// 清掉結束超過 3 天的紀錄；先寫暫存檔再改名，中斷時不會留下寫一半的狀態檔
function saveState(path,state,now){
  const wars=Object.fromEntries(Object.entries(state.wars).filter(([,war])=>gameTime(war.endTime)>now-3*dayMs));
  writeFileSync(path+'.tmp',JSON.stringify({...state,wars},null,2)+'\n');
  renameSync(path+'.tmp',path);
}
export async function notify(cfg,now=new Date()){
  const state=loadState(cfg.statePath),errors=[];
  try{
    for(const tag of cfg.tags){
      let found;
      try{found=await fetchWars(tag,cfg);}
      catch(e){
        if(!(e instanceof WarError))throw e;
        errors.push(`${tag}：${e.message}`);
        if(e.status===429)break; // 被限流就整輪停下，不再發請求
        continue;
      }
      for(const war of found.wars){
        const record=state.wars[tag+'|'+war.endTime]??={endTime:war.endTime,sent:[]};
        const events=dueEvents(war,record.sent,cfg.hours,cfg.onStart,now);
        if(!events.length)continue;
        // 同時到期只發一則：優先發時數最小的提醒，只剩開戰通知時才發開戰
        const event=events.findLast(e=>e!=='start')??'start';
        if(event!=='start'&&!sides(war,tag,found.label).missing.length)console.log(`${tag} ${event}：全員已打完，不發通知`);
        else{
          await send(message(war,tag,found.label,event,now),cfg,true);
          console.log(`${tag} 已發送 ${event}（標記 ${events.join(',')}）`);
        }
        record.sent.push(...events);
      }
    }
    // 同樣的錯誤只發一次，恢復正常時清掉
    const error=errors.join('\n')||null;
    if(error&&error!==state.error)await send('**催刀通知查詢失敗**\n'+error,cfg);
    if(error)console.error(error);
    state.error=error;
  }finally{saveState(cfg.statePath,state,now);}
}
function hint(e,tag){
  if(e.status===403)return e.reason==='accessDenied.invalidIp'
    ?'403：金鑰不允許這個 IP。走 RoyaleAPI 代理時金鑰 IP 填 45.79.218.79，直連官方 API 則填目前的對外 IP。'
    :`403：金鑰無效或無權限（${e.reason}）。`;
  if(e.status===404)return `404：找不到部落 ${tag}。`;
  if(e.status===429)return `429：請求太頻繁，${e.retryAfter?`請等 ${e.retryAfter} 秒`:'請等一段時間'}後再查，不要連續重試。`;
  if(e.status===503)return '503：遊戲維護中，稍後再試。';
  return e.message;
}
export async function status(args,cfg,now=new Date()){
  const tag=normTag(args.find(arg=>!arg.startsWith('--'))??cfg.tags[0]);
  let found;
  try{found=await fetchWars(tag,cfg);}
  catch(e){throw e instanceof WarError?new WarError(hint(e,tag)):e;}
  const {label,wars,group}=found;
  if(!label)return console.log('這個部落目前沒有在打部落戰或 CWL。');
  if(group)console.log(`CWL 賽季 ${group.season}，分組狀態：${group.state}`+(wars.length?'':'\n目前沒有進行中或準備中的 CWL 戰爭。'));
  for(const war of wars)console.log(warLines(war,tag,label,args.includes('--missing'),now).join('\n'));
}
async function main(args){
  const cfg=config(process.env);
  if(args[0]==='status')return status(args.slice(1),cfg);
  if(args.length)throw new WarError('用法：node notify/war.mjs [status [#TAG] [--missing]]');
  if(!cfg.webhook&&!cfg.dryRun)throw new WarError('請設定 DISCORD_WEBHOOK_URL，或用 DRY_RUN=1 測試。');
  await notify(cfg);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(e=>{console.error(e instanceof WarError?e.message:e);process.exitCode=1;});
