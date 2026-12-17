
import * as cocoSsd from "@tensorflow-models/coco-ssd";
import "@tensorflow/tfjs";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./style.css";

const $ = id => document.getElementById(id);

const video = $("camera");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");

let model = null;
let stream = null;
let running = false;
let lastDetection = 0;
let heading = null;
let selectedLabel = null;
let currentPosition = null;
let detections = [];

const ALLOWED_OBJECTS = new Set([
  "bottle",
  "cup",
  "chair",
  "couch",
  "potted plant",
  "bed",
  "dining table",
  "tv",
  "laptop",
  "mouse",
  "remote",
  "keyboard",
  "cell phone",
  "book",
  "clock",
  "vase",
  "scissors",
  "teddy bear",
  "hair drier",
  "toothbrush",
  "umbrella",
  "handbag",
  "backpack",
  "suitcase",
  "sports ball"
]);

// MAP: displays only the phone's own GPS location.
const map = L.map("map", {
  zoomControl: true
}).setView([25.2854, 51.531], 13);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

let phoneMarker = null;
let accuracyCircle = null;

function setStatus(id, message, state = "") {
  const el = $(id);
  el.textContent = message;
  el.className = `status ${state}`;
}

// CAMERA
async function startCamera() {
  try {
    $("startButton").disabled = true;
    $("aiStatus").textContent = "Loading";

    if (!model) {
      setStatus("modelStatus", "LOADING MODEL");

      model = await cocoSsd.load({
        base: "lite_mobilenet_v2"
      });
    }

    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "environment",
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });

    video.srcObject = stream;
    await video.play();

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    $("cameraPlaceholder").style.display = "none";
    $("stopButton").disabled = false;

    running = true;

    setStatus("modelStatus", "MODEL READY", "good");
    $("aiStatus").textContent = "Running";

    detectLoop();

  } catch (error) {
    console.error(error);

    $("startButton").disabled = false;
    $("aiStatus").textContent = "Error";

    setStatus("modelStatus", "CAMERA / MODEL ERROR", "bad");

    alert("Unable to start camera or AI model: " + error.message);
  }
}

function stopCamera() {
  running = false;

  if (stream) {
    stream.getTracks().forEach(track => track.stop());
    stream = null;
  }

  video.srcObject = null;
  detections = [];
  selectedLabel = null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  $("cameraPlaceholder").style.display = "flex";
  $("startButton").disabled = false;
  $("stopButton").disabled = true;
  $("objectCount").textContent = "0";
  $("aiStatus").textContent = "Stopped";

  $("objectList").innerHTML =
    '<div class="empty-state">No objects detected.</div>';

  $("selectedName").textContent = "Nothing selected";
  $("selectedInfo").textContent = "Select an object from the camera.";

  setStatus("modelStatus", "MODEL READY");
}

async function detectLoop() {
  if (!running || !model) return;

  const now = performance.now();

  if (now - lastDetection > 500 && video.readyState >= 2) {
    lastDetection = now;

    try {
      const predictions = await model.detect(video);

      if (!running) return;

      // Display only the permitted ordinary-object categories.
      detections = predictions.filter(item =>
        ALLOWED_OBJECTS.has(item.class)
      );

      drawDetections();
      renderObjects();

    } catch (error) {
      console.error("Detection error:", error);
    }
  }

  if (running) requestAnimationFrame(detectLoop);
}

// DRAW OBJECT BOXES
function drawDetections() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  detections.forEach(item => {
    const [x, y, width, height] = item.bbox;
    const selected = selectedLabel === item.class;

    ctx.lineWidth = selected ? 5 : 2;
    ctx.strokeStyle = selected ? "#00e5a0" : "#32baff";

    ctx.strokeRect(x, y, width, height);

    const label =
      `${item.class} ${Math.round(item.score * 100)}%`;

    ctx.font = "bold 15px Arial";

    const labelWidth = ctx.measureText(label).width + 14;
    const labelY = Math.max(0, y - 27);

    ctx.fillStyle = selected ? "#00a875" : "#087dbb";
    ctx.fillRect(x, labelY, labelWidth, 25);

    ctx.fillStyle = "#ffffff";
    ctx.fillText(label, x + 7, labelY + 18);
  });

  $("objectCount").textContent = detections.length;
}

