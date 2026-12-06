(()=>{
'use strict';
const $=id=>document.getElementById(id),DAY=()=>new Date().toISOString().slice(0,10),CAP=500,KEY='fundb_preview_game_xp_v1',LEVELKEY='fundb_zombie_level_v1';
let xpData={day:DAY(),xp:0};try{xpData=JSON.parse(localStorage.getItem(KEY))||xpData}catch(_){}
if(xpData.day!==DAY())xpData={day:DAY(),xp:0};
const saveXp=()=>{xpData.xp=Math.min(CAP,Math.max(0,xpData.xp));try{localStorage.setItem(KEY,JSON.stringify(xpData))}catch(_){};updateXp()};
function award(n){const before=xpData.xp;xpData.xp=Math.min(CAP,xpData.xp+Math.max(0,Math.floor(n)));saveXp();return xpData.xp-before}
window.fundbAwardPreviewXp=award;window.fundbGetPreviewGameXp=()=>({day:xpData.day,xp:xpData.xp,cap:CAP});
function updateXp(){const e=$('gamesDailyXp');if(e)e.textContent=xpData.xp+' / '+CAP}
let unlocked=1;try{unlocked=Math.max(1,Math.min(2000,Number(localStorage.getItem(LEVELKEY))||1))}catch(_){}
const saveLevel=()=>{try{localStorage.setItem(LEVELKEY,String(unlocked))}catch(_){};if($('zombieSavedLevel'))$('zombieSavedLevel').textContent=unlocked+' / 2000';try{if(typeof window.fundbSaveGamePreferences==='function')window.fundbSaveGamePreferences({fundbZombieLevel:unlocked})}catch(_){}};
updateXp();if($('zombieSavedLevel'))$('zombieSavedLevel').textContent=unlocked+' / 2000';const loadCloudLevel=()=>{if(typeof window.fundbLoadGamePreferences!=='function')return;window.fundbLoadGamePreferences().then(p=>{const cloud=Number(p?.fundbZombieLevel);if(Number.isInteger(cloud)&&cloud>=1&&cloud<=2000){unlocked=Math.max(unlocked,cloud);z.level=unlocked;try{localStorage.setItem(LEVELKEY,String(unlocked))}catch(_){};$('zombieSavedLevel').textContent=unlocked+' / 2000';zHud();zDraw()}}).catch(()=>{})};loadCloudLevel();window.addEventListener('load',loadCloudLevel,{once:true});
const open=(which)=>{['zombiePanel','penaltyPanel'].forEach(id=>$(id).hidden=id!==(which==='zombie'?'zombiePanel':'penaltyPanel'));};
$('zombieOpen')?.addEventListener('click',()=>open('zombie'));
$('penaltyOpen')?.addEventListener('click',()=>{open('penalty');drawGoal()});
document.querySelectorAll('[data-game-close]').forEach(b=>b.addEventListener('click',()=>b.closest('.fundb-game-panel').hidden=true));
const zc=$('zombieCanvas'),zctx=zc?.getContext('2d',{alpha:false});
const z={running:false,last:0,lane:1,jump:0,dist:0,dodged:0,xp:0,objects:[],spawn:0,shield:0,nitro:0,double:0,level:unlocked,goal:0,scene:0,shake:0,done:false};
const levelCfg=L=>({goal:Math.round(550+L*19),speed:170+Math.min(390,L*0.28),spawn:Math.max(.38,1.25-L*.00035),fast:Math.min(.65,.08+L*.00028),armored:Math.min(.42,.015+L*.0002),barricades:Math.min(.7,.12+L*.00025),scene:Math.floor((L-1)/25)});
function zHud(){$('zLevel').textContent='Level '+z.level+' / 2000';$('zDistance').textContent='Distance '+Math.floor(z.dist)+' m';$('zDodged').textContent='Dodged '+z.dodged;$('zXp').textContent='Preview Game XP '+z.xp}
function zLane(x){return [zc.width*.32,zc.width*.5,zc.width*.68][x]}
function zSpawn(){const c=levelCfg(z.level),r=Math.random();let type;if(r<c.armored)type='armored';else if(r<c.armored+c.fast)type='sprinter';else if(r<c.armored+c.fast+c.barricades)type='barricade';else type='walker';const lane=Math.floor(Math.random()*3);z.objects.push({type,lane,y:-45,hp:type==='armored'?2:1,passed:false});}
function zPickup(){z.objects.push({type:['shield','nitro','double'][Math.floor(Math.random()*3)],lane:Math.floor(Math.random()*3),y:-35,passed:false})}
function zMove(d){if(!z.running)return;z.lane=Math.max(0,Math.min(2,z.lane+d))}
function zJump(){if(z.running&&z.jump<=0)z.jump=.72}
function zDraw(){
 if(!zctx)return;const w=zc.width,h=zc.height;zctx.clearRect(0,0,w,h);const shakeActive=z.shake>0;if(shakeActive){zctx.save();zctx.translate((Math.random()-.5)*z.shake*18,(Math.random()-.5)*z.shake*12)}const c=levelCfg(z.level),scene=c.scene,phase=(z.dist*2.6)%80;
 const sets=[{sky1:'#142b47',sky2:'#536879',road:'#292f38',light:'#d9e9ff'},{sky1:'#b45c37',sky2:'#e7a36b',road:'#403431',light:'#ffd59a'},{sky1:'#080f22',sky2:'#18243c',road:'#222a36',light:'#d9edff'}],pal=sets[scene%3],hz=h*.29;
 const sky=zctx.createLinearGradient(0,0,0,hz);sky.addColorStop(0,pal.sky1);sky.addColorStop(1,pal.sky2);zctx.fillStyle=sky;zctx.fillRect(0,0,w,hz);
 // distant silhouettes and the highway's vanishing point
 for(let i=0;i<22;i++){const x=i*w/22,bh=12+(i*31%43);zctx.fillStyle=i%2?'#17242d':'#24313a';zctx.fillRect(x,hz-bh,24,bh)}
 zctx.fillStyle='#172029';zctx.fillRect(0,hz,w,h-hz);zctx.fillStyle=pal.road;zctx.beginPath();zctx.moveTo(w*.39,hz);zctx.lineTo(w*.61,hz);zctx.lineTo(w*.98,h);zctx.lineTo(w*.02,h);zctx.closePath();zctx.fill();
 // shoulder strips and reflective safety barriers
 zctx.fillStyle='#9b9b91';zctx.beginPath();zctx.moveTo(w*.385,hz);zctx.lineTo(w*.39,hz);zctx.lineTo(w*.035,h);zctx.lineTo(0,h);zctx.fill();zctx.beginPath();zctx.moveTo(w*.61,hz);zctx.lineTo(w*.615,hz);zctx.lineTo(w,h);zctx.lineTo(w*.965,h);zctx.fill();
 for(let i=0;i<10;i++){const t=((i*83+phase)%830)/830,y=hz+t*(h-hz),scale=.22+t*.95,bw=12*scale,bh=27*scale;zctx.fillStyle='#64747c';zctx.fillRect(w*.045,y,bw,bh);zctx.fillRect(w*.955-bw,y,bw,bh);zctx.fillStyle='#e7b85b';zctx.fillRect(w*.045,y,bw,4*scale);zctx.fillRect(w*.955-bw,y,bw,4*scale)}
 // dashed lane markers scale toward the player and flow continuously
 for(let i=0;i<10;i++){const t=((i*78+phase)%780)/780,y=hz+t*(h-hz),spread=.025+t*.34,seg=8+t*34;zctx.strokeStyle='#e9e1c9';zctx.lineWidth=1+t*5;zctx.beginPath();zctx.moveTo(w*(.5-spread*.34),y);zctx.lineTo(w*(.5-spread*.34),Math.min(h,y+seg));zctx.moveTo(w*(.5+spread*.34),y);zctx.lineTo(w*(.5+spread*.34),Math.min(h,y+seg));zctx.stroke()}
 // headlight wash and roadside lamps in night scenes
 if(scene%3===2){const beam=zctx.createRadialGradient(w*.5,h*.9,5,w*.5,h*.75,w*.64);beam.addColorStop(0,'rgba(255,230,174,.3)');beam.addColorStop(1,'rgba(255,230,174,0)');zctx.fillStyle=beam;zctx.fillRect(0,0,w,h)}
 z.objects.forEach(o=>{const depth=Math.max(.08,Math.min(1,(o.y-hz)/(h-hz))),x=zLane(o.lane),scale=.28+depth*1.04;zctx.save();zctx.translate(x,o.y);zctx.scale(scale,scale);
  if(['shield','nitro','double'].includes(o.type)){zctx.shadowBlur=22;zctx.shadowColor=o.type==='shield'?'#54d8ff':o.type==='nitro'?'#ff9f43':'#ffe36b';zctx.fillStyle=o.type==='shield'?'#54d8ff':o.type==='nitro'?'#ff9f43':'#ffe36b';zctx.beginPath();zctx.arc(0,0,19,0,Math.PI*2);zctx.fill();zctx.fillStyle='#14202b';zctx.font='bold 17px sans-serif';zctx.textAlign='center';zctx.fillText(o.type==='shield'?'S':o.type==='nitro'?'N':'2×',0,6)}
  else if(o.type==='barricade'){zctx.fillStyle='#c87932';zctx.fillRect(-29,-12,58,25);zctx.strokeStyle='#ffe0a5';zctx.lineWidth=5;zctx.beginPath();zctx.moveTo(-20,-8);zctx.lineTo(-8,8);zctx.moveTo(2,-8);zctx.lineTo(14,8);zctx.stroke()}
  else{
   const bob=Math.sin(performance.now()/125+o.lane*2)*3;zctx.translate(0,bob);
   zctx.fillStyle='#080d12';zctx.beginPath();zctx.ellipse(0,5,25,7,0,0,Math.PI*2);zctx.fill();
   const skin=zctx.createLinearGradient(-13,-56,14,-20);skin.addColorStop(0,'#d1b59a');skin.addColorStop(1,'#718b6e');
   zctx.strokeStyle=o.type==='armored'?'#8195a5':'#526c50';zctx.lineWidth=8;zctx.lineCap='round';zctx.beginPath();zctx.moveTo(-10,-17);zctx.lineTo(-15,4);zctx.lineTo(-20,13);zctx.moveTo(10,-17);zctx.lineTo(15,4);zctx.lineTo(20,13);zctx.stroke();
   zctx.fillStyle=o.type==='armored'?'#526b7e':o.type==='sprinter'?'#9c5149':'#486d50';zctx.beginPath();zctx.moveTo(-15,-29);zctx.quadraticCurveTo(-22,-19,-14,-4);zctx.lineTo(13,-4);zctx.quadraticCurveTo(22,-19,14,-29);zctx.quadraticCurveTo(0,-38,-15,-29);zctx.fill();
   zctx.strokeStyle=skin;zctx.lineWidth=7;zctx.beginPath();zctx.moveTo(-13,-25);zctx.lineTo(-25,-10);zctx.lineTo(-30,0);zctx.moveTo(13,-25);zctx.lineTo(25,-10);zctx.lineTo(30,0);zctx.stroke();
   zctx.fillStyle=skin;zctx.beginPath();zctx.arc(0,-43,13,0,Math.PI*2);zctx.fill();
   zctx.fillStyle='#263329';zctx.beginPath();zctx.moveTo(-13,-46);zctx.quadraticCurveTo(-12,-61,3,-57);zctx.quadraticCurveTo(15,-56,13,-43);zctx.lineTo(8,-49);zctx.lineTo(-7,-48);zctx.fill();
   zctx.fillStyle='#ef4444';zctx.shadowColor='#ef4444';zctx.shadowBlur=5;zctx.fillRect(-8,-45,4,3);zctx.fillRect(4,-45,4,3);zctx.shadowBlur=0;
   zctx.strokeStyle='#392b28';zctx.lineWidth=2;zctx.beginPath();zctx.moveTo(-5,-35);zctx.lineTo(5,-34);zctx.stroke();
   if(o.type==='armored'){zctx.fillStyle='#9eafbd';zctx.beginPath();zctx.arc(0,-48,15,Math.PI,Math.PI*2);zctx.fill();zctx.fillRect(-17,-48,34,5);zctx.strokeStyle='#dce5ee';zctx.lineWidth=3;zctx.strokeRect(-18,-30,36,30);zctx.fillStyle='#e2e8f0';zctx.fillRect(-13,-22,26,3)}
   if(o.type==='sprinter'){zctx.strokeStyle='#d6e6d4';zctx.lineWidth=3;zctx.beginPath();zctx.moveTo(-18,-17);zctx.lineTo(-28,-26);zctx.moveTo(18,-17);zctx.lineTo(28,-26);zctx.stroke()}
  }
  zctx.restore()});
 const px=zLane(z.lane),py=h-65-(z.jump>0?Math.sin((.72-z.jump)/.72*Math.PI)*105:0);zctx.save();zctx.translate(px,py);
 // Hero vehicle: rear-facing rally van with tires, bodywork, rear glass, bumper and bright headlights.
 zctx.fillStyle='#080b10';zctx.beginPath();zctx.ellipse(0,23,39,10,0,0,Math.PI*2);zctx.fill();
 zctx.fillStyle='#080b10';zctx.fillRect(-31,-2,9,29);zctx.fillRect(22,-2,9,29);
 const body=zctx.createLinearGradient(-30,-38,30,27);body.addColorStop(0,'#f4b942');body.addColorStop(.42,'#bd781e');body.addColorStop(1,'#533713');
 zctx.fillStyle=body;zctx.beginPath();zctx.moveTo(-28,24);zctx.lineTo(-24,-21);zctx.quadraticCurveTo(-22,-37,-13,-40);zctx.lineTo(13,-40);zctx.quadraticCurveTo(22,-37,24,-21);zctx.lineTo(28,24);zctx.quadraticCurveTo(0,31,-28,24);zctx.fill();
 zctx.fillStyle='#162b3c';zctx.beginPath();zctx.moveTo(-17,-31);zctx.lineTo(17,-31);zctx.lineTo(20,-8);zctx.lineTo(-20,-8);zctx.closePath();zctx.fill();
 zctx.strokeStyle='#a8c8d9';zctx.lineWidth=2;zctx.beginPath();zctx.moveTo(0,-30);zctx.lineTo(0,-9);zctx.stroke();
 zctx.fillStyle='#d8e5ed';zctx.fillRect(-22,-5,44,4);zctx.fillStyle='#ef4444';zctx.fillRect(-21,5,9,5);zctx.fillRect(12,5,9,5);
 zctx.fillStyle='#e5e7eb';zctx.fillRect(-22,18,44,5);zctx.fillStyle='#f59e0b';zctx.fillRect(-7,19,14,3);
 zctx.fillStyle='#111827';zctx.fillRect(-13,9,26,7);zctx.fillStyle='#fbbf24';zctx.font='bold 8px system-ui';zctx.textAlign='center';zctx.fillText('FUNDB',0,15);
 zctx.fillStyle=pal.light;zctx.shadowBlur=30;zctx.shadowColor=pal.light;zctx.fillRect(-25,-24,8,8);zctx.fillRect(17,-24,8,8);zctx.shadowBlur=0;
 // trailing dust and sparks on the road
 for(let i=0;i<9;i++){const drift=Math.sin(performance.now()/180+i*2)*18;zctx.globalAlpha=.18+(i%3)*.08;zctx.fillStyle=i%2?'#d6c5a0':'#9ca3af';zctx.beginPath();zctx.arc(drift+(i-4)*5,28+(i%4)*7,2+(i%3),0,Math.PI*2);zctx.fill()}zctx.globalAlpha=1;zctx.restore();
 zctx.fillStyle='#fff';zctx.font='bold 18px system-ui';zctx.fillText('HIGHWAY '+(scene+1),24,34);zctx.font='14px system-ui';zctx.fillText('Level '+z.level+' / 2000 · '+c.goal+' m',24,57);if(shakeActive)zctx.restore();
}function zAward(n){return award(z.double>0?n*2:n)}
function zEnd(win){if(z.done)return;z.running=false;z.done=true;if(win){const gain=zAward(20+Math.min(20,Math.floor(z.level/25)));z.xp+=gain;z.status='Level complete! +'+gain+' Preview Game XP. XP is preview-only.';if(z.level<2000){unlocked=Math.max(unlocked,z.level+1);saveLevel();} $('zombieStatus').textContent=z.status;if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=false;$('zombieStart').textContent=z.level>=2000?'Replay Level 2000':'Advance to Level '+Math.min(2000,z.level+1);$('zombieStart').dataset.advance='1';}else{if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=true;$('zombieStatus').textContent='Run ended. Tap Start / Restart to try again.';$('zombieStart').dataset.advance='0';}zHud();zDraw()}
function zReset(){if($('zombieCompleteModal'))$('zombieCompleteModal').hidden=true;$('zombiePause').textContent='Pause';if(z.level>unlocked)z.level=unlocked;z.running=true;z.done=false;z.last=0;z.lane=1;z.jump=0;z.dist=0;z.dodged=0;z.xp=0;z.objects=[];z.spawn=0;z.shield=0;z.nitro=0;z.double=0;$('zombieStatus').textContent='Run! Avoid hazards and collect pickups.';$('zombieStart').dataset.advance='0';zHud();zFrame(performance.now())}
function zFrame(now){
 if(!z.running)return;
 const dt=Math.min(.04,(now-z.last||16)/1000);z.last=now;
 const cfg=levelCfg(z.level),speed=cfg.speed*(z.nitro>0?1.35:1);z.shake=Math.max(0,(z.shake||0)-dt*1.8);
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
   o.passed=true;if(['walker','sprinter','armored','barricade'].includes(o.type)){z.dodged++;z.shake=.22;}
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
function drawGoal(){
 if(!pctx)return;const w=pc.width,h=pc.height;pctx.clearRect(0,0,w,h);
 const sky=pctx.createLinearGradient(0,0,0,h);sky.addColorStop(0,'#101b35');sky.addColorStop(.48,'#49627b');sky.addColorStop(.49,'#287447');sky.addColorStop(1,'#104b32');pctx.fillStyle=sky;pctx.fillRect(0,0,w,h);
 // stadium tiers and crowd lights
 for(let tier=0;tier<4;tier++){const y=30+tier*13;pctx.fillStyle=['#202b43','#293650','#1c2940','#273249'][tier];pctx.beginPath();pctx.moveTo(25,y);pctx.lineTo(w-25,y);pctx.lineTo(w-85,y+42);pctx.lineTo(85,y+42);pctx.closePath();pctx.fill();for(let i=0;i<70;i++){const x=35+i*12;pctx.fillStyle=(i+tier)%3?'#d5c7a2':'#f2e6d1';pctx.globalAlpha=.18+((i*7+tier*11)%7)/16;pctx.fillRect(x,y+8+(i%3)*6,3,4)}pctx.globalAlpha=1}
 for(let i=0;i<4;i++){pctx.fillStyle='#e9f5ff';pctx.globalAlpha=.65;pctx.beginPath();pctx.arc(55+i*265,24,5,0,Math.PI*2);pctx.fill();pctx.globalAlpha=1}
 // perspective pitch stripes
 pctx.fillStyle='#2d8b50';pctx.beginPath();pctx.moveTo(0,260);pctx.lineTo(w,260);pctx.lineTo(w,h);pctx.lineTo(0,h);pctx.closePath();pctx.fill();for(let i=0;i<6;i++){pctx.fillStyle=i%2?'rgba(255,255,255,.035)':'rgba(0,0,0,.045)';pctx.fillRect(i*w/6,260,w/6,h-260)}pctx.strokeStyle='rgba(255,255,255,.5)';pctx.lineWidth=3;pctx.beginPath();pctx.moveTo(0,455);pctx.lineTo(w,455);pctx.stroke();
 const gx=115,gy=65,gw=670,gh=330;
 // shadowed net depth and animated net sway/ripple
 pctx.fillStyle='#dce8ed';pctx.fillRect(gx,gy,gw,gh);pctx.fillStyle='#aabdc7';pctx.beginPath();pctx.moveTo(gx,gy);pctx.lineTo(gx+gw,gy);pctx.lineTo(gx+gw-22,gy+gh-10);pctx.lineTo(gx+22,gy+gh-10);pctx.closePath();pctx.fill();
 pctx.strokeStyle='#8299a5';pctx.lineWidth=2;const sway=Math.sin(performance.now()/380)*2;for(let x=gx+15;x<gx+gw;x+=27){pctx.beginPath();pctx.moveTo(x,gy+4);pctx.lineTo(x+sway,gy+gh-5);pctx.stroke()}for(let y=gy+22;y<gy+gh;y+=24){pctx.beginPath();pctx.moveTo(gx+4,y);pctx.lineTo(gx+gw-4,y+sway);pctx.stroke()}
 if(match.ripple>0){pctx.save();pctx.globalAlpha=match.ripple*.55;pctx.strokeStyle='#fff';pctx.lineWidth=5;for(let n=0;n<5;n++){pctx.beginPath();pctx.ellipse(gx+match.rippleX*gw,gy+match.rippleY*gh,16+(1-match.ripple)*110+n*8,9+(1-match.ripple)*50+n*5,0,0,Math.PI*2);pctx.stroke()}pctx.restore()}
 pctx.strokeStyle='#fff';pctx.lineWidth=14;pctx.strokeRect(gx,gy,gw,gh);
 if(match.keeper){const k=match.keeper;pctx.save();pctx.translate(gx+k.x*gw,gy+k.y*gh);pctx.rotate(k.rot||0);pctx.fillStyle='#f2bb43';pctx.beginPath();pctx.roundRect(-24,-12,48,75,10);pctx.fill();pctx.fillStyle='#e5a67c';pctx.beginPath();pctx.arc(0,-29,18,0,Math.PI*2);pctx.fill();pctx.strokeStyle='#f2bb43';pctx.lineWidth=15;pctx.lineCap='round';pctx.beginPath();pctx.moveTo(-15,7);pctx.lineTo(-57,-8);pctx.moveTo(15,7);pctx.lineTo(57,-8);pctx.stroke();pctx.strokeStyle='#fff';pctx.lineWidth=17;pctx.beginPath();pctx.moveTo(-57,-8);pctx.lineTo(-70,-10);pctx.moveTo(57,-8);pctx.lineTo(70,-10);pctx.stroke();pctx.fillStyle='#1f2937';pctx.fillRect(-13,62,12,26);pctx.fillRect(3,62,12,26);pctx.restore()}
 if(!match.ball){pctx.save();pctx.translate(gx+gw*.5,gy+gh+58);pctx.fillStyle='#fff';pctx.beginPath();pctx.arc(0,0,19,0,Math.PI*2);pctx.fill();pctx.strokeStyle='#263238';pctx.lineWidth=3;pctx.stroke();pctx.fillStyle='#263238';pctx.font='bold 18px sans-serif';pctx.fillText('⬟',-8,6);pctx.restore()}
 if(match.ball){const b=match.ball;pctx.save();pctx.translate(gx+b.x*gw,gy+b.y*gh);pctx.rotate(b.spin||0);pctx.fillStyle='#fff';pctx.beginPath();pctx.arc(0,0,13,0,Math.PI*2);pctx.fill();pctx.strokeStyle='#27333a';pctx.lineWidth=2;pctx.stroke();pctx.fillStyle='#1e293b';pctx.font='bold 18px sans-serif';pctx.fillText('⬟',-7,6);pctx.restore()}
 pctx.strokeStyle='#ffe39a';pctx.lineWidth=3;pctx.beginPath();pctx.arc(gx+aim.x*gw,gy+aim.y*gh,14,0,Math.PI*2);pctx.stroke();pctx.fillStyle='#fff';pctx.font='bold 19px system-ui';pctx.fillText('Swipe from ball · '+strikers[chosen][0],28,34);
}let audioCtx=null;
function audio(){audioCtx=audioCtx||new(window.AudioContext||window.webkitAudioContext)();if(audioCtx.state==='suspended')audioCtx.resume();return audioCtx}
function sound(freq=440,dur=.12){try{const c=audio(),o=c.createOscillator(),g=c.createGain();o.type='triangle';o.frequency.value=freq;g.gain.setValueAtTime(.045,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+dur);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+dur)}catch(_){}}
function whistle(){try{const c=audio(),o=c.createOscillator(),g=c.createGain();o.type='sine';o.frequency.setValueAtTime(1850,c.currentTime);o.frequency.exponentialRampToValueAtTime(1250,c.currentTime+.24);g.gain.setValueAtTime(.001,c.currentTime);g.gain.linearRampToValueAtTime(.055,c.currentTime+.035);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.32);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+.34)}catch(_){}}
function crowdRoar(){try{const c=audio(),n=Math.floor(c.sampleRate*.9),b=c.createBuffer(1,n,c.sampleRate),d=b.getChannelData(0);for(let i=0;i<n;i++){const env=Math.sin(Math.PI*i/n);d[i]=(Math.random()*2-1)*env*.65}const src=c.createBufferSource(),filter=c.createBiquadFilter(),g=c.createGain();src.buffer=b;filter.type='lowpass';filter.frequency.value=850;g.gain.setValueAtTime(.001,c.currentTime);g.gain.linearRampToValueAtTime(.13,c.currentTime+.12);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+.95);src.connect(filter);filter.connect(g);g.connect(c.destination);src.start();src.stop(c.currentTime+1)}catch(_){}}
function crowdRoar(){try{audioCtx=audioCtx||new(window.AudioContext||window.webkitAudioContext)();const size=Math.floor(audioCtx.sampleRate*.55),buffer=audioCtx.createBuffer(1,size,audioCtx.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<size;i++)data[i]=(Math.random()*2-1)*Math.sin(Math.PI*i/size);const src=audioCtx.createBufferSource(),filter=audioCtx.createBiquadFilter(),gain=audioCtx.createGain();src.buffer=buffer;filter.type='bandpass';filter.frequency.value=720;filter.Q.value=.65;gain.gain.setValueAtTime(.001,audioCtx.currentTime);gain.gain.linearRampToValueAtTime(.075,audioCtx.currentTime+.12);gain.gain.exponentialRampToValueAtTime(.001,audioCtx.currentTime+.55);src.connect(filter);filter.connect(gain);gain.connect(audioCtx.destination);src.start();src.stop(audioCtx.currentTime+.56)}catch(_){}}
function pickKeeper(x,y,power=70,curve=0){const repeated=match.history.slice(-3).filter(p=>Math.abs(p.x-x)<.22&&Math.abs(p.y-y)<.24).length;let targetX=.5,targetY=.5;if(repeated>=2){targetX=x<.5?.78:.22;targetY=y<.5?.8:.25}else if(Math.random()<.48){targetX=x<.5?.72:.28;targetY=y<.5?.78:.25}else{targetX=.5;targetY=.55}targetX=Math.max(.08,Math.min(.92,targetX+(x-.5)*Math.min(.22,power/450)-curve*.12));return{x:targetX,y:targetY,rot:(targetX-.5)*.8}}
function kick(powerValue=72,curveValue=0){if(match.busy||match.finished)return;if(match.shots>=5)return;match.busy=true;match.shots++;const p=strikers[chosen],power=Math.max(25,Math.min(100,Number(powerValue)||72)),curve=Math.max(-1,Math.min(1,Number(curveValue)||0));const accuracy=p[4]/100,effectivePower=Math.min(100,power*(.72+p[2]/357)),effectiveCurve=curve*(.65+p[3]/180),spread=(1-accuracy)*.16+(100-effectivePower)*.0006;const tx=Math.max(.04,Math.min(.96,aim.x+(Math.random()-.5)*spread)),ty=Math.max(.06,Math.min(.94,aim.y+(Math.random()-.5)*spread));const keeper=pickKeeper(tx,ty,effectivePower,effectiveCurve);match.keeper={x:.5,y:.72,rot:0};match.ball={x:.5,y:.95,spin:0};match.history.push({x:tx,y:ty});if(match.history.length>8)match.history.shift();const start=performance.now(),duration=720;const step=now=>{const t=Math.min(1,(now-start)/duration),ease=1-Math.pow(1-t,3);match.ball.x=.5+(tx-.5)*ease+Math.sin(ease*Math.PI)*effectiveCurve*.18;match.ball.y=.95+(ty-.95)*ease;match.ball.spin=ease*(effectivePower/100)*9+ease*effectiveCurve*3;match.keeper.x=.5+(keeper.x-.5)*ease;match.keeper.y=.72+(keeper.y-.72)*ease;match.keeper.rot=keeper.rot*ease;drawGoal();if(t<1){requestAnimationFrame(step);return}const saveRadius=Math.max(.095,.2+(100-effectivePower)*.00075-Math.abs(effectiveCurve)*.035);const saved=Math.hypot(tx-keeper.x,ty-keeper.y)>saveRadius;const goal=saved&&tx>.035&&tx<.965&&ty>.04&&ty<.96;if(goal){crowdRoar();match.goals++;match.streak++;const gained=award(8+Math.min(5,match.streak));match.xp+=gained;sound(880,.18);crowdRoar();$('penaltyStatus').textContent='GOAL! +'+gained+' Preview Game XP.'}else{crowdRoar();match.streak=0;sound(180,.18);$('penaltyStatus').textContent='Saved by the adaptive goalkeeper. Aim for a different corner.'}match.net=goal?1:0;match.busy=false;match.ball=null;match.keeper=null;if(goal){match.ripple=1;match.rippleX=tx;match.rippleY=ty;const rippleFrame=()=>{match.ripple=Math.max(0,match.ripple-.035);drawGoal();if(match.ripple>0)requestAnimationFrame(rippleFrame)};requestAnimationFrame(rippleFrame)}pHud();drawGoal();if(match.shots===5){match.finished=true;$('penaltyStatus').textContent+=' Match complete: '+match.goals+' goals from 5 shots. Start a new match to play again.'}};whistle();sound(280,.08);requestAnimationFrame(step)}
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
