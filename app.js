// AuraPaint - Core Application Logic

let webcamElement, canvasElement, ctx;
let hands, camera;
let currentBrushColor = '#00f0ff'; // Default neon cyan
let currentBrushSize = 8;
let isDrawing = false;

// Coordinates for drawing and smoothing
let lastX = 0;
let lastY = 0;
let smoothedX = 0;
let smoothedY = 0;
const SMOOTHING_FACTOR = 0.35; // Easing factor: lower = smoother, higher = faster

// Gesture settings
const PINCH_START_THRESHOLD = 0.035;
const PINCH_END_THRESHOLD = 0.045;
let isPinching = false;

// History for Undo/Redo
const undoStack = [];
const redoStack = [];
const MAX_HISTORY = 30;

// Webcam visibility options
let webcamOpacity = 0.4;

// Hover-to-click UI engine
let hoveredElement = null;
let hoverStartTime = null;
const HOVER_CLICK_DELAY = 1200; // 1.2 seconds to auto-click
let isDraggingSlider = false;
let activeSlider = null;

// Toast element
let toastTimeout;

// Wait for DOM to load
document.addEventListener('DOMContentLoaded', () => {
  initUI();
});

// Initialize UI elements and events
function initUI() {
  webcamElement = document.getElementById('webcam');
  canvasElement = document.getElementById('paintCanvas');
  ctx = canvasElement.getContext('2d');

  // Handle canvas sizing
  resizeCanvas();
  window.addEventListener('resize', () => {
    // Keep canvas content across resize
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = canvasElement.width;
    tempCanvas.height = canvasElement.height;
    const tempCtx = tempCanvas.getContext('2d');
    tempCtx.drawImage(canvasElement, 0, 0);
    
    resizeCanvas();
    ctx.drawImage(tempCanvas, 0, 0, canvasElement.width, canvasElement.height);
  });

  // Setup start button
  const startBtn = document.getElementById('startBtn');
  startBtn.addEventListener('click', () => {
    document.getElementById('onboardingScreen').style.opacity = '0';
    setTimeout(() => {
      document.getElementById('onboardingScreen').style.display = 'none';
      startCameraAndTracking();
    }, 500);
  });

  // Setup color swatches
  const swatches = document.querySelectorAll('.color-swatch');
  swatches.forEach(swatch => {
    swatch.addEventListener('click', (e) => {
      selectColor(e.currentTarget.dataset.color, e.currentTarget);
    });
  });

  // Custom color picker
  const customColorPicker = document.getElementById('customColorPicker');
  const customColorWrapper = document.querySelector('.custom-picker-wrapper');
  customColorPicker.addEventListener('input', (e) => {
    selectColor(e.target.value, customColorWrapper);
  });
  customColorPicker.addEventListener('change', (e) => {
    selectColor(e.target.value, customColorWrapper);
  });

  // Eraser button
  const eraserBtn = document.getElementById('eraserBtn');
  eraserBtn.addEventListener('click', (e) => {
    selectColor('eraser', e.currentTarget);
  });

  // Action buttons
  document.getElementById('undoBtn').addEventListener('click', () => undo());
  document.getElementById('redoBtn').addEventListener('click', () => redo());
  document.getElementById('clearBtn').addEventListener('click', () => clearCanvas());
  document.getElementById('downloadBtn').addEventListener('click', () => downloadImage());
  
  // Toggle camera opacity
  document.getElementById('toggleCamBtn').addEventListener('click', () => {
    if (webcamOpacity === 0.4) {
      webcamOpacity = 0.85;
      showToast("Camera opacity: High", "info");
    } else if (webcamOpacity === 0.85) {
      webcamOpacity = 0;
      showToast("Camera opacity: Hidden", "info");
    } else {
      webcamOpacity = 0.4;
      showToast("Camera opacity: Medium", "info");
    }
    webcamElement.style.opacity = webcamOpacity;
  });

  // Brush size slider
  const brushSlider = document.getElementById('brushSlider');
  const sizePreview = document.getElementById('sizePreview');
  brushSlider.addEventListener('input', (e) => {
    currentBrushSize = parseInt(e.target.value);
    sizePreview.style.width = `${currentBrushSize}px`;
    sizePreview.style.height = `${currentBrushSize}px`;
  });

  // Pre-save blank state
  saveCanvasState();
}