// OBJECT LIST
function renderObjects() {
  const list = $("objectList");

  if (!detections.length) {
    list.innerHTML =
      '<div class="empty-state">No supported objects detected.</div>';
    return;
  }

  const counts = {};

  detections.forEach(item => {
    counts[item.class] = (counts[item.class] || 0) + 1;
  });

  list.innerHTML = "";

  Object.entries(counts).forEach(([name, count]) => {
    const button = document.createElement("button");

    button.className =
      "object-button" +
      (selectedLabel === name ? " active" : "");

    button.innerHTML = `
      <span class="object-icon">◎</span>
      <span class="object-title">${name}</span>
      <span class="object-count">${count}</span>
    `;

    button.addEventListener("click", () => selectObject(name));

    list.appendChild(button);
  });
}

function selectObject(name) {
  selectedLabel = name;

  $("selectedName").textContent = name;
  $("selectedInfo").textContent =
    "Selected category. Highlighting matching detections in the live camera.";

  drawDetections();
  renderObjects();
}

$("clearSelection").addEventListener("click", () => {
  selectedLabel = null;

  $("selectedName").textContent = "Nothing selected";
  $("selectedInfo").textContent = "Select an object from the camera.";

  drawDetections();
  renderObjects();
});

// Tap on camera to select the nearest recognised box.
// This selects its category, not a persistent moving-object identity.
canvas.addEventListener("click", event => {
  const rect = canvas.getBoundingClientRect();

  const x = (event.clientX - rect.left) * canvas.width / rect.width;
  const y = (event.clientY - rect.top) * canvas.height / rect.height;

  const hit = [...detections].reverse().find(item => {
    const [bx, by, bw, bh] = item.bbox;

    return x >= bx && x <= bx + bw &&
           y >= by && y <= by + bh;
  });

  if (hit) selectObject(hit.class);
});

// GPS: YOUR PHONE ONLY
function startGPS() {
  if (!navigator.geolocation) {
    setStatus("gpsStatus", "GPS UNSUPPORTED", "bad");
    return;
  }

  navigator.geolocation.watchPosition(position => {
    const lat = position.coords.latitude;
    const lon = position.coords.longitude;
    const accuracy = position.coords.accuracy;

    currentPosition = { lat, lon };

    $("latitude").textContent = lat.toFixed(6);
    $("longitude").textContent = lon.toFixed(6);

    setStatus("gpsStatus", "GPS ACTIVE", "good");

    if (!phoneMarker) {
      phoneMarker = L.marker([lat, lon])
        .addTo(map)
        .bindPopup("Your phone");
      map.setView([lat, lon], 17);
    } else {
      phoneMarker.setLatLng([lat, lon]);
    }

    if (!accuracyCircle) {
      accuracyCircle = L.circle([lat, lon], {
        radius: accuracy,
        color: "#16b8ff",
        fillOpacity: 0.08
      }).addTo(map);
    } else {
      accuracyCircle.setLatLng([lat, lon]);
      accuracyCircle.setRadius(accuracy);
    }

  }, error => {
    setStatus("gpsStatus", "GPS ERROR", "bad");
    $("latitude").textContent = error.message;
  }, {
    enableHighAccuracy: true,
    maximumAge: 1000,
    timeout: 15000
  });
}

// COMPASS
async function enableCompass() {
  try {
    if (
      typeof DeviceOrientationEvent !== "undefined" &&
      typeof DeviceOrientationEvent.requestPermission === "function"
    ) {
      const permission =
        await DeviceOrientationEvent.requestPermission();

      if (permission !== "granted") {
        alert("Compass permission denied.");
        return;
      }
    }

    const eventName =
      "ondeviceorientationabsolute" in window
        ? "deviceorientationabsolute"
        : "deviceorientation";

    window.addEventListener(eventName, event => {
      if (event.webkitCompassHeading !== undefined) {
        heading = event.webkitCompassHeading;
      } else if (event.alpha !== null) {
        heading = (360 - event.alpha) % 360;
      }

      if (heading !== null) {
        $("heading").textContent =
          `${Math.round(heading)}°`;
      }
    }, true);

  } catch (error) {
    alert("Compass unavailable: " + error.message);
  }
}

// BUTTONS
$("startButton").addEventListener("click", startCamera);
$("stopButton").addEventListener("click", stopCamera);
$("compassButton").addEventListener("click", enableCompass);

$("locateButton").addEventListener("click", () => {
  if (currentPosition) {
    map.setView([
      currentPosition.lat,
      currentPosition.lon
    ], 18);
  }
});

// Start phone GPS after permission is granted.
startGPS();

// PWA SERVICE WORKER
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js")
      .catch(error => console.error("PWA error:", error));
  });
}

// Clean up when leaving the page.
window.addEventListener("pagehide", () => {
  running = false;

  if (stream) {
    stream.getTracks().forEach(track => track.stop());
  }
});
