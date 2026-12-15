import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { analyze, timeframes } from '../dist/analysis.js';
import { planEntry } from '../dist/stops.js';

// Dates are UTC. The directory must contain one verified monthly CSV per symbol
// and month, plus at least 99 days of history before the study starts.
const [dir, first, end, names = '15m-pullback', cost = '1'] = process.argv.slice(2);
const from = Date.parse(first), until = Date.parse(end), step = 900_000;
if (!(from < until) || from % step || until % step) throw Error('Supply an aligned UTC range.');
const multiplier = Number(cost);
if (!(multiplier > 0 && Number.isFinite(multiplier))) throw Error('Invalid cost multiplier');
const feePercent = 0.1 * multiplier, slippagePercent = 0.05 * multiplier;
const profiles = names.split(',');
if (!profiles.every(p => ['15m-pullback','1h-pullback','4h-pullback','1h-breakout','4h-breakout'].includes(p.split(':')[0]) && [0.3,0.5,0.7].includes(Number(p.split(':')[1] ?? 0.3)) && [5,10,20].includes(Number(p.split(':')[2] ?? 20)))) throw Error('Unknown strategy profile');
const symbols = 'BTC ETH SOL XRP DOGE LINK BNB ADA LTC TRX'.split(' ').map(s => s + 'USDT').sort();
const warm = from - 100 * 86_400_000;
const files = readdirSync(dir).sort();
const market = new Map();
function load(symbol) {
  const bars = [];
  for (let month = new Date(warm); month < new Date(until); ) {
    const stem = symbol + '-15m-' + month.toISOString().slice(0,7) + '.csv';
    if (!files.includes(stem)) throw Error('Missing ' + stem);
    for (const line of readFileSync(join(dir,stem),'utf8').trim().split(/\r?\n/)) {
      const [stamp, open, high, low, close, volume] = line.split(',',6).map(Number);
      const time = stamp > 1e14 ? stamp / 1000 : stamp;
      if (time < warm || time >= until) continue;
      if (![time, open, high, low, close, volume].every(Number.isFinite) || time % step ||
          time <= (bars.at(-1)?.time ?? 0) || low <= 0 || low > Math.min(open,close) ||
          high < Math.max(open,close) || volume < 0) throw Error('Invalid OHLCV in ' + stem);
      bars.push({ time,open,high,low,close,volume });
    }
    month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth()+1, 1));
  }
  if (bars[0].time !== warm || bars.at(-1).time !== until-step) throw Error('Incomplete history: ' + symbol);
  return bars;
}
function series(bars, minutes) {
  const count = minutes/15;
  const data = count === 1 ? bars : [];
  if (count > 1) {
    for (let i=0; i+count<=bars.length; i++) {
      const b=bars[i];
      if (b.time % (count*step) || bars[i+count-1].time !== b.time+(count-1)*step) continue;
      const group=bars.slice(i,i+count);
      data.push({...b,high:Math.max(...group.map(v=>v.high)),low:Math.min(...group.map(v=>v.low)),
        close:group.at(-1).close,volume:group.reduce((sum,v)=>sum+v.volume,0)});
      i+=count-1;
    }
  }
  const index = new Map(data.map((b,i)=>[b.time,i]));
  const history = (time, length=99) => {
    const boundary = Math.floor(time/(minutes*60_000))*minutes*60_000;
    const last=index.get(boundary-minutes*60_000);
    if (last === undefined || last+1<length || data[last+1-length].time !== boundary-length*minutes*60_000) return [];
    return data.slice(last+1-length,last+1);
  };
  return { data,index,history };
}
const missingBars = {};
for (const symbol of symbols) {
  const bars = load(symbol);
  missingBars[symbol]=(until-from)/step-bars.filter(b=>b.time>=from).length;
  market.set(symbol,new Map([15,60,240,1440].map(m=>[m,series(bars,m)])));
}
function correlated(symbol,other,time) {
  const returns = s => {
    const h=market.get(s).get(60).history(time,39);
    return h.slice(1).map((v,i)=>v.close/h[i].close-1);
  };
  const a=returns(symbol), b=returns(other);
  if (a.length<12 || a.length!==b.length) return false;
  const mean = arr => arr.reduce((s,v)=>s+v,0)/arr.length;
  const x=mean(a),y=mean(b);
  const cov=a.reduce((s,v,i)=>s+(v-x)*(b[i]-y),0);
  return cov/Math.sqrt(a.reduce((s,v)=>s+(v-x)**2,0)*b.reduce((s,v)=>s+(v-y)**2,0)) >= 0.8;
}
function run(variant) {
  const [profile, fraction, lookback] = variant.split(':');
  const firstFraction = Number(fraction ?? 0.3);
  const tf=timeframes(profile), positions=new Map(), results=[];
  const costs={feePercent,slippagePercent,firstFraction,swingBars:lookback ? Number(lookback) : undefined};
  let realised=0,peak=10000,drawdown=0,totalFees=0,dailyStart=0,paused=false;
  function fill(p, quote, quantity) {
    const execution=quote*(1-p.sign*slippagePercent/100);
    const fee=execution*quantity*feePercent/100;
    const net=p.sign*(execution-p.entry)*quantity-fee;
    totalFees+=fee; realised+=net; p.net+=net; p.left-=quantity;
    if (p.left<=0) { positions.delete(p.symbol); results.push({symbol:p.symbol,net:p.net}); }
    if (dailyStart-realised >= (10000+dailyStart)*0.03) paused=true;
  }
  function enter(symbol,bar,time) {
    const frames=market.get(symbol);
    if (time % (tf.signal*60_000)) return;
    const candles=frames.get(tf.signal).history(time);
    if (!candles.length) return;
    const last=candles.at(-1);
    if (last.volume<=0 || last.volume < 1.5*candles.slice(-21,-1).reduce((sum,c)=>sum+c.volume,0)/20) return;
    const context={hourly:frames.get(tf.trend).history(time),fourHourly:frames.get(tf.higher).history(time),
      bitcoinHourly:market.get('BTCUSDT').get(tf.bitcoin).history(time),
      fundingRate:null,openInterestRising:null,correlatedOpenPosition:false};
    const signal=analyze(symbol,candles,{price:bar.open,change24h:0,quoteVolume:0},context,costs,profile,time);
    if (!signal || signal.score<85 || !['LONG','SHORT'].includes(signal.recommendation)) return;
    const sign=signal.recommendation==='LONG'?1:-1;
    if ([...positions.values()].some(p=>p.sign===sign && correlated(symbol,p.symbol,time))) return;
    const plan=planEntry(bar.open,signal.structureStop,sign===1,slippagePercent);
    const cash=10000+realised-[...positions.values()].reduce((s,p)=>s+p.left*p.entry,0);
    const qty=Math.min((10000+realised)*0.01/plan.risk,100/plan.entry,cash/plan.entry);
    const fee=qty*plan.entry*feePercent/100;
    if (!(qty>0) || qty*plan.entry+fee>cash) return;
    positions.set(symbol,{symbol,sign,...plan,qty,left:qty,first:false,net:-fee,mark:bar.open});
    realised-=fee; totalFees+=fee;
  }
  for (let time=from;time<until;time+=step) {
    if (time%(24*60*60_000)===0) dailyStart=realised;
    // Decide every entry from the open before using any symbol's intrabar range.
    const quotes=[];
    for (const symbol of symbols) {
      const base=market.get(symbol).get(15),bar=base.data[base.index.get(time)];
      if (!bar) continue;
      quotes.push([symbol,bar]);
      if (!positions.has(symbol) && !paused && positions.size<20) enter(symbol,bar,time);
    }
    for (const [symbol,bar] of quotes) {
      const p=positions.get(symbol);
      if (!p) continue;
      const adverse=p.sign===1?bar.low:bar.high,favourable=p.sign===1?bar.high:bar.low;
      if (p.sign*(adverse-p.stop)<=0) {
        fill(p,p.sign*(bar.open-p.stop)<0?bar.open:p.stop,p.left);
        continue;
      }
      if (!p.first && p.sign*(favourable-p.targets[0])>=0) {
        fill(p,p.targets[0],p.qty*firstFraction);
        p.first=true; p.stop=p.entry;
        if (p.sign*(adverse-p.stop)<=0) { fill(p,p.stop,p.left); continue; }
      }
      if (p.first && p.sign*(favourable-p.targets[1])>=0) fill(p,p.targets[1],p.left);
      p.mark=bar.close;
    }
    if (time+step===until) for (const p of positions.values()) fill(p,p.mark,p.left);
    const equity=10000+realised+[...positions.values()].reduce((s,p)=>s+p.sign*(p.mark-p.entry)*p.left,0);
    peak=Math.max(peak,equity); drawdown=Math.max(drawdown,peak-equity);
  }
  const sum=arr=>arr.reduce((s,v)=>s+v.net,0), wins=results.filter(r=>r.net>0);
  const losses=-sum(results.filter(r=>r.net<0));
  const round=n=>Number(n.toFixed(2));
  return {profile:variant,trades:results.length,wins:wins.length,net:round(realised),fees:round(totalFees),
    profitFactor:losses?round(sum(wins)/losses):null,maxDrawdown:round(drawdown),paused,
    byPair:Object.fromEntries(symbols.map(s=>[s,round(sum(results.filter(r=>r.symbol===s)))]))};
}
console.log(JSON.stringify({from:first,until:end,costMultiplier:multiplier,missingBars,results:profiles.map(run)},null,2));