// Adjust canvas resolution to match window
function resizeCanvas() {
  canvasElement.width = window.innerWidth;
  canvasElement.height = window.innerHeight;
  // Initialize context properties
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

// Setup MediaPipe and start Camera
function startCameraAndTracking() {
  updateStatus('loading', 'Loading Model...');

  // Initialize Hands engine
  hands = new Hands({
    locateFile: (file) => {
      return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
    }
  });

  hands.setOptions({
    maxNumHands: 1, // Track 1 hand for maximum painting stability
    modelComplexity: 1,
    minDetectionConfidence: 0.7,
    minTrackingConfidence: 0.7
  });

  hands.onResults(onResults);

  // Initialize Camera utility
  camera = new Camera(webcamElement, {
    onFrame: async () => {
      await hands.send({ image: webcamElement });
    },
    width: 640,
    height: 480
  });

  camera.start()
    .then(() => {
      updateStatus('connected', 'Ready to Draw');
      showToast("Camera started! Raise your hand.", "info");
    })
    .catch(err => {
      console.error(err);
      updateStatus('error', 'Camera Error');
      showToast("Failed to access camera", "error");
    });
}

// Handle tracking results
function onResults(results) {
  const cursor = document.getElementById('handsfreeCursor');
  const statusDot = document.getElementById('statusDot');

  // Check if hand is detected
  if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    statusDot.className = 'status-dot connected';
    cursor.style.display = 'block';

    const landmarks = results.multiHandLandmarks[0];
    
    // Landmark index 8 is Index Finger Tip
    const indexTip = landmarks[8];
    // Landmark index 4 is Thumb Tip
    const thumbTip = landmarks[4];

    // Compute raw canvas coordinates (mirrored on CSS scaleX, so draw directly at target)
    const targetX = indexTip.x * canvasElement.width;
    const targetY = indexTip.y * canvasElement.height;

    // Apply easing to smooth tracking movements
    if (smoothedX === 0 && smoothedY === 0) {
      smoothedX = targetX;
      smoothedY = targetY;
    } else {
      smoothedX = smoothedX + (targetX - smoothedX) * SMOOTHING_FACTOR;
      smoothedY = smoothedY + (targetY - smoothedY) * SMOOTHING_FACTOR;
    }

    // Mirror x coordinate for UI selection (since overlay UI is NOT mirrored)
    const screenX = (1 - indexTip.x) * window.innerWidth;
    const screenY = indexTip.y * window.innerHeight;

    // Update floating cursor visual position
    cursor.style.left = `${screenX}px`;
    cursor.style.top = `${screenY}px`;

    // Compute pinch distance (between thumb tip and index tip)
    const dx = indexTip.x - thumbTip.x;
    const dy = indexTip.y - thumbTip.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    // Gestures threshold hysteresis
    let previousPinching = isPinching;
    if (isPinching) {
      if (distance > PINCH_END_THRESHOLD) {
        isPinching = false;
      }
    } else {
      if (distance < PINCH_START_THRESHOLD) {
        isPinching = true;
      }
    }

    // Update cursor styling based on state
    if (isPinching) {
      cursor.className = 'handsfree-cursor drawing';
    } else {
      cursor.className = 'handsfree-cursor hovering';
    }

    // Handle hands-free UI clicking & sliding
    handleUiInteraction(screenX, screenY, isPinching, previousPinching);

    // Painting logic: draw if pinching, unless dragging UI elements
    if (isPinching && !isDraggingSlider && !hoveredElement) {
      if (!isDrawing) {
        // Start a new line segment
        isDrawing = true;
        lastX = smoothedX;
        lastY = smoothedY;
      } else {
        // Draw segment from previous coordinates to current smoothed coordinates
        drawSegment(lastX, lastY, smoothedX, smoothedY);
        lastX = smoothedX;
        lastY = smoothedY;
      }
    } else {
      if (isDrawing) {
        // Line segment finished, save state for undo
        isDrawing = false;
        saveCanvasState();
      }
    }
  } else {
    // Hand lost
    statusDot.className = 'status-dot loading';
    cursor.style.display = 'none';
    
    if (isDrawing) {
      isDrawing = false;
      saveCanvasState();
    }
    
    // Reset hover elements
    resetHoverState();
  }
}

