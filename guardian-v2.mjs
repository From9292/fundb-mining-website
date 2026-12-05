import { Client, Account, Functions } from 'https://cdn.jsdelivr.net/npm/appwrite@17.0.0/+esm';

const ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
const PROJECT = '6aedc1580001af2161b0';
const GUARDIAN_FUNCTION_ID = '6b0d53c10029895d1da0';
const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT);
const account = new Account(client);
const functions = new Functions(client);
const $ = id => document.getElementById(id);
const COUNTRY_CODES = 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GI GL GM GN GP GQ GR GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK'.split(' ');
function countryFlag(code) {
  return String.fromCodePoint(...code.toUpperCase().split('').map(char => 127397 + char.charCodeAt(0)));
}
function populateCountries() {
  const select = $('guardianCountry');
  if (!select) return;
  let displayNames = null;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      displayNames = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' });
    }
  } catch (_) {}
  const options = COUNTRY_CODES.map(code => {
    const option = document.createElement('option');
    option.value = code;
    let label = code;
    try { label = displayNames?.of(code) || code; } catch (_) {}
    option.textContent = countryFlag(code) + ' ' + label;
    return option;
  }).sort((a, b) => a.textContent.localeCompare(b.textContent));
  const placeholder = select.options[0] || new Option('Select country', '');
  select.replaceChildren(placeholder, ...options);
}
populateCountries();
try { if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.addEventListener?.('voiceschanged', () => speechSynthesis.getVoices()); } } catch (_) {}
// Guardian prepares a country task locally; paid AI is not required in zero-cost mode.
const HISTORY_KEY = 'fundb_guardian_v2_history';
const INDEX_KEY = 'fundb_guardian_v2_task_index';
let activeQuestion = null;
let currentCountry = '';
let currentCountryConfirmation = null;
let currentWord = '';
let currentSentenceChallengeToken = '';
let realtimePeer = null;
let realtimeStream = null;
let realtimeAudio = null;
let realtimeChannel = null;
let countryConfirmed = false;
let currentAffairsVerified = false;
let currentAffairsPasses = 0;
let sentenceVerified = false;
let activeUserId = '';
const historyKey = () => HISTORY_KEY + ':' + activeUserId;
const indexKey = () => INDEX_KEY + ':' + activeUserId;

function status(message, bad = false) {
  const el = $('guardianStatus');
  if (!el) return;
  el.textContent = message;
  el.style.color = bad ? '#ff9b9b' : '#d7c58f';
}
function setText(id, value) { const el = $(id); if (el) el.textContent = value; }
function getHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(historyKey()) || '[]');
    return Array.isArray(value) ? value.filter(x => typeof x === 'string').slice(-30) : [];
  } catch (_) { return []; }
}
function getTaskIndex() {
  try {
    const n = Number(localStorage.getItem(indexKey()) || '1');
    return Number.isInteger(n) && n >= 1 && n <= 301 ? n : 1;
  } catch (_) { return 1; }
}
function saveQuestion(question) {
  const list = getHistory();
  list.push(question);
  try {
    localStorage.setItem(historyKey(), JSON.stringify(list.slice(-30)));
  } catch (_) {}
}
function advanceTaskIndex() {
  try {
    const next = getTaskIndex() >= 300 ? 1 : getTaskIndex() + 1;
    localStorage.setItem(indexKey(), String(next));
  } catch (_) {}
}
function stopTimer() {}
const COUNTRY_SPEECH_LOCALES = {
  NG:'en-NG', GH:'en-GH', KE:'en-KE', ZA:'en-ZA', UG:'en-UG', TZ:'sw-TZ', RW:'rw-RW', ET:'am-ET',
  US:'en-US', GB:'en-GB', IE:'en-IE', CA:'en-CA', AU:'en-AU', NZ:'en-NZ', IN:'hi-IN', PK:'ur-PK',
  BD:'bn-BD', LK:'si-LK', NP:'ne-NP', CN:'zh-CN', TW:'zh-TW', HK:'zh-HK', JP:'ja-JP', KR:'ko-KR',
  TH:'th-TH', VN:'vi-VN', ID:'id-ID', MY:'ms-MY', SG:'en-SG', PH:'fil-PH', KH:'km-KH', LA:'lo-LA',
  FR:'fr-FR', BE:'fr-BE', CH:'de-CH', DE:'de-DE', AT:'de-AT', ES:'es-ES', MX:'es-MX', AR:'es-AR',
  CL:'es-CL', CO:'es-CO', PE:'es-PE', BR:'pt-BR', PT:'pt-PT', IT:'it-IT', NL:'nl-NL', SE:'sv-SE',
  NO:'nb-NO', DK:'da-DK', FI:'fi-FI', IS:'is-IS', PL:'pl-PL', CZ:'cs-CZ', SK:'sk-SK', HU:'hu-HU',
  RO:'ro-RO', BG:'bg-BG', GR:'el-GR', RU:'ru-RU', UA:'uk-UA', TR:'tr-TR', IL:'he-IL', SA:'ar-SA',
  AE:'ar-AE', EG:'ar-EG', MA:'ar-MA', DZ:'ar-DZ', TN:'ar-TN', IR:'fa-IR', IQ:'ar-IQ', JO:'ar-JO',
  LB:'ar-LB', SY:'ar-SY', YE:'ar-YE', QA:'ar-QA', KW:'ar-KW', BH:'ar-BH', OM:'ar-OM',
  SN:'fr-SN', CI:'fr-CI', CM:'fr-CM', CD:'fr-CD', CG:'fr-CG', GA:'fr-GA', ML:'fr-ML', NE:'fr-NE',
  BF:'fr-BF', TG:'fr-TG', BJ:'fr-BJ', MG:'fr-MG', MU:'en-MU', ZM:'en-ZM', ZW:'en-ZW', MW:'en-MW',
  BW:'en-BW', LS:'en-LS', SZ:'en-SZ', NA:'en-NA', GM:'en-GM', SL:'en-SL', LR:'en-LR',
  CU:'es-CU', DO:'es-DO', GT:'es-GT', HN:'es-HN', SV:'es-SV', NI:'es-NI', CR:'es-CR', PA:'es-PA',
  UY:'es-UY', PY:'es-PY', BO:'es-BO', EC:'es-EC', VE:'es-VE', PR:'es-PR',
  AO:'pt-AO', MZ:'pt-MZ', CV:'pt-CV', GW:'pt-GW', TL:'pt-TL'
};

