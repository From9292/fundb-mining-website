/* FundB Guardian onboarding with authenticated, source-backed live current-affairs checks.
 * Voice uses authenticated OpenAI Realtime audio when configured, with device speech fallback.
 * This is not identity verification.
 */
(() => {
  'use strict';
  const countries = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
  const words = ["bridge","garden","river","honest","bright","journey","market","window","planet","harvest","courage","silver","forest","future","community","orange","morning","library","ocean","village"];
  const currentAffairsCategories = ["government policy","economic development","public services","education","public health","security and public safety","transport and infrastructure","court and legal affairs","technology and telecommunications","environment and climate","elections and governance","sports and culture"];
  const currentAffairsAngles = ["who is affected and why it matters","what changed and when it happened","which reliable reports support the event","what the likely effects are for ordinary people","what important context or limitation readers should know"];
  const currentAffairsFormats = [
    "Describe a recent {category} development in {country}. Explain {angle}.",
    "What is one recent {category} event in {country}? Explain {angle}.",
    "Choose a verifiable {category} news event from {country} in the past 30 days and explain {angle}.",
    "Summarize a recent {category} story affecting {country}, then explain {angle}.",
    "Name a recent {category} development reported in {country} and explain {angle}."
  ];

  const safeStorage = {
    get(k){try{return localStorage.getItem(k)}catch(_){return null}},
    set(k,v){try{localStorage.setItem(k,v)}catch(_){}},
    remove(k){try{localStorage.removeItem(k)}catch(_){}}
  };
  const countryName = code => {
    try{return new Intl.DisplayNames([navigator.language||"en"],{type:"region"}).of(code)||code}
    catch(_){return code}
  };
  function nextCurrentAffairsQuestion(){
    const key="fundb_guardian_question_history_v1_"+chosenCountry;
    let used=[];
    try{const parsed=JSON.parse(safeStorage.get(key)||"[]");if(Array.isArray(parsed))used=parsed.filter(x=>typeof x==="string")}catch(_){}
    const candidates=[];
    for(let f=0;f<currentAffairsFormats.length;f++){
      for(let c=0;c<currentAffairsCategories.length;c++){
        for(let a=0;a<currentAffairsAngles.length;a++){
          const id=f+":"+c+":"+a;
          if(!used.includes(id))candidates.push({id,f,c,a});
        }
      }
    }
    if(!candidates.length){
      return "Choose a different, specific and verifiable news event in "+countryName(chosenCountry)+" from the past 30 days. Explain what happened and why it matters.";
    }
    const pick=candidates[Math.floor(Math.random()*candidates.length)];
    used.push(pick.id);
    safeStorage.set(key,JSON.stringify(used));
    return currentAffairsFormats[pick.f]
      .replace("{category}",currentAffairsCategories[pick.c])
      .replace("{country}",countryName(chosenCountry))
      .replace("{angle}",currentAffairsAngles[pick.a]);
  }

  const styles = `
  #fundb-guardian{position:fixed;inset:0;z-index:100000;background:#07080cf5;display:none;align-items:center;justify-content:center;padding:16px;font:15px system-ui;color:#fff}
  #fundb-guardian .fg-panel{width:min(100%,520px);max-height:94svh;overflow:auto;background:linear-gradient(145deg,#242016,#101217);border:1px solid #98732f;border-radius:24px;padding:20px;box-shadow:0 24px 80px #000d}
  #fundb-guardian .fg-head{text-align:center}
  #fundb-guardian .fg-avatar{width:100px;height:100px;margin:0 auto 12px;position:relative;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 25%,#fff0c0,#e2ad45 48%,#50320d 78%);box-shadow:0 0 0 7px #e8b83e20,0 0 32px #e8b83e66;animation:fg-breathe 2s ease-in-out infinite alternate}
  #fundb-guardian .fg-face{width:59px;height:70px;border-radius:47% 47% 45% 45%;background:linear-gradient(145deg,#f8d6b5,#bd8055);position:relative;box-shadow:inset 0 -5px 10px #70432655;z-index:1}
  #fundb-guardian .fg-face:before{content:"";position:absolute;z-index:-1;left:-4px;top:-5px;width:67px;height:37px;border-radius:52% 52% 22% 22%;background:linear-gradient(145deg,#3a241b,#17110e);clip-path:polygon(0 0,100% 0,95% 70%,78% 48%,67% 82%,50% 58%,30% 82%,15% 52%,4% 82%)}
  #fundb-guardian .fg-eyes{position:absolute;top:29px;left:13px;width:7px;height:4px;border-radius:50%;background:#241812;box-shadow:25px 0 #241812}
  #fundb-guardian .fg-mouth{position:absolute;left:23px;top:49px;width:13px;height:5px;border-bottom:2px solid #6e3028;border-radius:50%;background:#9b4b42}
  #fundb-guardian.speaking .fg-mouth{animation:fg-talk .16s infinite alternate}
  #fundb-guardian .fg-voice-label{font-size:10px;letter-spacing:1.2px;color:#e8b83e;text-align:center;font-weight:800;margin-top:-4px}
  #fundb-guardian h2{text-align:center;color:#ffe39a;margin:8px 0}
  #fundb-guardian p{color:#d7d0c0;line-height:1.5;font-size:13px}
  #fundb-guardian label{display:block;margin:12px 0 6px;color:#ffe39a}
  #fundb-guardian select,#fundb-guardian textarea{width:100%;padding:12px;border-radius:11px;background:#090a0e;color:#fff;border:1px solid #6b5423;font:inherit}
  #fundb-guardian textarea{min-height:86px;resize:vertical}
  #fundb-guardian .fg-actions{display:flex;gap:9px;flex-wrap:wrap;margin-top:14px}
  #fundb-guardian button{flex:1;min-width:120px;border:0;border-radius:12px;padding:13px;font-weight:850;background:#e8b83e;color:#171107}
  #fundb-guardian button.secondary{background:#29251e;color:#ffe39a;border:1px solid #6b5423}
  #fundb-guardian button:disabled{opacity:.45}
  #fundb-guardian .fg-note{font-size:11px;color:#aaa}
  #fundb-guardian .fg-timer{font-size:32px;text-align:center;font-weight:900;color:#ffe39a;margin:8px}
  #fundb-guardian .fg-step{font-size:11px;letter-spacing:1px;color:#e8b83e;text-align:center;font-weight:900}
  #fundb-guardian .fg-error{color:#ffb4a8}
  @keyframes fg-breathe{to{transform:translateY(-3px);box-shadow:0 0 0 11px #e8b83e12,0 0 40px #e8b83e88}}
  @keyframes fg-talk{from{height:3px}to{height:10px}}
  `;
  let root, step=1, timerId=null, seconds=15, chosenCountry="", currentWord="", currentQuestion="", recognition=null, timerActive=false, factCheckComplete=false, factCheckSubmitted=false, factCheckResult=null, realtimeVoice=null, realtimeVoicePromise=null;
  function stopTimer(){if(timerId){clearInterval(timerId);timerId=null}timerActive=false}
  function stopVoice(){
    try{window.speechSynthesis?.cancel()}catch(_){}
    if(realtimeVoice?.dc?.readyState==="open"){try{realtimeVoice.dc.send(JSON.stringify({type:"response.cancel"}))}catch(_){}}
    if(realtimeVoice?.audio){try{realtimeVoice.audio.pause()}catch(_){}}
    if(recognition){try{recognition.stop()}catch(_){}recognition=null}
    root?.classList.remove("speaking");
  }
  async function ensureRealtimeVoice(){
    if(realtimeVoice?.dc?.readyState==="open")return realtimeVoice;
    if(realtimeVoicePromise)return realtimeVoicePromise;
    realtimeVoicePromise=(async()=>{
      if(typeof window.fundbGuardianVoiceToken!=="function")throw new Error("Secure AI voice is not connected.");
      const token=await window.fundbGuardianVoiceToken();
      if(!window.RTCPeerConnection)throw new Error("Realtime audio is not supported in this browser.");
      const pc=new RTCPeerConnection();
      pc.addTransceiver("audio",{direction:"recvonly"});
      const audio=document.createElement("audio");audio.autoplay=true;audio.playsInline=true;audio.setAttribute("aria-label","FundB Guardian AI-generated voice");audio.style.display="none";document.body.appendChild(audio);
      pc.ontrack=event=>{audio.srcObject=event.streams[0];audio.play().catch(()=>status("Tap Speak instructions to allow Guardian audio playback."))};
      audio.onplaying=()=>root?.classList.add("speaking");
      audio.onended=()=>root?.classList.remove("speaking");
      const dc=pc.createDataChannel("oai-events");
      const opened=new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(new Error("Guardian voice connection timed out.")),15000);
        dc.onopen=()=>{clearTimeout(timeout);resolve()};
        dc.onerror=()=>{clearTimeout(timeout);reject(new Error("Guardian voice data channel failed."))};
      });
      const offer=await pc.createOffer();
      await pc.setLocalDescription(offer);
      const response=await fetch("https://api.openai.com/v1/realtime/calls",{
        method:"POST",
        headers:{"Authorization":"Bearer "+token.clientSecret,"Content-Type":"application/sdp"},
        body:offer.sdp
      });
      if(!response.ok)throw new Error("Guardian realtime audio connection was rejected.");
      const answer=await response.text();
      await pc.setRemoteDescription({type:"answer",sdp:answer});
      await opened;
      const session={pc,dc,audio,onDone:null};
      dc.onmessage=event=>{
        let message={};try{message=JSON.parse(event.data)}catch(_){}
        if(message.type==="response.done"){
          root?.classList.remove("speaking");
          const done=session.onDone;session.onDone=null;if(done)done();
        }else if(message.type==="error"){
          root?.classList.remove("speaking");
          const done=session.onDone;session.onDone=null;if(done)done();
          status("Guardian AI voice had a problem. Written guidance remains available.",true);
        }
      };
      realtimeVoice=session;
      return session;
    })().catch(error=>{
      realtimeVoicePromise=null;
      throw error;
    });
    return realtimeVoicePromise;
  }
  async function speakRealtime(text,onDone){
    const session=await ensureRealtimeVoice();
    session.onDone=onDone||null;
    session.dc.send(JSON.stringify({
      type:"response.create",
      response:{
        output_modalities:["audio"],
        instructions:"Speak the following exact text in a warm, clear, natural Nigerian English voice. This is an AI-generated voice, not a human. Do not add or remove facts. Text: "+String(text).slice(0,2200)
      }
    }));
    status("FundB Guardian AI voice is speaking. The avatar mouth animates with the spoken response.");
  }
  function speak(text,onDone){
    if(window.fundbGuardianVoiceToken&&window.RTCPeerConnection){
      speakRealtime(text,onDone).catch(error=>{
        status("AI voice is unavailable on this device; using the device speech voice instead. "+(error?.message||""),true);
        speakWithDeviceVoice(text,onDone);
      });
      return;
    }
    speakWithDeviceVoice(text,onDone);
  }
  function speakWithDeviceVoice(text,onDone){
    if(!("speechSynthesis" in window)||typeof SpeechSynthesisUtterance!=="function") {
      status("Voice playback is unavailable on this device. Follow the written instructions.");
      if(onDone)onDone();return;
    }
    try{
      const u=new SpeechSynthesisUtterance(text);
      const voices=window.speechSynthesis.getVoices()||[];
      const english=voices.filter(v=>/^en([_-]|$)/i.test(v.lang||""));
      const voice=english.find(v=>/^en[-_]NG$/i.test(v.lang||""))||
        english.find(v=>/female|woman|zira|samantha|aria|jenny|susan|victoria/i.test(v.name||""))||
        english.find(v=>/^en[-_]GB/i.test(v.lang||""))||english[0]||null;
      if(voice){u.voice=voice;u.lang=voice.lang||"en-NG"}else{u.lang=navigator.language||"en-NG"}
      u.rate=.94;u.pitch=1.02;
      u.onstart=()=>root.classList.add("speaking");
      u.onend=()=>{root.classList.remove("speaking");if(onDone)onDone()};
      u.onerror=()=>{root.classList.remove("speaking");status("Voice playback is unavailable. Written instructions remain available.");if(onDone)onDone()};
      window.speechSynthesis.speak(u);status("Guardian device voice is speaking. AI-generated voice is preferred when connected.");
    }catch(_){status("Voice playback is unavailable. Written instructions remain available.");if(onDone)onDone()}
  }
  function closeRealtimeVoice(){
    if(realtimeVoice){try{realtimeVoice.dc.close()}catch(_){}try{realtimeVoice.pc.close()}catch(_){}try{realtimeVoice.audio.remove()}catch(_){}}
    realtimeVoice=null;realtimeVoicePromise=null;
  }
  function startDictation(textarea,button){
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Recognition){status("Speech-to-text is not supported by this browser. You can type your answer instead.");return}
    try{
      const rec=new Recognition();recognition=rec;rec.lang="en-NG";rec.interimResults=false;rec.continuous=false;
      button.disabled=true;button.textContent="Listening…";
      rec.onresult=event=>{
        const transcript=Array.from(event.results||[]).map(item=>item[0]?.transcript||"").join(" ").trim();
        if(transcript)textarea.value=(textarea.value.trim()?textarea.value.trim()+" ":"")+transcript;
        status(transcript?"Your spoken answer was added. Review it before continuing.":"No speech was captured. You can type your answer.");
      };
      rec.onerror=event=>status(event.error==="not-allowed"?"Microphone permission was denied. You can type your answer.":"Speech input stopped. You can type your answer.");
      rec.onend=()=>{if(recognition===rec)recognition=null;button.disabled=false;button.textContent="Speak answer"};
      rec.start();status("Listening for your answer. Speak clearly.");
    }catch(_){recognition=null;button.disabled=false;button.textContent="Speak answer";status("Could not start speech input. You can type your answer.")}
  }
  function beginTimer(onExpire){
    stopTimer();seconds=15;timerActive=true;const display=root.querySelector("#fg-timer");display.textContent="15";
    timerId=setInterval(()=>{seconds--;display.textContent=String(seconds);if(seconds<=0){stopTimer();onExpire()}},1000);
  }
  function mount(){
    if(document.getElementById("fundb-guardian")){root=document.getElementById("fundb-guardian");return}
    const style=document.createElement("style");style.textContent=styles;document.head.appendChild(style);
    root=document.createElement("div");root.id="fundb-guardian";root.setAttribute("role","dialog");root.setAttribute("aria-modal","true");root.setAttribute("aria-labelledby","fg-title");
    root.innerHTML=`<div class="fg-panel">
      <div class="fg-head"><div class="fg-avatar" aria-hidden="true"><div class="fg-face"><i class="fg-eyes"></i><i class="fg-mouth"></i></div></div><h2 id="fg-title">FundB AI Guardian</h2><div class="fg-voice-label">LIVE FACT-CHECK · SPOKEN GUIDE</div></div>
      <div class="fg-step" id="fg-step">SECURITY ONBOARDING · STEP 1 OF 3</div>
      <p id="fg-message">Welcome. Complete the three onboarding tasks before entering FundB.</p>
      <div id="fg-task"></div>
      <div class="fg-actions"><button id="fg-speak" class="secondary" type="button">Speak instructions</button><button id="fg-next" type="button">Continue</button><button id="fg-defer" class="secondary" type="button">Continue to FundB</button></div>
      <p class="fg-note" id="fg-status" aria-live="polite">Voice support depends on your browser and device.</p>
      <p class="fg-note">Important: live fact-checking checks a claim against web sources; it does not verify identity, prove physical location, or decide account eligibility. If live sources are unavailable, you can continue to FundB and retry later. Guardian voice is AI-generated, not a human voice; device speech is the fallback.</p>
    </div>`;
    document.body.appendChild(root);
    root.querySelector("#fg-speak").addEventListener("click",()=>speak(instructionText()));
    root.querySelector("#fg-next").addEventListener("click",advance);
    root.querySelector("#fg-defer").addEventListener("click",()=>{
      stopTimer();stopVoice();closeRealtimeVoice();
      safeStorage.set("fundb_guardian_defer_until",String(Date.now()+24*60*60*1000));
      root.style.display="none";
      window.dispatchEvent(new CustomEvent("fundb:guardian-deferred"));
    });
    render();
  }
  function instructionText(){
    if(step===1)return "Task one. Select the country where you are currently located. Confirm your selection to continue.";
    if(step===2)return "Task two. "+currentQuestion+" Guardian will check your answer against live web sources and read the result aloud.";
    return "Task three. In fifteen seconds, make a sentence using the word "+currentWord+".";
  }
  function render(){
    stopTimer();stopVoice();
    root.querySelector("#fg-step").textContent="SECURITY ONBOARDING · STEP "+step+" OF 3";
    const task=root.querySelector("#fg-task"),msg=root.querySelector("#fg-message"),next=root.querySelector("#fg-next");
    next.disabled=false;next.textContent=step===3?"Enter FundB":"Continue";
    if(step===1){
      msg.textContent="Task 1 — Confirm your current country. This is a self-declared choice, not proof of identity.";
      task.innerHTML='<label for="fg-country">Where are you currently located?</label><select id="fg-country"><option value="">Choose your current country</option></select><label><input id="fg-confirm" type="checkbox" style="width:auto"> I confirm this is the country where I am currently located.</label><p class="fg-note" id="fg-mismatch"></p>';
      const sel=task.querySelector("#fg-country");
      countries.forEach(code=>{const o=document.createElement("option");o.value=code;o.textContent=countryName(code);sel.appendChild(o)});
      const saved=safeStorage.get("fundb_guardian_country");if(saved&&countries.includes(saved))sel.value=saved;
      const locale=(navigator.language||"").split("-")[1]?.toUpperCase();
      const signal=task.querySelector("#fg-mismatch");
      function updateCountrySignal(){
        if(locale&&countries.includes(locale)&&sel.value&&locale!==sel.value){
          signal.textContent="Mismatch warning: your browser language-region setting is "+countryName(locale)+", but you selected "+countryName(sel.value)+". Travel, VPNs and device settings can explain this; it is not proof of your physical location or identity. Please confirm your actual current country.";
        }else if(locale&&countries.includes(locale)){
          signal.textContent="Your browser language-region setting is "+countryName(locale)+". This is only a device setting and cannot verify your physical location.";
        }else{
          signal.textContent="Your device does not provide a usable country-region hint. Select and confirm your current country.";
        }
      }
      updateCountrySignal();
      sel.addEventListener("change",()=>{chosenCountry=sel.value;task.querySelector("#fg-confirm").checked=false;next.disabled=true;updateCountrySignal()});
      task.querySelector("#fg-confirm").addEventListener("change",()=>{next.disabled=!(sel.value&&task.querySelector("#fg-confirm").checked)});
      next.disabled=!(sel.value&&task.querySelector("#fg-confirm").checked);
      speak(instructionText());
    }else if(step===2){
      if(!currentQuestion)currentQuestion=nextCurrentAffairsQuestion();
      msg.textContent="Task 2 — Current affairs. You have 15 seconds to respond.";
      task.innerHTML='<p id="fg-question"></p><div class="fg-timer" id="fg-timer">15</div><label for="fg-answer">Your response</label><textarea id="fg-answer" maxlength="600" placeholder="Type your answer here."></textarea><button type="button" class="secondary" id="fg-dictate">Speak answer</button><div id="fg-fact-result" aria-live="polite"></div><p class="fg-note">Your answer is checked against current web sources. Only a supported claim with source evidence passes. The result is an AI-assisted assessment, not a guarantee of truth or an identity check.</p>';
      task.querySelector("#fg-question").textContent=currentQuestion+" You have 15 seconds to prepare; live checking happens after submission.";
      task.querySelector("#fg-dictate").addEventListener("click",()=>startDictation(task.querySelector("#fg-answer"),task.querySelector("#fg-dictate")));
      if(factCheckComplete&&factCheckResult)showFactCheckResult(factCheckResult);
      speak(instructionText(),()=>{if(!factCheckComplete)beginTimer(()=>{status("Time expired. Try the current-affairs task again.",true);renderTaskRetry()})});
    }else{
      currentWord=words[Math.floor(Math.random()*words.length)];
      msg.textContent="Task 3 — Sentence challenge. You have 15 seconds.";
      task.innerHTML='<p>Use this word in a clear sentence:</p><h2 style="text-align:center;font-size:27px;color:#ffe39a">'+currentWord+'</h2><div class="fg-timer" id="fg-timer">15</div><label for="fg-sentence">Your sentence</label><textarea id="fg-sentence" maxlength="300" placeholder="Write a sentence containing the word."></textarea>';
      speak(instructionText(),()=>beginTimer(()=>{status("Time expired. A new word will be given. Try again.",true);renderTaskRetry()}));
    }
  }
  function showFactCheckResult(result){
    const panel=root.querySelector("#fg-fact-result");if(!panel)return;
    panel.replaceChildren();
    const heading=document.createElement("p");heading.textContent="LIVE SOURCE CHECK · "+String(result.verdict||"unverified").toUpperCase();heading.style.color="#ffe39a";heading.style.fontWeight="900";panel.appendChild(heading);
    const findings=document.createElement("p");findings.textContent=result.findings||"No clear finding was returned.";panel.appendChild(findings);
    if(result.limitations){const limits=document.createElement("p");limits.className="fg-note";limits.textContent="Limitations: "+result.limitations;panel.appendChild(limits)}
    const sources=Array.isArray(result.sources)?result.sources:[];
    if(sources.length){const label=document.createElement("p");label.textContent="Sources";label.style.fontWeight="800";panel.appendChild(label);const list=document.createElement("ul");for(const source of sources){try{const url=new URL(source.url);if(url.protocol!=="https:")continue;const li=document.createElement("li");const a=document.createElement("a");a.href=url.toString();a.target="_blank";a.rel="noopener noreferrer";a.textContent=String(source.title||url.hostname).slice(0,180);a.style.color="#ffe39a";li.appendChild(a);list.appendChild(li)}catch(_){}}panel.appendChild(list)}
  }
  function renderTaskRetry(){
    if(step===2){
      factCheckComplete=false;factCheckSubmitted=false;factCheckResult=null;
      currentQuestion=nextCurrentAffairsQuestion();
      render();
      status("Time expired. A different current-affairs task has started.",true);
      return;
    }
    const task=root.querySelector("#fg-task");const old=task.querySelector("textarea");if(old)old.value="";
    if(step===3){const p=task.querySelector("#fg-timer");if(p)p.textContent="0";const b=root.querySelector("#fg-next");b.textContent="New word";b.disabled=false}
  }
  async function advance(){
    const next=root.querySelector("#fg-next");
    if(step===1){
      const sel=root.querySelector("#fg-country"),confirm=root.querySelector("#fg-confirm");
      if(!sel.value||!confirm.checked){status("Select your current country and confirm it before continuing.",true);return}
      chosenCountry=sel.value;factCheckComplete=false;factCheckSubmitted=false;factCheckResult=null;safeStorage.set("fundb_guardian_country",chosenCountry);step=2;render();return;
    }
    if(step===2){
      const answer=root.querySelector("#fg-answer")?.value.trim()||"";
      if(seconds<=0){factCheckSubmitted=false;factCheckResult=null;factCheckComplete=false;render();status("Time expired. A fresh current-affairs attempt has started.",true);return}
      if(answer.length<25){status("Please provide a meaningful answer of at least 25 characters before the timer ends.",true);return}
      if(factCheckComplete){step=3;render();return}
      if(!factCheckSubmitted && seconds<=0){status("Time expired. Try the current-affairs task again.",true);renderTaskRetry();return}
      if(!factCheckSubmitted && !timerActive){status("Wait until the spoken task instructions finish and the timer starts.",true);return}
      stopTimer();factCheckSubmitted=true;next.disabled=true;next.textContent="Checking live sources…";
      status("Guardian is checking current sources. Please wait.");
      try{
        if(typeof window.fundbGuardianFactCheck!=="function")throw new Error("The live fact-check service is not connected.");
        const result=await window.fundbGuardianFactCheck({claim:answer,country:chosenCountry});
        factCheckResult=result;showFactCheckResult(result);
        const hasUsableSources=Array.isArray(result.sources)&&result.sources.some(source=>{
          try{return new URL(source.url).protocol==="https"}catch(_){return false}
        });
        if(result.verified!==true||!hasUsableSources){
          factCheckComplete=false;factCheckSubmitted=false;factCheckResult=null;
          currentQuestion=nextCurrentAffairsQuestion();
          render();
          status("This answer was not sufficiently supported by current sources. A different task has started. You can retry or choose Continue to FundB and return to Guardian later.",true);
          return;
        }
        factCheckComplete=true;
        next.disabled=false;next.textContent="Continue";
        speak("Guardian live source check. Verdict: "+String(result.verdict||"unverified")+". "+String(result.findings||"No clear finding.")+" "+String(result.limitations||""));
        status("Source-backed check completed. Review the findings and cited sources, then continue.");
      }catch(error){
        next.disabled=false;next.textContent="Retry live check";
        status((error?.message||"Live fact-checking is temporarily unavailable. Your answer has not been verified.")+" You can retry, or choose Continue to FundB and return to Guardian later.",true);
      }
      return;
    }
    if(step===3){
      if(seconds<=0){render();return}
      if(!timerActive){status("Wait until the spoken task instructions finish and the timer starts.",true);return}
      const sentence=root.querySelector("#fg-sentence")?.value.trim()||"";
      const hasWord=sentence.toLowerCase().split(/[^a-z]+/).includes(currentWord);
      if(seconds<=0){status("Time expired. Try again.",true);renderTaskRetry();return}
      if(sentence.split(/\s+/).length<5||!hasWord){status("Write at least five words and include the exact word “"+currentWord+"” before the timer ends.",true);return}
      stopTimer();stopVoice();root.style.display="none";
      window.dispatchEvent(new CustomEvent("fundb:guardian-complete",{detail:{country:chosenCountry,completedAt:Date.now(),checks:["country-confirmed","current-affairs-response-submitted","word-sentence-submitted"]}}));
      return;
    }
  }
  function onSignedIn(){
    mount();
    const deferredUntil=Number(safeStorage.get("fundb_guardian_defer_until")||0);
    if(deferredUntil>Date.now()){root.style.display="none";window.dispatchEvent(new CustomEvent("fundb:guardian-deferred"));return}
    step=1;chosenCountry="";currentQuestion="";factCheckComplete=false;factCheckSubmitted=false;factCheckResult=null;
    root.style.display="flex";render();root.querySelector("#fg-country")?.focus();
  }
  function onSignedOut(){stopTimer();stopVoice();closeRealtimeVoice();if(root)root.style.display="none";step=1;chosenCountry="";factCheckComplete=false;factCheckSubmitted=false;factCheckResult=null}
  window.addEventListener("fundb:signed-in",onSignedIn);
  window.addEventListener("fundb:signed-out",onSignedOut);
  if(window.__fundbSignedIn)onSignedIn();
})();
