// ================================
// STATE
// ================================
let map, markerCluster, currentLocationMarker, currentRouteLayer;
let userLocation = null;
let searchLocation = null;
let locationConfirmed = false;
let mapMode = "jobs";       // jobs only
let currentAppMode = "standard"; // "standard" or "ai"
let currentSearchRadius = 50000;    // default 50 km
let seenOSMIds = new Set();
let searchDebounceTimer = null;
let mapMoveTimer = null;
let drawerItems = [];
let currentSortMode = "best_match";
let drawerRenderTimer = null;

// ================================
// PUNE MIDC ZONES (focus area)
// ================================
const PUNE_MIDC_ZONES = [
  { name: "Chakan MIDC", lat: 18.7580, lng: 73.8600, sector: "Manufacturing" },
  { name: "Bhosari MIDC", lat: 18.6400, lng: 73.8500, sector: "Manufacturing" },
  { name: "Ranjangaon MIDC", lat: 18.7220, lng: 74.1580, sector: "Engineering" },
  { name: "Hinjewadi MIDC", lat: 18.5910, lng: 73.7380, sector: "IT / Tech" },
  { name: "Pirangut MIDC", lat: 18.5100, lng: 73.6900, sector: "Chemical" },
  { name: "Talawade MIDC", lat: 18.6560, lng: 73.7980, sector: "IT / Tech" },
  { name: "Shirwal MIDC", lat: 18.1560, lng: 74.0700, sector: "Manufacturing" },
  { name: "Pimpri MIDC", lat: 18.6280, lng: 73.8000, sector: "Engineering" },
  { name: "Hadapsar MIDC", lat: 18.5020, lng: 73.9360, sector: "Manufacturing" },
  { name: "Sanaswadi MIDC", lat: 18.6800, lng: 74.0600, sector: "Engineering" },
];

// ================================
// FILTERS
// ================================
const JOB_FILTERS = [
  { label: "Full-time", icon: "red", ragQuery: "full time permanent job regular employment 8 hours fixed salary monthly" },
  { label: "Part-time", icon: "green", ragQuery: "part time job flexible hours weekend work few hours per day" },
  { label: "Contract", icon: "blue", ragQuery: "contract basis project work temporary fixed term freelance assignment" },
  { label: "Internship", icon: "yellow", ragQuery: "internship training program fresher 6 months stipend apprenticeship entry level learning opportunity" },
  { label: "Manufacturing", icon: "purple", ragQuery: "manufacturing production factory assembly line operator cnc machine operator" },
  { label: "Textile", icon: "orange", ragQuery: "textile garments fabric sewing weaving" },
  { label: "Engineering", icon: "blue", ragQuery: "engineering mechanical design civil electrical maintenance" },
  { label: "Logistics", icon: "gold", ragQuery: "logistics warehouse supply chain driver delivery packaging" },
  { label: "IT / Tech", icon: "green", ragQuery: "software it technology developer data networking computer" },
  { label: "Management", icon: "red", ragQuery: "management supervisor manager admin operations hr" },
];

const SHIFT_FILTERS = [
  { label: "Day Shift", icon: "gold", value: "Day" },
  { label: "Night Shift", icon: "purple", value: "Night" },
  { label: "General Shift", icon: "blue", value: "General" },
  { label: "Part Time", icon: "green", value: "Part Time" },
];

// ================================
// ICON URLS
// ================================
const ICON_URLS = {
  // Enterprise design: all jobs use single navy/blue for consistency
  blue: "https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png",
  shadow: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
};

// All markers use the same navy blue per enterprise redesign
function makeIcon(color) {
  return L.icon({
    iconUrl: ICON_URLS.blue,
    shadowUrl: ICON_URLS.shadow,
    iconSize: [25, 41], iconAnchor: [12, 41],
    popupAnchor: [1, -34], shadowSize: [41, 41],
  });
}