/* Complete the country/territory list: every selectable ISO region must resolve
   to a supported confirmation language instead of falling into an English-only
   "not configured" state. */
Object.assign(COUNTRY_SPEECH_LOCALES, {
  AD:'ca-AD', AF:'fa-AF', AG:'en-AG', AI:'en-AI', AL:'sq-AL', AM:'hy-AM', AQ:'en-AQ',
  AS:'sm-AS', AW:'nl-AW', AX:'sv-AX', AZ:'az-AZ', BA:'bs-BA', BI:'fr-BI', BL:'fr-BL',
  BM:'en-BM', BN:'ms-BN', BQ:'nl-BQ', BS:'en-BS', BT:'dz-BT', BV:'nb-BV', BY:'ru-BY',
  BZ:'en-BZ', CC:'en-CC', CF:'fr-CF', CK:'en-CK', CW:'nl-CW', CX:'en-CX', CY:'el-CY',
  DJ:'fr-DJ', DM:'en-DM', EE:'et-EE', EH:'ar-EH', ER:'ti-ER', FJ:'en-FJ', FK:'en-FK',
  FM:'en-FM', FO:'da-FO', GD:'en-GD', GE:'ka-GE', GF:'fr-GF', GG:'en-GG', GI:'en-GI',
  GL:'da-GL', GN:'fr-GN', GP:'fr-GP', GQ:'es-GQ', GU:'en-GU', GY:'en-GY', HM:'en-HM',
  HR:'hr-HR', HT:'ht-HT', IM:'en-IM', IO:'en-IO', JE:'en-JE', JM:'en-JM', KG:'ky-KG',
  KI:'en-KI', KM:'ar-KM', KN:'en-KN', KP:'ko-KP', KY:'en-KY', KZ:'kk-KZ', LC:'en-LC',
  LI:'de-LI', LT:'lt-LT', LU:'fr-LU', LV:'lv-LV', LY:'ar-LY', MC:'fr-MC', MD:'ro-MD',
  ME:'sr-ME', MF:'fr-MF', MH:'en-MH', MK:'mk-MK', MM:'my-MM', MN:'mn-MN', MO:'zh-MO',
  MP:'en-MP', MQ:'fr-MQ', MR:'ar-MR', MS:'en-MS', MT:'mt-MT', MV:'dv-MV', NC:'fr-NC',
  NF:'en-NF', NR:'en-NR', NU:'en-NU', PF:'fr-PF', PG:'en-PG', PH:'fil-PH', PM:'fr-PM',
  PN:'en-PN', PS:'ar-PS', PW:'en-PW', RE:'fr-RE', RS:'sr-RS', SB:'en-SB', SC:'en-SC',
  SD:'ar-SD', SH:'en-SH', SI:'sl-SI', SJ:'nb-SJ', SM:'it-SM', SO:'so-SO', SR:'nl-SR',
  SS:'en-SS', ST:'pt-ST', SX:'nl-SX', TC:'en-TC', TK:'en-TK', TM:'tk-TM', TO:'to-TO',
  TT:'en-TT', TV:'en-TV', UM:'en-UM', UZ:'uz-UZ', VA:'it-VA', VC:'en-VC', VG:'en-VG',
  VI:'en-VI', VU:'fr-VU', WF:'fr-WF', WS:'sm-WS', YT:'fr-YT', XK:'sq-XK',
  BB:'en-BB', PH:'fil-PH', TD:'fr-TD', TF:'fr-TF', TJ:'tg-TJ'
});

