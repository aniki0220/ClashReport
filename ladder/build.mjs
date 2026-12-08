/* 天梯流派資料：只用 ClashKing 公開端點（免金鑰），整理傳奇聯賽前段玩家的進攻配兵。
   node ladder/build.mjs   輸出 ladder/ladder.json，由 GitHub Actions 每天執行
   LADDER_FILE 可改輸出路徑。檔案已存在時保留較舊天數的紀錄。 */
import {readFileSync,writeFileSync,renameSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const apiBase='https://api.clashk.ing/v2';
const assetBase='https://assets.clashk.ing';
const legendTier=105000036; // Legend League I
const cohorts=[20,50];
const dayMs=86400000;
const keepDays=90;
const outPath=process.env.LADDER_FILE||fileURLToPath(new URL('./ladder.json',import.meta.url));
// 公開遊戲資料缺這兩種小隊的佔用空間，這裡用估計值（由實際配兵的總空間反推）
const spaceEstimate={4000204:40,4000206:30};

async function getJson(url,optional=false){
  const res=await fetch(url,{signal:AbortSignal.timeout(60000)});
  if(res.status===429)throw Error('429 限流，停止查詢');
  if(optional&&res.status===404)return null;
  if(!res.ok)throw Error(`HTTP ${res.status} ${url}`);
  return res.json();
}

// 傳奇日在 UTC 05:00 換日（台灣 13:00）
const legendDay=time=>new Date(time-5*3600000).toISOString().slice(0,10);

// 配兵分享碼：u=自己的兵 s=自己的法術，格式為「數量x編號」
function parseArmy(code){
  const part=(letter,base)=>[...(code.match(new RegExp(letter+'(\\d+x\\d+(?:-\\d+x\\d+)*)'))?.[1]||'').matchAll(/(\d+)x(\d+)/g)]
    .map(m=>[base+Number(m[2]),Number(m[1])]);
  return {troops:part('u',4000000),spells:part('s',26000000)};
}

// 流派：佔兵力空間 18% 以上的兵種（最多三種）
function archetype(army,units){
  const space=army.troops.map(([id,count])=>({id,space:count*(units.get(id)?.housing_space||spaceEstimate[id]||0)}))
    .sort((a,b)=>b.space-a.space);
  const total=space.reduce((sum,t)=>sum+t.space,0);
  const core=space.filter(t=>t.space>=total*0.18).slice(0,3);
  return (core.length?core:space.slice(0,1)).map(t=>t.id).sort((a,b)=>a-b).join('-');
}

const groupBy=(list,key)=>list.reduce((map,x)=>map.set(key(x),[...(map.get(key(x))||[]),x]),new Map());
const mostCommon=(list,key)=>[...groupBy(list,key)].sort((a,b)=>b[1].length-a[1].length)[0];

function dayStats(attacks){
  const types={};
  for(const [type,list] of groupBy(attacks,a=>a.type))types[type]={attacks:list.length,triples:list.filter(a=>a.stars===3).length};
  return {attacks:attacks.length,types};
}

// 近 7 個傳奇日排行；change 是使用率（場次占比）和再前 7 天相差的百分點
function summarize(players,attacks,today){
  const from=days=>legendDay(today-days*dayMs);
  const recent=attacks.filter(a=>a.day>=from(7));
  const before=attacks.filter(a=>a.day>=from(14)&&a.day<from(7));
  const mains=players.flatMap(p=>{
    const own=recent.filter(a=>a.rank===p.rank);
    return own.length?[{...p,type:mostCommon(own,a=>a.type)[0]}]:[];
  });
  const share=(list,type)=>list.length?list.filter(a=>a.type===type).length/list.length*100:null;
  const types=[...groupBy(recent,a=>a.type)].map(([type,list])=>{
    const previous=share(before,type);
    return {type,
      players:mains.filter(p=>p.type===type).map(p=>({rank:p.rank,name:p.name})),
      attacks:list.length,
      triples:list.filter(a=>a.stars===3).length,
      change:previous===null?null:Math.round((share(recent,type)-previous)*10)/10};
  }).sort((a,b)=>b.players.length-a.players.length||b.attacks-a.attacks);
  return {players:mains.length,attacks:recent.length,types};
}

async function main(){
  const board=await getJson(`${apiBase}/leaderboard/league/${legendTier}?limit=${Math.max(...cohorts)}`);
  const players=board.items.map(({rank,name,tag})=>({rank,name,tag}));
  if(!players.length)throw Error('排行榜是空的');
  const game=await getJson(`${assetBase}/static_data.json`);
  const zh=await getJson(`${assetBase}/translations/CNT.json`);
  const units=new Map([...game.troops,...game.spells].map(u=>[u._id,u]));

  const today=Date.now(),attacks=[];
  for(const p of players){
    const log=await getJson(`${apiBase}/player/${encodeURIComponent(p.tag)}/battlelog/history`,true);
    for(const b of log?.items??[]){
      if(b.battleMode!=='legend'||!b.shareCode)continue;
      const army=parseArmy(b.shareCode);
      const day=legendDay(Date.parse(b.battleTime));
      // 當天還沒打完，不列入
      if(!army.troops.length||day===legendDay(today))continue;
      attacks.push({rank:p.rank,day,code:b.shareCode,stars:b.stars,army,type:archetype(army,units)});
    }
    await new Promise(r=>setTimeout(r,300));
  }
  if(!attacks.length)throw Error('沒有任何傳奇進攻紀錄，保留原有資料');

  let old=null;
  try{old=JSON.parse(readFileSync(outPath,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const days=new Map((old?.days??[]).map(d=>[d.day,d]));
  const recompute=legendDay(today-3*dayMs);
  // 戰鬥紀錄只保留約一個月，查到的最早一天樣本不完整，不新增
  const oldest=attacks.reduce((min,a)=>a.day<min?a.day:min,attacks[0].day);
  for(const [day,list] of groupBy(attacks,a=>a.day)){
    if(days.has(day)?day<recompute:day===oldest)continue;
    days.set(day,{day,...Object.fromEntries(cohorts.map(n=>[n,dayStats(list.filter(a=>a.rank<=n))]))});
  }
  const history=[...days.values()].sort((a,b)=>a.day.localeCompare(b.day)).slice(-keepDays);
  const summary=Object.fromEntries(cohorts.map(n=>[n,summarize(players.filter(p=>p.rank<=n),attacks.filter(a=>a.rank<=n),today)]));

  // 每個出現過的流派最常見的完整配兵
  const types={...old?.types};
  const week=legendDay(today-7*dayMs);
  for(const [type,list] of groupBy(attacks,a=>a.type)){
    const latest=list.filter(a=>a.day>=week);
    const [code,same]=mostCommon(latest.length?latest:list,a=>a.code);
    types[type]={code,...same[0].army};
  }

  const used=new Set(Object.values(types).flatMap(t=>[...t.troops.map(x=>x[0]),...t.spells.map(x=>x[0])]));
  const info=Object.fromEntries([...used].flatMap(id=>{
    const unit=units.get(id);
    if(!unit)return [];
    const slug=unit.name.toLowerCase().replace(/\./g,'').replace(/[^a-z0-9]+/g,'_');
    return [[id,{name:zh[unit.TID?.name]||unit.name,icon:assetBase+(id>=26000000?`/spells/${slug}.webp`:`/troops/${slug}/icon.webp`)}]];
  }));

  writeFileSync(outPath+'.tmp',JSON.stringify({updated:new Date(today).toISOString(),days:history,summary,types,units:info}));
  renameSync(outPath+'.tmp',outPath);
  console.log(`完成：${players.length} 人，${attacks.length} 場，歷史 ${history.length} 天 -> ${outPath}`);
}

// 不用 process.exit，避免 Windows 上 fetch 尚未收尾時當掉
main().catch(e=>{console.error('錯誤：'+e.message);process.exitCode=1;});