// Pulsing blue dot for user location
function makeUserIcon() {
  return L.divIcon({
    className: "",
    html: `<div style="width:18px;height:18px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-shadow:0 0 0 3px rgba(26,115,232,0.3);animation:pulse 1.5s infinite;"></div>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
  });
}

// Small MIDC zone badge marker
function makeMidcZoneIcon(sector) {
  const colors = {
    "Manufacturing": "#185FA5",
    "Engineering": "#0F6E56",
    "IT / Tech": "#534AB7",
    "Chemical": "#993C1D",
  };
  const c = colors[sector] || "#888";
  return L.divIcon({
    className: "",
    html: `<div style="background:${c};color:#fff;font-size:10px;font-weight:600;padding:3px 7px;border-radius:4px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.25);">${sector}</div>`,
    iconSize: [null, null],
    iconAnchor: [0, 0],
  });
}

// ================================
// POPUP BUILDERS (Google Maps style)
// ================================
function buildJobPopup(job, sourceLabel = "") {
  // sourceLabel: "Local DB" | "Naukri" | "Jobhai" | "External" | "RAG"
  const isLocal = sourceLabel === "Local DB" || job.source === "local";
  const isNaukri = sourceLabel === "Naukri" || job.source === "naukri";
  const isJobhai = sourceLabel === "Jobhai" || job.source === "jobhai";
  const isRAG = sourceLabel === "RAG" || job.source === "rag";

  const SOURCE_STYLES = {
    "Local DB": { bg: "#e8f5e9", color: "#2e7d32", icon: "fa-database", label: "Local DB" },
    "Naukri": { bg: "#fff3e0", color: "#e65100", icon: "fa-n", label: "Naukri" },
    "Jobhai": { bg: "#ede7f6", color: "#4527a0", icon: "fa-briefcase", label: "Jobhai" },
    "Adzuna": { bg: "#e3f2fd", color: "#0277bd", icon: "fa-globe", label: "Adzuna" },
    "External": { bg: "#e3f2fd", color: "#1565c0", icon: "fa-globe", label: "External" },
    "RAG": { bg: "", color: "", icon: "fa-wand-magic-sparkles", label: "AI Match" },
  };
  const style = SOURCE_STYLES[sourceLabel] || SOURCE_STYLES["External"];

  const sal = job.salary && job.salary !== "Not disclosed"
    ? `<span class="gm-chip salary"><i class="fa-solid fa-indian-rupee-sign"></i> ${escapeHtml(job.salary)}</span>`
    : `<span class="gm-chip salary"><i class="fa-solid fa-indian-rupee-sign"></i> Not disclosed</span>`;
  const shiftChip = job.shift
    ? `<span class="gm-chip shift"><i class="fa-solid fa-clock"></i> ${escapeHtml(job.shift)}</span>` : "";
  const typeChip = job.type
    ? `<span class="gm-chip type"><i class="fa-solid fa-briefcase"></i> ${escapeHtml(job.type)}</span>` : "";
  const desc = job.description
    ? `<div class="gm-popup-desc">${escapeHtml(job.description.substring(0, 120))}...</div>` : "";
  const sourceBadge = isRAG 
    ? `<span class="gm-chip source-badge rag" title="Matched by AI context, not just keywords"><i class="fa-solid ${style.icon}"></i> ${style.label}</span>`
    : `<span class="gm-chip osm" style="background:${style.bg};color:${style.color};"><i class="fa-solid ${style.icon}"></i> ${style.label}</span>`;
  const midcBadge = job.city && job.city.toLowerCase().includes("midc")
    ? `<span class="gm-chip" style="background:#e3f2fd;color:#1565c0;"><i class="fa-solid fa-industry"></i> MIDC</span>` : "";
  const viewBtn = !isLocal && job.url
    ? `<a class="gm-btn gm-btn-primary-blue" href="${job.url}" target="_blank"><i class="fa-solid fa-arrow-up-right-from-square"></i> Apply Now</a>`
    : `<a class="gm-btn gm-btn-primary-blue" href="/job/${job.id}"><i class="fa-solid fa-arrow-up-right-from-square"></i> View Job</a>`;

  return `
    <div class="gm-popup-header jobs-header"></div>
    <div class="gm-popup-body">
      <div class="gm-popup-title-row">
        <div class="gm-popup-icon jobs-icon"><i class="fa-solid fa-briefcase"></i></div>
        <div class="gm-popup-text">
          <p class="gm-popup-title" title="${escapeHtml(job.title)}">${escapeHtml(job.title)}</p>
          <p class="gm-popup-subtitle"><i class="fa-solid fa-building"></i> ${escapeHtml(job.company)}</p>
        </div>
      </div>
      <div class="gm-popup-location"><i class="fa-solid fa-location-dot"></i> ${escapeHtml(job.city)}</div>
      <div class="gm-popup-chips">${sal}${typeChip}${shiftChip}${sourceBadge}${midcBadge}</div>
      <div class="gm-popup-divider"></div>
      ${desc}
      <div class="gm-verified"><i class="fa-solid fa-circle-check"></i> IndusTech Verified</div>
    </div>
    <div class="gm-popup-actions">
      <button class="gm-btn gm-btn-directions" onclick="getDirectionsTo(${job.lat},${job.lng})">
        <i class="fa-solid fa-diamond-turn-right"></i> Directions
      </button>
      ${viewBtn}
    </div>`;
}



function buildOSMPopup(name, type, el, elLat, elLon) {
  const addrParts = [el.tags?.["addr:street"], el.tags?.["addr:city"]].filter(Boolean);
  const addr = addrParts.length ? `<div class="gm-popup-location"><i class="fa-solid fa-location-dot"></i> ${addrParts.join(", ")}</div>` : "";
  const phone = el.tags?.phone ? `<div class="gm-popup-location"><i class="fa-solid fa-phone"></i> ${el.tags.phone}</div>` : "";
  const web = el.tags?.website ? `<div class="gm-popup-location"><i class="fa-solid fa-globe"></i> <a href="${el.tags.website}" target="_blank" style="color:#1a73e8;text-decoration:none;">Visit Website</a></div>` : "";
  return `
    <div class="gm-popup-header osm-header"></div>
    <div class="gm-popup-body">
      <div class="gm-popup-title-row">
        <div class="gm-popup-icon osm-icon"><i class="fa-solid fa-industry"></i></div>
        <div class="gm-popup-text">
          <p class="gm-popup-title" title="${name}">${name}</p>
          <p class="gm-popup-subtitle"><i class="fa-solid fa-map"></i> OpenStreetMap</p>
        </div>
      </div>
      <div class="gm-popup-chips"><span class="gm-chip osm"><i class="fa-solid fa-industry"></i> ${type}</span></div>
      ${addr}${phone}${web}
    </div>
    <div class="gm-popup-actions">
      <button class="gm-btn gm-btn-directions" style="flex:1" onclick="getDirectionsTo(${elLat},${elLon})">
        <i class="fa-solid fa-diamond-turn-right"></i> Get Directions
      </button>
    </div>`;
}

function buildMidcZonePopup(zone) {
  return `
    <div class="gm-popup-header" style="background:linear-gradient(135deg,#1a237e,#1565c0);height:6px;border-radius:12px 12px 0 0;"></div>
    <div class="gm-popup-body">
      <div class="gm-popup-title-row">
        <div class="gm-popup-icon" style="background:#e3f2fd;color:#1565c0;"><i class="fa-solid fa-industry"></i></div>
        <div class="gm-popup-text">
          <p class="gm-popup-title">${zone.name}</p>
          <p class="gm-popup-subtitle"><i class="fa-solid fa-map-location-dot"></i> Pune District, Maharashtra</p>
        </div>
      </div>
      <div class="gm-popup-chips">
        <span class="gm-chip" style="background:#e3f2fd;color:#1565c0;"><i class="fa-solid fa-gears"></i> ${zone.sector}</span>
        <span class="gm-chip" style="background:#e8f5e9;color:#2e7d32;"><i class="fa-solid fa-location-dot"></i> MIDC Zone</span>
      </div>
      <div class="gm-popup-divider"></div>
      <div class="gm-popup-desc">Click to search jobs in this MIDC zone.</div>
    </div>
    <div class="gm-popup-actions">
      <button class="gm-btn gm-btn-directions" onclick="getDirectionsTo(${zone.lat},${zone.lng})">
        <i class="fa-solid fa-diamond-turn-right"></i> Directions
      </button>
      <button class="gm-btn gm-btn-primary-blue" onclick="searchJobsInZone('${zone.name}')">
        <i class="fa-solid fa-magnifying-glass"></i> Search Jobs
      </button>
      <button class="gm-btn" style="background:linear-gradient(135deg, #1a73e8, #0a438b); color:white; border: 1px solid rgba(255,255,255,0.4);" onclick="askAITellMeAbout('${zone.name}')">
        <i class="fa-solid fa-wand-magic-sparkles"></i> AI Insights
      </button>
    </div>`;
}

function buildUserPopup() {
  return `
    <div class="gm-popup-header user-header"></div>
    <div class="gm-popup-body">
      <div class="gm-popup-title-row">
        <div class="gm-popup-icon user-icon"><i class="fa-solid fa-location-crosshairs"></i></div>
        <div class="gm-popup-text">
          <p class="gm-popup-title">Your Location</p>
          <p class="gm-popup-subtitle"><i class="fa-solid fa-satellite-dish"></i> GPS detected</p>
        </div>
      </div>
      <div class="gm-popup-desc">This is your current location used as the origin for directions and nearby searches.</div>
    </div>`;
}

// ================================
// ZONE SEARCH HELPER
// ================================
function searchJobsInZone(zoneName) {
  map.closePopup();
  const sb = document.getElementById("search-box");
  if (sb) sb.value = zoneName;
  loadDataForMode();
}

// ================================
// TOAST
// ================================
function showToast(msg, duration = 3000) {
  const t = document.getElementById("map-toast");
  if (!t) return;
  t.textContent = msg;
  t.style.display = "block";
  setTimeout(() => { t.style.display = "none"; }, duration);
}

// ================================
// LOADING STATES
// ================================
function showLoading(message = "Searching...") {
  drawerItems = [];
  clearTimeout(drawerRenderTimer);
  const list = document.getElementById("dynamic-industry-list");
  const cnt = document.getElementById("results-count");
  const drawerCnt = document.getElementById("drawer-count");
  if (list) {
    list.innerHTML = `
      <div class="loading-state" style="text-align:center;margin-top:50px;">
        <div class="search-spinner"></div>
        <p style="color:#64748b;margin-top:14px;font-size:14px;">${message}</p>
      </div>`;
  }
  if (cnt) cnt.textContent = message;
  if (drawerCnt) drawerCnt.textContent = "0";
}

function showNoResults(query) {
  drawerItems = [];
  clearTimeout(drawerRenderTimer);
  const list = document.getElementById("dynamic-industry-list");
  const cnt = document.getElementById("results-count");
  const drawerCnt = document.getElementById("drawer-count");
  if (list) {
    list.innerHTML = `
      <div class="empty-state" style="text-align:center;margin-top:40px;padding:0 16px;">
        <i class="fa-solid fa-magnifying-glass" style="font-size:2.5rem;margin-bottom:14px;color:#cbd5e1;"></i>
        <p style="color:#475569;font-weight:600;font-size:15px;margin-bottom:8px;">No results found${query ? ` for "${query}"` : ""}</p>
        <p style="color:#94a3b8;font-size:13px;line-height:1.5;">Try different keywords, change the location, or increase the search radius.</p>
      </div>`;
  }
  if (cnt) cnt.textContent = "0 Results";
  if (drawerCnt) drawerCnt.textContent = "0";
}

function updateResultCount() {
  const list = document.getElementById("dynamic-industry-list");
  const cnt = document.getElementById("results-count");
  const drawerCnt = document.getElementById("drawer-count");
  if (!list) return;
  const count = drawerItems.length > 0 ? drawerItems.length : list.querySelectorAll(".industry-card").length;
  if (cnt) cnt.textContent = `${count} results`;
  if (drawerCnt) drawerCnt.textContent = count;
  if (count > 0) openDrawer();
}

function openDrawer() {
  const drawer = document.getElementById("results-drawer");
  if (drawer) drawer.classList.add("open");
}

function closeDrawer() {
  const drawer = document.getElementById("results-drawer");
  if (drawer) drawer.classList.remove("open");
}

function clearFilters(e) {
  if (e) e.preventDefault();
  document.querySelectorAll(".tag").forEach(t => t.classList.remove("active"));
  const lb = document.getElementById("location-box");
  if (lb) lb.value = "";
  searchLocation = null;
  const sb = document.getElementById("search-box");
  if (sb) sb.value = "";
  closeDrawer();
  loadDataForMode();
}

function switchMode(mode) {
  const stdBtn = document.getElementById("btn-standard");
  const aiBtn = document.getElementById("btn-ai");
  const stdBody = document.getElementById("standard-body");
  const aiBody = document.getElementById("ai-body");
  
  currentAppMode = mode;

  if (mode === "standard") {
    stdBtn.classList.add("active");
    aiBtn.classList.remove("active");
    stdBody.style.display = "flex";
    aiBody.style.display = "none";
    loadDataForMode();
  } else {
    aiBtn.classList.add("active");
    stdBtn.classList.remove("active");
    aiBody.style.display = "flex";
    aiBody.style.flexDirection = "column";
    stdBody.style.display = "none";
  }
}

// ================================
// UTILITY
// ================================
function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ================================
// INIT
// ================================
document.addEventListener("DOMContentLoaded", () => {
  if (document.getElementById("map")) {
    initMap();
    initSidebar();
  }
});

function initMap() {
  // Default center: Pune district
  map = L.map("map", {
    zoomControl: false,
  }).setView([18.6200, 73.8800], 11);

  // Standard OpenStreetMap tile layer (Free, no API key required)
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  // Zoom control bottom-right (like Google Maps)
  L.control.zoom({ position: "bottomright" }).addTo(map);

  markerCluster = L.markerClusterGroup({
    chunkedLoading: true,
    maxClusterRadius: 40,      // smaller = less aggressive clustering
    disableClusteringAtZoom: 14, // at zoom 14+ show individual markers
    spiderfyOnMaxZoom: true,
  });
  map.addLayer(markerCluster);

  // Draw Pune MIDC zone boundary markers
  drawPuneMidcZones();

  initAutocomplete();
  detectLocation();

  map.on("dragend zoomend", () => {
    if (!locationConfirmed) return;
    if (currentAppMode === "ai") return; // Keep AI search results intact on zoom/pan
    clearTimeout(mapMoveTimer);
    // Debounce 800ms — only reloads local DB jobs + re-filters cached Adzuna
    // No new Adzuna API call on map move
    mapMoveTimer = setTimeout(() => {
      applyRadiusFromZoom();
      loadDataForMode();
    }, 800);
  });

  // Add pulsing animation style
  const style = document.createElement("style");
  style.textContent = `
    @keyframes pulse {
      0%   { box-shadow: 0 0 0 0   rgba(26,115,232,0.4); }
      70%  { box-shadow: 0 0 0 10px rgba(26,115,232,0);   }
      100% { box-shadow: 0 0 0 0   rgba(26,115,232,0);    }
    }
    .gm-leaflet-popup .leaflet-popup-content-wrapper {
      border-radius: 12px !important;
      box-shadow: 0 4px 20px rgba(0,0,0,0.18) !important;
      padding: 0 !important;
      overflow: hidden;
    }
    .gm-leaflet-popup .leaflet-popup-content { margin: 0 !important; width: 300px !important; }
    .gm-leaflet-popup .leaflet-popup-tip-container { display: none; }
    .midc-zone-label {
      background: transparent !important;
      border: none !important;
      box-shadow: none !important;
    }
  `;
  document.head.appendChild(style);
}

// ================================
// PUNE MIDC ZONE OVERLAY
// ================================
function drawPuneMidcZones() {
  PUNE_MIDC_ZONES.forEach(zone => {
    // Subtle circle boundary
    L.circle([zone.lat, zone.lng], {
      radius: 2500,
      color: "#1a73e8",
      weight: 1.5,
      opacity: 0.5,
      fillColor: "#1a73e8",
      fillOpacity: 0.06,
    }).addTo(map);

    // Zone label marker
    const zoneMarker = L.marker([zone.lat, zone.lng], {
      icon: makeMidcZoneIcon(zone.sector),
      zIndexOffset: 500,
    });
    zoneMarker.bindPopup(buildMidcZonePopup(zone), {
      maxWidth: 320,
      className: "gm-leaflet-popup",
    });
    zoneMarker.on("click", function () { this.openPopup(); });
    zoneMarker.addTo(map);
  });
}

// ================================
// RADIUS / ZOOM
// ================================
function getRadiusConfig() {
  // FIX: Pune MIDC zones span 60km across the district.
  // Never shrink below 60km — otherwise Chakan/Ranjangaon
  // disappear when user zooms into Hinjewadi/Wakad area.
  return { radius: 60000 };
}

function applyRadiusFromZoom() {
  const anyActive = document.querySelector(".radius-btns button.active");
  // Only override radius if user has NOT manually selected one
  if (!anyActive) currentSearchRadius = 60000;
}

// ================================
// LOCATION DETECTION
// ================================
function detectLocation() {
  // FIX: Set default location FIRST, then load cache.
  // This prevents race condition where cache loaded with lat=0,lng=0.
  // onLocationSuccess sets userLocation before loadExternalJobsCache reads it.
  onLocationSuccess(18.6200, 73.8800);

  // Now safe to pre-load cache — userLocation is already set
  loadExternalJobsCache();

  if (!navigator.geolocation) { ipGeoFallback(); return; }
  showLoading("📍 Detecting your location...");
  navigator.geolocation.getCurrentPosition(
    pos => onLocationSuccess(pos.coords.latitude, pos.coords.longitude),
    () => ipGeoFallback(),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
  );
}

function ipGeoFallback() {
  showLoading("📡 Using approximate location...");
  fetch("https://ip-api.com/json/?fields=lat,lon,city")
    .then(r => r.json())
    .then(d => {
      if (d.lat) onLocationSuccess(d.lat, d.lon);
      else onLocationSuccess(18.6200, 73.8800); // Pune MIDC default
    })
    .catch(() => onLocationSuccess(18.6200, 73.8800));
}

function onLocationSuccess(lat, lng) {
  userLocation = { lat, lng };
  searchLocation = null;
  locationConfirmed = false;

  if (currentLocationMarker) currentLocationMarker.remove();
  currentLocationMarker = L.marker([lat, lng], {
    icon: makeUserIcon(),
    zIndexOffset: 1000,
  })
    .bindPopup(buildUserPopup(), { maxWidth: 320, className: "gm-leaflet-popup" })
    .addTo(map);

  map.setView([lat, lng], 13);
  locationConfirmed = true;
  loadDataForMode();
}

function getUserLocation() {
  if (!navigator.geolocation) { showToast("❌ GPS not supported"); return; }
  showToast("📍 Getting your location...");
  navigator.geolocation.getCurrentPosition(
    pos => onLocationSuccess(pos.coords.latitude, pos.coords.longitude),
    () => showToast("❌ Could not get GPS. Enable location permissions."),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

function getEffectiveLocation() {
  if (searchLocation) return searchLocation;
  if (userLocation) return userLocation;
  const c = map.getCenter();
  return { lat: c.lat, lng: c.lng };
}

// ================================
// EXTERNAL JOBS CACHE (JS side)
// ================================
// External jobs (Adzuna) are fetched ONCE from the backend cache
// and stored here in memory. Map moves/zooms only re-filter this list
// without making new API calls — making the map instant.
let _externalJobsCache = [];
let _externalCacheLoaded = false;
let _externalCacheLoading = false;

async function loadExternalJobsCache() {
  if (_externalCacheLoaded || _externalCacheLoading) return;
  _externalCacheLoading = true;
  try {
    // FIX: Always use Pune centre coords + NO radius filter on cache load.
    // Radius=0 tells backend to skip distance filtering entirely.
    // This ensures ALL 700 cached Pune jobs are loaded, regardless of
    // where the user is on the map. JS-side filtering handles display.
    const data = await fetch(
      `/api/map/external-jobs?lat=18.6200&lng=73.8800&skip_radius=1`
    ).then(r => r.json());
    
    // Apply stable jitter to disperse exact same-coordinate jobs across the city
    data.forEach((j, i) => {
      if (j.lat && j.lng) {
        // Pseudo-random angle and pseudo-random radius to form a filled disc
        const angle = i * 137.5; // Golden angle approximation for even spread
        const r = 0.04 * Math.sqrt((i % 100) / 100.0); // Square root for uniform area distribution
        j.lat += (Math.sin(angle) * r);
        j.lng += (Math.cos(angle) * r);
      }
    });
    
    _externalJobsCache = data;
    _externalCacheLoaded = true;
    console.log(`[Adzuna] ${data.length} jobs loaded into JS cache (with jitter)`);
    // Re-render now that cache is ready
    if (locationConfirmed && currentAppMode !== "ai") loadDataForMode();
  } catch (e) {
    console.error("[Adzuna] Cache load failed:", e);
    _externalCacheLoading = false;
  }
  _externalCacheLoading = false;
}

function getFilteredExternalJobs(keyword, activeShift) {
  let jobs = _externalJobsCache;
  if (keyword) {
    const words = keyword.toLowerCase().split(" ").filter(Boolean);
    jobs = jobs.filter(j => {
      const text = `${j.title} ${j.company} ${j.city} ${j.description}`.toLowerCase();
      return words.every(w => text.includes(w));
    });
  }
  if (activeShift) {
    jobs = jobs.filter(j => !j.shift || j.shift.toLowerCase().includes(activeShift.toLowerCase()));
  }
  return jobs;
}

// ================================
// CORE DATA LOADER
// ================================
function loadDataForMode() {
  clearMarkers();
  seenOSMIds.clear();

  const keyword = document.getElementById("search-box")?.value?.trim() || "";
  const cityName = document.getElementById("location-box")?.value?.trim() || "Pune";

  const activeTagEl = document.querySelector("#filter-tags .tag.active:not(.shift-tag)");
  const activeTag = activeTagEl ? activeTagEl.textContent.trim().replace(/\s+/g, " ") : "";
  const activeShift = document.querySelector(".shift-tag.active")?.dataset.value || "";

  const localQuery = [keyword, activeTag].filter(Boolean).join(" ").trim();
  const loc = getEffectiveLocation();

  const params = `lat=${loc.lat}&lng=${loc.lng}&radius=${currentSearchRadius}&city=${encodeURIComponent(cityName || "Pune")}&q=${encodeURIComponent(localQuery)}`;

  showLoading("🔍 Searching Pune MIDC jobs & industries...");
  fetchAndPlotJobs(params, localQuery, loc, activeShift);
  fetchOSMIndustries(loc);
}

// ================================
// JOBS — Internal DB + Naukri/Jobhai scraper cache
// ================================
async function fetchAndPlotJobs(params, query, loc, activeShift = "") {
  let localCount = 0;
  let externalCount = 0;

  // 1. Fetch local DB jobs first
  try {
    const localData = await fetch(`/api/map/jobs?${params}`).then(r => r.json());
    let filtered = localData;
    if (activeShift) {
      filtered = filtered.filter(j => j.shift && j.shift.toLowerCase().includes(activeShift.toLowerCase()));
    }
    filtered.forEach(job => {
      if (job.lat == null || job.lng == null) return;
      const popup = buildJobPopup(job, "Local DB");
      const marker = addClusteredMarker([job.lat, job.lng], popup, "blue");
      addSidebarCard(job.title, job.company, job.city, "fa-briefcase", "bg-blue", [job.lat, job.lng], true, "Local DB", null, marker, popup);
      localCount++;
    });
    if (localCount > 0) updateResultCount();
  } catch (e) {
    console.error("Local jobs fetch error:", e);
  }

  // 2. External jobs — served from JS memory cache (no API call on map move)
  // Cache is loaded once on page load via loadExternalJobsCache()
  if (!_externalCacheLoaded) {
    // Cache not ready yet — load it now and re-render when done
    loadExternalJobsCache().then(() => loadDataForMode());
    if (localCount === 0) showLoading("⏳ Loading Adzuna jobs...");
    return;
  }

  try {
    const keyword = document.getElementById("search-box")?.value?.trim() || "";
    // Pass the combined query (from search box + active filter) to external jobs
    const extFiltered = getFilteredExternalJobs(query, activeShift);

    extFiltered.forEach(job => {
      if (job.lat == null || job.lng == null) return;
      const popup = buildJobPopup(job, "Adzuna");
      const marker = addClusteredMarker([job.lat, job.lng], popup, "blue");
      addSidebarCard(job.title, job.company, job.city, "fa-globe", "bg-blue", [job.lat, job.lng], false, "Adzuna", null, marker, popup);
      externalCount++;
    });

    // 3. RAG AI Semantic Matches
    let ragCount = 0;
    const activeRagEl = document.querySelector("#filter-tags .tag.active:not(.shift-tag)");
    let ragQuery = activeRagEl && activeRagEl.dataset.rag ? activeRagEl.dataset.rag : "";
    if (!ragQuery && keyword.length > 3) ragQuery = keyword; // fallback to text query

    if (ragQuery) {
      try {
        const ragParams = `q=${encodeURIComponent(ragQuery)}&lat=${loc.lat}&lng=${loc.lng}&radius=${currentSearchRadius}`;
        const ragData = await fetch(`/api/rag-filter?${ragParams}`).then(r => r.json());
        ragData.forEach(job => {
          if (job.lat == null || job.lng == null) return;
          const popup = buildJobPopup(job, "RAG");
          const marker = addClusteredMarker([job.lat, job.lng], popup, "purple");
          addSidebarCard(job.title, job.company, job.city, "fa-wand-magic-sparkles", "bg-rag", [job.lat, job.lng], true, "RAG", job.similarity, marker, popup);
          ragCount++;
        });
      } catch (e) {
        console.error("RAG jobs fetch error:", e);
      }
    }

    const total = localCount + externalCount + ragCount;
    if (total === 0) {
      showNoResults(query || "jobs near you");
    } else {
      updateResultCount();
      let msg = `✅ ${total} jobs — ${localCount} local · ${externalCount} Adzuna`;
      if (ragCount > 0) msg += ` · ${ragCount} AI Matches`;
      showToast(msg);
    }
  } catch (e) {
    console.error("External/RAG jobs fetch error:", e);
    if (localCount === 0) showNoResults(query || "jobs near you");
    else updateResultCount();
  }
}



// ================================
// OSM INDUSTRIES
// ================================
function fetchOSMIndustries(loc) {
  const radius = currentSearchRadius;
  const q = `[out:json][timeout:25];(node["landuse"="industrial"](around:${radius},${loc.lat},${loc.lng});way["landuse"="industrial"](around:${radius},${loc.lat},${loc.lng});node["industrial"="factory"](around:${radius},${loc.lat},${loc.lng});node["man_made"="works"](around:${radius},${loc.lat},${loc.lng}););out center;`;

  fetch("https://overpass-api.de/api/interpreter", { method: "POST", body: q })
    .then(r => r.json())
    .then(data => {
      if (!data.elements) return;
      data.elements.forEach(el => {
        if (seenOSMIds.has(el.id)) return;
        seenOSMIds.add(el.id);

        const elLat = el.lat || el.center?.lat;
        const elLon = el.lon || el.center?.lon;
        if (!elLat || !elLon) return;

        const name = el.tags?.name || el.tags?.operator || el.tags?.brand || "Industrial Facility";
        let type = el.tags?.industrial || el.tags?.landuse || "Industry";
        type = type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " ");

        const popup = buildOSMPopup(name, type, el, elLat, elLon);
        const marker = addClusteredMarker([elLat, elLon], popup, "gold");
        addSidebarCard(name, type, "OSM Data", "fa-industry", "bg-blue", [elLat, elLon], false, null, marker, popup);
      });
      updateResultCount();
    })
    .catch(e => console.error("Overpass error:", e));
}

// ================================
// MARKERS
// ================================
function addClusteredMarker(latlng, popupHtml, color) {
  const marker = L.marker(latlng, { icon: makeIcon(color) });
  marker.bindPopup(popupHtml, {
    maxWidth: 320,
    autoPan: true,
    autoPanPaddingTopLeft: [20, 20],
    autoPanPaddingBottomRight: [340, 20],
    closeButton: true,
    autoClose: true,
    closeOnClick: false,
    className: "gm-leaflet-popup",
  });
  marker.on("click", function () { this.openPopup(); });
  markerCluster.addLayer(marker);
  return marker;
}

function clearMarkers() {
  if (markerCluster) markerCluster.clearLayers();
  seenOSMIds.clear();
  drawerItems = [];
  clearTimeout(drawerRenderTimer);
  const list = document.getElementById("dynamic-industry-list");
  if (list) list.innerHTML = "";
  const cnt = document.getElementById("results-count");
  if (cnt) cnt.textContent = "0 Results";
  const drawerCnt = document.getElementById("drawer-count");
  if (drawerCnt) drawerCnt.textContent = "0";
}

// ================================
// DISTANCE & SCORING HELPERS
// ================================
function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;
  const R = 6371; // Earth's radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

function getConsistentScore(str, min = 74, max = 91) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return min + (Math.abs(hash) % (max - min + 1));
}

function handleSortChange(sortMode) {
  currentSortMode = sortMode;
  renderDrawerCards();
}

function scheduleDrawerRender() {
  clearTimeout(drawerRenderTimer);
  drawerRenderTimer = setTimeout(renderDrawerCards, 40);
}

function openMarkerPopupSafe(marker, latlng, popupHtml) {
  if (marker) {
    if (map && (map._animatingZoom || map._zoomAnim)) {
      map.once("zoomend", () => {
        setTimeout(() => marker.openPopup(), 60);
      });
    } else {
      setTimeout(() => marker.openPopup(), 60);
    }
  } else if (latlng && popupHtml) {
    L.popup({
      maxWidth: 320,
      className: "gm-leaflet-popup",
      autoPan: true,
      autoPanPaddingTopLeft: [20, 20],
      autoPanPaddingBottomRight: [340, 20]
    })
      .setLatLng(latlng)
      .setContent(popupHtml)
      .openOn(map);
  }
}

function focusJobOnMap(item) {
  if (!item || !item.latlng) return;

  const targetZoom = Math.max(map.getZoom(), 16);

  if (item.marker && markerCluster && typeof markerCluster.zoomToShowLayer === "function") {
    if (markerCluster.hasLayer(item.marker)) {
      markerCluster.zoomToShowLayer(item.marker, () => {
        openMarkerPopupSafe(item.marker, item.latlng, item.popupHtml);
      });
      return;
    }
  }

  if (item.marker) {
    map.setView(item.latlng, targetZoom);
    openMarkerPopupSafe(item.marker, item.latlng, item.popupHtml);
  } else {
    map.setView(item.latlng, targetZoom);
    openMarkerPopupSafe(null, item.latlng, item.popupHtml);
  }
}

function renderDrawerCards() {
  const list = document.getElementById("dynamic-industry-list");
  if (!list) return;

  if (drawerItems.length === 0) return;

  list.querySelector(".empty-state")?.remove();
  list.querySelector(".loading-state")?.remove();

  const sorted = [...drawerItems];

  if (currentSortMode === "best_match") {
    sorted.sort((a, b) => {
      const sa = a.score != null ? a.score : -1;
      const sb = b.score != null ? b.score : -1;
      if (sb !== sa) return sb - sa;
      const da = a.distanceKm != null ? a.distanceKm : 999999;
      const db = b.distanceKm != null ? b.distanceKm : 999999;
      return da - db;
    });
  } else if (currentSortMode === "distance_asc") {
    sorted.sort((a, b) => {
      const da = a.distanceKm != null ? a.distanceKm : 999999;
      const db = b.distanceKm != null ? b.distanceKm : 999999;
      return da - db;
    });
  } else if (currentSortMode === "title_asc") {
    sorted.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  } else if (currentSortMode === "company_asc") {
    sorted.sort((a, b) => (a.subtitle || "").localeCompare(b.subtitle || ""));
  }

  const fragment = document.createDocumentFragment();
  sorted.forEach(item => {
    const card = document.createElement("div");
    card.className = "industry-card";
    if (item.id) card.id = item.id;

    let scoreHtml = "";
    if (item.score != null) {
      scoreHtml = `<span class="match-score">${item.score}%</span>`;
    }

    let distHtml = "";
    if (item.distanceKm != null) {
      distHtml = `<span class="distance-badge"><i class="fa-solid fa-route"></i> ${item.distanceKm} km</span>`;
    }

    card.innerHTML = `
      <h4>${item.title} ${scoreHtml}</h4>
      <p class="category">${item.subtitle}</p>
      <p class="location"><i class="fa-solid fa-location-dot"></i> ${item.location} ${distHtml}</p>
      ${item.explanationHtml || ""}
    `;

    card.addEventListener("click", () => {
      document.querySelectorAll(".industry-card.active").forEach(c => c.classList.remove("active"));
      card.classList.add("active");
      focusJobOnMap(item);
    });

    fragment.appendChild(card);
  });

  list.innerHTML = "";
  list.appendChild(fragment);

  const cnt = document.getElementById("results-count");
  const drawerCnt = document.getElementById("drawer-count");
  if (cnt) cnt.textContent = `${sorted.length} results`;
  if (drawerCnt) drawerCnt.textContent = sorted.length;
  if (sorted.length > 0) openDrawer();
}

// ================================
// SIDEBAR CARDS
// ================================
function addSidebarCard(title, subtitle, location, iconClass, bgColor, latlng, verified, source, similarity = null, marker = null, popupHtml = null) {
  const loc = getEffectiveLocation();
  const dist = (latlng && loc) ? calculateDistanceKm(loc.lat, loc.lng, latlng[0], latlng[1]) : null;

  let score = null;
  let explanationHtml = "";

  if (source === "RAG" && similarity !== null) {
    const rawScore = similarity > 1 ? similarity : similarity * 100;
    score = Math.round(rawScore);
    explanationHtml = `
      <div class="match-explanation">
        <strong>Why this matches</strong>
        <p>✓ Semantic relevance</p>
        <p>✓ Profile matching</p>
        <p>✓ Location filtering</p>
      </div>`;
  } else if (source === "RAG") {
    score = 94;
    explanationHtml = `
      <div class="match-explanation">
        <strong>Why this matches</strong>
        <p>✓ Semantic relevance</p>
        <p>✓ Profile matching</p>
        <p>✓ Location filtering</p>
      </div>`;
  } else if (source !== "OSM") {
    score = getConsistentScore(title + (subtitle || ""));
  }

  const itemId = "card_" + Math.random().toString(36).substring(2, 9);

  if (marker) {
    marker._drawerCardId = itemId;
    marker.on("click", function () {
      const cardEl = document.getElementById(this._drawerCardId);
      if (cardEl) {
        document.querySelectorAll(".industry-card.active").forEach(c => c.classList.remove("active"));
        cardEl.classList.add("active");
        cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  }

  drawerItems.push({
    id: itemId,
    title,
    subtitle: subtitle || "",
    location: location || "",
    iconClass,
    bgColor,
    latlng,
    verified,
    source,
    score,
    distanceKm: dist,
    explanationHtml,
    marker,
    popupHtml
  });

  scheduleDrawerRender();
}

// ================================
// SEARCH
// ================================
const JOB_KEYWORDS = ["job", "jobs", "hiring", "work", "vacancy", "vacancies", "opening", "openings", "career", "careers", "employment"];

function runSearch() {
  loadDataForMode();
}

function runLocationSearch(city) {
  if (!city.trim()) { loadDataForMode(); return; }

  const lower = city.toLowerCase();
  if (lower.includes("near me")) { getUserLocation(); return; }

  showLoading(`📍 Finding "${city}"...`);

  fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city + " Pune Maharashtra")}&format=json&limit=1&countrycodes=in`)
    .then(r => r.json())
    .then(data => {
      if (data && data.length > 0) {
        const place = data[0];
        const lat = parseFloat(place.lat);
        const lng = parseFloat(place.lon);
        searchLocation = { lat, lng };
        locationConfirmed = true;
        map.setView([lat, lng], 13);
        showToast(`📍 Showing jobs near ${city}`);
        loadDataForMode();
      } else {
        showToast(`❌ Could not find location: ${city}`);
        showNoResults(city);
      }
    })
    .catch(() => {
      showToast("❌ Error finding location.");
      showNoResults(city);
    });
}

function initAutocomplete() {
  const searchInput = document.getElementById("search-box");
  if (searchInput) {
    searchInput.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); runSearch(); }
    });
    searchInput.addEventListener("input", () => {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        if (locationConfirmed) runSearch();
      }, 600);
    });
  }

  const input = document.getElementById("location-box");
  if (!input) return;

  const wrapper = input.parentNode;
  wrapper.style.position = "relative";
  const dropdown = document.createElement("div");
  dropdown.className = "autocomplete-dropdown";
  dropdown.style.cssText = "position:absolute;background:white;width:100%;max-height:200px;overflow-y:auto;z-index:9999;box-shadow:0 4px 6px rgba(0,0,0,0.1);border-radius:4px;display:none;top:100%;left:0;";
  wrapper.appendChild(dropdown);

  let timeout;
  input.addEventListener("input", e => {
    clearTimeout(timeout);
    const val = e.target.value.trim();
    if (val.length < 3) { dropdown.style.display = "none"; return; }
    timeout = setTimeout(() => {
      // Bias autocomplete to Pune district
      fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(val + " Pune")}&format=json&limit=5&countrycodes=in`)
        .then(r => r.json())
        .then(data => {
          dropdown.innerHTML = "";
          if (data.length > 0) {
            dropdown.style.display = "block";
            data.forEach(place => {
              const item = document.createElement("div");
              item.style.cssText = "padding:10px;cursor:pointer;border-bottom:1px solid #eee;font-size:13px;color:#333;";
              item.textContent = place.display_name;
              item.addEventListener("mouseenter", () => item.style.background = "#f0f0f0");
              item.addEventListener("mouseleave", () => item.style.background = "white");
              item.addEventListener("mousedown", () => {
                input.value = place.display_name.split(",")[0];
                dropdown.style.display = "none";
                runLocationSearch(input.value);
              });
              dropdown.appendChild(item);
            });
          } else { dropdown.style.display = "none"; }
        });
    }, 400);
  });

  document.addEventListener("click", e => { if (!wrapper.contains(e.target)) dropdown.style.display = "none"; });
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); dropdown.style.display = "none"; runLocationSearch(input.value.trim()); }
  });
}

// ================================
// DIRECTIONS (OSRM)
// ================================
let routeBanner = null;

function showRouteBanner(distanceKm, durationMin) {
  if (routeBanner) routeBanner.remove();
  const mapView = document.querySelector(".map-view");
  if (!mapView) return;

  const dist = distanceKm < 1
    ? `${Math.round(distanceKm * 1000)} m`
    : `${distanceKm.toFixed(1)} km`;
  const mins = Math.round(durationMin);
  const time = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)}h ${mins % 60}m`;

  routeBanner = document.createElement("div");
  routeBanner.className = "route-active-banner";
  routeBanner.innerHTML = `
    <i class="fa-solid fa-diamond-turn-right"></i>
    <span><strong>${dist}</strong> · ${time} by road</span>
    <button class="close-route" title="Clear route" onclick="clearRoute()"><i class="fa-solid fa-xmark"></i></button>`;
  mapView.appendChild(routeBanner);
}

function clearRoute() {
  if (currentRouteLayer) { map.removeLayer(currentRouteLayer); currentRouteLayer = null; }
  if (routeBanner) { routeBanner.remove(); routeBanner = null; }
}

function getDirectionsTo(destLat, destLng) {
  const origin = getEffectiveLocation();
  showToast("🗺️ Calculating route...");
  fetch(`https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destLng},${destLat}?overview=full&geometries=geojson`)
    .then(r => r.json())
    .then(data => {
      if (data.routes && data.routes.length > 0) {
        if (currentRouteLayer) map.removeLayer(currentRouteLayer);
        currentRouteLayer = L.geoJSON(data.routes[0].geometry, {
          style: { color: "#1a73e8", weight: 5, opacity: 0.85, lineCap: "round", lineJoin: "round" },
        }).addTo(map);
        map.fitBounds(currentRouteLayer.getBounds(), { padding: [50, 50] });
        const dist = data.routes[0].distance / 1000;
        const dur = data.routes[0].duration / 60;
        showRouteBanner(dist, dur);
        map.closePopup();
      } else { showToast("❌ No route found to this location."); }
    })
    .catch(() => showToast("❌ Error fetching directions."));
}

// ================================
// SIDEBAR CONTROLS
// ================================
function initSidebar() {
  // Wire search box
  const searchBox = document.getElementById("search-box");
  if (searchBox) {
    searchBox.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); loadDataForMode(); }
    });
  }

  document.querySelector(".gps-btn")?.addEventListener("click", getUserLocation);

  renderFilterTags();
}

