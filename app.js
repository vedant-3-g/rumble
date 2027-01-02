import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Pane, useMap } from 'react-leaflet';
import L from 'leaflet';
import '@maplibre/maplibre-gl-leaflet';
import htm from 'htm';
import { createClient } from '@supabase/supabase-js';
import {
  REALTIME_CONFIG,
  subscribeDrivers,
  subscribeDispatches,
  upsertDriverLocation,
  assignClosestDriver
} from './realtime.js';

const html = htm.bind(React.createElement);
let isAmbulanceActive = false;

function VectorBaseLayer({ mapRef }) {
  const map = useMap();
  useEffect(() => {
    if (mapRef) mapRef.current = map;
  }, [map, mapRef]);
  useEffect(() => {
    let glLayer = null;
    let cancelled = false;
    fetch('https://tiles.openfreemap.org/styles/liberty')
      .then((res) => res.json())
      .then((style) => {
        if (cancelled) return;
        const MAP_COLORS = {
          land: '#F5F0E5',
          park: '#6FD68A',
          water: '#38BDF8',
          road: '#FDE68A',
          minorRoad: '#D5D8D5',
          building: '#EAE5D9'
        };
        style.layers = (style.layers || [])
          .filter((layer) => {
            const id = (layer.id || '').toLowerCase();
            const source = (layer['source-layer'] || '').toLowerCase();
            return source !== 'poi' && !id.includes('poi') && !id.includes('shield') && !id.includes('highway_ref') && !id.includes('road_ref');
          })
          .map((layer) => {
            const source = (layer['source-layer'] || '').toLowerCase();
            const next = { ...layer };
            if (next.type === 'background') {
              next.paint = { ...(next.paint || {}), 'background-color': MAP_COLORS.land };
            } else if (['park', 'landuse', 'landcover'].includes(source) && next.type === 'fill') {
              next.paint = { ...(next.paint || {}), 'fill-color': MAP_COLORS.park, 'fill-opacity': 0.92 };
            } else if (source === 'water' && next.type === 'fill') {
              next.paint = { ...(next.paint || {}), 'fill-color': MAP_COLORS.water };
            } else if (['water', 'waterway'].includes(source) && next.type === 'line') {
              next.paint = { ...(next.paint || {}), 'line-color': MAP_COLORS.water };
            } else if (source === 'building' && next.type === 'fill-extrusion') {
              next.layout = { ...(next.layout || {}), visibility: 'none' };
            } else if (source === 'building' && next.type === 'fill') {
              next.paint = {
                ...(next.paint || {}),
                'fill-color': MAP_COLORS.building,
                'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, 0.55],
                'fill-outline-color': 'transparent'
              };
            } else if (source === 'transportation' && next.type === 'line') {
              const id = (next.id || '').toLowerCase();
              const isCasing = id.includes('casing') || id.includes('outline') || id.includes('border');
              next.layout = {
                ...(next.layout || {}),
                'line-join': 'round',
                'line-cap': 'round'
              };
              next.paint = {
                ...(next.paint || {}),
                'line-color': isCasing
                  ? '#E7E2D6'
                  : [
                      'match',
                      ['get', 'class'],
                      ['motorway', 'trunk', 'primary'],
                      MAP_COLORS.road,
                      ['secondary', 'tertiary'],
                      '#8495A3',
                      MAP_COLORS.minorRoad
                    ],
                'line-opacity': isCasing
                  ? 0.75
                  : ['interpolate', ['linear'], ['zoom'], 9, 0.7, 13, 1]
              };
            }
            return next;
          });
        const nonRoadLayers = style.layers.filter((l) => (l['source-layer'] || '').toLowerCase() !== 'transportation' || l.type !== 'line');
        const roadLineLayers = style.layers.filter((l) => (l['source-layer'] || '').toLowerCase() === 'transportation' && l.type === 'line');
        const firstLabelIdx = nonRoadLayers.findIndex((l) => l.type === 'symbol');
        if (firstLabelIdx >= 0) {
          nonRoadLayers.splice(firstLabelIdx, 0, ...roadLineLayers);
          style.layers = nonRoadLayers;
        } else {
          style.layers = [...nonRoadLayers, ...roadLineLayers];
        }
        glLayer = L.maplibreGL({ style }).addTo(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (glLayer) map.removeLayer(glLayer);
    };
  }, [map]);
  return null;
}

const SUPABASE_URL =
  (typeof window !== 'undefined' && window.ENV?.VITE_SUPABASE_URL) ||
  REALTIME_CONFIG.url;
const SUPABASE_KEY =
  (typeof window !== 'undefined' && window.ENV?.VITE_SUPABASE_ANON_KEY) ||
  REALTIME_CONFIG.anonKey;

const hasValidSupabaseConfig =
  Boolean(SUPABASE_URL && SUPABASE_URL.startsWith('http')) &&
  Boolean(SUPABASE_KEY && SUPABASE_KEY.length > 10);

const supabase = hasValidSupabaseConfig ? createClient(SUPABASE_URL, SUPABASE_KEY) : null;

const PUNE_CENTER = [18.5204, 73.8567];

const FALLBACK_HOSPITALS = [
  {
    id: 'hosp-ruby',
    name: 'Ruby Hall Clinic',
    lat: 18.5336,
    lng: 73.8772,
    cardiac_beds: 6,
    trauma_beds: 4,
    maternity_beds: 3
  },
  {
    id: 'hosp-sahyadri',
    name: 'Sahyadri Hospital',
    lat: 18.5112,
    lng: 73.8396,
    cardiac_beds: 4,
    trauma_beds: 5,
    maternity_beds: 4
  },
  {
    id: 'hosp-jehangir',
    name: 'Jehangir Hospital',
    lat: 18.5293,
    lng: 73.8758,
    cardiac_beds: 5,
    trauma_beds: 3,
    maternity_beds: 5
  }
];

const FALLBACK_AMBULANCES = [
  { id: 'AMB-1', driver_name: '', unit_label: 'AMB-1', type: 'ALS', lat: 18.5245, lng: 73.8485, status: 'AVAILABLE' },
  { id: 'ALS-02', driver_name: 'S. Kulkarni', type: 'ALS', lat: 18.5310, lng: 73.8640, status: 'AVAILABLE' },
  { id: 'BLS-03', driver_name: 'A. Patil', type: 'BLS', lat: 18.5140, lng: 73.8590, status: 'AVAILABLE' },
  { id: 'ALS-04', driver_name: 'V. Joshi', type: 'ALS', lat: 18.5590, lng: 73.7868, status: 'AVAILABLE' },
  { id: 'BLS-05', driver_name: 'M. Shinde', type: 'BLS', lat: 18.5074, lng: 73.8077, status: 'AVAILABLE' },
  { id: 'ALS-06', driver_name: 'P. Jadhav', type: 'ALS', lat: 18.5089, lng: 73.9259, status: 'AVAILABLE' },
  { id: 'BLS-07', driver_name: 'K. Pawar', type: 'BLS', lat: 18.4575, lng: 73.8508, status: 'AVAILABLE' },
  { id: 'ALS-08', driver_name: 'N. Gokhale', type: 'ALS', lat: 18.5679, lng: 73.9143, status: 'AVAILABLE' },
  { id: 'BLS-09', driver_name: 'T. Bhosale', type: 'BLS', lat: 18.5987, lng: 73.7604, status: 'AVAILABLE' },
  { id: 'ALS-10', driver_name: 'D. More', type: 'ALS', lat: 18.5158, lng: 73.8415, status: 'AVAILABLE' },
  { id: 'BLS-11', driver_name: 'S. Chavan', type: 'BLS', lat: 18.6298, lng: 73.7997, status: 'AVAILABLE' }
];

const TRIAGE_TYPES = [
  { id: 'Cardiac / Chest Pain', title: 'Cardiac / Chest Pain', sub: 'ALS Priority • Heart', bedKey: 'cardiac_beds', requireALS: true, tag: 'ALS · P1', accent: '#ff5c6c', glow: '255, 92, 108' },
  { id: 'Road Trauma / Bleeding', title: 'Road Trauma / Bleeding', sub: 'ALS Priority • Injury', bedKey: 'trauma_beds', requireALS: true, tag: 'TRAUMA · P1', accent: '#e0be7c', glow: '224, 190, 124' },
  { id: 'Maternity / Labor', title: 'Maternity / Labor', sub: 'Obstetric Care', bedKey: 'maternity_beds', requireALS: false, tag: 'OB · PRIORITY', accent: '#a4ecf2', glow: '164, 236, 242' }
];

function TriageIcon({ id }) {
  if (id === 'Cardiac / Chest Pain') {
    return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h4l2.2-5 3.6 10 2.2-5H21" /></svg>`;
  }
  if (id === 'Road Trauma / Bleeding') {
    return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2.8 19a1.5 1.5 0 0 0 1.3 2.2h15.8a1.5 1.5 0 0 0 1.3-2.2L12 3Z" /><path d="M12 9v5M12 17.5h.01" /></svg>`;
  }
  return html`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.6-7-10.2A4.2 4.2 0 0 1 12 6.8a4.2 4.2 0 0 1 7 3c0 5.6-7 10.2-7 10.2Z" /><path d="M12 9.5v4.5M9.75 11.75h4.5" /></svg>`;
}

const DEMO_LOCATIONS = [
  { label: 'Katraj', coords: [18.4575, 73.8508] },
  { label: 'Hadapsar', coords: [18.5089, 73.9259] }
];

function createUserLocationIcon(isSimulatedPin) {
  const label = isSimulatedPin ? 'Drag Pin' : 'You are here';
  return L.divIcon({
    className: 'custom-pin',
    html: `<div style="position:relative;display:flex;flex-direction:column;align-items:center;">
      <div style="position:relative;width:44px;height:44px;display:flex;align-items:center;justify-content:center;">
        <div style="position:absolute;width:44px;height:44px;border-radius:9999px;background:rgba(164,236,242,0.16);"></div>
        <div style="position:relative;width:16px;height:16px;border-radius:9999px;background:#2866BE;border:2px solid #FFFFFF;box-shadow:0 0 12px rgba(40,102,190,0.65);"></div>
      </div>
      <div style="margin-top:2px;padding:3px 8px;border-radius:9999px;background:rgba(162,184,197,0.12);border:1px solid rgba(255,255,255,0.2);backdrop-filter:blur(12px);color:#F5F8FA;font-size:10px;font-weight:700;white-space:nowrap;">${label}</div>
    </div>`,
    iconSize: [88, 66],
    iconAnchor: [44, 22]
  });
}

function createPillPinIcon(bg, fg, text, pulsing = false, ringClass = 'radar-ring') {
  const ring = pulsing ? `<div class="${ringClass}"></div>` : '';
  return L.divIcon({
    className: 'custom-pin',
    html: `<div class="radar-marker">${ring}<div style="
      position:relative;
      background:${bg};
      color:${fg};
      font-weight:800;
      font-size:10px;
      padding:4px 8px;
      border-radius:9999px;
      border:1.5px solid rgba(255,255,255,0.85);
      box-shadow:0 2px 10px rgba(0,0,0,0.7);
      white-space:nowrap;
      text-align:center;
    ">${text}</div></div>`,
    iconSize: [56, 26],
    iconAnchor: [28, 13]
  });
}

function createLiveAmbulanceIcon(label) {
  return L.divIcon({
    className: 'custom-pin',
    html: `<div style="position:relative;width:56px;height:56px;display:flex;align-items:center;justify-content:center;" title="${label}">
      <div class="live-gps-ring" style="width:56px;height:56px;border:none;background:rgba(34,211,238,0.12);"></div>
      <div style="position:absolute;width:44px;height:44px;border-radius:9999px;background:rgba(34,211,238,0.22);"></div>
      <div style="position:relative;width:32px;height:32px;border-radius:9999px;background:#0E2329;border:1px solid rgba(34,211,238,0.9);display:flex;align-items:center;justify-content:center;">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#22D3EE" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10 17h4V5H2v12h3"/>
          <path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5"/>
          <path d="M14 17h1"/>
          <circle cx="7.5" cy="17.5" r="2.5"/>
          <circle cx="17.5" cy="17.5" r="2.5"/>
        </svg>
      </div>
    </div>`,
    iconSize: [56, 56],
    iconAnchor: [28, 28]
  });
}

function createPatientPersonIcon() {
  return L.divIcon({
    className: 'custom-pin',
    html: `<div style="position:relative;width:34px;height:34px;border-radius:999px;background:radial-gradient(circle at 35% 30%,#38BDF8 0%,#2563EB 70%,#1D4ED8 100%);border:2px solid rgba(255,255,255,0.95);box-shadow:0 0 0 4px rgba(56,189,248,0.24),0 0 14px rgba(37,99,235,0.55);display:grid;place-items:center;" title="Your Location">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="#FFFFFF" aria-hidden="true">
        <circle cx="12" cy="7.5" r="4" />
        <path d="M4.5 20.5c0-3.6 3.35-6 7.5-6s7.5 2.4 7.5 6v.5h-15v-.5z" />
      </svg>
    </div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18]
  });
}

function createHospitalMarkerIcon(label) {
  return L.divIcon({
    className: 'custom-pin',
    html: `<div class="hospital-marker" title="${label}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="17" rx="3" />
        <path d="M12 8.5v8M8 12.5h8" />
      </svg>
    </div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17]
  });
}

function createStandbyAmbulanceIcon(label, isStale = false) {
  return L.divIcon({
    className: 'custom-pin',
    html: `<div style="display:flex;flex-direction:column;align-items:center;gap:3px;opacity:${isStale ? 0.5 : 1};">
      <div style="padding:2px 7px;border-radius:999px;background:rgba(11,18,22,0.88);border:1px solid rgba(255,255,255,0.16);color:#F5F8FA;font-size:10px;font-weight:700;white-space:nowrap;">${label}${isStale ? ' • stale' : ''}</div>
      <div class="standby-ambulance-marker" title="${label}">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#CAA15B" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10 17h4V5H2v12h3"/>
          <path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5"/>
          <path d="M14 17h1"/>
          <circle cx="7.5" cy="17.5" r="2.5"/>
          <circle cx="17.5" cy="17.5" r="2.5"/>
        </svg>
      </div>
    </div>`,
    iconSize: [120, 56],
    iconAnchor: [60, 39]
  });
}

function createPinIcon(color, text, pulsing = false, ringClass = 'radar-ring') {
  const ring = pulsing ? `<div class="${ringClass}"></div>` : '';
  return L.divIcon({
    className: 'custom-pin',
    html: `<div class="radar-marker">${ring}<div style="
      position:relative;
      width:16px;
      height:16px;
      background:${color};
      border-radius:50%;
      border:2px solid #F8FAFC;
      box-shadow:0 0 12px ${color}, 0 2px 8px rgba(0,0,0,0.75);
    " title="${text}"></div></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12]
  });
}

function haversineKm(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function distanceSq(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

const ROLE_KEY = 'rumbleaid_locked_role';

function useAppRole() {
  const [role, setRoleState] = useState(() => {
    try {
      return localStorage.getItem(ROLE_KEY) || null;
    } catch {
      return null;
    }
  });

  const lockRole = (nextRole) => {
    try {
      localStorage.setItem(ROLE_KEY, nextRole);
    } catch {}
    setRoleState(nextRole);
  };

  const resetRole = () => {
    try {
      localStorage.removeItem(ROLE_KEY);
    } catch {}
    setRoleState(null);
  };

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === ROLE_KEY) setRoleState(e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return { role, lockRole, resetRole };
}

const PROFILE_KEY = 'rumbleaid_patient_profile';

function loadPatientProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function PatientProfileForm({ onSaved, onClose }) {
  const existing = loadPatientProfile() || {};
  const [form, setForm] = useState({
    medicalId: existing.medicalId || 'MED-PNQ-4092',
    fullName: existing.fullName || '',
    address: existing.address || '',
    familyName: existing.familyName || '',
    familyPhone: existing.familyPhone || '',
    insuranceProvider: existing.insuranceProvider || '',
    policyNumber: existing.policyNumber || '',
    bloodGroup: existing.bloodGroup || '',
    allergies: existing.allergies || ''
  });

  const update = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSave = (e) => {
    e.preventDefault();
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(form));
    } catch {}
    if (onSaved) onSaved(form);
  };

  return html`
    <div className="mode-gate" onClick=${onClose}>
      <form className="profile-sheet" onSubmit=${handleSave} onClick=${(e) => e.stopPropagation()}>
        <div className="sheet-header">
          <h2>Emergency Medical ID</h2>
          <button type="button" className="sheet-close" onClick=${onClose} aria-label="Close">✕</button>
        </div>
        <p className="profile-sub">
          Shared automatically with the assigned ambulance & hospital when you trigger SOS.
        </p>

        <label>
          Medical ID *
          <input required value=${form.medicalId} onInput=${update('medicalId')} placeholder="MED-PNQ-4092" />
        </label>

        <label>
          Full Name *
          <input required value=${form.fullName} onInput=${update('fullName')} placeholder="Patient full name" />
        </label>

        <label>
          Home Address *
          <textarea required rows=${2} value=${form.address} onInput=${update('address')} placeholder="Flat, building, area, Pune" />
        </label>

        <div className="profile-row">
          <label>
            Family Contact Name *
            <input required value=${form.familyName} onInput=${update('familyName')} placeholder="Spouse / Parent" />
          </label>
          <label>
            Family Phone *
            <input required type="tel" value=${form.familyPhone} onInput=${update('familyPhone')} placeholder="+91 98XXXXXXXX" />
          </label>
        </div>

        <div className="profile-row">
          <label>
            Insurance Provider
            <input value=${form.insuranceProvider} onInput=${update('insuranceProvider')} placeholder="e.g. Star Health / HDFC Ergo" />
          </label>
          <label>
            Policy Number
            <input value=${form.policyNumber} onInput=${update('policyNumber')} placeholder="Policy / TPA ID" />
          </label>
        </div>

        <div className="profile-row">
          <label>
            Blood Group
            <input value=${form.bloodGroup} onInput=${update('bloodGroup')} placeholder="O+, A+, B-..." />
          </label>
          <label>
            Allergies / Notes
            <input value=${form.allergies} onInput=${update('allergies')} placeholder="Optional" />
          </label>
        </div>

        <button type="submit" className="profile-save-btn">
          Save Emergency Profile
        </button>
      </form>
    </div>
  `;
}

const MODES = [
  { id: 'Patient SOS', title: 'Patient / SOS', desc: 'One-thumb emergency dispatch, live ambulance tracking & medical profile.', accent: '#ff5c6c' },
  { id: 'Ambulance Driver', title: 'Ambulance Driver', desc: 'Accept dispatches, navigate routes & update arrival status.', accent: '#e0be7c' },
  { id: 'Hospital Command', title: 'Command Center', desc: 'Monitor fleet availability, triage alerts & hospital readiness.', accent: '#a4ecf2' }
];

function ModeGate({ onSelectMode }) {
  const modes = [
    {
      id: 'Patient SOS',
      shortLabel: 'PATIENT / SOS',
      title: 'Patient / SOS',
      desc: 'One-thumb emergency dispatch, live ambulance tracking & instant medical ID.',
      cta: 'ENTER SOS',
      bg: './1.png',
      mobileBg: './1.png',
      accent: 'sos',
      icon: html`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`
    },
    {
      id: 'Ambulance Driver',
      shortLabel: 'DRIVER',
      title: 'Ambulance Driver',
      desc: 'Accept dispatches, turn-by-turn routing & live arrival updates.',
      cta: 'START SHIFT',
      bg: './2.png',
      mobileBg: './2.png',
      accent: 'driver',
      icon: html`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="3" width="15" height="13" rx="2"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`
    },
    {
      id: 'Hospital Command',
      shortLabel: 'COMMAND',
      title: 'Command Center',
      desc: 'Monitor fleet availability, triage alerts & hospital bed readiness.',
      cta: 'OPEN COMMAND',
      bg: './3.png',
      mobileBg: './3.png',
      accent: 'command',
      icon: html`<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>`
    }
  ];

  const [activeId, setActiveId] = useState(modes[0].id);
  const activeMode = modes.find((m) => m.id === activeId) || modes[0];

  useEffect(() => {
    modes.forEach((m) => {
      const img = new Image();
      img.src = m.bg;
    });
  }, []);

  return html`
    <div className="mode-gate mode-gate-cinematic">
      <div className="mode-gate-bg-wrapper" aria-hidden="true">
        ${modes.map((m) => html`
          <picture key=${m.id} className=${`mode-bg-picture ${m.id === activeId ? 'is-active' : ''}`}>
            <source media="(max-width: 768px)" srcSet=${m.mobileBg} />
            <img src=${m.bg} alt="" className="mode-bg-img" />
          </picture>
        `)}
      </div>
      <div className="mode-scrim" aria-hidden="true"></div>

      <div className="mode-gate-shell">
        <header className="rumble-header-left">
          <img src="/chopper.jpg" alt="RumbleAid" className="brand-avatar" />
          <div className="brand-info">
            <div className="brand-name-row">
              <span className="brand-name">Rumble<span className="brand-accent">Aid</span></span>
              <svg className="brand-heartbeat" viewBox="0 0 36 16" fill="none" aria-hidden="true">
                <path d="M1 9H8L11.5 2L16.5 14L20.5 6L23 9H35" stroke="#ff3659" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div className="brand-tagline">HELP. REACH. SAVE.</div>
          </div>
        </header>

        <section className="mode-hero-right" aria-live="polite">
          <h1>${activeMode.title}</h1>
          <p>${activeMode.desc}</p>
          <button
            type="button"
            className=${`mode-cta-btn mode-cta-${activeMode.accent}`}
            onClick=${() => onSelectMode(activeMode.id)}
          >
            ${activeMode.cta}
          </button>
        </section>

        <div className="mode-cards-dock" role="tablist" aria-label="Select App Mode">
          ${modes.map((m) => {
            const isActive = m.id === activeId;
            return html`
              <button
                key=${m.id}
                type="button"
                role="tab"
                aria-selected=${isActive}
                className=${`mode-dock-card mode-${m.accent} ${isActive ? 'is-active' : ''}`}
                onMouseEnter=${() => setActiveId(m.id)}
                onFocus=${() => setActiveId(m.id)}
                onClick=${() => setActiveId(m.id)}
                onDoubleClick=${() => onSelectMode(m.id)}
              >
                <span className="mode-icon-wrap">${m.icon}</span>
                <span className="mode-dock-label">${m.shortLabel}</span>
              </button>
            `;
          })}
        </div>
      </div>
    </div>
  `;
}

function App() {
  const { role: lockedRole, lockRole, resetRole } = useAppRole();
  const activeView = lockedRole || 'Patient SOS';
  const setActiveView = (nextRole) => lockRole(nextRole);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [ambulances, setAmbulances] = useState(FALLBACK_AMBULANCES);
  const [hospitals, setHospitals] = useState([]);
  const [hospitalsError, setHospitalsError] = useState(false);
  const [hospitalsLoading, setHospitalsLoading] = useState(true);
  const [osmHospitals, setOsmHospitals] = useState([]);
  const [activeEmergency, setActiveEmergency] = useState(null);
  const [triageType, setTriageType] = useState('Cardiac / Chest Pain');
  const [isBystander, setIsBystander] = useState(false);
  const [patientCoords, setPatientCoords] = useState([18.4529, 73.8652]);
  const [locationLabel, setLocationLabel] = useState('Patient Pin (Drag to Move)');
  const [isSimulatedPin, setIsSimulatedPin] = useState(true);
  const [routeCoords, setRouteCoords] = useState(null);
  const [routeEtaMin, setRouteEtaMin] = useState(6);
  const [showHospitalsSheet, setShowHospitalsSheet] = useState(false);
  const [selectedDriverId, setSelectedDriverId] = useState(() => {
    try {
      let id = localStorage.getItem('rumbleaid_driver_id');
      if (!id) {
        id = 'AMB-' + Math.random().toString(36).slice(2, 7).toUpperCase();
        localStorage.setItem('rumbleaid_driver_id', id);
      }
      return id;
    } catch {
      return 'AMB-' + Math.random().toString(36).slice(2, 7).toUpperCase();
    }
  });
  const setDriverUnit = (id) => {
    try {
      localStorage.setItem('rumbleaid_driver_id', id);
    } catch {}
    setSelectedDriverId(id);
  };
  const [isBroadcastingGps, setIsBroadcastingGps] = useState(false);
  const driverGpsRef = useRef(null);
  const driverProfileRef = useRef(null);
  const [driverProfile, setDriverProfile] = useState(() => {
    try {
      const raw = localStorage.getItem('rumbleaid_driver_profile');
      return raw ? JSON.parse(raw) : { driver_name: '', driver_phone: '', vehicle_number: '' };
    } catch {
      return { driver_name: '', driver_phone: '', vehicle_number: '' };
    }
  });
  const updateDriverProfile = (field, value) => {
    setDriverProfile((prev) => {
      const next = { ...prev, [field]: value };
      driverProfileRef.current = next;
      try {
        localStorage.setItem('rumbleaid_driver_profile', JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const saveDriverProfile = async (e) => {
    if (e) e.preventDefault();
    const unit = ambulances.find((a) => a.id === selectedDriverId);
    const lat = driverGpsRef.current?.lat ?? unit?.lat ?? patientCoords[0];
    const lng = driverGpsRef.current?.lng ?? unit?.lng ?? patientCoords[1];
    setAmbulances((prev) =>
      prev.map((a) => (a.id === selectedDriverId ? { ...a, ...driverProfile } : a))
    );
    try {
      await upsertDriverLocation(supabase, {
        id: selectedDriverId,
        unit_label: selectedDriverId,
        driver_name: driverProfile.driver_name || selectedDriverId,
        driver_phone: driverProfile.driver_phone || '',
        vehicle_number: driverProfile.vehicle_number || '',
        lat,
        lng,
        status: isBroadcastingGps ? 'available' : 'offline'
      });
      showToast(`Saved profile for ${selectedDriverId}`);
    } catch {
      showToast(`Saved locally for ${selectedDriverId}`);
    }
  };

  // 2.5s Driver heartbeat to Supabase `drivers` (never overwrites 'busy' back to 'available')
  useEffect(() => {
    let cancelled = false;
    const active = activeView === 'Ambulance Driver' && isBroadcastingGps;
    isAmbulanceActive = active;
    if (!active) return () => { cancelled = true; isAmbulanceActive = false; };
    const pushLiveCoords = (lat, lng) => {
      if (cancelled || !isAmbulanceActive) return;
      driverGpsRef.current = { lat, lng };
      const unit = ambulances.find((a) => a.id === selectedDriverId);
      if (unit && String(unit.status).toLowerCase() === 'busy') return;
      const latestName =
        driverProfileRef.current?.driver_name ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('rumble_driver_name') : '') ||
        driverProfile.driver_name ||
        unit?.driver_name ||
        selectedDriverId;
      upsertDriverLocation(supabase, {
        id: selectedDriverId,
        unit_label: selectedDriverId,
        driver_name: latestName,
        driver_phone: driverProfile.driver_phone || unit?.driver_phone || '',
        vehicle_number: driverProfile.vehicle_number || unit?.vehicle_number || '',
        lat,
        lng,
        status: 'available'
      }).catch(() => {});
    };

    const sendHeartbeat = () => {
      if (cancelled || !isAmbulanceActive) return;
      if (!driverGpsRef.current) return; // Never send fake/default Karvenagar coords!
      pushLiveCoords(driverGpsRef.current.lat, driverGpsRef.current.lng);
    };

    let watchId = null;
    if (navigator.geolocation) {
      const onPos = (pos) => pushLiveCoords(pos.coords.latitude, pos.coords.longitude);
      const onErr = (err) => {
        if (!cancelled) showToast(err?.message || 'Driver GPS unavailable');
      };
      navigator.geolocation.getCurrentPosition(
        onPos,
        () => {
          navigator.geolocation.getCurrentPosition(onPos, onErr, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 60000
          });
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
      );
      watchId = navigator.geolocation.watchPosition(onPos, onErr, {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 5000
      });
    } else {
      showToast('Geolocation is not supported on this browser');
    }

    sendHeartbeat();
    const timer = setInterval(sendHeartbeat, 2500);
    return () => {
      cancelled = true;
      isAmbulanceActive = false;
      clearInterval(timer);
      if (watchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(watchId);
    };
  }, [activeView, isBroadcastingGps, selectedDriverId]);

  // 2.5s live poll + visibilitychange sync for Command & SOS maps
  useEffect(() => {
    const syncDrivers = async () => {
      try {
        const { data } = await supabase.from(REALTIME_CONFIG.tables.drivers).select('*').order('id');
        if (Array.isArray(data)) setAmbulances(data);
      } catch {}
    };
    syncDrivers();
    const poll = setInterval(syncDrivers, 2500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') syncDrivers();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const setDemoDriverPreset = async (distKm, label) => {
    const dLat = distKm / 111.0;
    const lat = Number((patientCoords[0] + dLat).toFixed(5));
    const lng = Number(patientCoords[1].toFixed(5));
    setAmbulances((prev) => prev.map((a) => (a.id === selectedDriverId ? { ...a, lat, lng, status: 'AVAILABLE' } : a)));
    try {
      await upsertDriverLocation(supabase, {
        id: selectedDriverId,
        unit_label: selectedDriverId,
        lat,
        lng,
        status: 'available'
      });
    } catch {}
    showToast(`${selectedDriverId} moved to ${label} (${distKm} km)`);
  };
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [isTriageOpen, setIsTriageOpen] = useState(false);
  const [assignStatus, setAssignStatus] = useState('');
  const mapRef = useRef(null);
  const locateInFlightRef = useRef(false);
  const lastSosTriggerRef = useRef(0);
  const triagePillRefs = useRef({});
  const [dbConnected, setDbConnected] = useState(false);
  const [supabaseWarning, setSupabaseWarning] = useState(
    hasValidSupabaseConfig ? null : 'Supabase env vars missing/invalid — running in local demo mode'
  );
  const [isSimulatingDrive, setIsSimulatingDrive] = useState(false);
  const [liveGpsIds, setLiveGpsIds] = useState([]);
  const [toastMsg, setToastMsg] = useState(null);
  const [goldenSec, setGoldenSec] = useState(0);
  const [triageNotes, setTriageNotes] = useState(['Conscious']);
  const [sheetCollapsed, setSheetCollapsed] = useState(false);
  const holdTimerRef = useRef(null);
  const driveTimerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const lastHospitalCoordsRef = useRef(null);

  const fetchLiveHospitals = async (lat, lng, force = false) => {
    if (!force && lastHospitalCoordsRef.current) {
      const [prevLat, prevLng] = lastHospitalCoordsRef.current;
      const approxMeters = Math.sqrt(distanceSq([lat, lng], [prevLat, prevLng])) * 111320;
      if (approxMeters < 500) return;
    }
    lastHospitalCoordsRef.current = [lat, lng];
    setHospitalsLoading(true);
    setHospitalsError(false);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(`/api/hospitals?lat=${lat}&lng=${lng}&radius=5000`, {
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error('API error');
      const json = await res.json();
      setHospitals(json.hospitals || []);
      setHospitalsError((json.hospitals || []).length === 0);
    } catch (_) {
      clearTimeout(timer);
      setHospitalsError(true);
    } finally {
      setHospitalsLoading(false);
    }
  };

  useEffect(() => {
    fetchLiveHospitals(patientCoords[0], patientCoords[1]);
  }, [patientCoords]);

  const showToast = (msg) => {
    setToastMsg(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(null), 3200);
  };

  const loadFromSupabase = async () => {
    if (!supabase) return;
    const [{ data: ambData, error: ambErr }, { data: hospData, error: hospErr }, { data: emgData }] =
      await Promise.all([
        supabase.from(REALTIME_CONFIG.tables.drivers).select('*').order('id'),
        supabase.from('hospitals').select('*').order('id'),
        supabase
          .from('emergencies')
          .select('*')
          .in('status', ['ACTIVE', 'DISPATCHED', 'PENDING'])
          .order('created_at', { ascending: false })
          .limit(1)
      ]);

    if (ambErr?.status === 401 || hospErr?.status === 401) {
      setSupabaseWarning('Supabase 401 Unauthorized — check VITE_SUPABASE_ANON_KEY');
      setDbConnected(false);
      return;
    }

    if (!ambErr && ambData && ambData.length > 0) {
      setAmbulances(ambData);
      setDbConnected(true);
    }
    if (!hospErr && hospData && hospData.length > 0) {
      setHospitals(hospData);
      setDbConnected(true);
    }
    if (emgData && emgData.length > 0) {
      setActiveEmergency(emgData[0]);
      if (emgData[0].assigned_ambulance_id) {
        setSelectedDriverId(emgData[0].assigned_ambulance_id);
      }
    } else if (!ambErr && !hospErr) {
      setActiveEmergency((prev) =>
        prev?.id === 'local-fallback' || Date.now() - lastSosTriggerRef.current < 5000 ? prev : null
      );
    }
  };

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    let watchId = null;
    let hasPatientGpsFix = false;
    if (navigator.geolocation) {
      const onPos = (pos) => {
        hasPatientGpsFix = true;
        setPatientCoords([pos.coords.latitude, pos.coords.longitude]);
        setLocationLabel('Your Location');
        setIsSimulatedPin(false);
      };
      const onFallback = () => {
        if (hasPatientGpsFix) return;
        setPatientCoords([18.4529, 73.8652]);
        setLocationLabel('Patient Pin (Drag to Move)');
        setIsSimulatedPin(true);
        showToast('GPS unavailable — drag Patient Pin to test any Pune spot');
      };
      navigator.geolocation.getCurrentPosition(
        onPos,
        () => {
          navigator.geolocation.getCurrentPosition(onPos, onFallback, {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: 60000
          });
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
      );
      watchId = navigator.geolocation.watchPosition(onPos, () => {}, {
        enableHighAccuracy: true,
        maximumAge: 10000
      });
    }

    loadFromSupabase();

    if (!supabase) return;

    const channel = supabase
      .channel('rumble-aid-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ambulances' }, () => loadFromSupabase())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'hospitals' }, () => loadFromSupabase())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'emergencies' }, () => loadFromSupabase())
      .subscribe();

    return () => {
      if (watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchId);
      }
      supabase.removeChannel(channel);
    };
  }, []);

  const allHospitals = hospitals;

  const sosActive = Boolean(activeEmergency);

  useEffect(() => {
    if (!sosActive) {
      setGoldenSec(0);
      return;
    }
    const timer = setInterval(() => setGoldenSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [sosActive]);

  const formatGoldenHour = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  };

  const toggleTriageNote = (note) => {
    setTriageNotes((prev) =>
      prev.includes(note) ? prev.filter((n) => n !== note) : [...prev, note]
    );
  };

  const resetDemoData = async () => {
    clearInterval(driveTimerRef.current);
    setIsSimulatingDrive(false);
    await supabase.from('emergencies').update({ status: 'COMPLETED' }).in('status', ['ACTIVE', 'DISPATCHED', 'PENDING']);
    await Promise.all(
      FALLBACK_AMBULANCES.map((a) =>
        supabase.from('ambulances').update({ status: 'AVAILABLE', lat: a.lat, lng: a.lng }).eq('id', a.id)
      )
    );
    await Promise.all(
      FALLBACK_HOSPITALS.map((h) =>
        supabase
          .from('hospitals')
          .update({
            cardiac_beds: h.cardiac_beds,
            trauma_beds: h.trauma_beds,
            maternity_beds: h.maternity_beds
          })
          .eq('id', h.id)
      )
    );
    setActiveEmergency(null);
    setRouteCoords(null);
    setAmbulances(FALLBACK_AMBULANCES);
    setHospitals(FALLBACK_HOSPITALS);
    setTriageNotes(['Conscious']);
    showToast('Demo data reset to Pune defaults');
  };
  const assignedAmbulance = useMemo(
    () => ambulances.find((a) => a.id === activeEmergency?.assigned_ambulance_id) || null,
    [ambulances, activeEmergency]
  );

  const assignedHospital = useMemo(
    () => hospitals.find((h) => h.id === activeEmergency?.assigned_hospital_id) || hospitals[0],
    [hospitals, activeEmergency]
  );

  const fetchOsrmRoute = async (amb, pat, hosp) => {
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${amb[1]},${amb[0]};${pat[1]},${pat[0]};${hosp[1]},${hosp[0]}?overview=full&geometries=geojson`;
      const res = await fetch(url);
      const json = await res.json();
      if (json.routes && json.routes[0]) {
        const coords = json.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        setRouteCoords(coords);
        setRouteEtaMin(Math.max(2, Math.round(json.routes[0].duration / 60)));
        return;
      }
    } catch (_) {
      showToast('OSRM offline — using direct Pune route');
    }
    setRouteCoords([amb, pat, hosp]);
  };

  const simulateDemoLocation = () => {
    const next = locationLabel === 'Katraj' ? DEMO_LOCATIONS[1] : DEMO_LOCATIONS[0];
    setPatientCoords(next.coords);
    setLocationLabel(next.label);
  };

  const assignNearestAmbulance = async (coords) => {
    const pool = ambulances
      .filter((a) => {
        if (String(a.status || '').toLowerCase() !== 'available') return false;
        const lat = Number(a.lat);
        const lng = Number(a.lng);
        return Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0;
      })
      .slice()
      .sort((a, b) => haversineKm([Number(a.lat), Number(a.lng)], coords) - haversineKm([Number(b.lat), Number(b.lng)], coords));
    for (const candidate of pool) {
      try {
        const { data, error } = await supabase
          .from(REALTIME_CONFIG.tables.drivers)
          .update({ status: 'busy', updated_at: new Date().toISOString() })
          .eq('id', candidate.id)
          .eq('status', 'available')
          .select()
          .single();
        if (error) {
          console.error('ASSIGN_ERROR:', error);
          setAssignStatus(`Assign failed: ${error.message}`);
          showToast(`Assign error: ${error.message}`);
        }
        if (data) {
          const dName = (data.driver_name || data.name || '').trim() || data.unit_label || data.id;
          setAssignStatus(`Assigned: ${dName} (${data.id})`);
          return data;
        }
      } catch (err) {
        console.error('ASSIGN_ERROR:', err);
        setAssignStatus(`Assign failed: ${err?.message || 'connection error'}`);
        showToast('Assign failed — check connection');
      }
    }
    return pool[0] || ambulances[0];
  };

  const triggerSOS = async () => {
    lastSosTriggerRef.current = Date.now();
    let currentCoords = patientCoords;
    if (navigator.geolocation && locationLabel === 'Pune Central') {
      try {
        const pos = await new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 2500 })
        );
        currentCoords = [pos.coords.latitude, pos.coords.longitude];
        setPatientCoords(currentCoords);
        setLocationLabel('GPS Location');
      } catch (_) {
        showToast('GPS unavailable — using simulated Pune coordinates');
      }
    }

    const triageMeta = TRIAGE_TYPES.find((t) => t.id === triageType) || TRIAGE_TYPES[0];
    const available = ambulances.filter((a) => a.status === 'AVAILABLE');
    const typeMatched = triageMeta.requireALS
      ? available.filter((a) => a.type === 'ALS')
      : available;
    const pool = typeMatched.length > 0 ? typeMatched : (available.length > 0 ? available : ambulances);

    const nearest = await assignNearestAmbulance(currentCoords);

    const openHospPool = hospitals.filter((h) => (h[triageMeta.bedKey] || 0) > 0);
    const hospPool = openHospPool.length > 0 ? openHospPool : hospitals;
    const nearestHosp = hospPool.reduce((best, cur) =>
      distanceSq([cur.lat, cur.lng], currentCoords) < distanceSq([best.lat, best.lng], currentCoords) ? cur : best
    );

    setIsHolding(false);
    setIsTriageOpen(false);
    setHoldProgress(0);
    setSelectedDriverId(nearest.id);

    const patient = loadPatientProfile();
    const newEmergency = {
      patient_lat: currentCoords[0],
      patient_lng: currentCoords[1],
      triage_type: triageType,
      is_bystander: isBystander,
      status: 'ACTIVE',
      assigned_ambulance_id: nearest.id,
      assigned_hospital_id: nearestHosp.id,
      patient_medical_id: patient?.medicalId || 'MED-PNQ-4092',
      patient_name: patient?.fullName || 'Unknown',
      patient_address: patient?.address || '',
      family_contact: {
        name: patient?.familyName || '',
        phone: patient?.familyPhone || ''
      },
      insurance: {
        provider: patient?.insuranceProvider || '',
        policy_number: patient?.policyNumber || ''
      },
      blood_group: patient?.bloodGroup || '',
      allergies: patient?.allergies || ''
    };

    let inserted = null;
    try {
      const { data: rpcData, error: rpcErr } = await assignClosestDriver(supabase, {
        p_lat: currentCoords[0],
        p_lng: currentCoords[1],
        p_emergency_type: triageType,
        p_patient_medical_id: newEmergency.patient_medical_id,
        p_blood_group: newEmergency.blood_group,
        p_allergies: newEmergency.allergies,
        p_medical_notes: newEmergency.allergies
      });
      if (!rpcErr && rpcData) {
        inserted = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      } else {
        const { data, error } = await supabase.from('emergencies').insert(newEmergency).select().single();
        if (error) {
          console.error('SOS failed:', error);
        } else {
          inserted = data;
        }
        await supabase.from('ambulances').update({ status: 'BUSY' }).eq('id', nearest.id);
      }
    } catch (err) {
      console.error('SOS failed:', err);
    }

    if (inserted) {
      setActiveEmergency(inserted);
    } else {
      setActiveEmergency({ ...newEmergency, id: 'local-fallback' });
    }
    setAmbulances((prev) => prev.map((a) => (a.id === nearest.id ? { ...a, status: 'BUSY' } : a)));
    fetchOsrmRoute([nearest.lat, nearest.lng], currentCoords, [nearestHosp.lat, nearestHosp.lng]);
  };

  const startHold = () => {
    if (sosActive) return;
    setIsHolding(true);
    setIsTriageOpen(true);
    const start = Date.now();
    clearInterval(holdTimerRef.current);
    holdTimerRef.current = setInterval(() => {
      const elapsed = Date.now() - start;
      const pct = Math.min(100, (elapsed / 2000) * 100);
      setHoldProgress(pct);
      if (pct >= 100) {
        clearInterval(holdTimerRef.current);
        triggerSOS();
      }
    }, 30);
  };

  const locateMe = () => {
    if (locateInFlightRef.current) return;
    locateInFlightRef.current = true;
    const isDemo = typeof window !== 'undefined' && window.location.search.includes('demo=1');
    const centerOn = (lat, lng, msg) => {
      locateInFlightRef.current = false;
      setPatientCoords([lat, lng]);
      setLocationLabel('GPS Location');
      setIsSimulatedPin(false);
      if (mapRef.current) mapRef.current.flyTo([lat, lng], 16, { animate: true });
      if (msg) showToast(msg);
    };
    if (!navigator.geolocation) {
      if (isDemo) centerOn(patientCoords[0], patientCoords[1], 'Demo location centered');
      else {
        locateInFlightRef.current = false;
        showToast('Geolocation is not supported on this browser');
      }
      return;
    }
    const onSuccess = (pos) => {
      const lat = Number(pos.coords.latitude);
      const lng = Number(pos.coords.longitude);
      centerOn(lat, lng, 'Location updated');
    };
    const onFinalError = (err) => {
      locateInFlightRef.current = false;
      if (isDemo) {
        centerOn(patientCoords[0], patientCoords[1], 'Centered on demo location');
        return;
      }
      if (err?.code === 1) showToast('Location permission denied — allow in browser settings');
      else if (err?.code === 2) showToast('Location unavailable — turn on GPS');
      else showToast('Location request timed out');
    };
    navigator.geolocation.getCurrentPosition(
      onSuccess,
      () => {
        navigator.geolocation.getCurrentPosition(onSuccess, onFinalError, {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000
        });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 10000 }
    );
  };

  const handleSosPointerMove = (e) => {
    if (!isHolding) return;
    const x = e.clientX;
    const y = e.clientY;
    const pad = 16;
    for (const t of TRIAGE_TYPES) {
      const el = triagePillRefs.current[t.id];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad) {
        if (t.id !== triageType) {
          setTriageType(t.id);
          if (navigator.vibrate) navigator.vibrate(15);
        }
        return;
      }
    }
  };

  const cancelHold = () => {
    clearInterval(holdTimerRef.current);
    setIsHolding(false);
    setIsTriageOpen(false);
    setHoldProgress(0);
  };

  const resetSOS = async () => {
    clearInterval(driveTimerRef.current);
    setIsSimulatingDrive(false);
    if (activeEmergency?.id && activeEmergency.id !== 'local-fallback') {
      await supabase.from('emergencies').update({ status: 'COMPLETED' }).eq('id', activeEmergency.id);
    }
    if (activeEmergency?.assigned_ambulance_id) {
      await supabase.from('ambulances').update({ status: 'AVAILABLE' }).eq('id', activeEmergency.assigned_ambulance_id);
    }
    setActiveEmergency(null);
    setRouteCoords(null);
    setAmbulances((prev) => prev.map((a) => ({ ...a, status: 'AVAILABLE' })));
  };

  const acceptAndStartDrive = async () => {
    if (!activeEmergency) return;
    if (activeEmergency.id && activeEmergency.id !== 'local-fallback') {
      await supabase.from('emergencies').update({ status: 'DISPATCHED' }).eq('id', activeEmergency.id);
    }
    await supabase.from('ambulances').update({ status: 'BUSY' }).eq('id', driverUnit.id);
    setActiveEmergency((prev) => (prev ? { ...prev, status: 'DISPATCHED' } : prev));
  };

  const simulateLiveDrive = () => {
    if (!driverUnit) return;
    const pts =
      routeCoords && routeCoords.length > 2
        ? routeCoords
        : [
            [driverUnit.lat, driverUnit.lng],
            activeEmergency ? [activeEmergency.patient_lat, activeEmergency.patient_lng] : patientCoords,
            [assignedHospital.lat, assignedHospital.lng]
          ];

    const stepSize = Math.max(1, Math.floor(pts.length / 8));
    let idx = 0;
    clearInterval(driveTimerRef.current);
    setIsSimulatingDrive(true);

    driveTimerRef.current = setInterval(async () => {
      idx += stepSize;
      if (idx >= pts.length) {
        clearInterval(driveTimerRef.current);
        setIsSimulatingDrive(false);
        setRouteEtaMin(0);
        return;
      }
      const [lat, lng] = pts[idx];
      await supabase.from('ambulances').update({ lat, lng }).eq('id', driverUnit.id);
      setAmbulances((prev) => prev.map((a) => (a.id === driverUnit.id ? { ...a, lat, lng } : a)));
      setRouteEtaMin(Math.max(1, Math.ceil(((pts.length - idx) / pts.length) * 6)));
    }, 1500);
  };

  const adjustHospitalBed = async (hosp, field, delta) => {
    const nextVal = Math.max(0, (hosp[field] || 0) + delta);
    await supabase.from('hospitals').update({ [field]: nextVal }).eq('id', hosp.id);
    setHospitals((prev) => prev.map((h) => (h.id === hosp.id ? { ...h, [field]: nextVal } : h)));
  };

  const updateDriverStatus = async (ambId, nextStatus) => {
    await supabase.from('ambulances').update({ status: nextStatus }).eq('id', ambId);
    setAmbulances((prev) => prev.map((a) => (a.id === ambId ? { ...a, status: nextStatus } : a)));
  };

  const driverUnit = ambulances.find((a) => a.id === selectedDriverId) || ambulances[0];

  useEffect(() => {
    if (!isBroadcastingGps || !driverUnit?.id || !navigator.geolocation) return;

    const unitId = driverUnit.id;
    setLiveGpsIds((prev) => (prev.includes(unitId) ? prev : [...prev, unitId]));
    showToast(`Broadcasting live GPS for ${unitId}`);

    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (supabase) {
          await supabase
            .from('ambulances')
            .update({ lat, lng, status: 'AVAILABLE' })
            .eq('id', unitId);
        }
        setAmbulances((prev) =>
          prev.map((a) => (a.id === unitId ? { ...a, lat, lng, status: 'AVAILABLE' } : a))
        );
      },
      () => {
        showToast('Driver GPS unavailable — check location permission');
        setIsBroadcastingGps(false);
      },
      { enableHighAccuracy: true, maximumAge: 5000 }
    );

    const handleUnload = () => {
      navigator.geolocation.clearWatch(watchId);
    };
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      navigator.geolocation.clearWatch(watchId);
      setLiveGpsIds((prev) => prev.filter((id) => id !== unitId));
    };
  }, [isBroadcastingGps, driverUnit?.id]);
  const ringRadius = 86;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress / 100);

  return html`
    <div className="map-base-layer" aria-label="Pune Dispatch Map">
      <${MapContainer}
        center=${PUNE_CENTER}
        zoom=${14}
        style=${{ height: '100%', width: '100%' }}
        scrollWheelZoom=${true}
        zoomControl=${false}
      >
        <${VectorBaseLayer} mapRef=${mapRef} />

        ${allHospitals.map((hosp) => html`
          <${Marker}
            key=${hosp.id}
            position=${[hosp.lat, hosp.lng]}
            icon=${createHospitalMarkerIcon(hosp.name)}
          >
            <${Popup}>
              <strong>${hosp.name}</strong>${hosp.isOsm ? ' (OSM Nearby)' : ''}<br />
              Cardiac: ${hosp.cardiac_beds} • Trauma: ${hosp.trauma_beds} • Maternity: ${hosp.maternity_beds}
            <//>
          <//>
        `)}

        ${ambulances
          .filter((amb) => {
            if (String(amb.status || '').toLowerCase() === 'offline') return false;
            const lat = Number(amb.lat);
            const lng = Number(amb.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return false;
            const updatedMs = amb.updated_at ? new Date(amb.updated_at).getTime() : NaN;
            if (Number.isFinite(updatedMs) && (Date.now() - updatedMs > 10000)) return false;
            return true;
          })
          .map((amb) => {
          const isLive = liveGpsIds.includes(amb.id);
          const displayName = (amb.driver_name || amb.name || '').trim() || amb.unit_label || amb.id;
          const updatedMs = amb.updated_at ? new Date(amb.updated_at).getTime() : NaN;
          const ageSeconds = Number.isFinite(updatedMs) ? Math.round((Date.now() - updatedMs) / 1000) : 0;
          const isStale = Number.isFinite(updatedMs) ? (Date.now() - updatedMs > 45000) : false;
          const statusUpper = String(amb.status || 'AVAILABLE').toUpperCase();
          const icon = statusUpper !== 'AVAILABLE'
            ? createStandbyAmbulanceIcon(displayName, isStale)
            : isLive
            ? createLiveAmbulanceIcon(displayName)
            : createStandbyAmbulanceIcon(displayName, isStale);
          return html`
          <${Marker}
            key=${amb.id}
            position=${[Number(amb.lat), Number(amb.lng)]}
            icon=${icon}
          >
            <${Popup}>
              <strong>${displayName} (${amb.type || 'ALS'})${isLive ? ' • LIVE GPS' : ''}</strong><br />
              Driver: ${amb.driver_name || amb.name || displayName}<br />
              Status: ${amb.status}
            <//>
          <//>
        `;})}

        ${!sosActive && html`
          <${Marker}
            position=${patientCoords}
            draggable=${isSimulatedPin}
            eventHandlers=${{
              dragend: (e) => {
                const { lat, lng } = e.target.getLatLng();
                setPatientCoords([lat, lng]);
                setLocationLabel('Patient Pin (Custom)');
              }
            }}
            icon=${createPatientPersonIcon()}
          >
            <${Popup}>
              <strong>${isSimulatedPin ? 'Patient Pin (Drag to Move)' : 'Your Location'}</strong><br />
              ${patientCoords[0].toFixed(4)}, ${patientCoords[1].toFixed(4)}
            <//>
          <//>
        `}

        ${sosActive && html`
          <${Marker}
            position=${[activeEmergency.patient_lat, activeEmergency.patient_lng]}
            icon=${createPinIcon('#EF4444', 'SOS', true)}
          >
            <${Popup}>
              <strong>Patient SOS (${activeEmergency.triage_type})</strong><br />
              Pune Central
            <//>
          <//>
        `}

        ${sosActive && assignedAmbulance && assignedHospital && html`
          <${Polyline}
            positions=${routeCoords || [
              [assignedAmbulance.lat, assignedAmbulance.lng],
              [activeEmergency.patient_lat, activeEmergency.patient_lng],
              [assignedHospital.lat, assignedHospital.lng]
            ]}
            pathOptions=${{ color: '#CAA978', weight: 7, opacity: 0.95, interactive: false }}
          />
          <${Polyline}
            positions=${routeCoords || [
              [assignedAmbulance.lat, assignedAmbulance.lng],
              [activeEmergency.patient_lat, activeEmergency.patient_lng],
              [assignedHospital.lat, assignedHospital.lng]
            ]}
            pathOptions=${{ color: '#2866BE', weight: 2.5, dashArray: '6, 8', opacity: 0.95, interactive: false, className: 'route-glow' }}
          />
        `}
      <//>
    </div>

    <div className="map-vignette" aria-hidden="true"></div>

    ${supabaseWarning && html`<div className="toast-banner" role="alert">${supabaseWarning}</div>`}
    ${toastMsg && html`<div className="toast-banner" role="status">${toastMsg}</div>`}

    <div className="app-shell">
      ${!lockedRole && html`<${ModeGate} onSelectMode=${lockRole} />`}
      <header className="rumble-header">
        <div className="rumble-header-left">
          <img src="/chopper.jpg" alt="RumbleAid" className="brand-avatar" />
          <div className="brand-info">
            <div className="brand-name-row">
              <span className="brand-name">Rumble<span className="brand-accent">Aid</span></span>
              <svg className="brand-heartbeat" viewBox="0 0 36 16" fill="none" aria-hidden="true">
                <path d="M1 9H8L11.5 2L16.5 14L20.5 6L23 9H35" stroke="#ff3659" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div className="brand-tagline">HELP. REACH. SAVE.</div>
          </div>
        </div>
        <div className="rumble-header-right">
          ${activeView === 'Patient SOS' && html`
            <button
              type="button"
              className="reset-demo-btn hud-glass"
              onClick=${() => setShowProfileModal(true)}
            >
              Medical ID
            </button>
          `}
          <button
            type="button"
            className="reset-demo-btn hud-glass"
            onClick=${resetRole}
            title="Switch App Mode"
          >
            Switch Mode
          </button>
        </div>
      </header>

      ${showProfileModal && html`
        <${PatientProfileForm}
          onClose=${() => setShowProfileModal(false)}
          onSaved=${() => {
            setShowProfileModal(false);
            showToast('Emergency Medical ID saved');
          }}
        />
      `}

      ${activeView === 'Patient SOS' && html`
        <button
          type="button"
          className="nearby-trigger hud-glass"
          onClick=${() => setShowHospitalsSheet((v) => !v)}
        >
          <span>Nearby Hospitals (Live) • ${allHospitals.length}</span>
          <span>${showHospitalsSheet ? '▾' : '›'}</span>
        </button>

        <div className="amb-callout hud-glass">
          <span className="dot dot-green"></span>
          <span className="amb-callout-eta">${routeEtaMin} min • 1.2 km</span>
          <span className="amb-callout-unit">${driverUnit?.id || 'ALS-01'}</span>
        </div>

        <div className="sos-stage">
          <div className="hud-row-between" style=${{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="recenter-btn hud-glass"
              aria-label="Recenter map"
              onClick=${locateMe}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#F5F8FA" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
              </svg>
            </button>
          </div>

          ${!sosActive ? html`
            <div
              className=${`triage-grid triage-dock ${isTriageOpen ? 'is-open' : ''}`}
              role="group"
              aria-label="Select Triage Type"
              aria-hidden=${!isTriageOpen}
            >
              ${TRIAGE_TYPES.map((t) => {
                const active = triageType === t.id;
                return html`
                <button
                  key=${t.id}
                  ref=${(el) => { triagePillRefs.current[t.id] = el; }}
                  type="button"
                  data-triage-id=${t.id}
                  style=${{ '--accent': t.accent, '--glow': t.glow }}
                  className=${`triage-card ${active ? 'selected' : ''}`}
                  onClick=${() => setTriageType(t.id)}
                >
                  <span className="triage-badge"><${TriageIcon} id=${t.id} /></span>
                  <span className="triage-copy">
                    <span className="triage-title">${t.title}</span>
                    <span className="triage-meta">${active ? 'ACTIVE TARGET' : t.tag}</span>
                  </span>
                </button>
              `;
              })}
            </div>

            <div className="sos-hold-wrap">
              <div className="sos-pulse-ring" aria-hidden="true"></div>
              <div className="sos-hold-track" aria-hidden="true"></div>
              <svg className="sos-orb-ring" viewBox="0 0 138 138" aria-hidden="true">
                <defs>
                  <linearGradient id="sosArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stop-color="#FF7777" />
                    <stop offset="100%" stop-color="#FFAAAA" />
                  </linearGradient>
                </defs>
                <circle cx="69" cy="69" r="65" fill="none" stroke="rgba(255, 119, 119, 0.31)" stroke-width="4" />
                <circle
                  cx="69"
                  cy="69"
                  r="65"
                  fill="none"
                  stroke="url(#sosArcGrad)"
                  stroke-width="4"
                  stroke-linecap="round"
                  stroke-dasharray=${2 * Math.PI * 65}
                  stroke-dashoffset=${2 * Math.PI * 65 * (1 - holdProgress / 100)}
                />
              </svg>
              <button
                type="button"
                className=${`sos-orb-btn ${isHolding ? 'holding' : ''}`}
                onPointerDown=${startHold}
                onPointerMove=${handleSosPointerMove}
                onPointerUp=${cancelHold}
                onPointerLeave=${cancelHold}
                onPointerCancel=${cancelHold}
              >
                <span className="sos-inner-rim" aria-hidden="true"></span>
                <span className="sos-hold-for">HOLD FOR</span>
                <span className="sos-main-text">SOS</span>
              </button>
            </div>
            <span className="hold-hint">HOLD 2s</span>
          ` : html`
            <div className="solid-card" style=${{ width: '100%' }}>
              <div className="hosp-top">
                <span>${assignedAmbulance ? `${assignedAmbulance.id} (${assignedAmbulance.type})` : 'ALS-01'}</span>
                <span className="status-pill red">CRITICAL</span>
              </div>
              <div className="display-eta" style=${{ fontSize: '22px' }}>
                ${routeEtaMin} min • ${assignedAmbulance ? `${haversineKm([Number(assignedAmbulance.lat), Number(assignedAmbulance.lng)], [activeEmergency.patient_lat, activeEmergency.patient_lng]).toFixed(2)} km • ` : ''}${assignedHospital?.name || 'Nearest ER'}
              </div>
              <div className="section-sub tabular-nums" style=${{ marginBottom: 0 }}>
                Golden Hour: ${formatGoldenHour(goldenSec)} • ${activeEmergency.triage_type}
              </div>
              ${assignStatus && html`
                <div className="section-sub" style=${{ marginBottom: 0, color: assignStatus.startsWith('Assigned:') ? '#22C55E' : '#FCA5A5', fontWeight: 700 }}>
                  ${assignStatus}
                </div>
              `}
              <button
                type="button"
                className="btn-dark-solid sos-cancel-btn"
                style=${{ position: 'relative', zIndex: 70, pointerEvents: 'auto' }}
                onPointerDown=${(e) => e.stopPropagation()}
                onClick=${(e) => {
                  e.stopPropagation();
                  resetSOS();
                }}
              >
                Cancel SOS
              </button>
            </div>
          `}
        </div>

        ${showHospitalsSheet && html`
          <div className="bottom-sheet" role="dialog" aria-label="Nearby hospitals">
            <div className="sheet-handle"></div>
            <div className="sheet-header">
              <div>
                <div className="sheet-title">Nearby hospitals</div>
                <div className="sheet-status-row">
                  <span style=${{ width: '6px', height: '6px', borderRadius: '50%', background: '#22C55E', display: 'inline-block' }}></span>
                  <span>
                    ${hospitalsLoading
                      ? 'Searching for nearby emergency departments...'
                      : hospitalsError
                      ? 'Hospital updates paused'
                      : `${allHospitals.length} found • Nearest first`}
                  </span>
                </div>
              </div>
              <button type="button" className="sheet-close" onClick=${() => setShowHospitalsSheet(false)}>✕</button>
            </div>

            ${hospitalsLoading && html`
              <div className="skeleton-box"></div>
              <div className="skeleton-box"></div>
              <div className="skeleton-box"></div>
            `}

            ${!hospitalsLoading && (hospitalsError || allHospitals.length === 0) && html`
              <div className="solid-card" style=${{ textAlign: 'center', padding: '20px 14px' }}>
                <div style=${{ fontSize: '16px', fontWeight: 800 }}>
                  ${hospitalsError ? "Can't refresh hospitals" : 'No live hospitals found'}
                </div>
                <div className="section-sub" style=${{ marginBottom: '6px' }}>
                  ${hospitalsError
                    ? 'Check your connection, then try again.'
                    : 'No live results are available near you. Tap to retry.'}
                </div>
                <button
                  type="button"
                  className="btn-primary-solid"
                  onClick=${() => fetchLiveHospitals(patientCoords[0], patientCoords[1], true)}
                >
                  Tap to retry
                </button>
              </div>
            `}

            ${!hospitalsLoading && !hospitalsError && allHospitals.slice(0, 6).map((hosp) => {
              const distKm = (Math.sqrt(distanceSq([hosp.lat, hosp.lng], patientCoords)) * 111.32).toFixed(1);
              const eta = Math.max(2, Math.round(parseFloat(distKm) * 2.5));
              return html`
                <div key=${hosp.id} className="hosp-row">
                  <div className="hosp-top">
                    <span>${hosp.name}</span>
                    <span className="er-pill">24/7 ER</span>
                  </div>
                  <div className="hosp-bottom">
                    <span className="hosp-eta">${eta} min • ${distKm} km</span>
                    <div style=${{ display: 'flex', gap: '6px' }}>
                      <button
                        type="button"
                        className="btn-route"
                        onClick=${() => {
                          fetchOsrmRoute(
                            [driverUnit?.lat || 18.5245, driverUnit?.lng || 73.8485],
                            patientCoords,
                            [hosp.lat, hosp.lng]
                          );
                          setShowHospitalsSheet(false);
                        }}
                      >
                        Route
                      </button>
                      <button type="button" className="btn-call" onClick=${() => showToast(`Calling ${hosp.name}...`)}>
                        Call
                      </button>
                    </div>
                  </div>
                </div>
              `;
            })}
          </div>
        `}
      `}

      ${activeView === 'Ambulance Driver' && html`
        <div className="driver-top-wash" aria-hidden="true"></div>
        <div className="driver-stack">
          ${String(driverUnit?.status || '').toLowerCase() === 'busy' && html`
            <div className="solid-card" style=${{ borderColor: '#EF4444', background: 'rgba(239, 68, 68, 0.14)', borderLeft: '4px solid #EF4444' }}>
              <div className="hosp-top">
                <span style=${{ color: '#FCA5A5', fontWeight: 800, fontSize: '13px', letterSpacing: '0.6px' }}>DISPATCHED — EN ROUTE</span>
                <button
                  type="button"
                  className="reset-demo-btn hud-glass"
                  style=${{ borderColor: '#22C55E', color: '#22C55E' }}
                  onClick=${async () => {
                    setAmbulances((prev) => prev.map((a) => (a.id === selectedDriverId ? { ...a, status: 'available' } : a)));
                    await supabase.from(REALTIME_CONFIG.tables.drivers).update({ status: 'available', updated_at: new Date().toISOString() }).eq('id', selectedDriverId);
                    showToast(`${selectedDriverId} marked AVAILABLE`);
                  }}
                >
                  Mark Available / Complete Trip
                </button>
              </div>
            </div>
          `}
          <div>
            <div className="section-title">Driver console</div>
            <div className="section-sub" style=${{ marginBottom: 0 }}>Pune EMS • ${driverUnit?.id || 'ALS-01'}</div>
          </div>

          <form className="solid-card" onSubmit=${saveDriverProfile} style=${{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div className="hosp-top">
              <span style=${{ fontWeight: 700, color: '#F5F8FA' }}>Driver Profile (${selectedDriverId})</span>
              <button type="submit" className="reset-demo-btn hud-glass" style=${{ borderColor: '#A4ECF2', color: '#A4ECF2' }}>
                Save Profile
              </button>
            </div>
            <div style=${{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <input
                type="text"
                placeholder="Driver Name (e.g. Rahul Patil)"
                value=${driverProfile.driver_name}
                onInput=${(e) => updateDriverProfile('driver_name', e.target.value)}
                style=${{ background: '#0B1015', border: '1px solid #304149', borderRadius: '10px', padding: '9px 10px', color: '#F5F8FA', fontSize: '12px' }}
              />
              <input
                type="tel"
                placeholder="Phone (+91 98765 43210)"
                value=${driverProfile.driver_phone}
                onInput=${(e) => updateDriverProfile('driver_phone', e.target.value)}
                style=${{ background: '#0B1015', border: '1px solid #304149', borderRadius: '10px', padding: '9px 10px', color: '#F5F8FA', fontSize: '12px' }}
              />
            </div>
            <input
              type="text"
              placeholder="Vehicle Number (e.g. MH-12-EM-108)"
              value=${driverProfile.vehicle_number}
              onInput=${(e) => updateDriverProfile('vehicle_number', e.target.value)}
              style=${{ background: '#0B1015', border: '1px solid #304149', borderRadius: '10px', padding: '9px 10px', color: '#F5F8FA', fontSize: '12px' }}
            />
          </form>

          <div className="driver-broadcast-card">
            <div className="hosp-top">
              <div style=${{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div className="driver-icon-box" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#A4ECF2" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M5 12.55a11 11 0 0 1 14.08 0" />
                    <path d="M1.42 9a16 16 0 0 1 21.16 0" />
                    <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
                    <line x1="12" y1="20" x2="12.01" y2="20" />
                  </svg>
                </div>
                <div>
                  <div style=${{ fontSize: '15px', fontWeight: 700, color: '#F5F8FA' }}>Broadcast live GPS</div>
                  <div className="section-sub" style=${{ marginBottom: 0 }}>
                    ${isBroadcastingGps ? 'Sharing live coordinates' : 'Go Online'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                aria-label="Toggle live GPS broadcast"
                className=${`driver-toggle ${isBroadcastingGps ? 'on' : 'off'}`}
                onClick=${async () => {
                  const next = !isBroadcastingGps;
                  isAmbulanceActive = next;
                  setIsBroadcastingGps(next);
                  if (!next) {
                    setAmbulances((prev) =>
                      prev.map((a) => (a.id === selectedDriverId ? { ...a, status: 'offline' } : a))
                    );
                    const { data, error } = await supabase
                      .from(REALTIME_CONFIG.tables.drivers)
                      .update({ status: 'offline', updated_at: new Date().toISOString() })
                      .eq('id', selectedDriverId)
                      .select();
                    if (error) {
                      console.error('Failed to go offline:', error);
                      showToast(`Offline failed: ${error.message}`);
                    } else if (!data || data.length === 0) {
                      showToast(`0 rows updated for ${selectedDriverId}`);
                    } else {
                      showToast(`Status: OFFLINE saved (${selectedDriverId})`);
                    }
                  }
                }}
              >
                <span className="driver-toggle-thumb"></span>
              </button>
            </div>
            <div style=${{ display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' }}>
              ${['AMB-1', 'AMB-2', 'AMB-3'].map((unitId) => html`
                <button
                  key=${unitId}
                  type="button"
                  className=${`reset-demo-btn hud-glass ${selectedDriverId === unitId ? 'is-active' : ''}`}
                  style=${selectedDriverId === unitId ? { borderColor: '#22C55E', color: '#22C55E' } : {}}
                  onClick=${() => setDriverUnit(unitId)}
                >
                  ${unitId}
                </button>
              `)}
              <button type="button" className="reset-demo-btn hud-glass" onClick=${() => setDemoDriverPreset(0.4, 'NEAR')}>NEAR (~0.4 km)</button>
              <button type="button" className="reset-demo-btn hud-glass" onClick=${() => setDemoDriverPreset(1.8, 'MID')}>MID (~1.8 km)</button>
              <button type="button" className="reset-demo-btn hud-glass" onClick=${() => setDemoDriverPreset(4.2, 'FAR')}>FAR (~4.2 km)</button>
              <button
                type="button"
                className="reset-demo-btn hud-glass"
                style=${{ borderColor: '#22C55E', color: '#22C55E' }}
                onClick=${async () => {
                  setAmbulances((prev) => prev.map((a) => (a.id === selectedDriverId ? { ...a, status: 'available' } : a)));
                  await supabase.from(REALTIME_CONFIG.tables.drivers).update({ status: 'available', updated_at: new Date().toISOString() }).eq('id', selectedDriverId);
                  showToast(`${selectedDriverId} marked AVAILABLE`);
                }}
              >
                Complete Trip / Mark Available
              </button>
            </div>
            <div className="driver-divider"></div>
            <div className="hosp-bottom" style=${{ fontSize: '12px', fontWeight: 600 }}>
              <span style=${{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: isBroadcastingGps ? '#22C55E' : '#8FA0AD' }}>
                <span className="dot" style=${{ background: isBroadcastingGps ? '#22C55E' : '#8FA0AD' }}></span>
                ${isBroadcastingGps ? 'Online' : 'Standby'}
              </span>
              <span style=${{ color: '#8FA0AD' }}>Location shared with dispatch</span>
            </div>
          </div>

          <div className="driver-telemetry-card">
            <div className="telemetry-kicker">LIVE TELEMETRY</div>
            <div className="hosp-bottom">
              <div className="telemetry-speed">
                ${isSimulatingDrive ? '42' : '00'} <span style=${{ fontSize: '14px', fontWeight: 600, color: '#91A6B0', letterSpacing: 0 }}>km/h</span>
              </div>
              <svg width="116" height="32" viewBox="0 0 116 32" fill="none" aria-hidden="true">
                <line x1="0" y1="22" x2="116" y2="22" stroke="#294550" stroke-width="1" stroke-dasharray="4 4" />
                <polyline points="0,24 18,22 36,14 54,18 72,8 92,12 116,6" stroke="#A4ECF2" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </div>
            <div className="telemetry-divider"></div>
            <div className="section-sub tabular-nums" style=${{ marginBottom: 0 }}>
              ${(driverUnit?.lat ?? 18.5245).toFixed(4)}° N · ${(driverUnit?.lng ?? 73.8485).toFixed(4)}° E
            </div>
          </div>

          <div className="driver-emergency-card">
            <span className="emergency-left-rail" aria-hidden="true"></span>
            ${sosActive && activeEmergency?.assigned_ambulance_id === driverUnit?.id ? html`
              <div>
                <div className="hosp-top" style=${{ marginBottom: '10px' }}>
                  <span className="emergency-badge-pill">INCOMING EMERGENCY</span>
                  <span className="emergency-code tabular-nums">#${String(activeEmergency.id).slice(0, 6).toUpperCase()}</span>
                </div>
                <div className="emergency-title">${activeEmergency.triage_type}</div>
                <div className="emergency-loc tabular-nums">
                  ${activeEmergency.patient_lat.toFixed(4)}, ${activeEmergency.patient_lng.toFixed(4)} → ${assignedHospital?.name || 'Pune Hospital'}
                </div>
                <div className="emergency-divider"></div>
                <div className="emergency-eta">${routeEtaMin} min</div>
                <div style=${{ fontSize: '11px', color: '#AEBBC4' }}>Estimated travel time</div>
                <div className="hosp-row" style=${{ background: '#162229', borderColor: '#34505B', marginTop: '10px' }}>
                  <div className="hosp-top">
                    <span style=${{ color: '#A4ECF2', fontWeight: 700, fontSize: '12px' }}>
                      ${driverAssignedEmergency.patient_medical_id || 'MED-PNQ-4092'}
                    </span>
                    <button
                      type="button"
                      className="reset-demo-btn hud-glass"
                      onClick=${() => {
                        const id = driverAssignedEmergency.patient_medical_id || 'MED-PNQ-4092';
                        navigator.clipboard?.writeText(id);
                        showToast(`Copied ${id}`);
                      }}
                    >
                      Copy ID
                    </button>
                  </div>
                  <div className="section-sub" style=${{ marginBottom: 0 }}>
                    Blood: ${driverAssignedEmergency.blood_group || 'N/A'} • Allergies: ${driverAssignedEmergency.allergies || 'None'}
                  </div>
                </div>
              </div>
              <div>
                <div className="emergency-actions">
                  <button type="button" className="btn-decline" onClick=${resetSOS}>Decline</button>
                  <button type="button" className="btn-accept" onClick=${acceptAndStartDrive}>Accept</button>
                </div>
                <div style=${{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '8px' }}>
                  <button type="button" className="btn-decline" style=${{ height: '40px' }} onClick=${simulateLiveDrive}>
                    ${isSimulatingDrive ? 'Driving...' : 'Simulate Drive'}
                  </button>
                  <button type="button" className="btn-danger-solid" style=${{ minHeight: '40px' }} onClick=${resetSOS}>Complete</button>
                </div>
              </div>
            ` : html`
              <div className="hosp-top">
                <span style=${{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                  <span className="unit-truck-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M10 17h4V5H2v12h3" />
                      <path d="M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5v8h1" />
                      <circle cx="7.5" cy="17.5" r="2.5" />
                      <circle cx="17.5" cy="17.5" r="2.5" />
                    </svg>
                  </span>
                  <span>Active Unit: ${driverUnit?.id} (${driverUnit?.type})</span>
                </span>
                <span className="status-pill green">${driverUnit?.status}</span>
              </div>
              <div className="section-sub" style=${{ marginBottom: 0 }}>
                Standby in Pune — no active emergency assigned.
              </div>
            `}
          </div>
        </div>
      `}

      ${activeView === 'Hospital Command' && html`
        <div style=${{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <div className="section-title">Hospital command</div>
            <div className="section-sub">Pune Emergency Desk</div>
          </div>

          <div className="kpi-grid">
            <div className="solid-card">
              <div className="kpi-num">${sosActive ? '01' : '00'}</div>
              <div className="section-sub" style=${{ marginBottom: 0 }}>Active Emergencies</div>
            </div>
            <div className="solid-card">
              <div className="kpi-num">${ambulances.filter((a) => a.status === 'AVAILABLE').length}</div>
              <div className="section-sub" style=${{ marginBottom: 0 }}>Available Units</div>
            </div>
          </div>

          <div className="solid-card">
            <div className="hosp-top">
              <span>LIVE ASSIGNMENT</span>
              <span className="section-sub" style=${{ marginBottom: 0 }}>${ambulances.length} units</span>
            </div>
            ${ambulances.slice(0, 5).map((amb) => {
              const refCoords = sosActive ? [activeEmergency.patient_lat, activeEmergency.patient_lng] : patientCoords;
              const distKm = Math.sqrt(distanceSq([amb.lat, amb.lng], refCoords)) * 111;
              const isWinner = sosActive && activeEmergency.assigned_ambulance_id === amb.id;
              return html`
                <div key=${amb.id} className="hosp-row" style=${isWinner ? { borderColor: '#22C55E', background: 'rgba(34, 197, 94, 0.08)' } : {}}>
                  <div className="hosp-top">
                    <span>${amb.id} (${amb.type})</span>
                    <span className="display-eta">${distKm.toFixed(2)} km</span>
                  </div>
                  <div className="hosp-bottom">
                    <span className="section-sub" style=${{ marginBottom: 0 }}>${amb.driver_name}</span>
                    <span className=${`status-pill ${isWinner ? 'red' : 'green'}`}>${isWinner ? 'ASSIGNED' : amb.status}</span>
                  </div>
                </div>
              `;
            })}
          </div>

          <div className="solid-card">
            <div className="hosp-top">
              <span>INCIDENT QUEUE</span>
              <span className="section-sub" style=${{ marginBottom: 0 }}>${sosActive ? '1 active' : '0 active'}</span>
            </div>
            ${sosActive ? html`
              <div className="hosp-row">
                <div className="hosp-top">
                  <span>${activeEmergency.triage_type}</span>
                  <span className="display-eta">${routeEtaMin} min</span>
                </div>
                <div className="hosp-bottom">
                  <span className="section-sub" style=${{ marginBottom: 0 }}>
                    Unit: ${activeEmergency.assigned_ambulance_id} • ${activeEmergency.patient_medical_id || 'MED-PNQ-4092'}
                  </span>
                  <span className="status-pill red">CRITICAL</span>
                </div>
              </div>
            ` : html`
              <div className="section-sub" style=${{ marginBottom: 0 }}>No active emergencies in queue.</div>
            `}
          </div>

          <div className="solid-card">
            <div className="hosp-top">
              <span>FLEET STATUS</span>
              <span className="section-sub" style=${{ marginBottom: 0 }}>${ambulances.length} registered</span>
            </div>
            <div style=${{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
              <div>
                <div className="kpi-num" style=${{ fontSize: '20px', color: '#22C55E' }}>${liveGpsIds.length}</div>
                <div className="section-sub" style=${{ marginBottom: 0 }}>Live GPS</div>
              </div>
              <div>
                <div className="kpi-num" style=${{ fontSize: '20px', color: '#F59E0B' }}>${ambulances.filter((a) => a.status === 'BUSY').length}</div>
                <div className="section-sub" style=${{ marginBottom: 0 }}>Busy</div>
              </div>
              <div>
                <div className="kpi-num" style=${{ fontSize: '20px' }}>${ambulances.filter((a) => a.status === 'AVAILABLE' && !liveGpsIds.includes(a.id)).length}</div>
                <div className="section-sub" style=${{ marginBottom: 0 }}>Standby</div>
              </div>
            </div>
          </div>

          <div className="solid-card">
            <div className="hosp-top">
              <span>HOSPITALS (${allHospitals.length})</span>
            </div>
            ${allHospitals.slice(0, 4).map((hosp) => html`
              <div key=${hosp.id} className="hosp-row">
                <div className="hosp-top">
                  <span>${hosp.name}</span>
                  <span className="status-pill green">${hosp.cardiac_beds + hosp.trauma_beds + hosp.maternity_beds} BEDS</span>
                </div>
                ${[
                  ['Cardiac', 'cardiac_beds'],
                  ['Trauma', 'trauma_beds'],
                  ['Maternity', 'maternity_beds']
                ].map(([label, field]) => html`
                  <div key=${field} className="bed-ctrl-row">
                    <span>${label}</span>
                    <div className="bed-btn-group">
                      <button type="button" className="bed-btn" onClick=${() => adjustHospitalBed(hosp, field, -1)}>-</button>
                      <span className="tabular-nums">${hosp[field]}</span>
                      <button type="button" className="bed-btn" onClick=${() => adjustHospitalBed(hosp, field, 1)}>+</button>
                    </div>
                  </div>
                `)}
              </div>
            `)}
          </div>
        </div>
      `}

    </div>
  `;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
