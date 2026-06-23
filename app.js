const startButton = document.getElementById('startButton');
const stopButton = document.getElementById('stopButton');
const noteLabel = document.getElementById('note');
const detuneLabel = document.getElementById('detune');
const needle = document.getElementById('needle');
const staffNote = document.getElementById('staffNote');
const noteMarker = document.getElementById('noteMarker');
const accidentalLabel = document.getElementById('accidental');
const ledgerLines = document.getElementById('ledgerLines');
const pitchTrace = document.getElementById('pitchTrace');
const traceTooltip = document.getElementById('traceTooltip');
const statusElement = document.getElementById('status');

let audioContext = null;
let analyser = null;
let mediaStream = null;
let rafId = null;
let buffer = null;
let traceData = [];
let traceFrames = 0;
let timeoutId = null;
let manualStop = false;
let inactiveFrameCount = 0;

const noteStrings = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

startButton.addEventListener('click', startPitchTest);
stopButton.addEventListener('click', stopPitchTest);

async function startPitchTest() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    alert('此瀏覽器不支援麥克風錄音。請使用最新版本的 Chrome 或 Edge。');
    return;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    await audioContext.resume();
    const sourceNode = audioContext.createMediaStreamSource(mediaStream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 2048;
    sourceNode.connect(analyser);

    buffer = new Float32Array(analyser.fftSize);
    pitchTrace.innerHTML = '';
    traceData = [];
    traceFrames = 0;
    inactiveFrameCount = 0;
    manualStop = false;
    timeoutId = window.setTimeout(() => stopPitchTest(false), 60000);
    startButton.disabled = true;
    stopButton.disabled = false;
    updateStatusLabel('錄音中');

    mediaStream.getTracks().forEach((track) => {
      track.addEventListener('ended', handleStreamEnded);
    });

    updatePitch();
  } catch (error) {
    alert('無法取得麥克風。請確認已允許瀏覽器使用麥克風。');
    console.error(error);
  }
}

function stopPitchTest(isManual = true) {
  manualStop = isManual;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => {
      track.removeEventListener('ended', handleStreamEnded);
      track.stop();
    });
    mediaStream = null;
  }

  if (audioContext) {
    audioContext.close();
    audioContext = null;
  }

  if (timeoutId !== null) {
    clearTimeout(timeoutId);
    timeoutId = null;
  }

  analyser = null;
  buffer = null;
  traceFrames = 0;
  startButton.disabled = false;
  stopButton.disabled = true;
  updateStatusLabel(isManual ? '已停止' : '已完成');
}

function updatePitch() {
  if (!audioContext || !analyser || !mediaStream) {
    return;
  }

  if (!mediaStream.active) {
    inactiveFrameCount += 1;
    if (inactiveFrameCount >= 6) {
      handleStreamEnded();
      return;
    }
  } else {
    inactiveFrameCount = 0;
  }

  if (audioContext.state === 'suspended') {
    audioContext.resume().catch(() => {});
  }

  analyser.getFloatTimeDomainData(buffer);
  const pitch = detectPitch(buffer, audioContext.sampleRate);

  if (pitch !== -1) {
    const rawNote = 12 * Math.log2(pitch / 440) + 69;
    let note = Math.round(rawNote);
    const isTooLow = rawNote < 0;
    const isTooHigh = rawNote > 127;
    const clampedNote = Math.max(0, Math.min(127, note));
    const noteName = noteStrings[((clampedNote % 12) + 12) % 12];
    const octave = Math.floor(clampedNote / 12) - 1;
    const standardFreq = noteNumberToFrequency(clampedNote);
    const cents = Math.round(1200 * Math.log2(pitch / standardFreq));
    const staffPosition = noteNumberToStaffPosition(clampedNote);
    const accidental = noteName.includes('#') ? '♯' : '';
    const statusText = isTooLow ? '音太低' : isTooHigh ? '音太高' : Math.abs(cents) <= 10 ? '準確' : cents < 0 ? '音低' : '音高';

    noteLabel.textContent = isTooLow ? '--' : isTooHigh ? '--' : `${noteName}${octave}`;
    detuneLabel.textContent = `${cents > 0 ? '+' : ''}${cents} cents`;
    staffNote.textContent = isTooLow ? '低於範圍' : isTooHigh ? '高於範圍' : `${noteName}${octave}`;
    noteMarker.style.top = `calc(50% + ${staffPosition}px)`;
    noteMarker.style.opacity = '1';
    accidentalLabel.textContent = accidental;
    updateLedgerLines(clampedNote);
    addTracePoint(staffPosition, `${isTooLow ? '音太低' : isTooHigh ? '音太高' : `${noteName}${octave} ${cents > 0 ? '+' : ''}${cents} cents`}`);
    updateStatusLabel(statusText);
    needle.style.transform = `translateX(-50%) translateY(-100%) rotate(${Math.max(-45, Math.min(45, cents / 2))}deg)`;
  } else {
    noteLabel.textContent = '--';
    detuneLabel.textContent = '-- cents';
    staffNote.textContent = '--';
    updateStatusLabel('--');
    noteMarker.style.opacity = '0';
    accidentalLabel.textContent = '';
    ledgerLines.innerHTML = '';
    needle.style.transform = 'translateX(-50%) translateY(-100%) rotate(0deg)';
  }

  rafId = requestAnimationFrame(updatePitch);
}