function selectedSpeechLocale() {
  // Never substitute the phone's unrelated language for the user's selected country.
  return COUNTRY_SPEECH_LOCALES[currentCountry] || null;
}
const COUNTRY_CONFIRMATION_TEMPLATES = {
  en: name => `You have selected ${name} as your country.`,
  fr: name => `Vous avez sélectionné ${name} comme pays.`,
  es: name => `Has seleccionado ${name} como tu país.`,
  de: name => `Sie haben ${name} als Ihr Land ausgewählt.`,
  pt: name => `Você selecionou ${name} como seu país.`,
  it: name => `Hai selezionato ${name} come tuo Paese.`,
  nl: name => `Je hebt ${name} als jouw land geselecteerd.`,
  sw: name => `Umechagua ${name} kama nchi yako.`,
  ar: name => `لقد اخترت ${name} كبلدك.`,
  hi: name => `आपने ${name} को अपने देश के रूप में चुना है।`,
  ur: name => `آپ نے ${name} کو اپنے ملک کے طور پر منتخب کیا ہے۔`,
  bn: name => `আপনি ${name} আপনার দেশ হিসেবে নির্বাচন করেছেন।`,
  zh: name => `您已选择${name}作为您的国家。`,
  ja: name => `${name}を国として選択しました。`,
  ko: name => `${name}을(를) 국가로 선택했습니다.`,
  ru: name => `Вы выбрали ${name} в качестве своей страны.`,
  tr: name => `${name} ülkeniz olarak seçtiniz.`,
  id: name => `Anda telah memilih ${name} sebagai negara Anda.`,
  ms: name => `Anda telah memilih ${name} sebagai negara anda.`,
  th: name => `คุณเลือก${name}เป็นประเทศของคุณแล้ว`,
  vi: name => `Bạn đã chọn ${name} làm quốc gia của mình.`,
  fa: name => `شما ${name} را به‌عنوان کشور خود انتخاب کرده‌اید.`,
  he: name => `בחרת ב-${name} כמדינה שלך.`,
  el: name => `Έχετε επιλέξει τη χώρα ${name}.`,
  pl: name => `Wybrano ${name} jako Twój kraj.`,
  uk: name => `Ви вибрали ${name} як свою країну.`,
  ne: name => `तपाईंले ${name} लाई आफ्नो देशको रूपमा चयन गर्नुभएको छ।`,
  si: name => `ඔබ ${name} ඔබේ රට ලෙස තෝරාගෙන ඇත.`,
  am: name => `እንደ አገርዎ ${name} መርጠዋል።`,
  fil: name => `Pinili mo ang ${name} bilang iyong bansa.`,
  cs: name => `Vybrali jste ${name} jako svou zemi.`,
  sv: name => `Du har valt ${name} som ditt land.`,
  da: name => `Du har valgt ${name} som dit land.`,
  nb: name => `Du har valgt ${name} som landet ditt.`,
  fi: name => `Olet valinnut maan ${name}.`,
  ro: name => `Ați selectat ${name} ca țara dumneavoastră.`,
  hu: name => `${name} országot választotta.`,
  bg: name => `Избрахте ${name} за своя държава.`,
  hr: name => `Odabrali ste ${name} kao svoju državu.`,
  sr: name => `Изабрали сте ${name} као своју земљу.`,
  sk: name => `Vybrali ste ${name} ako svoju krajinu.`,
  sl: name => `Izbrali ste ${name} za svojo državo.`,
  lt: name => `Pasirinkote ${name} kaip savo šalį.`,
  lv: name => `Jūs izvēlējāties ${name} kā savu valsti.`,
  et: name => `Valisite oma riigiks ${name}.`,
  ca: name => `Has seleccionat ${name} com a país.`,
  af: name => `Jy het ${name} as jou land gekies.`,
  zu: name => `Ukhethe i-${name} njengezwe lakho.`,
  xh: name => `Ukhethe i-${name} njengelizwe lakho.`,
  sq: name => `Keni zgjedhur ${name} si vendin tuaj.`,
  hy: name => `Դուք ընտրել եք ${name}-ը որպես ձեր երկիր։`,
  sm: name => `Ua e filifilia ${name} e fai ma ou atunuu.`,
  az: name => `${name} ölkəniz kimi seçildi.`,
  bs: name => `Odabrali ste ${name} kao svoju državu.`,
  dz: name => `ཁྱེད་ཀྱིས་ ${name} རང་ཉིད་ཀྱི་རྒྱལ་ཁབ་སྦེ་གདམ་ཁ་བྱས་ཡོད།`,
  et: name => `Olete valinud riigiks ${name}.`,
  ti: name => `ን${name} ከም ሃገርካ መሪጽካዮ።`,
  ka: name => `${name} თქვენს ქვეყნად აირჩიეთ.`,
  ht: name => `Ou chwazi ${name} kòm peyi ou.`,
  ky: name => `Сиз ${name} өлкөсүн тандадыңыз.`,
  kk: name => `Сіз ${name} елін таңдадыңыз.`,
  mk: name => `Ја избравте ${name} за ваша земја.`,
  my: name => `သင်သည် ${name} ကို သင့်နိုင်ငံအဖြစ် ရွေးချယ်ထားသည်။`,
  mn: name => `Та ${name}-ийг өөрийн улс болгон сонголоо.`,
  mt: name => `Għażilt lil ${name} bħala pajjiżek.`,
  dv: name => `ތިބާ ${name} ތިބާގެ ޤައުމުކަމަށް ހޮވިއްޖެ.`,
  so: name => `Waxaad ${name} u dooratay dalkaaga.`,
  tk: name => `${name} döwletini öz ýurduňyz hökmünde saýladyňyz.`,
  to: name => `Kuó ke fili ʻa e ${name} ko ho fonua.`,
  uz: name => `Siz ${name} davlatini mamlakatingiz sifatida tanladingiz.`,
  rw: name => `Wahisemo ${name} nk'igihugu cyawe.`,
  km: name => `អ្នកបានជ្រើសរើស ${name} ជាប្រទេសរបស់អ្នក។`,
  lo: name => `ທ່ານໄດ້ເລືອກ ${name} ເປັນປະເທດຂອງທ່ານ.`,
  is: name => `Þú hefur valið ${name} sem land þitt.`,
  tg: name => `Шумо ${name}-ро ҳамчун кишвари худ интихоб кардед.`
};
function countryConfirmationText(countryCode) {
  const locale = COUNTRY_SPEECH_LOCALES[countryCode] || 'en';
  let name = countryCode;
  try { name = new Intl.DisplayNames([locale], { type: 'region' }).of(countryCode) || countryCode; } catch (_) {}
  const language = locale.split('-')[0].toLowerCase();
  const template = COUNTRY_CONFIRMATION_TEMPLATES[language];
  // Every country code is covered by the verified locale/template tables. Keep
  // a visible safe English fallback only for an unexpected future ISO code.
  const translated = typeof template === 'function';
  return { text: translated ? template(name) : `You have selected ${name} as your country.`, language: translated ? language : 'en', translated, name, locale };
}