// Draw line segment on paint canvas
function drawSegment(x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);

  if (currentBrushColor === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineWidth = currentBrushSize * 3.0; // Eraser is wider
    ctx.shadowBlur = 0; // No glow for eraser
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = currentBrushSize;
    ctx.strokeStyle = currentBrushColor;
    
    // Add premium neon glow effect
    ctx.shadowBlur = currentBrushSize * 1.5;
    ctx.shadowColor = currentBrushColor;
  }

  ctx.stroke();
  ctx.closePath();
}

// Select a color and update UI state
function selectColor(colorValue, element) {
  currentBrushColor = colorValue;

  // Update active states on swatches
  document.querySelectorAll('.color-swatch, .custom-picker-wrapper, #eraserBtn').forEach(el => {
    el.classList.remove('active');
  });
  
  if (element) {
    element.classList.add('active');
  }

  // Visual feedback
  const sizePreview = document.getElementById('sizePreview');
  if (colorValue === 'eraser') {
    sizePreview.style.backgroundColor = 'transparent';
    sizePreview.style.border = '2px dashed var(--text-primary)';
    showToast("Eraser Mode active", "info");
  } else {
    sizePreview.style.backgroundColor = colorValue;
    sizePreview.style.border = 'none';
    sizePreview.style.boxShadow = `0 0 10px ${colorValue}`;
    showToast(`Color selected: ${colorValue}`, "info");
  }
}

// Canvas state management for Undo / Redo
function saveCanvasState() {
  // Save current state to undo stack
  const snapshot = document.createElement('canvas');
  snapshot.width = canvasElement.width;
  snapshot.height = canvasElement.height;
  snapshot.getContext('2d').drawImage(canvasElement, 0, 0);

  undoStack.push(snapshot);
  if (undoStack.length > MAX_HISTORY) {
    undoStack.shift();
  }

  // Clear redo stack on new action
  redoStack.length = 0;
}

function undo() {
  if (undoStack.length > 1) { // Keep the initial blank state
    const currentState = undoStack.pop();
    redoStack.push(currentState);

    const previousState = undoStack[undoStack.length - 1];
    ctx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    ctx.drawImage(previousState, 0, 0);
    showToast("Undo", "success");
  } else {
    showToast("Nothing to undo", "info");
  }
}

function redo() {
  if (redoStack.length > 0) {
    const nextState = redoStack.pop();
    undoStack.push(nextState);

    ctx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    ctx.drawImage(nextState, 0, 0);
    showToast("Redo", "success");
  } else {
    showToast("Nothing to redo", "info");
  }
}

function clearCanvas() {
  ctx.clearRect(0, 0, canvasElement.width, canvasElement.height);
  saveCanvasState();
  showToast("Canvas cleared", "success");
}

// Download artwork as high quality image
function downloadImage() {
  const downloadLink = document.createElement('a');
  
  // Render painting on a solid background if webcam is hidden, otherwise capture combined look
  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = canvasElement.width;
  exportCanvas.height = canvasElement.height;
  const exportCtx = exportCanvas.getContext('2d');

  // Fill dark background (keeps neon vibrant)
  exportCtx.fillStyle = '#0a0a0c';
  exportCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

  // Draw the painting (we need to mirror it for exporting so user sees exact perspective)
  exportCtx.save();
  exportCtx.translate(exportCanvas.width, 0);
  exportCtx.scale(-1, 1);
  exportCtx.drawImage(canvasElement, 0, 0);
  exportCtx.restore();

  downloadLink.download = 'AuraPaint-Artwork.png';
  downloadLink.href = exportCanvas.toDataURL('image/png');
  downloadLink.click();
  showToast("Artwork downloaded!", "success");
}

// Manage status panel text & dot
function updateStatus(state, text) {
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');

  statusText.textContent = text;
  
  if (state === 'connected') {
    statusDot.className = 'status-dot connected';
  } else if (state === 'loading') {
    statusDot.className = 'status-dot loading';
  } else {
    statusDot.className = 'status-dot';
  }
}