function detectPitch(buffer, sampleRate) {
  const SIZE = buffer.length;
  const MAX_SAMPLES = Math.floor(SIZE / 2);
  let bestOffset = -1;
  let bestCorrelation = 0;
  let rms = 0;

  for (let i = 0; i < SIZE; i++) {
    const val = buffer[i];
    rms += val * val;
  }

  rms = Math.sqrt(rms / SIZE);
  if (rms < 0.01) {
    return -1;
  }

  let lastCorrelation = 1;
  for (let offset = 0; offset < MAX_SAMPLES; offset++) {
    let correlation = 0;
    for (let i = 0; i < MAX_SAMPLES; i++) {
      correlation += Math.abs(buffer[i] - buffer[i + offset]);
    }
    correlation = 1 - correlation / MAX_SAMPLES;

    if (correlation > 0.9 && correlation > lastCorrelation) {
      bestCorrelation = correlation;
      bestOffset = offset;
    } else if (bestCorrelation > 0.9 && correlation < bestCorrelation) {
      const shift = refineOffset(buffer, bestOffset, sampleRate);
      return sampleRate / shift;
    }
    lastCorrelation = correlation;
  }

  if (bestCorrelation > 0.92) {
    const shift = refineOffset(buffer, bestOffset, sampleRate);
    return sampleRate / shift;
  }

  return -1;
}

function refineOffset(buffer, offset, sampleRate) {
  const x1 = buffer[offset - 1] || 0;
  const x2 = buffer[offset];
  const x3 = buffer[offset + 1] || 0;
  const a = (x1 + x3 - 2 * x2) / 2;
  if (a === 0) {
    return offset;
  }
  const b = (x3 - x1) / 2;
  const shift = -b / (2 * a);
  return offset + shift;
}

function frequencyToNoteNumber(frequency) {
  const noteNum = 12 * (Math.log2(frequency / 440)) + 69;
  return Math.round(noteNum);
}

function noteNumberToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function noteNumberToStaffPosition(note) {
  const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const diatonicIndexMap = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  const octave = Math.floor(note / 12) - 1;
  const name = noteNames[((note % 12) + 12) % 12].replace('#', '');
  const diatonicIndex = octave * 7 + diatonicIndexMap[name];
  const referenceIndex = 4 * 7 + diatonicIndexMap.B; // B4 as center line reference
  const stepOffset = diatonicIndex - referenceIndex;
  return stepOffset * 8;
}

