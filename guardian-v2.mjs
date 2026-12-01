import { Client, Account, Functions } from 'https://cdn.jsdelivr.net/npm/appwrite@17.0.0/+esm';

const ENDPOINT = 'https://nyc.cloud.appwrite.io/v1';
const PROJECT = '6aedc1580001af2161b0';
const GUARDIAN_FUNCTION_ID = '6b0d53c10029895d1da0';
const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT);
const account = new Account(client);
const functions = new Functions(client);
const $ = id => document.getElementById(id);
const HISTORY_KEY = 'fundb_guardian_v2_history';
const INDEX_KEY = 'fundb_guardian_v2_task_index';
let timerId = null;
let remaining = 15;
let activeQuestion = null;
let currentCountry = '';
let currentWord = '';

function status(message, bad = false) {
  const el = $('guardianStatus');
  if (!el) return;
  el.textContent = message;
  el.style.color = bad ? '#ff9b9b' : '#d7c58f';
}
function setText(id, value) { const el = $(id); if (el) el.textContent = value; }
function getHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(value) ? value.filter(x => typeof x === 'string').slice(-30) : [];
  } catch (_) { return []; }
}
function getTaskIndex() {
  try {
    const n = Number(localStorage.getItem(INDEX_KEY) || '1');
    return Number.isInteger(n) && n >= 1 && n <= 301 ? n : 1;
  } catch (_) { return 1; }
}
function saveQuestion(question) {
  const list = getHistory();
  list.push(question);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(-30)));
    localStorage.setItem(INDEX_KEY, String(Math.min(301, getTaskIndex() + 1)));
  } catch (_) {}
}
function stopTimer() {
  if (timerId) clearInterval(timerId);
  timerId = null;
}
function startTimer(onExpire, barId = 'guardianTimerBar') {
  stopTimer();
  remaining = 15;
  setText('guardianTimer', '15 seconds');
  $(barId).style.width = '100%';
  timerId = setInterval(() => {
    remaining -= 1;
    setText('guardianTimer', remaining + (remaining === 1 ? ' second' : ' seconds'));
    $(barId).style.width = Math.max(0, remaining / 15 * 100) + '%';
    if (remaining <= 0) {
      stopTimer();
      onExpire();
    }
  }, 1000);
}
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.96;
    utterance.pitch = 1;
    speechSynthesis.speak(utterance);
  } catch (_) {}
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
  const user = await account.get();
  if (!user || !user.$id) throw new Error('Sign in to your existing FundB account before using Guardian.');
  const execution = await functions.createExecution(
    GUARDIAN_FUNCTION_ID,
    JSON.stringify({ action, ...data }),
    false,
    '/',
    'POST'
  );
  let result = {};
  try { result = execution.responseBody ? JSON.parse(execution.responseBody) : {}; }
  catch (_) { throw new Error('Guardian returned an unreadable response.'); }
  if (execution.responseStatusCode < 200 || execution.responseStatusCode >= 300 || !result.ok) {
    throw new Error(result.message || result.code || 'Guardian could not complete this request.');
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
  recognition.lang = currentCountry === 'NG' ? 'en-NG' : 'en-US';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  button.disabled = true;
  status('Listening… speak clearly, then wait for your answer to appear.');
  recognition.onresult = event => {
    const text = event.results?.[0]?.[0]?.transcript || '';
    $(targetId).value = text;
    status('Your spoken answer was captured. Review it and submit before the timer ends.');
  };
  recognition.onerror = () => status('Microphone input did not complete. You can type your answer instead.', true);
  recognition.onend = () => { button.disabled = false; };
  try { recognition.start(); } catch (_) { button.disabled = false; status('Could not start microphone input. Check browser permission.', true); }
}
function showStep(step) {
  ['guardianCountryStep', 'guardianCurrentStep', 'guardianSentenceStep', 'guardianCompleteStep'].forEach(id => { $(id).hidden = id !== step; });
}
async function startCurrentAffairs() {
  const taskIndex = getTaskIndex();
  if (taskIndex > 300) {
    status('You have reached the end of the 300-question sequence on this device. A fresh sequence requires a new authorised cycle.', true);
    return;
  }
  status('Checking your existing FundB sign-in and researching a current question…');
  $('guardianStartBtn').disabled = true;
  try {
    const result = await callGuardian('guardianQuestion', {
      country: currentCountry,
      taskIndex,
      recentQuestions: getHistory()
    });
    activeQuestion = result;
    saveQuestion(result.question);
    setText('guardianTaskNumber', 'Current-affairs task ' + result.taskIndex + ' of 300');
    setText('guardianQuestionText', result.question);
    setText('guardianQuestionTopic', (result.topic || 'Current affairs') + (result.publishedDate ? ' · ' + result.publishedDate : ''));
    renderSources($('guardianQuestionSources'), result.sources);
    $('guardianCurrentAnswer').value = '';
    $('guardianCurrentAnswer').disabled = false;
    $('guardianCurrentSubmit').disabled = false;
    $('guardianCurrentSpeak').disabled = false;
    showStep('guardianCurrentStep');
    status('Question ready. You have 15 seconds to answer. This is an educational check, not an account or rewards decision.');
    speak(result.question);
    startTimer(() => {
      $('guardianCurrentAnswer').disabled = true;
      $('guardianCurrentSubmit').disabled = true;
      $('guardianCurrentSpeak').disabled = true;
      status('Time is up. This answer was not submitted or verified.', true);
      $('guardianCurrentContinue').hidden = false;
    });
  } catch (error) {
    status(error.message || 'Guardian could not prepare a sourced question.', true);
  } finally {
    $('guardianStartBtn').disabled = false;
  }
}
async function submitCurrentAffairs() {
  if (!activeQuestion) return;
  const answer = $('guardianCurrentAnswer').value.trim();
  if (!answer) { status('Type or speak your answer first.', true); return; }
  stopTimer();
  $('guardianCurrentSubmit').disabled = true;
  $('guardianCurrentSpeak').disabled = true;
  status('Checking your answer against current sources…');
  try {
    const result = await callGuardian('guardianAnswer', {
      challengeToken: activeQuestion.challengeToken,
      answer
    });
    const label = result.verified ? 'SUPPORTED BY SOURCES' : String(result.verdict || 'UNVERIFIED').replaceAll('_', ' ').toUpperCase();
    setText('guardianCurrentVerdict', label);
    setText('guardianCurrentFindings', result.findings || 'No further findings were returned.');
    setText('guardianCurrentCorrection', result.correction || '');
    renderSources($('guardianAnswerSources'), result.sources);
    $('guardianCurrentResult').hidden = false;
    $('guardianCurrentContinue').hidden = false;
    status(result.verified ? 'Your answer is supported by the cited sources.' : 'Guardian could not confirm this answer as fully correct. It will not be counted as verified.', !result.verified);
    speak(result.findings || label);
  } catch (error) {
    status(error.message || 'Guardian could not verify this answer.', true);
    $('guardianCurrentContinue').hidden = false;
  }
}
async function startSentenceTask() {
  status('Preparing your random word challenge…');
  $('guardianCurrentContinue').hidden = true;
  $('guardianCurrentContinue').disabled = true;
  try {
    const result = await callGuardian('guardianSentenceWord');
    currentWord = result.word;
    setText('guardianRequiredWord', currentWord);
    $('guardianSentenceInput').value = '';
    $('guardianSentenceInput').disabled = false;
    $('guardianSentenceSubmit').disabled = false;
    $('guardianSentenceSpeak').disabled = false;
    $('guardianSentenceResult').hidden = true;
    showStep('guardianSentenceStep');
    status('Use the exact word in a meaningful sentence. You have 15 seconds.');
    speak('Your word is ' + currentWord + '. Make a meaningful sentence using this word.');
    startTimer(() => {
      $('guardianSentenceInput').disabled = true;
      $('guardianSentenceSubmit').disabled = true;
      $('guardianSentenceSpeak').disabled = true;
      status('Time is up. The sentence was not submitted or checked.', true);
      $('guardianFinishBtn').hidden = false;
    }, 'guardianSentenceTimerBar');
  } catch (error) {
    status(error.message || 'Guardian could not prepare the sentence task.', true);
  } finally {
    $('guardianCurrentContinue').disabled = false;
  }
}
async function submitSentence() {
  const sentence = $('guardianSentenceInput').value.trim();
  if (!sentence) { status('Write or speak your sentence first.', true); return; }
  stopTimer();
  $('guardianSentenceSubmit').disabled = true;
  $('guardianSentenceSpeak').disabled = true;
  status('Checking whether your sentence is meaningful and uses the word correctly…');
  try {
    const result = await callGuardian('guardianSentenceCheck', { word: currentWord, sentence });
    setText('guardianSentenceVerdict', result.meaningful ? 'MEANINGFUL SENTENCE' : 'NEEDS IMPROVEMENT');
    setText('guardianSentenceFeedback', result.feedback || result.reason || '');
    $('guardianSentenceResult').hidden = false;
    $('guardianFinishBtn').hidden = false;
    status(result.meaningful ? 'Your sentence is meaningful and uses the required word.' : 'Guardian recommends improving the sentence. This is feedback, not an account decision.', !result.meaningful);
    speak(result.feedback || result.reason || 'Sentence check complete.');
  } catch (error) {
    status(error.message || 'Guardian could not check this sentence.', true);
    $('guardianFinishBtn').hidden = false;
  }
}
function finish() {
  stopTimer();
  activeQuestion = null;
  showStep('guardianCompleteStep');
  status('This three-task Guardian practice cycle is complete. No FUNDB rewards or account eligibility were changed.');
}
$('guardianConfirmCountry').addEventListener('click', async () => {
  currentCountry = $('guardianCountry').value;
  if (!currentCountry) { status('Choose your country first.', true); return; }
  $('guardianStartBtn').hidden = false;
  $('guardianConfirmCountry').disabled = true;
  $('guardianCountry').disabled = true;
  status('Country selected. Guardian will use it only as question context, not as proof of your location.');
  await startCurrentAffairs();
});
$('guardianStartBtn').addEventListener('click', startCurrentAffairs);
$('guardianCurrentSubmit').addEventListener('click', submitCurrentAffairs);
$('guardianCurrentSpeak').addEventListener('click', () => speechInput('guardianCurrentAnswer', 'guardianCurrentSpeak'));
$('guardianCurrentContinue').addEventListener('click', startSentenceTask);
$('guardianSentenceSubmit').addEventListener('click', submitSentence);
$('guardianSentenceSpeak').addEventListener('click', () => speechInput('guardianSentenceInput', 'guardianSentenceSpeak'));
$('guardianFinishBtn').addEventListener('click', finish);
$('guardianRestartBtn').addEventListener('click', () => {
  stopTimer();
  activeQuestion = null;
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
document.querySelectorAll('[data-tab="guardian"]').forEach(button => {
  button.addEventListener('click', async () => {
    try {
      const user = await account.get();
      if (!user?.$id) throw new Error('Sign in to your existing FundB account to use Guardian.');
    } catch (_) {
      status('Please sign in to your existing FundB account first. Guardian does not create a separate account.', true);
    }
  });
});
