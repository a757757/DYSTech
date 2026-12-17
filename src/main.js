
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
let gpsWatchId = null;

const ALLOWED_OBJECTS = new Set([
  "bottle", "cup", "chair", "couch", "potted plant",
  "bed", "dining table", "tv", "laptop", "mouse",
  "remote", "keyboard", "cell phone", "book", "clock",
  "vase", "scissors", "teddy bear", "hair drier",
  "toothbrush", "umbrella", "handbag", "backpack",
  "suitcase", "sports ball"
]);

// MAP
const map = L.map("map", {
  zoomControl: true
}).setView([25.2854, 51.531], 13);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);

// PHONE MARKER
const phoneIcon = L.divIcon({
  className: "phone-location-icon",
  html: `
    <div style="
      width:22px;
      height:22px;
      background:#168cff;
      border:4px solid white;
      border-radius:50%;
      box-shadow:0 0 0 7px #168cff55, 0 2px 8px #0008;
    "></div>
  `,
  iconSize: [30, 30],
  iconAnchor: [15, 15]
});

let phoneMarker = null;
let accuracyCircle = null;

function setStatus(id, message, state = "") {
  const el = $(id);
  if (!el) return;

  el.textContent = message;
  el.className = `status ${state}`;
}

// GPS ENABLE BUTTON
const enableGPSButton = document.createElement("button");

enableGPSButton.textContent = "Enable GPS";
enableGPSButton.type = "button";

enableGPSButton.style.cssText = `
  display:block;
  margin:10px 0;
  padding:12px 20px;
  background:#168cff;
  color:white;
  border:0;
  border-radius:9px;
  font-size:16px;
  font-weight:bold;
  cursor:pointer;
  width:100%;
`;

const gpsStatusElement = $("gpsStatus");

if (gpsStatusElement) {
  gpsStatusElement.insertAdjacentElement("afterend", enableGPSButton);
}

enableGPSButton.addEventListener("click", () => {
  requestGPS(true);
});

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
    "Selected in camera view. Its camera-relative position is not a GPS location.";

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

// CAMERA TAP SELECTION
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

// GPS POSITION UPDATE
function updateGPS(position) {
  const lat = position.coords.latitude;
  const lon = position.coords.longitude;
  const accuracy = position.coords.accuracy;

  currentPosition = { lat, lon };

  $("latitude").textContent = lat.toFixed(6);
  $("longitude").textContent = lon.toFixed(6);

  setStatus(
    "gpsStatus",
    `GPS ACTIVE · ±${Math.round(accuracy)} m`,
    "good"
  );

  enableGPSButton.textContent = "GPS Enabled";
  enableGPSButton.style.background = "#168a52";

  if (!phoneMarker) {
    phoneMarker = L.marker([lat, lon], {
      icon: phoneIcon,
      zIndexOffset: 1000
    })
      .addTo(map)
      .bindPopup("Your phone location");

    map.setView([lat, lon], 17);
  } else {
    phoneMarker.setLatLng([lat, lon]);
  }

  if (!accuracyCircle) {
    accuracyCircle = L.circle([lat, lon], {
      radius: accuracy,
      color: "#168cff",
      weight: 2,
      fillColor: "#168cff",
      fillOpacity: 0.12
    }).addTo(map);
  } else {
    accuracyCircle.setLatLng([lat, lon]);
    accuracyCircle.setRadius(accuracy);
  }
}

// GPS ERROR
function gpsError(error) {
  console.error("GPS error:", error);

  const messages = {
    1: "GPS PERMISSION DENIED — CHECK SAFARI SETTINGS",
    2: "GPS POSITION UNAVAILABLE",
    3: "GPS REQUEST TIMED OUT — TRY AGAIN"
  };

  setStatus(
    "gpsStatus",
    messages[error.code] || "GPS ERROR",
    "bad"
  );

  $("latitude").textContent = "Unavailable";
  $("longitude").textContent = "Unavailable";

  enableGPSButton.textContent = "Try GPS Again";
  enableGPSButton.style.background = "#168cff";
}

// START CONTINUOUS GPS
function startGPSWatch() {
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
  }

  gpsWatchId = navigator.geolocation.watchPosition(
    updateGPS,
    gpsError,
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30000
    }
  );
}

// REQUEST GPS PERMISSION
function requestGPS(fromButton = false) {
  if (!window.isSecureContext) {
    setStatus(
      "gpsStatus",
      "GPS REQUIRES A SECURE HTTPS CONNECTION",
      "bad"
    );
    return;
  }

  if (!navigator.geolocation) {
    setStatus("gpsStatus", "GPS UNSUPPORTED", "bad");
    return;
  }

  setStatus("gpsStatus", "REQUESTING PHONE LOCATION...");

  enableGPSButton.textContent = "Requesting GPS...";
  enableGPSButton.disabled = true;

  // A direct location request can trigger Safari's permission prompt.
  navigator.geolocation.getCurrentPosition(
    position => {
      updateGPS(position);
      startGPSWatch();
      enableGPSButton.disabled = false;
    },
    error => {
      gpsError(error);
      enableGPSButton.disabled = false;

      // Keep trying to obtain updates after a timeout.
      if (error.code === 3) {
        startGPSWatch();
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30000
    }
  );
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

    phoneMarker?.openPopup();
  } else {
    requestGPS(true);
  }
});

// REQUEST GPS WHEN APP OPENS
requestGPS(false);

// FIX MAP RESIZING
window.addEventListener("load", () => {
  setTimeout(() => map.invalidateSize(), 300);
});

window.addEventListener("resize", () => {
  map.invalidateSize();
});

// PWA SERVICE WORKER
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js")
      .catch(error => console.error("PWA error:", error));
  });
}

// CLEANUP
window.addEventListener("pagehide", () => {
  running = false;

  if (stream) {
    stream.getTracks().forEach(track => track.stop());
  }

  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
  }
});
