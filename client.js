'use strict';
const $=id=>document.getElementById(id);
const app=$('app'),footer=$('footer'),hostLink=$('host-link');
const params=new URLSearchParams(location.search);
const role=params.get('role')==='host'?'host':params.get('role')==='display'?'display':'player';
const base=new URL('.',location.href).href;
const API='https://zbjebldvsevgwkmysebr.supabase.co/functions/v1/hf-christmas-quiz';
const totalRounds=5,totalQuestions=35;
let code=(params.get('code')||'').toUpperCase(),token='',state=null,busy=false,polling=false,renderKey='',timer=null,pollTimer=null,toastTimer=null,offset=0,connectionLost=false,draft='',draftIndex=-1;
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const getStored=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}};
const setStored=(k,v)=>{try{if(v)localStorage.setItem(k,JSON.stringify(v));else localStorage.removeItem(k)}catch{}};
const playerKey=c=>'hf-live-player-'+c;
const hostKey='hf-live-host-v1';
// Narration stays on the authenticated quizmaster tab, not phones or projector tabs.
const speech=role==='host'&&typeof window.SpeechSynthesisUtterance==='function'&&window.speechSynthesis?window.speechSynthesis:null;
const canNarrate=role==='host'&&(speech||typeof Audio==='function');
const narrationKey='hf-live-host-read-aloud';
const narrationOwnerKey='hf-live-narration-owner-v1';
const narratorId=typeof crypto.randomUUID==='function'?crypto.randomUUID():Date.now()+'-'+Math.random();
const ownerTtl=15000;
const narrationStorage=role==='host'&&(()=>{try{localStorage.setItem(narrationOwnerKey+'-probe','1');localStorage.removeItem(narrationOwnerKey+'-probe');return true}catch{return false}})();
let readAloud=getStored(narrationKey)?.enabled!==false, selectedVoice=getStored(narrationKey)?.voice==='standard'?'standard':'santa', lastNarratedQuestion='', lastNarratedIntro='', speechGeneration=0, activeSpeech=null, activeAudio=null, releasePlayback=null;
const festiveKey='hf-live-festive-sound-v1';
const festive=role==='host'?window.HF_FESTIVE_AUDIO:null;
let musicEnabled=getStored(festiveKey)?.music!==false,revealEnabled=getStored(festiveKey)?.reveal!==false;
let musicAudio=null,musicFade=null,narrating=false,revealAudio=null,revealGeneration=0;
const musicLevel=0.55;
function updateMusicVolume(){
 if(!musicAudio)return;
 clearInterval(musicFade);musicFade=null;
 const a=musicAudio,target=narrating||revealAudio?0:musicLevel,from=a.volume;
 if(Math.abs(from-target)<0.005){a.volume=target;return}
 const started=Date.now(),duration=target<from?190:850;
 musicFade=setInterval(()=>{
  if(musicAudio!==a)return;
  const f=Math.min(1,(Date.now()-started)/duration);
  a.volume=from+(target-from)*f;
  if(f===1){clearInterval(musicFade);musicFade=null}
 },25);
}
function setNarrating(value){narrating=value;updateMusicVolume()}
function silenceAudio(a){if(!a)return;try{a.pause();a.removeAttribute('src');a.load()}catch{}}
function stopMusic(){
 clearInterval(musicFade);musicFade=null;
 const a=musicAudio;musicAudio=null;silenceAudio(a);
}
function startMusic(){
 if(!festive?.music||!musicEnabled||!state||!ownsNarration()||musicAudio)return;
 const a=new Audio(festive.music);musicAudio=a;a.loop=true;a.volume=0;
 a.play().then(()=>{if(musicAudio===a)updateMusicVolume()}).catch(()=>{if(musicAudio===a)stopMusic()});
}
function stopReveal(){
 revealGeneration++;
 const a=revealAudio;revealAudio=null;
 if(a){a.onended=null;a.onerror=null;silenceAudio(a)}
 updateMusicVolume();
}
function playReveal(){
 if(!festive?.reveal||!revealEnabled||!ownsNarration())return;
 stopReveal();
 const generation=revealGeneration,a=new Audio(festive.reveal);revealAudio=a;a.volume=0.95;
 const finish=()=>{if(generation===revealGeneration)stopReveal()};
 a.onended=finish;a.onerror=finish;
 updateMusicVolume();
 const start=()=>{if(generation!==revealGeneration||!ownsNarration()){if(generation===revealGeneration)stopReveal();return}a.play().catch(finish)};
 if(musicAudio&&musicAudio.volume>0.005)setTimeout(start,210);else start();
}
function festiveControls(){
 if(!festive||typeof Audio!=='function')return '';
 return '<button id="toggle-music" class="utility" aria-pressed="'+musicEnabled+'" title="Christmas music fades out during narration and answer sounds">'+(musicEnabled?'♫ Music: On':'♫ Music: Off')+'</button><button id="toggle-reveal" class="utility" aria-pressed="'+revealEnabled+'" title="Play a Christmas bell flourish when you reveal answers">'+(revealEnabled?'🔔 Reveal: On':'🔕 Reveal: Off')+'</button>';
}
function updateFestiveControls(){
 const music=$('toggle-music'),reveal=$('toggle-reveal');
 if(music){music.textContent=musicEnabled?'♫ Music: On':'♫ Music: Off';music.setAttribute('aria-pressed',String(musicEnabled))}
 if(reveal){reveal.textContent=revealEnabled?'🔔 Reveal: On':'🔕 Reveal: Off';reveal.setAttribute('aria-pressed',String(revealEnabled))}
}
function wireFestiveControls(){
 const music=$('toggle-music'),reveal=$('toggle-reveal');
 if(music)music.onclick=()=>{
  musicEnabled=!musicEnabled;setStored(festiveKey,{music:musicEnabled,reveal:revealEnabled});
  if(musicEnabled&&claimNarration(true))startMusic();else stopMusic();
  updateFestiveControls();
 };
 if(reveal)reveal.onclick=()=>{
  revealEnabled=!revealEnabled;setStored(festiveKey,{music:musicEnabled,reveal:revealEnabled});
  if(!revealEnabled)stopReveal();updateFestiveControls();
 };
}
function ownsNarration(){return !document.hidden&&(!narrationStorage||getStored(narrationOwnerKey)?.id===narratorId)}
function claimNarration(manual=false){
 if(!canNarrate||document.hidden)return false;
 if(!narrationStorage)return true;
 const owner=getStored(narrationOwnerKey);
 if(!manual&&owner?.id!==narratorId&&owner?.until>Date.now())return false;
 setStored(narrationOwnerKey,{id:narratorId,until:Date.now()+ownerTtl});
 return ownsNarration();
}
function finishNarration(generation){
 if(generation!==speechGeneration)return;
 activeSpeech=null;activeAudio=null;setNarrating(false);
 const release=releasePlayback;releasePlayback=null;release?.();
}
function stopNarration(){
 speechGeneration++;
 const utterance=activeSpeech;activeSpeech=null;
 if(utterance){utterance.onend=null;utterance.onerror=null;try{speech?.cancel()}catch{}}
 const audio=activeAudio;activeAudio=null;
 if(audio){audio.onended=null;audio.onerror=null;silenceAudio(audio)}
 setNarrating(false);
 const release=releasePlayback;releasePlayback=null;release?.();
}
function releaseNarrationOwner(){
 stopMusic();stopReveal();stopNarration();
 if(narrationStorage&&getStored(narrationOwnerKey)?.id===narratorId)setStored(narrationOwnerKey,null);
}
function narrationCurrent(generation){return generation===speechGeneration&&ownsNarration()}
function narrationText(s){
 if(s.phase==='round_intro'){const r=s.rounds[s.question.r];return 'Round '+(s.question.r+1)+'. '+r.name+'. '+r.instructions+' '+r.count+' questions.'}
 const q=s.question;
 if(!q)return '';
 let text=s.deckVersion===2&&q.img?q.q:'Question '+(s.index+1)+'. '+q.q;
 if(q.mix){
  // Read each scrambled letter, preserving the groups shown on screen.
  const groups=q.mix.trim().split(/\s+/).map(group=>Array.from(group).join(', '));
  text+=' The letters are: '+groups.join('. Next group: ')+'.';
 }
 return text;
}
async function recordedVoice(index,generation,voice,kind='question'){
 if(typeof Audio!=='function'||!narrationCurrent(generation)){finishNarration(generation);return}
 try{
  const data=await request('/api/host/voice',{code,index,voice,kind},true);
  if(!narrationCurrent(generation)){finishNarration(generation);return}
  // Never silently substitute the previous voice if the chosen recording fails.
  if(data.voice!==voice)throw new Error('Wrong narration voice');
  const a=new Audio('data:audio/mpeg;base64,'+data.audio);activeAudio=a;
  a.onended=()=>finishNarration(generation);
  a.onerror=()=>{if(narrationCurrent(generation)){stopNarration();toast('Voice playback could not start. Use Read again or check your device audio settings.')}};
  await a.play();
  if(narrationCurrent(generation))toast(voice==='santa'?'🎅 Santa is reading the question.':'Playing recorded quiz narration.');
 }catch(e){if(narrationCurrent(generation)){stopNarration();toast(e.message==='Device voice unavailable; select Santa for recorded audio.'?e.message:'Voice playback could not start. Use Read again or check your device audio settings.')}else finishNarration(generation)}
}
function speakHost(text,manual=false){
 if(!canNarrate||!text||!claimNarration(manual))return;
 if(state?.phase==='question'&&state.question?.emoji&&selectedVoice==='santa'){toast('This is a visual round. Guess the film from the emojis on screen.');return}
 stopReveal();stopNarration();setNarrating(true);
 const generation=speechGeneration,kind=state?.phase==='round_intro'?'round_intro':'question',index=['question','round_intro'].includes(state?.phase)?state.index:-1,voiceChoice=selectedVoice;
 const launch=()=>{
  if(!narrationCurrent(generation)){finishNarration(generation);return}
  // A single chosen playback path: Santa never uses browser speech.
  if(voiceChoice==='santa'){recordedVoice(index,generation,'santa',kind);return}
  const fallback=()=>{if(narrationCurrent(generation))recordedVoice(index,generation,'standard',kind);else finishNarration(generation)};
  if(!speech||!speech.getVoices().length){fallback();return}
  try{
   const utterance=new window.SpeechSynthesisUtterance(text);
   utterance.lang='en-GB';utterance.rate=0.93;utterance.pitch=1;utterance.volume=1;
   const voices=speech.getVoices();
   const voice=voices.find(v=>v.lang.toLowerCase()==='en-gb'&&v.localService)||voices.find(v=>v.lang.toLowerCase()==='en-gb')||voices.find(v=>v.lang.toLowerCase().startsWith('en-'));
   if(voice){utterance.voice=voice;utterance.lang=voice.lang}
   activeSpeech=utterance;
   utterance.onend=()=>finishNarration(generation);
   utterance.onerror=e=>{
    if(!narrationCurrent(generation)){finishNarration(generation);return}
    activeSpeech=null;
    if(e.error==='interrupted'||e.error==='canceled'){finishNarration(generation);return}
    // Cancel failed browser speech before trying its recorded fallback.
    utterance.onend=null;utterance.onerror=null;
    try{speech.cancel()}catch{}
    fallback();
   };
   speech.speak(utterance);
  }catch{
   try{speech?.cancel()}catch{}
   activeSpeech=null;fallback();
  }
 };
 // Native origin-wide lock prevents even simultaneous starts in two visible windows.
 // The ownership lease also protects browsers without Web Locks.
 if(navigator.locks?.request){
  navigator.locks.request('hf-quiz-exclusive-narration',async()=>{
   if(!narrationCurrent(generation))return;
   await new Promise(resolve=>{releasePlayback=resolve;if(musicAudio&&musicAudio.volume>0.005)setTimeout(launch,210);else launch()});
  }).catch(()=>{if(narrationCurrent(generation)){stopNarration();toast('Voice playback could not start. Use Read again.')}});
 }else if(musicAudio&&musicAudio.volume>0.005)setTimeout(launch,210);else launch();
}
function syncNarration(s){
 if(role!=='host'||!canNarrate)return;
 const key=s.code+':'+s.index;
 if(s.phase==='round_intro'){
  if(lastNarratedIntro===key)return;
  lastNarratedIntro=key;lastNarratedQuestion='';stopReveal();stopNarration();
  if(readAloud)speakHost(narrationText(s));
  return;
 }
 if(lastNarratedIntro){lastNarratedIntro='';stopNarration()}
 if(s.phase!=='question'){
  if(lastNarratedQuestion){
   const revealed=s.phase==='review'&&lastNarratedQuestion===key;
   lastNarratedQuestion='';stopNarration();
   if(revealed)playReveal();
  }
  return;
 }
 if(lastNarratedQuestion===key)return;
 stopReveal();lastNarratedQuestion=key;
 if(readAloud&&!s.closed&&!(s.question?.emoji&&selectedVoice==='santa'))speakHost(narrationText(s));
}
function voiceControls(s){
 if(!canNarrate)return '<span class="room-tag" title="Your browser does not offer text-to-speech.">Read aloud unavailable</span>';
 return '<select id="narration-voice" class="utility" aria-label="Quizmaster voice" title="Choose the quizmaster voice" style="color:inherit; background:#102c4a; max-width:160px"><option value="santa" '+(selectedVoice==='santa'?'selected':'')+'>🎅 Santa</option><option value="standard" '+(selectedVoice==='standard'?'selected':'')+'>Default voice</option></select><button id="toggle-narration" class="utility voice-toggle" aria-pressed="'+readAloud+'" title="Toggle automatic question narration">'+(readAloud?'🔊 Read aloud: On':'🔇 Read aloud: Off')+'</button><button id="repeat-narration" class="utility" title="'+(['question','round_intro'].includes(s.phase)?'Read the current screen again':'Check host audio before the quiz')+'">'+(['question','round_intro'].includes(s.phase)?'Read again':'Test voice')+'</button>';
}
function wireVoiceControls(s){
 if(!canNarrate)return;
 const toggle=$('toggle-narration'),repeat=$('repeat-narration'),selector=$('narration-voice');
 if(selector)selector.onchange=()=>{
  selectedVoice=selector.value==='standard'?'standard':'santa';
  setStored(narrationKey,{enabled:readAloud,voice:selectedVoice});
  stopNarration();
  if(readAloud&&(state?.phase==='round_intro'||state?.phase==='question'&&!state.closed))speakHost(narrationText(state),true);
 };
 if(toggle)toggle.onclick=()=>{
  readAloud=!readAloud;setStored(narrationKey,{enabled:readAloud,voice:selectedVoice});
  toggle.textContent=readAloud?'🔊 Read aloud: On':'🔇 Read aloud: Off';
  toggle.setAttribute('aria-pressed',String(readAloud));
  if(!readAloud){stopNarration();return}
  if(state?.phase==='round_intro'||state?.phase==='question'&&!state.closed)speakHost(narrationText(state),true);
  else speakHost('Automatic question narration is on.',true);
 };
 if(repeat)repeat.onclick=()=>{
  if(['question','round_intro'].includes(state?.phase))speakHost(narrationText(state),true);
  else speakHost('Welcome to Matt’s big Christmas Quiz 2026. The quizmaster voice is ready.',true);
 };
}

