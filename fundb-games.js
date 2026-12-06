(()=>{
'use strict';
const $=id=>document.getElementById(id),DAY=()=>new Date().toISOString().slice(0,10),CAP=500,KEY='fundb_preview_game_xp_v1',LEVELKEY='fundb_zombie_level_v1';
let xpData={day:DAY(),xp:0};try{xpData=JSON.parse(localStorage.getItem(KEY))||xpData}catch(_){}
if(xpData.day!==DAY())xpData={day:DAY(),xp:0};
const saveXp=()=>{xpData.xp=Math.min(CAP,Math.max(0,xpData.xp));try{localStorage.setItem(KEY,JSON.stringify(xpData))}catch(_){};updateXp()};
function award(n){const before=xpData.xp;xpData.xp=Math.min(CAP,xpData.xp+Math.max(0,Math.floor(n)));saveXp();return xpData.xp-before}
function updateXp(){const e=$('gamesDailyXp');if(e)e.textContent=xpData.xp+' / '+CAP}
let unlocked=1;try{unlocked=Math.max(1,Math.min(2000,Number(localStorage.getItem(LEVELKEY))||1))}catch(_){}
const saveLevel=()=>{try{localStorage.setItem(LEVELKEY,String(unlocked))}catch(_){};if($('zombieSavedLevel'))$('zombieSavedLevel').textContent=unlocked+' / 2000';try{if(typeof window.fundbSaveGamePreferences==='function')window.fundbSaveGamePreferences({fundbZombieLevel:unlocked})}catch(_){}};
updateXp();if($('zombieSavedLevel'))$('zombieSavedLevel').textContent=unlocked+' / 2000';const loadCloudLevel=()=>{if(typeof window.fundbLoadGamePreferences!=='function')return;window.fundbLoadGamePreferences().then(p=>{const cloud=Number(p?.fundbZombieLevel);if(Number.isInteger(cloud)&&cloud>=1&&cloud<=2000){unlocked=Math.max(unlocked,cloud);z.level=unlocked;try{localStorage.setItem(LEVELKEY,String(unlocked))}catch(_){};$('zombieSavedLevel').textContent=unlocked+' / 2000';zHud();zDraw()}}).catch(()=>{})};loadCloudLevel();window.addEventListener('load',loadCloudLevel,{once:true});
const open=(which)=>{['zombiePanel','penaltyPanel'].forEach(id=>$(id).hidden=id!==(which==='zombie'?'zombiePanel':'penaltyPanel'));};
$('zombieOpen')?.addEventListener('click',()=>open('zombie'));
$('penaltyOpen')?.addEventListener('click',()=>{open('penalty');drawGoal()});
document.querySelectorAll('[data-game-close]').forEach(b=>b.addEventListener('click',()=>b.closest('.fundb-game-panel').hidden=true));
const zc=$('zombieCanvas'),zctx=zc?.getContext('2d',{alpha:false});
const z={running:false,last:0,lane:1,jump:0,dist:0,dodged:0,xp:0,objects:[],spawn:0,shield:0,nitro:0,double:0,level:unlocked,goal:0,scene:0,done:false};
const levelCfg=L=>({goal:Math.round(550+L*19),speed:170+Math.min(390,L*0.28),spawn:Math.max(.38,1.25-L*.00035),fast:Math.min(.65,.08+L*.00028),armored:Math.min(.42,.015+L*.0002),barricades:Math.min(.7,.12+L*.00025),scene:Math.floor((L-1)/25)});
function zHud(){$('zLevel').textContent='Level '+z.level+' / 2000';$('zDistance').textContent='Distance '+Math.floor(z.dist)+' m';$('zDodged').textContent='Dodged '+z.dodged;$('zXp').textContent='Preview Game XP '+z.xp}
function zLane(x){return [zc.width*.32,zc.width*.5,zc.width*.68][x]}
function zSpawn(){const c=levelCfg(z.level),r=Math.random();let type;if(r<c.armored)type='armored';else if(r<c.armored+c.fast)type='sprinter';else if(r<c.armored+c.fast+c.barricades)type='barricade';else type='walker';const lane=Math.floor(Math.random()*3);z.objects.push({type,lane,y:-45,hp:type==='armored'?2:1,passed:false});}
function zPickup(){z.objects.push({type:['shield','nitro','double'][Math.floor(Math.random()*3)],lane:Math.floor(Math.random()*3),y:-35,passed:false})}
function zMove(d){if(!z.running)return;z.lane=Math.max(0,Math.min(2,z.lane+d))}
function zJump(){if(z.running&&z.jump<=0)z.jump=.72}
function zDraw(){
 if(!zctx)return;const w=zc.width,h=zc.height,c=levelCfg(z.level),scene=c.scene;
 const sky=['#25364a','#35452d','#4b3430','#243c45','#51452e'][scene%5],road=['#353a42','#45423b','#39343e','#303d43','#4a4540'][scene%5];
 zctx.fillStyle=sky;zctx.fillRect(0,0,w,h);zctx.fillStyle='#19232a';zctx.fillRect(0,h*.34,w,h*.66);
 zctx.fillStyle=road;zctx.beginPath();zctx.moveTo(w*.24,h*.34);zctx.lineTo(w*.76,h*.34);zctx.lineTo(w*.98,h);zctx.lineTo(w*.02,h);zctx.closePath();zctx.fill();
 zctx.strokeStyle='#e7d5a1';zctx.lineWidth=5;zctx.setLineDash([26,22]);zctx.beginPath();zctx.moveTo(w*.413,h*.36);zctx.lineTo(w*.31,h);zctx.moveTo(w*.587,h*.36);zctx.lineTo(w*.69,h);zctx.stroke();zctx.setLineDash([]);
 zctx.fillStyle='#d6aa54';for(let i=0;i<5;i++){const y=(i*105+(z.dist*2)%105);zctx.fillRect(w*.08,y,18,45);zctx.fillRect(w*.9,y,18,45)}
 z.objects.forEach(o=>{const x=zLane(o.lane),scale=.45+o.y/h*.8;zctx.save();zctx.translate(x,o.y);zctx.scale(scale,scale);if(o.type==='shield'||o.type==='nitro'||o.type==='double'){zctx.fillStyle=o.type==='shield'?'#54d8ff':o.type==='nitro'?'#ff9f43':'#ffe36b';zctx.beginPath();zctx.arc(0,0,18,0,Math.PI*2);zctx.fill();zctx.fillStyle='#14202b';zctx.font='bold 17px sans-serif';zctx.textAlign='center';zctx.fillText(o.type==='shield'?'S':o.type==='nitro'?'N':'2×',0,6)}else{zctx.fillStyle=o.type==='barricade'?'#e0a044':o.type==='armored'?'#76899b':o.type==='sprinter'?'#b64e48':'#679b68';zctx.fillRect(-20,-26,40,48);zctx.fillStyle='#e7e0cf';zctx.fillRect(-12,-36,24,17);zctx.fillStyle='#16191e';zctx.fillRect(-8,-30,5,4);zctx.fillRect(4,-30,5,4);if(o.type==='armored'){zctx.strokeStyle='#dce5ee';zctx.lineWidth=4;zctx.strokeRect(-23,-29,46,54)}}zctx.restore()});
 const px=zLane(z.lane),py=h-72-(z.jump>0?Math.sin((.72-z.jump)/.72*Math.PI)*105:0);zctx.fillStyle='#f4c34f';zctx.beginPath();zctx.arc(px,py-18,14,0,Math.PI*2);zctx.fill();zctx.fillStyle='#1c2530';zctx.fillRect(px-13,py-5,26,31);zctx.fillStyle='#ffe39a';zctx.fillRect(px-19,py+20,12,12);zctx.fillRect(px+7,py+20,12,12);
 zctx.fillStyle='#fff';zctx.font='bold 18px system-ui';zctx.fillText('HIGHWAY '+(scene+1),24,34);zctx.font='14px system-ui';zctx.fillText('Goal '+c.goal+' m',24,57);
}
function zAward(n){return award(z.double>0?n*2:n)}
function zEnd(win){if(z.done)return;z.running=false;z.done=true;if(win){const gain=zAward(20+Math.min(20,Math.floor(z.level/25)));z.xp+=gain;z.status='Level complete! +'+gain+' Preview Game XP. XP is preview-only.';if(z.level<2000){unlocked=Math.max(unlocked,z.level+1);saveLevel();} $('zombieStatus').textContent=z.status;if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=false;$('zombieStart').textContent=z.level>=2000?'Replay Level 2000':'Advance to Level '+Math.min(2000,z.level+1);$('zombieStart').dataset.advance='1';}else{if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=true;$('zombieStatus').textContent='Run ended. Tap Start / Restart to try again.';$('zombieStart').dataset.advance='0';}zHud();zDraw()}
function zReset(){if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=true;$('zombiePause').textContent='Pause';if(z.level>unlocked)z.level=unlocked;z.running=true;z.done=false;z.last=0;z.lane=1;z.jump=0;z.dist=0;z.dodged=0;z.xp=0;z.objects=[];z.spawn=0;z.shield=0;z.nitro=0;z.double=0;$('zombieStatus').textContent='Run! Avoid hazards and collect pickups.';$('zombieStart').dataset.advance='0';zHud();zFrame(performance.now())}
function zFrame(now){
 if(!z.running)return;
 const dt=Math.min(.04,(now-z.last||16)/1000);z.last=now;
 const cfg=levelCfg(z.level),speed=cfg.speed*(z.nitro>0?1.35:1);
 z.dist+=speed*dt*.18;z.jump=Math.max(0,z.jump-dt);z.shield=Math.max(0,z.shield-dt);z.nitro=Math.max(0,z.nitro-dt);z.double=Math.max(0,z.double-dt);
 z.spawn-=dt;if(z.spawn<=0){zSpawn();if(Math.random()<.18)zPickup();z.spawn=cfg.spawn*(.7+Math.random()*.7)}
 z.objects.forEach(o=>{
  if(!z.running)return;
  o.y+=speed*dt*(o.type==='sprinter'?1.28:1);
  if(['walker','sprinter','armored'].includes(o.type)&&o.y<zc.height*.75&&Math.random()<dt*(.3+Math.min(.45,z.level*.00012))){
   const pursue=Math.random()<Math.min(.82,.2+z.level*.0003);
   if(pursue&&o.lane!==z.lane)o.lane+=Math.sign(z.lane-o.lane);
   else if(Math.random()<.18)o.lane=Math.max(0,Math.min(2,o.lane+(Math.random()<.5?-1:1)));
  }
  if(o.y>zc.height-92&&!o.passed&&o.lane===z.lane){
   o.passed=true;
   if(['shield','nitro','double'].includes(o.type)){
    if(o.type==='shield')z.shield=5;
    if(o.type==='nitro')z.nitro=4;
    if(o.type==='double')z.double=7;
    const gained=zAward(2);z.xp+=gained;
   }else if(z.jump<=0){
    if(z.shield>0)z.shield=0;
    else zEnd(false);
   }
  }else if(o.y>zc.height-60&&!o.passed){
   o.passed=true;if(['walker','sprinter','armored','barricade'].includes(o.type))z.dodged++;
  }
 });
 if(!z.running)return;
 z.objects=z.objects.filter(o=>o.y<zc.height+70);
 zHud();zDraw();
 if(z.dist>=cfg.goal){zEnd(true);return}
 requestAnimationFrame(zFrame);
}
$('zombieStart')?.addEventListener('click',()=>{if($('zombieStart').dataset.advance==='1'){z.level=Math.min(2000,z.level+1);$('zombieStart').dataset.advance='0'}else z.level=unlocked;zReset()});$('zombieNextLevel')?.addEventListener('click',()=>{if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=true;if(z.level<2000)z.level=Math.min(2000,z.level+1);zReset()});
$('zombiePause')?.addEventListener('click',()=>{if(z.done)return;z.running=!z.running;if(z.running){z.last=performance.now();requestAnimationFrame(zFrame)}$('zombiePause').textContent=z.running?'Pause':'Resume'});
document.querySelectorAll('[data-zmove]').forEach(b=>b.addEventListener('click',()=>zMove(Number(b.dataset.zmove))));
document.querySelector('[data-zjump]')?.addEventListener('click',zJump);
let touchX=0,touchY=0;zc?.addEventListener('pointerdown',e=>{touchX=e.clientX;touchY=e.clientY;zc.setPointerCapture?.(e.pointerId)});zc?.addEventListener('pointerup',e=>{const dx=e.clientX-touchX,dy=e.clientY-touchY;if(Math.abs(dx)>24)zMove(dx<0?-1:1);else if(dy<-20)zJump()});
window.addEventListener('keydown',e=>{if($('zombiePanel')?.hidden)return;if(e.key==='ArrowLeft')zMove(-1);if(e.key==='ArrowRight')zMove(1);if(e.key==='ArrowUp'||e.code==='Space')zJump()});
z.level=unlocked;zHud();zDraw();

const strikers=[
['King Leo','Argentina #10',92,96,94,'#5aa8e8','Master Curve & Precision'],['CR7 Striker','Portugal #7',99,83,91,'#d94445','Maximum Power & Knuckleball'],['Vini Flash','Brazil #7',86,94,91,'#36a86b','Finesse & Quick Release'],['Kylian Jet','France #10',94,88,92,'#3866c8','Explosive Pace & Low Driven Shot'],['Erling Titan','Norway #9',100,75,89,'#4b8eaa','Top-Corner Powerhouse'],['Mo Pharaoh','Egypt #11',88,95,94,'#d3a33d','Curl & Clinical Finish'],['Victor Eagle','Nigeria #9',96,82,89,'#35a875','Aerial Power & Strike Force'],['Jude Maestro','England #5',87,91,97,'#d7dce4','Composed Penalty Specialist'],['Lamine Prodigy','Spain #19',82,98,88,'#d95b45','Creative Chip & Curve'],['Sonny Rocket','South Korea #7',90,89,96,'#d94c54','Two-Footed Accuracy']];
let chosen=0,aim={x:.5,y:.42},match={goals:0,shots:0,streak:0,xp:0,anim:0,keeper:null,ball:null,history:[],busy:false,finished:false,net:0};
const pc=$('penaltyCanvas'),pctx=pc?.getContext('2d');
function avatar(c){return '<svg viewBox="0 0 50 58" role="img" aria-label="Original striker avatar"><circle cx="25" cy="11" r="8" fill="#d6a477"/><path d="M13 9 Q25 -4 37 9 L34 4 16 4Z" fill="#25252a"/><path d="M8 56 Q9 24 25 23 Q41 24 42 56Z" fill="'+c+'"/><path d="M17 28 L25 40 33 28" fill="none" stroke="#fff" stroke-width="2"/><path d="M18 47 H32" stroke="#fff" stroke-width="2"/></svg>'}
function renderStrikers(){const root=$('strikerSelect');if(!root)return;root.innerHTML=strikers.map((p,i)=>'<button type="button" class="fundb-striker" data-striker="'+i+'" aria-pressed="'+(i===chosen)+'">'+avatar(p[5])+'<span><strong>'+p[0]+'</strong><small>'+p[1]+' · P '+p[2]+' / C '+p[3]+' / A '+p[4]+'</small><small>'+p[6]+'</small></span></button>').join('');root.querySelectorAll('[data-striker]').forEach(b=>b.addEventListener('click',()=>{chosen=Number(b.dataset.striker);renderStrikers()}))}
renderStrikers();
function pHud(){$('pGoals').textContent='Goals '+match.goals;$('pShots').textContent='Shots '+match.shots+' / 5';$('pStreak').textContent='Streak '+match.streak;$('pXp').textContent='Preview XP '+match.xp}
function drawGoal(){if(!pctx)return;const w=pc.width,h=pc.height;pctx.clearRect(0,0,w,h);const grd=pctx.createLinearGradient(0,0,0,h);grd.addColorStop(0,'#80b7db');grd.addColorStop(.55,'#c4e2e8');grd.addColorStop(.56,'#2d8a50');grd.addColorStop(1,'#17623a');pctx.fillStyle=grd;pctx.fillRect(0,0,w,h);
 const gx=115,gy=65,gw=670,gh=330;pctx.fillStyle='#e9f1f2';pctx.fillRect(gx,gy,gw,gh);pctx.strokeStyle='#fff';pctx.lineWidth=13;pctx.strokeRect(gx,gy,gw,gh);pctx.strokeStyle='#9fb7bd';pctx.lineWidth=2;for(let x=gx+30;x<gx+gw;x+=38){pctx.beginPath();pctx.moveTo(x,gy+6);pctx.lineTo(x,gy+gh-6);pctx.stroke()}for(let y=gy+28;y<gy+gh;y+=28){pctx.beginPath();pctx.moveTo(gx+5,y);pctx.lineTo(gx+gw-5,y);pctx.stroke()}
 if(match.keeper){const k=match.keeper;pctx.save();pctx.translate(gx+k.x*gw,gy+k.y*gh);pctx.rotate(k.rot||0);pctx.fillStyle='#f2bb43';pctx.fillRect(-25,-12,50,80);pctx.fillStyle='#e5a67c';pctx.beginPath();pctx.arc(0,-28,19,0,Math.PI*2);pctx.fill();pctx.strokeStyle='#f2bb43';pctx.lineWidth=17;pctx.beginPath();pctx.moveTo(-17,8);pctx.lineTo(-58,-4);pctx.moveTo(17,8);pctx.lineTo(58,-4);pctx.stroke();pctx.fillStyle='#fff';pctx.fillRect(-68,-12,20,22);pctx.fillRect(48,-12,20,22);pctx.restore()}
 if(!match.ball){pctx.save();pctx.translate(gx+gw*.5,gy+gh*.95);pctx.fillStyle='#fff';pctx.beginPath();pctx.arc(0,0,14,0,Math.PI*2);pctx.fill();pctx.strokeStyle='#263238';pctx.lineWidth=2;pctx.stroke();pctx.fillStyle='#263238';pctx.font='bold 17px sans-serif';pctx.fillText('⬟',-7,6);pctx.restore()}
 if(match.ball){const b=match.ball;pctx.save();pctx.translate(gx+b.x*gw,gy+b.y*gh);pctx.rotate(b.spin||0);pctx.fillStyle='#fff';pctx.beginPath();pctx.arc(0,0,13,0,Math.PI*2);pctx.fill();pctx.strokeStyle='#27333a';pctx.lineWidth=2;pctx.stroke();pctx.fillStyle='#1e293b';pctx.font='bold 18px sans-serif';pctx.fillText('⬟',-7,6);pctx.restore()}if(match.ripple>0){pctx.save();pctx.globalAlpha=match.ripple*.7;pctx.strokeStyle='#eafaff';pctx.lineWidth=3;for(let n=0;n<4;n++){pctx.beginPath();pctx.ellipse(gx+match.rippleX*gw,gy+match.rippleY*gh,18+(1-match.ripple)*115+n*8,10+(1-match.ripple)*54+n*5,0,0,Math.PI*2);pctx.stroke()}pctx.restore()}
 pctx.strokeStyle='#ffe39a';pctx.lineWidth=3;pctx.beginPath();pctx.arc(gx+aim.x*gw,gy+aim.y*gh,14,0,Math.PI*2);pctx.stroke();pctx.fillStyle='#fff';pctx.font='bold 19px system-ui';pctx.fillText('Tap goal to aim · '+strikers[chosen][0],28,34);
}
let audioCtx=null;function sound(freq=440,dur=.12){try{audioCtx=audioCtx||new(window.AudioContext||window.webkitAudioContext)();const o=audioCtx.createOscillator(),g=audioCtx.createGain();o.type='triangle';o.frequency.value=freq;g.gain.setValueAtTime(.045,audioCtx.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioCtx.currentTime+dur);o.connect(g);g.connect(audioCtx.destination);o.start();o.stop(audioCtx.currentTime+dur)}catch(_){}}
function pickKeeper(x,y,power=70,curve=0){const repeated=match.history.slice(-3).filter(p=>Math.abs(p.x-x)<.22&&Math.abs(p.y-y)<.24).length;let targetX=.5,targetY=.5;if(repeated>=2){targetX=x<.5?.78:.22;targetY=y<.5?.8:.25}else if(Math.random()<.48){targetX=x<.5?.72:.28;targetY=y<.5?.78:.25}else{targetX=.5;targetY=.55}targetX=Math.max(.08,Math.min(.92,targetX+(x-.5)*Math.min(.22,power/450)-curve*.12));return{x:targetX,y:targetY,rot:(targetX-.5)*.8}}
function kick(powerValue=72,curveValue=0){if(match.busy||match.finished)return;if(match.shots>=5)return;match.busy=true;match.shots++;const p=strikers[chosen],power=Math.max(25,Math.min(100,Number(powerValue)||72)),curve=Math.max(-1,Math.min(1,Number(curveValue)||0));const accuracy=p[4]/100,effectivePower=Math.min(100,power*(.72+p[2]/357)),effectiveCurve=curve*(.65+p[3]/180),spread=(1-accuracy)*.16+(100-effectivePower)*.0006;const tx=Math.max(.04,Math.min(.96,aim.x+(Math.random()-.5)*spread)),ty=Math.max(.06,Math.min(.94,aim.y+(Math.random()-.5)*spread));const keeper=pickKeeper(tx,ty,effectivePower,effectiveCurve);match.keeper={x:.5,y:.72,rot:0};match.ball={x:.5,y:.95,spin:0};match.history.push({x:tx,y:ty});if(match.history.length>8)match.history.shift();const start=performance.now(),duration=720;const step=now=>{const t=Math.min(1,(now-start)/duration),ease=1-Math.pow(1-t,3);match.ball.x=.5+(tx-.5)*ease+Math.sin(ease*Math.PI)*effectiveCurve*.18;match.ball.y=.95+(ty-.95)*ease;match.ball.spin=ease*(effectivePower/100)*9+ease*effectiveCurve*3;match.keeper.x=.5+(keeper.x-.5)*ease;match.keeper.y=.72+(keeper.y-.72)*ease;match.keeper.rot=keeper.rot*ease;drawGoal();if(t<1){requestAnimationFrame(step);return}const saveRadius=Math.max(.095,.2+(100-effectivePower)*.00075-Math.abs(effectiveCurve)*.035);const saved=Math.hypot(tx-keeper.x,ty-keeper.y)>saveRadius;const goal=saved&&tx>.035&&tx<.965&&ty>.04&&ty<.96;if(goal){match.goals++;match.streak++;const gained=award(8+Math.min(5,match.streak));match.xp+=gained;sound(660,.22);$('penaltyStatus').textContent='GOAL! +'+gained+' Preview Game XP.'}else{match.streak=0;sound(180,.18);$('penaltyStatus').textContent='Saved by the adaptive goalkeeper. Aim for a different corner.'}match.net=goal?1:0;match.busy=false;match.ball=null;match.keeper=null;if(goal){match.ripple=1;match.rippleX=tx;match.rippleY=ty;const rippleFrame=()=>{match.ripple=Math.max(0,match.ripple-.035);drawGoal();if(match.ripple>0)requestAnimationFrame(rippleFrame)};requestAnimationFrame(rippleFrame)}pHud();drawGoal();if(match.shots===5){match.finished=true;$('penaltyStatus').textContent+=' Match complete: '+match.goals+' goals from 5 shots. Start a new match to play again.'}};sound(280,.08);requestAnimationFrame(step)}
let shotGesture=null;
function shotPoint(e){const r=pc.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width*pc.width,y:(e.clientY-r.top)/r.height*pc.height}}
pc?.addEventListener('pointerdown',e=>{const q=shotPoint(e);if(q.y<pc.height*.62)return;shotGesture={start:q,mid:null,last:q,time:performance.now()};pc.setPointerCapture?.(e.pointerId);e.preventDefault()});
pc?.addEventListener('pointermove',e=>{if(!shotGesture)return;const q=shotPoint(e),g=shotGesture;g.last=q;if(!g.mid&&Math.hypot(q.x-g.start.x,q.y-g.start.y)>24)g.mid=q;e.preventDefault()});
pc?.addEventListener('pointerup',e=>{if(!shotGesture)return;const g=shotGesture;shotGesture=null;const end=shotPoint(e),dx=end.x-g.start.x,dy=end.y-g.start.y,len=Math.max(1,Math.hypot(dx,dy)),elapsed=Math.max(45,performance.now()-g.time);if(dy>-18||end.y<65||end.y>395){$('penaltyStatus').textContent='Swipe upward from the ball toward the goal to shoot.';return}aim.x=Math.max(.025,Math.min(.975,(end.x-115)/670));aim.y=Math.max(.025,Math.min(.975,(end.y-65)/330));const speed=len/elapsed,power=Math.max(25,Math.min(100,35+speed*72));let curve=0;if(g.mid)curve=Math.max(-1,Math.min(1,((g.mid.x-g.start.x)*dy-(g.mid.y-g.start.y)*dx)/len/95));kick(power,curve);e.preventDefault()});
pc?.addEventListener('pointercancel',()=>{shotGesture=null});
$('penaltyKick')?.addEventListener('click',()=>kick(72,0));
$('penaltyRestart')?.addEventListener('click',()=>{match={goals:0,shots:0,streak:0,xp:0,anim:0,keeper:null,ball:null,history:[],busy:false,finished:false,net:0};$('penaltyStatus').textContent='New match ready. Aim and shoot!';pHud();drawGoal()});
pHud();drawGoal();
})();