function resolveCountryConfirmation(countryCode) {
  // Use the bundled, reviewed locale/template table first. This path is fully
  // offline and must never depend on OpenAI API credits or network access.
  const local = countryConfirmationText(countryCode);
  return {
    ...local,
    country: countryCode,
    translationError: local.translated ? null : 'A local translation is not available for this country yet.'
  };
}
function speak(text, onEnd, localeOverride) {
  const spokenText = String(text || '').trim();
  const transcript = $('guardianSpeechText');
  if (transcript && spokenText) transcript.textContent = spokenText;
  let completed = false;
  const finish = () => {
    if (completed) return;
    completed = true;
    if (typeof onEnd === 'function') onEnd();
  };
  if (!spokenText) { finish(); return; }
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    if (transcript) transcript.textContent += '\nVoice playback is not supported in this browser. The text remains available to read.';
    status('Your browser does not provide speech playback. You can read the displayed instruction or use another supported browser.', true);
    finish();
    return;
  }
  try {
    const locale = localeOverride || selectedSpeechLocale();
    if (!locale) {
      if (transcript) transcript.textContent += '\nA voice language has not been configured for the selected country. The text remains available to read.';
      status('The selected country voice is not configured yet. The instruction is shown on screen.', true);
      finish();
      return;
    }
    // Android Chrome may return an empty voice list until its speech engine finishes loading.
    // In that case, setting utterance.lang lets the browser request the selected locale itself.
    const voices = speechSynthesis.getVoices ? speechSynthesis.getVoices() : [];
    const language = locale.toLowerCase().split('-')[0];
    const exactVoice = voices.find(voice => voice.lang.toLowerCase() === locale.toLowerCase());
    const languageVoice = voices.find(voice => voice.lang.toLowerCase().startsWith(language + '-'));
    const matchingVoice = exactVoice || languageVoice || null;
    if (voices.length && !matchingVoice) {
      // Older Android installs may have voices, but none for the selected locale.
      // Use the system default voice as a compatibility fallback rather than
      // stopping playback; keep the requested locale on the utterance itself.
    }
    if (!exactVoice && matchingVoice && transcript) {
      transcript.textContent += '\nThe exact regional voice (' + locale + ') is unavailable. Using an installed ' + language.toUpperCase() + ' voice; its regional accent may differ.';
    }
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = matchingVoice?.lang || locale;
    if (matchingVoice) utterance.voice = matchingVoice;
    utterance.rate = 0.92;
    utterance.pitch = 1;
    utterance.onstart = () => status('Guardian is speaking the instruction aloud.');
    utterance.onend = () => { status('Voice instruction finished. You can replay it at any time.'); finish(); };
    utterance.onerror = event => {
      if (transcript) transcript.textContent += '\nThe device speech engine could not play this instruction (' + (event?.error || 'playback error') + '). The text remains visible.';
      status('Voice playback failed on this device. Tap Play again or read the displayed text.', true);
      finish();
    };
    speechSynthesis.speak(utterance);
    // Some Android browsers leave the speech queue paused after an earlier interruption.
    if (typeof speechSynthesis.resume === 'function') speechSynthesis.resume();
  } catch (error) {
    if (transcript) transcript.textContent += '\nVoice playback could not start. The text remains visible.';
    status('Could not start device speech playback. Tap Play again or read the displayed text.', true);
    finish();
  }
}
function renderSources(container, sources) {
  container.replaceChildren();
  for (const source of (Array.isArray(sources) ? sources : [])) {
    if (!source || typeof source.url !== 'string' || !/^https:\/\//i.test(source.url)) continue;
    const link = document.createElement('a');
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = source.title || source.url;
    link.style.cssText = 'display:block;color:#ffdc79;margin:6px 0;overflow-wrap:anywhere';
    container.append(link);
  }
}
async function callGuardian(action, data = {}) {
  let user;
  try {
    user = await account.get();
  } catch (error) {
    const detail = error?.message ? ': ' + error.message : '';
    throw new Error('Guardian could not reach Appwrite during the FundB sign-in check (account.get). Check the registered Web platform, project ID, endpoint, and browser connection' + detail);
  }
  if (!user || !user.$id) throw new Error('Sign in to your existing FundB account before using Guardian.');
  activeUserId = user.$id;
  let execution;
  try {
    execution = await functions.createExecution(
      GUARDIAN_FUNCTION_ID,
      JSON.stringify({ action, ...data }),
      false,
      '/',
      'POST'
    );
  } catch (error) {
    const detail = error?.message ? ': ' + error.message : '';
    throw new Error('FundB sign-in succeeded, but the browser could not reach the Guardian Function (functions.createExecution). Check the Guardian Function deployment and Appwrite platform CORS settings' + detail);
  }
  let result = {};
  try { result = execution.responseBody ? JSON.parse(execution.responseBody) : {}; }
  catch (_) { throw new Error('Guardian returned an unreadable response.'); }
  if (execution.responseStatusCode < 200 || execution.responseStatusCode >= 300 || !result.ok) {
    const diagnostic = result.code ? ' (' + result.code + (result.stage ? ' · ' + result.stage : '') + (result.serviceStatus ? ' / HTTP ' + result.serviceStatus : '') + (result.service ? ' · ' + result.service : '') + (result.providerCode ? ' · provider: ' + result.providerCode : '') + (result.providerType ? ' · type: ' + result.providerType : '') + (result.requestId ? ' · request: ' + result.requestId : '') + ')' : '';
    throw new Error((result.message || 'Guardian could not complete this request.') + diagnostic);
  }
  return result;
}
function speechInput(targetId, buttonId) {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const button = $(buttonId);
  if (!SpeechRecognition) {
    status('Speech recognition is not available in this browser. You can type your answer instead.', true);
    return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = selectedSpeechLocale() || navigator.language || 'en-US';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  button.disabled = true;
  status('Listening… speak clearly, then wait for your answer to appear.');
  recognition.onresult = event => {
    const text = event.results?.[0]?.[0]?.transcript || '';
    $(targetId).value = text;
    status('Your spoken answer was captured. Review it and submit when ready.');
  };
  recognition.onerror = () => status('Microphone input did not complete. You can type your answer instead.', true);
  recognition.onend = () => { button.disabled = false; };
  try { recognition.start(); } catch (_) { button.disabled = false; status('Could not start microphone input. Check browser permission.', true); }
}

async function startRealtimeVoice() {
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    throw new Error('Live voice is not supported by this browser. You can still type or use device speech input.');
  }
  $('guardianVoiceStart').disabled = true;
  status('Requesting a secure short-lived Guardian voice session…');
  try {
    const token = await callGuardian('guardianVoiceToken', { country: currentCountry, language: (selectedSpeechLocale() || 'en').split('-')[0] });
    realtimePeer = new RTCPeerConnection();
    realtimeAudio = new Audio();
    realtimeAudio.autoplay = true;
    realtimePeer.ontrack = event => {
      realtimeAudio.srcObject = event.streams[0];
      realtimeAudio.play().catch(() => status('Voice connected. Tap the page once if your browser blocks audio playback.'));
    };
    realtimeStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    realtimeStream.getAudioTracks().forEach(track => realtimePeer.addTrack(track, realtimeStream));
    realtimeChannel = realtimePeer.createDataChannel('oai-events');
    realtimeChannel.onopen = () => {
      $('guardianVoiceStart').hidden = true;
      $('guardianVoiceStop').hidden = false;
      status('Guardian voice is connected. You can speak naturally; use Stop when finished.');
      try {
        realtimeChannel.send(JSON.stringify({ type: 'response.create' }));
      } catch (_) {}
    };
    realtimeChannel.onmessage = event => {
      try {
        const message = JSON.parse(event.data);
        if (message.type === 'response.output_audio_transcript.delta' && message.delta) {
          const transcript = $('guardianVoiceTranscript');
          transcript.hidden = false;
          transcript.textContent = (transcript.textContent + message.delta).slice(-1400);
        } else if (message.type === 'conversation.item.input_audio_transcription.completed' && message.transcript) {
          status('Guardian heard: ' + message.transcript.slice(0, 180));
        } else if (message.type === 'error') {
          status('Guardian voice reported a session error. You can continue with typed answers.', true);
        }
      } catch (_) {}
    };
    const offer = await realtimePeer.createOffer();
    await realtimePeer.setLocalDescription(offer);
    const response = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token.clientSecret,
        'Content-Type': 'application/sdp'
      },
      body: offer.sdp
    });
    if (!response.ok) throw new Error('The live voice service rejected the session setup.');
    const answerSdp = await response.text();
    await realtimePeer.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    realtimePeer.onconnectionstatechange = () => {
      if (['failed', 'disconnected', 'closed'].includes(realtimePeer?.connectionState)) {
        stopRealtimeVoice();
        status('Guardian voice disconnected. You can reconnect or continue by typing.', true);
      }
    };
  } catch (error) {
    stopRealtimeVoice();
    throw error;
  } finally {
    $('guardianVoiceStart').disabled = false;
  }
}
function stopRealtimeVoice() {
  if (realtimeChannel) { try { realtimeChannel.close(); } catch (_) {} }
  if (realtimePeer) { try { realtimePeer.close(); } catch (_) {} }
  if (realtimeStream) realtimeStream.getTracks().forEach(track => track.stop());
  if (realtimeAudio) { realtimeAudio.pause(); realtimeAudio.srcObject = null; }
  realtimeChannel = null;
  realtimePeer = null;
  realtimeStream = null;
  realtimeAudio = null;
  if ($('guardianVoiceStart')) $('guardianVoiceStart').hidden = false;
  if ($('guardianVoiceStop')) $('guardianVoiceStop').hidden = true;
}