// Interactive Toast Alerts
function showToast(message, type = 'success') {
  clearTimeout(toastTimeout);
  const toast = document.getElementById('toast');
  const toastText = document.getElementById('toastText');
  const toastIcon = document.getElementById('toastIcon');

  toastText.textContent = message;

  // Set colors and icons
  if (type === 'success') {
    toast.style.borderColor = 'var(--accent-color)';
    toastIcon.className = 'fa-solid fa-circle-check';
    toastIcon.style.color = 'var(--accent-color)';
  } else if (type === 'error') {
    toast.style.borderColor = '#ef4444';
    toastIcon.className = 'fa-solid fa-triangle-exclamation';
    toastIcon.style.color = '#ef4444';
  } else {
    toast.style.borderColor = '#eab308';
    toastIcon.className = 'fa-solid fa-circle-info';
    toastIcon.style.color = '#eab308';
  }

  toast.classList.add('show');
  toastTimeout = setTimeout(() => {
    toast.classList.remove('show');
  }, 2500);
}

// Hands-Free UI Selection Engine
function handleUiInteraction(screenX, screenY, isPinching, previousPinching) {
  // Query all clickable buttons and wrappers
  const interactables = document.querySelectorAll(
    '.sidebar-btn, .color-swatch, .custom-picker-wrapper, .brush-slider'
  );

  let currentHovered = null;

  interactables.forEach(el => {
    const rect = el.getBoundingClientRect();
    if (
      screenX >= rect.left &&
      screenX <= rect.right &&
      screenY >= rect.top &&
      screenY <= rect.bottom
    ) {
      currentHovered = el;
    }
  });

  const hoverRing = document.getElementById('hoverRing');

  // Slider Dragging Behavior
  if (isDraggingSlider && activeSlider) {
    if (!isPinching) {
      // Stopped pinching, end slider drag
      isDraggingSlider = false;
      activeSlider = null;
      showToast("Brush size set", "info");
    } else {
      // Map index X relative to slider width to change brush size
      const rect = activeSlider.getBoundingClientRect();
      let pct = (screenX - rect.left) / rect.width;
      pct = Math.max(0, Math.min(1, pct)); // clamp between 0 and 1
      
      const min = parseInt(activeSlider.min);
      const max = parseInt(activeSlider.max);
      const newVal = Math.round(min + pct * (max - min));
      
      activeSlider.value = newVal;
      
      // Dispatch input event to trigger UI updates
      const event = new Event('input', { bubbles: true });
      activeSlider.dispatchEvent(event);
    }
    return;
  }

  if (currentHovered) {
    if (hoveredElement !== currentHovered) {
      // Hovered a new element
      resetHoverState();
      hoveredElement = currentHovered;
      hoverStartTime = Date.now();
      hoveredElement.classList.add('hf-hovered');
      
      // Don't show click timer ring on sliders (they are dragged)
      if (!hoveredElement.classList.contains('brush-slider')) {
        hoverRing.style.display = 'block';
        hoverRing.style.animation = 'rotate 1s linear infinite';
      }
    } else {
      // Still hovering the same element
      if (hoveredElement.classList.contains('brush-slider')) {
        if (isPinching && !previousPinching) {
          // Started pinch on slider, enter drag mode
          isDraggingSlider = true;
          activeSlider = hoveredElement;
        }
      } else {
        const elapsed = Date.now() - hoverStartTime;
        
        // Visual indicator fills as hover ticks
        const pct = Math.min(100, (elapsed / HOVER_CLICK_DELAY) * 100);
        hoverRing.style.borderWidth = `${3 + pct * 0.05}px`;

        // Check if hover click trigger time met OR user pinched
        const userClicked = (isPinching && !previousPinching);
        
        if (elapsed >= HOVER_CLICK_DELAY || userClicked) {
          triggerElementClick(hoveredElement);
          resetHoverState();
        }
      }
    }
  } else {
    // Left element area
    resetHoverState();
  }
}

// Trigger standard JS clicks or specific custom actions on elements
function triggerElementClick(element) {
  element.classList.add('active-trigger');
  setTimeout(() => {
    element.classList.remove('active-trigger');
  }, 150);

  // Trigger standard click event handler
  element.click();
}

// Reset hands-free hover timers and classes
function resetHoverState() {
  if (hoveredElement) {
    hoveredElement.classList.remove('hf-hovered');
  }
  hoveredElement = null;
  hoverStartTime = null;
  
  const hoverRing = document.getElementById('hoverRing');
  hoverRing.style.display = 'none';
  hoverRing.style.borderWidth = '3px';
}