function updateLedgerLines(note) {
  ledgerLines.innerHTML = '';
  const position = noteNumberToStaffPosition(note);
  const lineSpacing = 16;
  const topLinePosition = -96; // allow higher ledger lines
  const bottomLinePosition = 96; // allow lower ledger lines

  if (position < topLinePosition) {
    for (let y = topLinePosition; y >= position; y -= lineSpacing) {
      const line = document.createElement('div');
      line.className = 'ledger-line';
      line.style.top = `calc(50% + ${y}px)`;
      ledgerLines.appendChild(line);
    }
  }

  if (position > bottomLinePosition) {
    for (let y = bottomLinePosition; y <= position; y += lineSpacing) {
      const line = document.createElement('div');
      line.className = 'ledger-line';
      line.style.top = `calc(50% + ${y}px)`;
      ledgerLines.appendChild(line);
    }
  }
}

function updateStatusLabel(text) {
  statusElement.textContent = text;
  statusElement.className = '';
  if (text === '準確') {
    statusElement.classList.add('status-good');
  } else if (text === '音低') {
    statusElement.classList.add('status-low');
  } else if (text === '音高') {
    statusElement.classList.add('status-high');
  }
}

function handleStreamEnded() {
  if (manualStop) {
    return;
  }

  updateStatusLabel('麥克風停止');
  stopPitchTest(false);
}

function addTracePoint(staffPosition, label) {
  traceFrames += 1;
  if (traceFrames % 3 !== 0) {
    return;
  }

  const maxPoints = 40;
  const point = {
    top: staffPosition,
    label,
  };
  traceData.push(point);

  if (traceData.length > maxPoints) {
    traceData.shift();
  }

  renderTracePoints();
}

function renderTracePoints() {
  const count = traceData.length;
  const pointSpacing = 24;
  const totalWidth = Math.max(100, (count - 1) * pointSpacing + 40);

  pitchTrace.setAttribute('viewBox', `0 0 ${totalWidth} 100`);
  pitchTrace.style.width = `${totalWidth}px`;

  pitchTrace.innerHTML = traceData
    .map((point, index) => {
      const x = 20 + index * pointSpacing;
      const y = 50 + point.top;
      return `<circle class="trace-point" cx="${x}" cy="${y}" r="4" data-label="${point.label}" />`;
    })
    .join('');

  attachTraceHoverEvents();
  autoScrollToEnd();
}

function autoScrollToEnd() {
  const wrapper = pitchTrace.parentElement;
  if (wrapper) {
    wrapper.scrollLeft = wrapper.scrollWidth;
  }
}

function attachTraceHoverEvents() {
  const circles = pitchTrace.querySelectorAll('.trace-point');
  circles.forEach((circle) => {
    circle.addEventListener('mouseenter', (event) => {
      const label = event.target.getAttribute('data-label');
      updateTraceTooltip(label, event.clientX, event.clientY);
    });
    circle.addEventListener('mouseleave', () => {
      hideTraceTooltip();
    });
  });
}

function updateTraceTooltip(text, clientX, clientY) {
  if (!text) {
    hideTraceTooltip();
    return;
  }
  traceTooltip.textContent = text;
  const wrapperRect = pitchTrace.parentElement.getBoundingClientRect();
  const left = clientX - wrapperRect.left + 10;
  const top = clientY - wrapperRect.top - 34;
  traceTooltip.style.transform = `translate(${left}px, ${top}px)`;
  traceTooltip.style.opacity = '1';
}

function hideTraceTooltip() {
  traceTooltip.style.opacity = '0';
}

pitchTrace.addEventListener('mousemove', (event) => {
  if (traceData.length === 0) {
    hideTraceTooltip();
    return;
  }

  const wrapperRect = pitchTrace.getBoundingClientRect();
  const xRatio = Math.min(Math.max((event.clientX - wrapperRect.left) / wrapperRect.width, 0), 1);
  const index = Math.round(xRatio * (traceData.length - 1));
  const point = traceData[index];
  if (point) {
    updateTraceTooltip(point.label, event.clientX, event.clientY);
  }
});

pitchTrace.addEventListener('mouseleave', () => {
  hideTraceTooltip();
});