function showStep(step) {
  ['guardianCountryStep', 'guardianCurrentStep', 'guardianSentenceStep', 'guardianCompleteStep'].forEach(id => { $(id).hidden = id !== step; });
}
async function startCurrentAffairs() {
  currentAffairsVerified = currentAffairsPasses >= 2;
  stopRealtimeVoice();
  $('guardianCurrentResult').hidden = true;
  $('guardianCurrentContinue').hidden = true;
  $('guardianCurrentContinue').disabled = true;
  status('Checking your FundB sign-in and preparing your first question…');
  $('guardianStartBtn').disabled = true;
  try {
    const user = await account.get();
    if (!user?.$id) throw new Error('Your FundB session expired. Please sign in again.');
    activeUserId = user.$id;
    const taskIndex = getTaskIndex();
    const result = await callGuardian('guardianQuestion', {
      country: currentCountry,
      taskIndex,
      recentQuestions: getHistory()
    });
    activeQuestion = result;
    saveQuestion(result.question);
    setText('guardianTaskNumber', 'Verification task ' + (currentAffairsPasses + 1) + ' of 3 · Country question ' + result.taskIndex);
    setText('guardianQuestionText', result.question);
    setText('guardianQuestionTopic', (result.topic || 'Current affairs') + (result.publishedDate ? ' · ' + result.publishedDate : ''));
    renderSources($('guardianQuestionSources'), result.sources);
    $('guardianCurrentAnswer').value = '';
    $('guardianCurrentAnswer').disabled = false;
    $('guardianCurrentSubmit').disabled = false;
    $('guardianCurrentSpeak').disabled = false;
    showStep('guardianCurrentStep');
    status(result.mode === 'country-history-fallback'
      ? 'Live AI questions are unavailable right now. FundB is using a reviewed backup question.'
      : 'Your question is ready. Read it, check any sources shown, type your answer and tap SUBMIT ANSWER.');
    speak(result.question);
  } catch (error) {
    status(error.message || 'Guardian could not prepare a sourced question.', true);
  } finally {
    $('guardianStartBtn').disabled = false;
  }
}
async function submitCurrentAffairs() {
  if (!activeQuestion || $('guardianCurrentSubmit').disabled) return;
  const answer = $('guardianCurrentAnswer').value.trim();
  if (!answer) { status('Please enter your answer before you tap SUBMIT ANSWER.', true); return; }
  $('guardianCurrentSubmit').disabled = true;
  $('guardianCurrentSpeak').disabled = true;
  $('guardianCurrentContinue').hidden = true;
  status(activeQuestion.mode === 'country-history-fallback' ? 'Checking your answer against the reviewed country fact…' : 'Checking your answer against the country information and sources…');
  try {
    const result = await callGuardian('guardianAnswer', {
      challengeToken: activeQuestion.challengeToken,
      answer
    });
    const passed = result.verified === true;
    if (passed) {
      currentAffairsPasses = Math.min(2, currentAffairsPasses + 1);
      advanceTaskIndex();
    }
    currentAffairsVerified = currentAffairsPasses >= 2;
    const label = result.mode === 'country-answer-basic-fallback'
      ? (passed ? 'BASIC ANSWER MATCH · AI UNAVAILABLE' : 'BASIC ANSWER NOT MATCHED · AI UNAVAILABLE')
      : (result.mode === 'country-history-fallback'
        ? (passed ? 'COUNTRY HISTORY BACKUP · CORRECT' : 'COUNTRY HISTORY BACKUP · TRY AGAIN')
        : (result.mode === 'ai-country-quiz'
        ? (passed ? 'AI COUNTRY ANSWER · VERIFIED' : 'NOT CORRECT YET · NEW QUESTION')
        : (result.mode === 'free-headline-check' ? (passed ? 'HEADLINE KEYWORD MATCH · VERIFIED' : 'NOT VERIFIED · NEW QUESTION') : (passed ? 'SUPPORTED BY SOURCES · VERIFIED' : String(result.verdict || 'UNVERIFIED').replaceAll('_', ' ').toUpperCase()))));
    setText('guardianCurrentVerdict', label);
    setText('guardianCurrentFindings', result.findings || 'No further findings were returned.');
    setText('guardianCurrentCorrection', result.correction || '');
    renderSources($('guardianAnswerSources'), result.sources);
    $('guardianCurrentResult').hidden = false;
    $('guardianCurrentContinue').hidden = true;
    if (passed) {
      const next = currentAffairsPasses < 2
        ? 'Correct! Your first question is complete. Preparing question 2 of 2.'
        : 'Correct! Both questions are complete. Next is your one-sentence task.';
      status(next + (result.mode === 'country-history-fallback' ? ' This was a national-history backup question; AI is still unavailable.' : result.mode === 'country-answer-basic-fallback' ? ' AI grading was unavailable; a basic text match was used.' : result.mode === 'free-headline-check' ? ' Legacy headline keyword mode; not AI fact verification.' : ''));
      speak(result.findings || 'Answer verified. Moving to the next task.');
      setTimeout(() => {
        if (currentAffairsPasses < 2) startCurrentAffairs();
        else startSentenceTask();
      }, 1800);
    } else {
      advanceTaskIndex();
      status('That answer was not accepted yet. A new question will appear so you can try again.', true);
      speak((result.findings || 'That answer was not verified.') + ' A different question will appear next.');
      setTimeout(() => {
        if (currentAffairsPasses < 2) startCurrentAffairs();
      }, 2200);
    }
  } catch (error) {
    $('guardianCurrentSubmit').disabled = false;
    $('guardianCurrentSpeak').disabled = false;
    status((error.message || 'Guardian could not verify this answer.') + ' Your task has not been counted. Try submitting again when the connection is ready.', true);
  }
}
async function startSentenceTask() {
  sentenceVerified = false;
  stopRealtimeVoice();
  status('Preparing your sentence task…');
  $('guardianCurrentContinue').hidden = true;
  $('guardianCurrentContinue').disabled = true;
  try {
    const result = await callGuardian('guardianSentenceWord');
    currentWord = result.word;
    currentSentenceChallengeToken = result.sentenceChallengeToken;
    setText('guardianRequiredWord', currentWord);
    $('guardianSentenceInput').value = '';
    $('guardianSentenceInput').disabled = false;
    $('guardianSentenceSubmit').disabled = false;
    $('guardianSentenceSpeak').disabled = false;
    $('guardianSentenceResult').hidden = true;
    $('guardianSentenceRetryBtn').hidden = true;
    $('guardianFinishBtn').hidden = true;
    showStep('guardianSentenceStep');
    status('Your final task is ready. Use the word shown to write one clear sentence, then tap CHECK MY SENTENCE.');
    speak('Task three of three. Your required word is ' + currentWord + '. Write one clear, meaningful sentence using this exact word. You can type your sentence or use the speak sentence button.');
  } catch (error) {
    status(error.message || 'Guardian could not prepare the sentence task.', true);
  } finally {
    $('guardianCurrentContinue').disabled = false;
  }
}
async function submitSentence() {
  const sentence = $('guardianSentenceInput').value.trim();
  if (!sentence) { status('Please write your sentence before you tap CHECK MY SENTENCE.', true); return; }
  $('guardianSentenceSubmit').disabled = true;
  $('guardianSentenceSpeak').disabled = true;
  status('Checking that your sentence uses the required word and makes sense…');
  try {
    const result = await callGuardian('guardianSentenceCheck', { word: currentWord, sentence, sentenceChallengeToken: currentSentenceChallengeToken });
    setText('guardianSentenceVerdict', result.mode === 'free-rule-check' ? (result.meaningful ? 'BASIC STRUCTURE CHECK PASSED' : 'NEEDS IMPROVEMENT') : (result.meaningful ? 'MEANINGFUL SENTENCE' : 'NEEDS IMPROVEMENT'));
    setText('guardianSentenceFeedback', result.feedback || result.reason || '');
    $('guardianSentenceResult').hidden = false;
    sentenceVerified = result.meaningful === true;
    $('guardianFinishBtn').hidden = !sentenceVerified;
    $('guardianSentenceInput').disabled = sentenceVerified;
    $('guardianSentenceSubmit').disabled = sentenceVerified;
    $('guardianSentenceSpeak').disabled = sentenceVerified;
    status(result.meaningful ? 'Great! Your sentence task is complete.' : 'Your sentence needs a small change. Read the feedback and try again.', !result.meaningful);
    if (result.meaningful) {
      speak(result.feedback || result.reason || 'Sentence check complete.');
    } else {
      speak(result.feedback || result.reason || 'Please try again with a meaningful sentence.');
    }
  } catch (error) {
    $('guardianSentenceSubmit').disabled = false;
    $('guardianSentenceInput').disabled = false;
    status(error.message || 'Guardian could not check this sentence.', true);
  }
}
async function finish() {
  if (!countryConfirmed || currentAffairsPasses < 2 || !sentenceVerified) {
    status('Please complete all 3 steps: choose a country, answer 2 questions and pass the sentence task.', true);
    return;
  }
  activeQuestion = null;
  currentSentenceChallengeToken = '';
  showStep('guardianCompleteStep');
  try {
    const user = await account.get();
    sessionStorage.setItem('fundb_guardian_passed_' + user.$id, '1');
    window.fundbGuardianPassed = true;
  } catch (_) {
    status('Your FundB sign-in could not be confirmed. Please sign in again before opening the dashboard.', true);
    return;
  }
  status('You have completed all 3 onboarding steps. Tap CONTINUE TO FUNDB DASHBOARD to get started.');
  $('guardianCompleteStep').querySelector('[data-guardian-continue]')?.remove();
  const continueButton = document.createElement('button');
  continueButton.dataset.guardianContinue = 'true';
  continueButton.className = 'primary';
  continueButton.textContent = 'Continue to FundB dashboard';
  continueButton.addEventListener('click', () => {
    window.fundbGuardianGateActive = false;
    window.fundbGuardianPassed = true;
    const gate = document.getElementById('guardianGate');
    const shell = document.getElementById('appShell');
    if (gate) gate.hidden = true;
    if (shell) shell.hidden = false;
    const quickNav = shell?.querySelector('.bottom-nav');
    if (quickNav) quickNav.hidden = false;
    if (typeof window.showTab === 'function') window.showTab('home');
  });
  $('guardianCompleteStep').append(continueButton);
}
$('guardianConfirmCountry').addEventListener('click', async () => {
  currentCountry = $('guardianCountry').value;
  if (!currentCountry) { status('Choose your country first.', true); return; }
  countryConfirmed = true;
  $('guardianStartBtn').hidden = false;
  $('guardianConfirmCountry').disabled = true;
  $('guardianCountry').disabled = true;
  $('guardianVoiceStart').disabled = false;
  setText('guardianSpeechText', 'Preparing your country confirmation…');
  status('Country selected. Preparing the translated confirmation…');
  currentCountryConfirmation = await resolveCountryConfirmation(currentCountry);
  setText('guardianSpeechText', currentCountryConfirmation.text);
  if (currentCountryConfirmation.translated) {
    status('Country confirmation is ready. You can replay it at any time.');
    speak(currentCountryConfirmation.text, undefined, currentCountryConfirmation.locale || selectedSpeechLocale());
  } else {
    setText('guardianSpeechText', currentCountryConfirmation.text + '\nA local-language translation could not be prepared right now. The English confirmation remains available to read.');
    status('Country selected. Translation service is temporarily unavailable; the English confirmation remains visible.', true);
  }
});
$('guardianCountryReplay').addEventListener('click', async () => {
  if (!currentCountry) { status('Choose your country first.', true); return; }
  if (!currentCountryConfirmation || currentCountryConfirmation.country !== currentCountry) {
    status('Preparing the country confirmation…');
    currentCountryConfirmation = await resolveCountryConfirmation(currentCountry);
    setText('guardianSpeechText', currentCountryConfirmation.text);
  }
  if (currentCountryConfirmation.translated) speak(currentCountryConfirmation.text, undefined, currentCountryConfirmation.locale || selectedSpeechLocale());
  else status('The local-language translation is temporarily unavailable. The English confirmation remains visible above.', true);
});
$('guardianVoiceStart').addEventListener('click', async () => {
  if (!currentCountry || !countryConfirmed) {
    status('Select and confirm your country before starting live AI voice.', true);
    return;
  }
  try { await startRealtimeVoice(); }
  catch (error) { status(error?.message || 'Guardian live voice could not start. You can still use the replay buttons or type your answers.', true); }
});
$('guardianQuestionReplay').addEventListener('click', () => speak($('guardianQuestionText').textContent));
$('guardianSentenceReplay').addEventListener('click', () => speak('Task three of three. Your required word is ' + currentWord + '. Write one clear, meaningful sentence using this exact word. You can type your sentence or use the speak sentence button.'));
$('guardianStartBtn').addEventListener('click', startCurrentAffairs);
$('guardianCurrentSubmit').addEventListener('click', submitCurrentAffairs);
$('guardianCurrentSpeak').addEventListener('click', () => speechInput('guardianCurrentAnswer', 'guardianCurrentSpeak'));
$('guardianCurrentContinue').addEventListener('click', () => currentAffairsVerified ? startSentenceTask() : startCurrentAffairs());
$('guardianSentenceSubmit').addEventListener('click', submitSentence);
$('guardianSentenceSpeak').addEventListener('click', () => speechInput('guardianSentenceInput', 'guardianSentenceSpeak'));
$('guardianFinishBtn').addEventListener('click', finish);
$('guardianSentenceRetryBtn').addEventListener('click', startSentenceTask);
if ($('guardianVoiceStart')) {
  // Live AI voice is not part of this public preview until the end-to-end
  // service, consent flow and supported-language coverage are verified.
  $('guardianVoiceStart').hidden = true;
  $('guardianVoiceStart').disabled = true;
  status('Choose your country to begin. You can read and type every answer; speech is optional.');
}
$('guardianVoiceStop').addEventListener('click', () => { stopRealtimeVoice(); status('Guardian voice stopped.'); });
$('guardianSignOutBtn').addEventListener('click', async () => {
  stopTimer();
  stopRealtimeVoice();
  try {
    const user = await account.get();
    if (user?.$id) {
      try { sessionStorage.removeItem('fundb_guardian_passed_' + user.$id); } catch (_) {}
    }
    await account.deleteSession('current');
    window.location.reload();
  } catch (_) {
    status('FundB could not sign you out because the connection is unavailable. Check your connection and try again.', true);
  }
});
$('guardianRestartBtn').addEventListener('click', async () => {
  stopTimer();
  window.fundbGuardianPassed = false;
  try {
    const user = await account.get();
    sessionStorage.removeItem('fundb_guardian_passed_' + user.$id);
  } catch (_) {}
  countryConfirmed = false;
  currentAffairsVerified = false;
  currentAffairsPasses = 0;
  sentenceVerified = false;
  activeQuestion = null;
  currentSentenceChallengeToken = '';
  currentWord = '';
  $('guardianCountry').disabled = false;
  $('guardianConfirmCountry').disabled = false;
  $('guardianStartBtn').hidden = true;
  $('guardianCurrentResult').hidden = true;
  $('guardianCurrentContinue').hidden = true;
  $('guardianFinishBtn').hidden = true;
  $('guardianSentenceResult').hidden = true;
  showStep('guardianCountryStep');
  status('Start a new three-task practice cycle. The current-affairs sequence continues on this device.');
});