function toast(msg){const x=$('toast');x.textContent=msg;x.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>x.hidden=true,5000)}
const validCode=c=>/^[A-HJ-NP-Z2-9]{6}$/.test(c);
const joinUrl=()=>base+'?code='+encodeURIComponent(code);
const displayUrl=()=>base+'?role=display&code='+encodeURIComponent(code);
function saveLocation(){history.replaceState(null,'',base+'?'+(role==='player'?'':'role='+role+'&')+'code='+encodeURIComponent(code))}
async function request(path,body,auth=false){const headers={};if(body!==undefined)headers['Content-Type']='application/json';if(auth&&token){body={...(body||{}),sessionToken:token};headers['Content-Type']='application/json'}const response=await fetch(API+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});let data;try{data=await response.json()}catch{throw Object.assign(new Error('Could not contact the quiz. Try again.'),{status:response.status})}if(!response.ok)throw Object.assign(new Error(data.error||'Something went wrong.'),{status:response.status});return data}
function qrMarkup(url){try{const qr=qrcode(0,'M');qr.addData(url);qr.make();return qr.createSvgTag({cellSize:5,margin:20,scalable:true,title:'Scan to join Matt’s big Christmas Quiz 2026'})}catch{return '<p>Enter the room code or use the join link.</p>'}}
async function copyJoin(){try{await navigator.clipboard.writeText(joinUrl());toast('Join link copied')}catch{window.prompt('Copy this joining link:',joinUrl())}}
function setFooter(left,right){footer.className='footer';footer.innerHTML='<span>'+left+'</span>'+ (right||'')}
function resetRoom(){if(role==='host'){releaseNarrationOwner();lastNarratedQuestion='';lastNarratedIntro=''}clearTimeout(pollTimer);state=null;token='';renderKey='';code='';draft='';draftIndex=-1}
function showError(error){const el=$('form-error');if(el)el.textContent=error;else toast(error)}
function formPending(pending){const submit=app.querySelector('button[type=submit]');if(submit)submit.disabled=pending}
function renderHome(){
 const isHost=role==='host',isDisplay=role==='display';
 if(isDisplay){app.innerHTML='<section class="stage finish" style="--accent:var(--gold)"><h1>Enter the quiz room</h1><p>Use the display link from the quizmaster.</p><a class="primary" href="?role=host">Quizmaster</a></section>';return}
 app.innerHTML='<section class="live-home"><div class="hero"><p class="eyebrow"><span class="line"></span> The festive live quiz</p><h1 class="hero-title" aria-label="Matt&apos;s big Christmas Quiz 2026">Matt&apos;s big<br><em>Christmas</em><br>Quiz 2026</h1><p class="hero-desc">'+(isHost?'Create a live quiz room, display the joining QR code and guide your teams through the questions.':'Get your team name ready! Join on your phone, answer each question as it appears, and compete for the top spot.')+'</p><div class="hero-meta"><span><b>'+totalQuestions+'</b> questions</span><span><b>'+totalRounds+'</b> rounds</span><span><b>1</b> point per correct answer</span></div></div><aside class="form-panel"><h2>'+(isHost?'Create a quiz room':'Join the quiz')+'</h2><p>'+(isHost?'Enter the private quizmaster access code to host a new session.':'Enter the room code shown by your quizmaster and choose your player or team name.')+'</p><form id="entry-form" class="live-form">'+(isHost?'<div class="field"><label for="password">Quizmaster access code</label><input required id="password" type="password" autocomplete="current-password" placeholder="Enter your access code"></div><div class="field"><label for="timer">Time per question</label><select id="timer"><option value="0">Quizmaster controls timing</option><option value="15">15 seconds</option><option value="30">30 seconds</option><option value="45">45 seconds</option><option value="60">60 seconds</option><option value="90">90 seconds</option></select><span class="field-help">You can close answers early at any time.</span></div>':'<div class="field"><label for="room">Room code</label><input id="room" class="room-field" required maxlength="6" minlength="6" autocomplete="off" spellcheck="false" autocapitalize="characters" placeholder="ABC123" value="'+esc(code)+'"></div><div class="field"><label for="name">Player or team name</label><input id="name" required maxlength="32" minlength="2" autocomplete="nickname" placeholder="e.g. The Merry Makers"></div>')+'<p class="inline-error" id="form-error" role="alert"></p><button class="primary" type="submit">'+(isHost?'Create room':'Join quiz')+'</button></form><a class="back-link" href="'+(isHost?'./':'?role=host')+'">'+(isHost?'Joining as a player?':'Hosting the quiz?')+'</a></aside></section>';
 setFooter('Matt’s big Christmas Quiz 2026','<span>No app downloads required</span>');
 $('entry-form').onsubmit=async e=>{
  e.preventDefault();if(busy)return;busy=true;formPending(true);$('form-error').textContent='';
  try{
    if(isHost){const data=await request('/api/host/create',{password:$('password').value,timer:Number($('timer').value),deckVersion:2});code=data.code;token=data.token;setStored(hostKey,{code,token})}
    else {const entered=$('room').value.trim().toUpperCase(),name=$('name').value.trim();if(!validCode(entered))throw new Error('Enter the six-character room code shown on the screen.');const old=getStored(playerKey(entered));if(old?.token&&old.name?.toLocaleLowerCase('en-GB')===name.toLocaleLowerCase('en-GB')){code=entered;token=old.token}else{const data=await request('/api/join',{code:entered,name});code=data.code;token=data.token;setStored(playerKey(code),{code,token,name:data.name})}}
    saveLocation();state=null;renderKey='';app.innerHTML='<section class="stage waiting" style="--accent:var(--gold)"><div class="emoji">🎄</div><h1>Connecting to your room…</h1></section>';
    await refresh(true);
  }catch(err){showError(err.message);if($('entry-form'))formPending(false)}finally{busy=false;startPolling()}
 };
}
function qrPanel(){return '<div class="qr-panel"><h3>Scan with your phone camera</h3><div class="qr">'+qrMarkup(joinUrl())+'</div><div class="join-address">'+esc(new URL(base).host+new URL(base).pathname)+'</div></div>'}
function hostToolbar(s){return '<div class="host-toolbar"><div class="actions"><span class="room-tag">Room <b>'+esc(code)+'</b></span><span class="live-pill">Live session</span></div><div class="actions">'+voiceControls(s)+festiveControls()+'<button class="utility" id="copy-join">Copy join link</button><a class="utility" target="_blank" rel="noopener" href="'+esc(displayUrl())+'">Open projector</a><button class="utility" id="new-room">New room</button></div></div>'}
function headerProgress(s){return '<div class="host-progress"><div class="status-wrap"><div class="progress-label"><strong>'+esc(s.rounds[s.question.r].short)+' · Round '+(s.question.r+1)+' of '+s.rounds.length+'</strong><span>Question '+(s.index+1)+' / '+s.total+'</span></div><div class="progress" aria-hidden="true">'+Array.from({length:s.total},(_,i)=>'<span class="'+(i<s.index?'done':i===s.index?'current':'')+'"></span>').join('')+'</div></div>'+(s.phase==='question'?'<div class="timer-chip" id="question-timer" aria-label="Time left"></div>':'')+'</div>'}
function emojiClue(q){return q.emoji?'<div class="movie-emoji-clue" aria-label="Movie emoji clue">'+q.emoji.split(/\s+/).map(e=>'<span>'+esc(e)+'</span>').join('')+'</div>':''}
function roundIntroStage(s){
 const r=s.rounds[s.question.r],start=s.rounds.slice(0,s.question.r).reduce((n,x)=>n+x.count,0)+1,end=start+r.count-1;
 return '<section class="stage round-intro-stage" style="--accent:'+r.color+'"><p class="round-label">Round '+(s.question.r+1)+' of '+s.rounds.length+'</p><div class="round-intro-icon" aria-hidden="true">'+r.icon+'</div><h1>'+esc(r.name)+'</h1><p class="round-instructions">'+esc(r.instructions||r.detail)+'</p><span class="room-tag">'+r.count+' questions · Questions '+start+'–'+end+'</span></section>';
}
function currentStage(s,display=false){
 const q=s.question,r=s.rounds[q.r],review=s.phase==='review';
 const context='<div class="round-label"><span aria-hidden="true">'+r.icon+'</span><span>Round '+(q.r+1)+' of '+s.rounds.length+'</span><span class="sep">·</span>'+esc(r.name)+'</div><div class="question-no">'+(review?'Answer to question ':'Question ')+(s.index+1)+' of '+s.total+'</div>';
 const text=review?'<div class="answer-badge">✓ Correct answer · 1 point</div><div class="festive-reveal" style="color:#ffe59b;font-weight:800;font-size:clamp(1.15rem,2.3vw,1.8rem);margin:0.45em 0">🎄 Merry Christmas! 🎄</div><p class="answer-question">'+esc(q.mix?q.q+' '+q.mix:q.q)+'</p>'+emojiClue(q)+'<h1 class="answer-title">'+esc(s.answer.text)+'</h1>'+(s.answer.why?'<p class="explanation">'+esc(s.answer.why)+'</p>':'')+answerSources(s.answer):'<h1 class="question">'+esc(q.q)+'</h1>'+(q.mix?'<div class="anagram">'+esc(q.mix)+'</div>':'')+emojiClue(q)+'<p class="paper-prompt">'+(s.closed?'⌛ Time is up. Answers are closed.':'📱 Type and submit your answer on your phone')+'</p>';
 return headerProgress(s)+'<section class="stage live-stage '+(q.img?'photo-stage':'')+'" style="--accent:'+r.color+'"><div class="question-content">'+context+text+'</div>'+(q.img?'<figure class="photo-frame"><img alt="'+(review?esc(s.answer.text):'Celebrity photograph for question '+(s.index+1))+'" src="'+esc(q.img)+'"></figure>':'')+'</section>';
}
function answerSources(a){const c=a.credit;return a.source||c?'<div class="source">'+(a.source?'<a href="'+esc(a.source)+'" target="_blank" rel="noopener noreferrer">'+esc(a.sourceTitle)+'</a>':'')+(c?(a.source?' · ':'')+'Photo: <a href="'+esc(c.page)+'" target="_blank" rel="noopener noreferrer">'+esc(c.artist)+'</a> · <a href="'+esc(c.url)+'" target="_blank" rel="noopener noreferrer">'+esc(c.license)+'</a>':'')+'</div>':''}
function playerList(s){return '<section class="player-panel"><h2><b>'+s.count+'</b> '+(s.count===1?'player':'players')+' joined</h2><div class="player-pills">'+(s.names?.length?s.names.map(n=>'<span class="name-pill">'+esc(n)+'</span>').join(''):'<span class="empty">Waiting for players to join…</span>')+'</div></section>'}
function lobby(s){return '<section class="lobby-stage"><div><p class="eyebrow"><span class="line"></span> Matt&apos;s big Christmas Quiz 2026</p><h1>Gather your team!</h1><p class="lead">Scan the QR code or visit the joining page and enter this room code.</p><div class="room-code">'+esc(code)+'</div><span class="room-tag">'+s.total+' questions · '+s.rounds.length+' rounds</span></div>'+qrPanel()+'</section>'+playerList(s)}
function reviewTable(s){
 const answers=s.responses||[],marked=answers.filter(x=>x.answer!==null&&x.points===1).length;
 return '<div class="answer-summary"><h2>Review responses · '+marked+' correct</h2><span class="hint">'+s.submitted+' of '+s.count+' submitted</span></div><div class="marking-table">'+(answers.length?answers.map(row=>'<div class="marking-row"><div class="participant">'+esc(row.name)+'</div><div class="submitted-text">'+(row.answer===null?'<span class="not-submitted">No answer</span>':esc(row.answer)+(row.suggestion?' <small>Possible spelling variation</small>':''))+'</div>'+(row.answer===null?'<span class="not-submitted">0 pts</span>':'<div class="mark-actions"><button class="grade-btn correct '+(row.points===1?'active':'')+'" data-mark-id="'+esc(row.id)+'" data-points="1" aria-label="Award point to '+esc(row.name)+'">✓ 1 point</button><button class="grade-btn incorrect '+(row.points===0?'active':'')+'" data-mark-id="'+esc(row.id)+'" data-points="0" aria-label="Remove point from '+esc(row.name)+'">× 0</button></div>')+'</div>').join(''):'<div class="empty" style="padding:18px">Nobody joined this room.</div>')+'</div>';
}
function leaderboard(s){const finished=s.phase==='finished',r=s.rounds[s.question.r],leaders=s.leaders||[],winner=leaders[0],winners=winner?leaders.filter(p=>p.rank===1):[];const title=finished?(winners.length>1?'Joint winners!':winner?esc(winner.name)+' wins!':'Merry Christmas!'):'Round '+(s.question.r+1)+' leaderboard';
 return '<section class="rank-board"><p class="eyebrow"><span class="line"></span>'+(finished?'🏆 Final results':'🎄 '+esc(r.name)+' complete')+'</p><h1>'+title+'</h1><p class="hint">'+(finished?'Final scores out of '+s.total+'.':'Scores after '+(s.index+1)+' questions. Next round coming up!')+'</p><div class="rank-list">'+(leaders.length?leaders.map(p=>'<div class="rank-row '+(s.you?.id===p.id?'mine':'')+'"><div class="rank-pos">'+(p.rank===1?'🏆':p.rank)+'</div><div class="rank-name">'+esc(p.name)+(p.id===s.you?.id?' (you)':'')+'</div><div class="rank-score">'+p.score+' <small>pts</small></div></div>').join(''):'<p class="empty">No players have joined.</p>')+'</div></section>'
}
function renderHost(s){
 let body=hostToolbar(s),action='',hint='';
 if(s.phase==='lobby'){body+=lobby(s);action='Start quiz';hint='Ready when everyone has joined.'}
 else if(s.phase==='round_intro'){body+=roundIntroStage(s);action='Start round';hint='The timer starts when you show the first question.'}
 else if(s.phase==='question'){body+=currentStage(s);body+='<div class="player-panel answer-summary"><h2><b>'+s.submitted+'</b> / '+s.count+' answers received</h2><span class="hint">'+(s.closed?'Time is up':'Players submit once per question')+'</span></div>';action='Close & reveal answer';hint='Close submissions to reveal the correct answer.'}
 else if(s.phase==='review'){body+=currentStage(s)+reviewTable(s);action=s.index===s.total-1?'Show final results':s.index+1===s.rounds.slice(0,s.question.r+1).reduce((n,r)=>n+r.count,0)?'Show round leaderboard':'Next question';hint='Adjust any spelling variations before continuing.'}
 else{body+=leaderboard(s);if(s.phase==='leaderboard'){action='Start next round';hint='Give everyone a breather, then continue.'}else hint='Your quiz is complete. Thanks for playing!'}
 body+='<div class="live-controls"><span class="hint">'+hint+'</span>'+(action?'<button class="primary" id="host-next">'+action+'</button>':'<button class="primary" id="host-complete">Create another room</button>')+'</div>';
 app.innerHTML=body;
 wireVoiceControls(s);wireFestiveControls();
 $('copy-join').onclick=copyJoin;
 $('new-room').onclick=()=>{if(confirm('Leave this host room and create a new one? Players will not move to the new room automatically.')){setStored(hostKey,null);resetRoom();history.replaceState(null,'',base+'?role=host');renderHome()}};
 $('host-next')&&($('host-next').onclick=()=>actionHost(s.phase==='lobby'?'start':s.phase==='question'?'close':'advance'));
 $('host-complete')&&($('host-complete').onclick=()=>{setStored(hostKey,null);resetRoom();history.replaceState(null,'',base+'?role=host');renderHome()});
 app.querySelectorAll('[data-mark-id]').forEach(btn=>btn.onclick=()=>actionHost('mark',{playerId:btn.dataset.markId,points:Number(btn.dataset.points),index:s.index},btn));
 setFooter('Quizmaster · Answers protected','<span id="connection" class="connection"></span>');
}
function renderDisplay(s){
 app.innerHTML='<div class="host-toolbar"><span class="room-tag">Room <b>'+esc(code)+'</b></span><span class="live-pill">Live quiz</span></div>'+(s.phase==='lobby'?lobby(s):s.phase==='round_intro'?roundIntroStage(s):s.phase==='leaderboard'||s.phase==='finished'?leaderboard(s):currentStage(s,true)+(s.phase==='question'?'<div class="player-panel answer-summary"><h2><b>'+s.submitted+'</b> / '+s.count+' answers received</h2><span class="hint">'+(s.closed?'Time is up':'Waiting for submissions')+'</span></div>':''));
 setFooter('Matt’s big Christmas Quiz 2026','<span id="connection" class="connection"></span>');
}
function playerHeader(s){return '<div class="player-head"><span class="your-name">'+esc(s.you.name)+'</span><span class="room-tag">Room <b>'+esc(code)+'</b></span><span class="score-chip">Score <b>'+s.you.score+'</b></span></div>'}
function renderPlayer(s){
 if(draftIndex!==s.index){draft='';draftIndex=s.index}
 let content=playerHeader(s);
 if(s.phase==='lobby'){
  content+='<section class="stage waiting" style="--accent:var(--gold)"><span class="emoji">🎄</span><p class="eyebrow">You’re in!</p><h1>Welcome, '+esc(s.you.name)+'!</h1><p>You’ll see the first question when your quizmaster starts the game.</p><span class="room-tag">'+s.count+' '+(s.count===1?'player':'players')+' joined</span></section>';
 }else if(s.phase==='round_intro'){
  content+=roundIntroStage(s)+'<p class="paper-prompt">Waiting for the quizmaster to start the round…</p>';
 }else if(s.phase==='leaderboard'||s.phase==='finished'){
  content+=leaderboard(s);if(s.phase==='leaderboard')content+='<div class="player-panel">Waiting for the quizmaster to start the next round…</div>';else content+='<p class="paper-prompt">🎉 Your final score: '+s.you.score+' / '+s.total+'</p>';
 }else{
  const q=s.question,r=s.rounds[q.r],review=s.phase==='review';
  content+=headerProgress(s)+'<section class="stage player-stage" style="--accent:'+r.color+'"><div class="round-label">'+r.icon+' '+esc(r.name)+'</div><div class="question-no">Question '+(s.index+1)+' of '+s.total+'</div><h1 class="question">'+esc(q.q)+'</h1>'+(q.img?'<img class="player-photo" src="'+esc(q.img)+'" alt="'+(review?esc(s.answer.text):'Mystery celebrity')+'">':'')+(q.mix?'<div class="anagram">'+esc(q.mix)+'</div>':'')+emojiClue(q);
  if(review){
    content+='<div class="answer-badge">Correct answer</div><h2 class="answer-title">'+esc(s.answer.text)+'</h2>'+(s.answer.why?'<p class="explanation">'+esc(s.answer.why)+'</p>':'')+answerSources(s.answer)+(s.ownAnswer?'<div class="result-box '+(s.ownAnswer.points?'correct':'incorrect')+'"><strong>'+(s.ownAnswer.points?'✓ Correct! +1 point':'0 points · Quizmaster can review spelling')+'</strong><p>Your answer: '+esc(s.ownAnswer.text)+'</p></div>':'<div class="result-box">No answer submitted. 0 points.</div>')+'<p class="paper-prompt">Waiting for the next question…</p>'
  }else if(s.ownAnswer){
    content+='<div class="submitted-box"><b>✓ Answer submitted</b><div class="your-answer">'+esc(s.ownAnswer.text)+'</div><p>Waiting for the quizmaster to reveal the answer.</p></div>';
  }else if(s.closed){
    content+='<div class="result-box">⌛ Answers are closed. Wait for the quizmaster to reveal the answer.</div>';
  }else{
    content+='<form class="answer-box" id="answer-form"><label for="answer">Your answer</label><textarea id="answer" class="answer-input" required maxlength="180" rows="2" placeholder="Type your answer here" autocomplete="off" autocapitalize="sentences">'+esc(draft)+'</textarea><p class="inline-error" id="form-error" role="alert"></p><button class="primary" id="submit-answer" type="submit">Submit answer</button><span class="field-help">One submission per question.</span></form>';
  }
  content+='</section>'
 }
 app.innerHTML='<div class="player-shell">'+content+'<div class="player-footer"><span id="connection">Connected to quiz</span><button class="text-btn" id="leave">Leave room</button></div></div>';
 if($('answer'))$('answer').oninput=e=>{draft=e.target.value};
 if($('answer-form'))$('answer-form').onsubmit=async e=>{
  e.preventDefault();if(busy||!draft.trim())return;busy=true;formPending(true);
  try{const result=await request('/api/answer',{code,index:s.index,answer:draft},true);if(state&&state.index===s.index){state.ownAnswer={text:result.answer};renderKey='';renderPlayer(state)}await refresh(true)}
  catch(err){showError(err.message);formPending(false);await refresh(false)}finally{busy=false}
 };
 $('leave').onclick=()=>{if(confirm('Leave this room? Your submitted answers remain saved.')){setStored(playerKey(code),null);resetRoom();history.replaceState(null,'',base);renderHome()}};
 setFooter('', '');
}
async function actionHost(action,extra={},btn){
 if(busy||!state)return;busy=true;if(btn)btn.disabled=true;if($('host-next'))$('host-next').disabled=true;
 try{await request('/api/host/action',{code,action,revision:state.revision,...extra},true);await refresh(true)}
 catch(err){toast(err.message);await refresh(true)}finally{busy=false;if(btn)btn.disabled=false;if($('host-next'))$('host-next').disabled=false}
}
function keyOf(s){if(role==='player'&&s.phase==='question')return JSON.stringify([s.phase,s.index,s.closed,s.ownAnswer,s.you]);const {serverTime,...other}=s;return JSON.stringify(other)}
function updateTimer(){
 const el=$('question-timer');if(!el||!state)return;
 if(!state.deadline){el.textContent='Host paced';el.classList.remove('danger');return}
 const left=Math.max(0,Math.ceil((state.deadline-(Date.now()+offset))/1000));
 el.textContent=left?Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):'Time’s up';el.classList.toggle('danger',left<=10);
 if(left===0&&role==='player'&&$('submit-answer'))$('submit-answer').disabled=true;
}
function updateConnection(){const c=$('connection');if(c){c.textContent=connectionLost?'Connection lost · retrying…':role==='player'?'Connected to quiz':'';c.classList.toggle('connection',connectionLost)}}
function renderState(s,force=false){const key=keyOf(s);if(key!==renderKey||force){renderKey=key;if(role==='host')renderHost(s);else if(role==='display')renderDisplay(s);else renderPlayer(s)}syncNarration(s);updateTimer();updateConnection()}
async function refresh(force=false){
 if(polling||!code||(role!=='display'&&!token))return;
 polling=true;const room=code,currentToken=token;
 try{const s=role==='display'?await request('/api/state?code='+encodeURIComponent(room)+'&role=display'):await request('/api/state',{code:room,role},true);if(room!==code||currentToken!==token)return;offset=s.serverTime-Date.now();connectionLost=false;state=s;renderState(s,force)}
 catch(err){if(room!==code||currentToken!==token)return;if(err.status===401||err.status===404){connectionLost=false;toast(err.message);if(role==='host')setStored(hostKey,null);else if(role==='player')setStored(playerKey(room),null);resetRoom();code=role==='player'?room:'';renderHome()}else{connectionLost=true;updateConnection();if(!state){app.innerHTML='<section class="stage waiting" style="--accent:var(--gold)"><h1>Connecting…</h1><p>Unable to reach the quiz. Retrying automatically.</p></section>'}}}
 finally{polling=false}
}
function startPolling(){clearTimeout(pollTimer);if(code&&(role==='display'||token)){pollTimer=setTimeout(async()=>{await refresh();startPolling()},role==='display'?2200:2500)}}
$('lights').innerHTML=Array.from({length:23},()=>'<span class="light"></span>').join('');
$('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen()}catch{}};
document.addEventListener('fullscreenchange',()=>{$('fullscreen').setAttribute('aria-label',document.fullscreenElement?'Exit full screen':'Enter full screen')});
document.body.classList.toggle('display-mode',role==='display');document.body.classList.toggle('player-mode',role==='player');
if(role==='host'){const saved=getStored(hostKey);if(saved?.token&&validCode(saved.code)&&(!code||code===saved.code)){code=saved.code;token=saved.token;saveLocation()}}
if(role==='player'&&validCode(code)){const saved=getStored(playerKey(code));if(saved?.token)token=saved.token}
if(role==='display'&&!validCode(code))code='';
if(code&&(role==='display'||token)){app.innerHTML='<section class="stage waiting" style="--accent:var(--gold)"><h1>Connecting to your room…</h1></section>';refresh(true).then(startPolling)}else renderHome();
timer=setInterval(updateTimer,250);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){if(role==='host')releaseNarrationOwner()}
 else refresh();
});
if(role==='host'){
 window.addEventListener('pagehide',releaseNarrationOwner);
 // A host gesture unlocks music for browsers that require interaction. No music on phones or the projector.
 document.addEventListener('click',e=>{
  if(!state||document.hidden)return;
  if(claimNarration(true)&&!e.target?.closest?.('#toggle-music'))startMusic();
 },true);
 window.addEventListener('storage',e=>{
  if(e.key===narrationOwnerKey&&getStored(narrationOwnerKey)?.id!==narratorId){stopMusic();stopReveal();stopNarration()}
  if(e.key===festiveKey){const saved=getStored(festiveKey);musicEnabled=saved?.music!==false;revealEnabled=saved?.reveal!==false;if(!musicEnabled)stopMusic();if(!revealEnabled)stopReveal();updateFestiveControls()}
  if(e.key===narrationKey){
   const settings=getStored(narrationKey);
   const nextVoice=settings?.voice==='standard'?'standard':'santa',nextEnabled=settings?.enabled!==false;
   if(selectedVoice!==nextVoice||readAloud!==nextEnabled)stopNarration();
   selectedVoice=nextVoice;readAloud=nextEnabled;
   const selector=$('narration-voice'),toggle=$('toggle-narration');
   if(selector)selector.value=selectedVoice;
   if(toggle){toggle.textContent=readAloud?'🔊 Read aloud: On':'🔇 Read aloud: Off';toggle.setAttribute('aria-pressed',String(readAloud))}
  }
 });
 setInterval(()=>{
  if(narrationStorage&&ownsNarration())setStored(narrationOwnerKey,{id:narratorId,until:Date.now()+ownerTtl});
 },5000);
}