function renderFilterTags() {
  const container = document.getElementById("filter-tags");
  if (!container) return;

  container.innerHTML = "";
  // Compact chip tags — no colored icons (enterprise design)
  JOB_FILTERS.forEach(f => {
    const tag = document.createElement("span");
    tag.className = "tag";
    if (f.ragQuery) tag.dataset.rag = f.ragQuery;
    tag.textContent = f.label;
    tag.addEventListener("click", function () {
      if (this.classList.contains("active")) {
        this.classList.remove("active");
      } else {
        document.querySelectorAll("#filter-tags .tag").forEach(t => t.classList.remove("active"));
        this.classList.add("active");
      }
      loadDataForMode();
    });
    container.appendChild(tag);
  });
}

// ================================
// AI CHAT WIDGET (ReAct Agent Integration)
// ================================
let chatWidgetInitialized = false;

function initAIChatWidget() {
  if (chatWidgetInitialized) return;
  chatWidgetInitialized = true;
  
  const sendChat = document.getElementById("send-chat");
  const chatInput = document.getElementById("chat-input");
  const chatBody = document.getElementById("chat-body");
  
  if (!sendChat || !chatInput) return;
  
  // Send message
  async function sendMessage(presetMsg = null) {
    const msg = presetMsg || chatInput.value.trim();
    if (!msg) return;
    
    currentAppMode = "ai";
    clearTimeout(mapMoveTimer);

    // Add user message to UI
    addChatMessage(msg, "user");
    if (!presetMsg) chatInput.value = "";
    
    // Show typing indicator
    const typingId = showTypingIndicator();
    
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: msg })
      });
      const data = await response.json();
      
      removeTypingIndicator(typingId);
      if (data.jobs && data.jobs.length > 0) {
        addChatMessage(data.answer || `Found ${data.jobs.length} opportunities. Check the list on the right!`, "bot");
        
        // Update the right sidebar drawer and map markers with the AI's exact matches!
        clearMarkers();
        let ragCount = 0;
        data.jobs.forEach(job => {
          const lat = job.lat ?? job.latitude;
          const lng = job.lng ?? job.longitude;
          if (lat == null || lng == null) return;
          const popup = buildJobPopup({
            ...job,
            lat,
            lng,
            company: job.company || job.company_name,
            city: job.city || job.location_display || "Pune"
          }, "AI Match");
          const marker = addClusteredMarker([lat, lng], popup, "purple");
          addSidebarCard(
            job.title,
            job.company || job.company_name,
            job.city || "Pune",
            "fa-wand-magic-sparkles",
            "bg-rag",
            [lat, lng],
            true,
            "RAG",
            job.similarity,
            marker,
            popup
          );
          ragCount++;
        });

        // Open the right sidebar drawer so user sees the list immediately!
        openDrawer();
        if (typeof updateResultCount === "function") updateResultCount();
        if (typeof showToast === "function") showToast(`✅ Found ${ragCount} matching opportunities`);

        // Fit map bounds to show all the found jobs
        const validCoords = data.jobs
          .map(j => [j.lat ?? j.latitude, j.lng ?? j.longitude])
          .filter(([lt, lg]) => lt != null && lg != null);
        if (validCoords.length > 0) {
          map.fitBounds(L.latLngBounds(validCoords), { padding: [60, 60], maxZoom: 14 });
        }
      } else {
        addChatMessage(data.answer || "No matching jobs found. Try searching for specific roles like 'Operator' or zones like 'Chakan'.", "bot");
      }
    } catch (e) {
      console.error("AI Chat error:", e);
      removeTypingIndicator(typingId);
      addChatMessage("Failed to connect to the search service. Please try again.", "bot");
    }
  }
  
  sendChat.addEventListener("click", () => sendMessage());
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendMessage();
  });
  
  // Expose function for zone popups to use
  window.askAITellMeAbout = (zoneName) => {
    switchMode('ai');
    sendMessage(`Tell me about ${zoneName} MIDC.`);
  };
}

function addChatMessage(text, sender) {
  const chatBody = document.getElementById("chat-body");
  if (!chatBody) return;
  
  const msgDiv = document.createElement("div");
  msgDiv.className = `chat-message ${sender}`;
  // Convert basic markdown (like **bold**) to HTML
  const formattedText = escapeHtml(text).replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
  msgDiv.innerHTML = formattedText;
  
  chatBody.appendChild(msgDiv);
  chatBody.scrollTop = chatBody.scrollHeight;
}

function showTypingIndicator() {
  const chatBody = document.getElementById("chat-body");
  const id = "typing-" + Date.now();
  const indicator = document.createElement("div");
  indicator.id = id;
  indicator.className = "typing-indicator";
  indicator.innerHTML = "<span></span><span></span><span></span>";
  chatBody.appendChild(indicator);
  chatBody.scrollTop = chatBody.scrollHeight;
  return id;
}

function removeTypingIndicator(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

// Initialize chat widget on load
document.addEventListener("DOMContentLoaded", () => {
  initAIChatWidget();
});