function appendSupportMessage(role, text) {
  const log = $('supportChatLog');
  if (!log) return;
  const item = document.createElement('div');
  item.className = 'item';
  const heading = document.createElement('strong');
  heading.textContent = role === 'member' ? 'You' : 'FundB Assistant';
  const message = document.createElement('p');
  message.className = 'muted';
  message.style.whiteSpace = 'pre-wrap';
  message.textContent = text;
  item.append(heading, message);
  log.append(item);
  log.scrollTop = log.scrollHeight;
}
function initialiseFundBCustomerAssistant() {
  const input = $('supportChatInput');
  const send = $('supportChatSend');
  const statusEl = $('supportChatStatus');
  const count = $('supportChatCount');
  if (!input || !send || !statusEl) return;
  const updateCount = () => { if (count) count.textContent = input.value.length + ' / 1,200 characters'; };
  input.addEventListener('input', updateCount);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send.click(); }
  });
  send.addEventListener('click', async () => {
    const message = input.value.trim();
    if (!message) { statusEl.textContent = 'Write your question first.'; input.focus(); return; }
    if (message.length > 1200) { statusEl.textContent = 'Please keep your question under 1,200 characters.'; return; }
    send.disabled = true;
    input.disabled = true;
    statusEl.textContent = 'Checking your FundB sign-in and preparing an answer…';
    appendSupportMessage('member', message);
    input.value = '';
    updateCount();
    try {
      const result = await callGuardian('customerSupportChat', { message });
      appendSupportMessage('assistant', result.answer || 'I could not prepare an answer. Please contact human support.');
      statusEl.textContent = result.notice || 'General FundB guidance only. For account-specific help, contact the FundB team.';
    } catch (error) {
      appendSupportMessage('assistant', error?.message || 'The AI assistant is temporarily unavailable. Please contact human support.');
      statusEl.textContent = 'If this issue concerns your account, contact luckyutu9@gmail.com from your registered email address.';
    } finally {
      send.disabled = false;
      input.disabled = false;
      input.focus();
    }
  });
}
initialiseFundBCustomerAssistant();
