import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import htm from 'htm';

const html = htm.bind(React.createElement);

const PUNE_CENTER = [18.5204, 73.8567];

const HOSPITALS = [
  {
    id: 'hosp-ruby',
    name: 'Ruby Hall Clinic',
    area: 'Sassoon Rd, Sangamvadi',
    coords: [18.5336, 73.8772],
    icuBeds: 6,
    erStatus: 'OPEN'
  },
  {
    id: 'hosp-sahyadri',
    name: 'Sahyadri Hospital',
    area: 'Deccan Gymkhana',
    coords: [18.5112, 73.8396],
    icuBeds: 4,
    erStatus: 'OPEN'
  },
  {
    id: 'hosp-jehangir',
    name: 'Jehangir Hospital',
    area: '32 Sassoon Rd, Pune',
    coords: [18.5293, 73.8758],
    icuBeds: 5,
    erStatus: 'OPEN'
  }
];

const INITIAL_AMBULANCES = [
  {
    id: 'ALS-01',
    type: 'ALS',
    label: 'ALS-01 (Advanced Life Support)',
    coords: [18.5245, 73.8485],
    status: 'Available',
    driver: 'R. Deshmukh',
    etaMin: null
  },
  {
    id: 'ALS-02',
    type: 'ALS',
    label: 'ALS-02 (Advanced Life Support)',
    coords: [18.5310, 73.8640],
    status: 'Available',
    driver: 'S. Kulkarni',
    etaMin: null
  },
  {
    id: 'BLS-03',
    type: 'BLS',
    label: 'BLS-03 (Basic Life Support)',
    coords: [18.5140, 73.8590],
    status: 'Available',
    driver: 'A. Patil',
    etaMin: null
  }
];

const TRIAGE_TYPES = [
  { id: 'Cardiac', title: 'Cardiac', sub: 'Chest pain / arrest' },
  { id: 'Road Trauma', title: 'Road Trauma', sub: 'Accident / injury' },
  { id: 'Maternity', title: 'Maternity', sub: 'Obstetric emergency' }
];

function createPinIcon(color, text, pulsing = false) {
  const ring = pulsing ? `<div class="radar-ring"></div>` : '';
  return L.divIcon({
    className: 'custom-pin',
    html: `<div class="radar-marker">${ring}<div style="
      position:relative;
      background:${color};
      color:#020617;
      font-weight:800;
      font-size:11px;
      padding:4px 8px;
      border-radius:999px;
      border:2px solid #F8FAFC;
      box-shadow:0 2px 10px rgba(0,0,0,0.7);
      white-space:nowrap;
      text-align:center;
    ">${text}</div></div>`,
    iconSize: [58, 28],
    iconAnchor: [29, 14]
  });
}

function distanceSq(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return dx * dx + dy * dy;
}

function App() {
  const [activeView, setActiveView] = useState('Patient SOS');
  const [ambulances, setAmbulances] = useState(INITIAL_AMBULANCES);
  const [sosActive, setSosActive] = useState(false);
  const [triageType, setTriageType] = useState('Cardiac');
  const [patientCoords] = useState([18.5196, 73.8553]);
  const [assignedAmbId, setAssignedAmbId] = useState(null);
  const [assignedHospitalId, setAssignedHospitalId] = useState('hosp-ruby');
  const [selectedDriverId, setSelectedDriverId] = useState('ALS-01');
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const holdTimerRef = useRef(null);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);

  const assignedAmbulance = useMemo(
    () => ambulances.find((a) => a.id === assignedAmbId) || null,
    [ambulances, assignedAmbId]
  );

  const assignedHospital = useMemo(
    () => HOSPITALS.find((h) => h.id === assignedHospitalId) || HOSPITALS[0],
    [assignedHospitalId]
  );

  const triggerSOS = () => {
    const available = ambulances.filter((a) => a.status === 'Available');
    const pool = available.length > 0 ? available : ambulances;
    const nearest = pool.reduce((best, cur) =>
      distanceSq(cur.coords, patientCoords) < distanceSq(best.coords, patientCoords) ? cur : best
    );

    const nearestHosp = HOSPITALS.reduce((best, cur) =>
      distanceSq(cur.coords, patientCoords) < distanceSq(best.coords, patientCoords) ? cur : best
    );

    setAssignedAmbId(nearest.id);
    setAssignedHospitalId(nearestHosp.id);
    setSelectedDriverId(nearest.id);
    setSosActive(true);
    setIsHolding(false);
    setHoldProgress(0);

    setAmbulances((prev) =>
      prev.map((a) =>
        a.id === nearest.id ? { ...a, status: 'En Route', etaMin: 6 } : a
      )
    );
  };

  const startHold = () => {
    if (sosActive) return;
    setIsHolding(true);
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

  const cancelHold = () => {
    clearInterval(holdTimerRef.current);
    setIsHolding(false);
    setHoldProgress(0);
  };

  const resetSOS = () => {
    setSosActive(false);
    setAssignedAmbId(null);
    setAmbulances(INITIAL_AMBULANCES);
  };

  const updateDriverStatus = (ambId, nextStatus) => {
    setAmbulances((prev) =>
      prev.map((a) => {
        if (a.id !== ambId) return a;
        let nextCoords = a.coords;
        let nextEta = a.etaMin;
        if (nextStatus === 'En Route') {
          nextEta = 5;
        } else if (nextStatus === 'On Scene') {
          nextCoords = [patientCoords[0] + 0.0005, patientCoords[1] + 0.0005];
          nextEta = 0;
        } else if (nextStatus === 'Transporting') {
          nextCoords = [
            (patientCoords[0] + assignedHospital.coords[0]) / 2,
            (patientCoords[1] + assignedHospital.coords[1]) / 2
          ];
          nextEta = 4;
        } else if (nextStatus === 'Available') {
          nextEta = null;
        }
        return { ...a, status: nextStatus, coords: nextCoords, etaMin: nextEta };
      })
    );
  };

  const driverUnit = ambulances.find((a) => a.id === selectedDriverId) || ambulances[0];
  const ringRadius = 86;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - holdProgress / 100);

  return html`
    <div className="map-base-layer" aria-label="Pune Dispatch Map">
      <${MapContainer}
        center=${PUNE_CENTER}
        zoom=${13}
        style=${{ height: '100%', width: '100%' }}
        scrollWheelZoom=${true}
        zoomControl=${false}
      >
        <${TileLayer}
          attribution='&copy; OpenStreetMap contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        ${HOSPITALS.map((hosp) => html`
          <${Marker}
            key=${hosp.id}
            position=${hosp.coords}
            icon=${createPinIcon('#10B981', 'HOSP')}
          >
            <${Popup}>
              <strong>${hosp.name}</strong><br />
              ${hosp.area}<br />
              ICU Beds: ${hosp.icuBeds} • ${hosp.erStatus}
            <//>
          <//>
        `)}

        ${ambulances.map((amb) => html`
          <${Marker}
            key=${amb.id}
            position=${amb.coords}
            icon=${createPinIcon(
              amb.status === 'Available' ? '#F59E0B' : '#EF4444',
              amb.id,
              amb.status !== 'Available'
            )}
          >
            <${Popup}>
              <strong>${amb.label}</strong><br />
              Driver: ${amb.driver}<br />
              Status: ${amb.status}
            <//>
          <//>
        `)}

        ${sosActive && html`
          <${Marker}
            position=${patientCoords}
            icon=${createPinIcon('#EF4444', 'SOS', true)}
          >
            <${Popup}>
              <strong>Patient SOS (${triageType})</strong><br />
              Pune Central
            <//>
          <//>
        `}

        ${sosActive && assignedAmbulance && html`
          <${Polyline}
            positions=${[assignedAmbulance.coords, patientCoords, assignedHospital.coords]}
            pathOptions=${{ color: '#06B6D4', weight: 4, dashArray: '10 6', className: 'route-glow' }}
          />
        `}
      <//>
    </div>

    <div className="map-vignette" aria-hidden="true"></div>

    <div className="app-shell">
      <header className="top-header obsidian-glass">
        <div className="brand-row">
          <div className="brand-title">
            <span className="brand-cross-glow" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
                <defs>
                  <linearGradient id="crossGrad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#EF4444" />
                    <stop offset="100%" stop-color="#F43F5E" />
                  </linearGradient>
                </defs>
                <rect x="2" y="2" width="24" height="24" rx="7" fill="url(#crossGrad)" />
                <path d="M12 7h4v5h5v4h-5v5h-4v-5H7v-4h5V7z" fill="#FFFFFF" />
              </svg>
            </span>
            <span>rumble aid</span>
          </div>
          <span className="city-badge">PUNE • LIVE</span>
        </div>

        <nav className="switcher-bar" aria-label="View Switcher">
          ${['Patient SOS', 'Ambulance Driver', 'Hospital Command'].map((view) => html`
            <button
              key=${view}
              type="button"
              className=${`switcher-btn ${activeView === view ? 'active' : ''}`}
              onClick=${() => setActiveView(view)}
            >
              ${view}
            </button>
          `)}
        </nav>
      </header>

      <main className="bottom-dock">
        <div className="map-legend obsidian-glass">
          <span className="legend-item"><span className="dot dot-green"></span> Hospitals (3)</span>
          <span className="legend-item"><span className="dot dot-amber"></span> Available Amb</span>
          <span className="legend-item"><span className="dot dot-red"></span> Active SOS / Radar</span>
        </div>

        ${activeView === 'Patient SOS' && html`
          <section className="panel-card obsidian-glass">
            <div className="panel-heading">
              <span>Patient SOS</span>
              <span className=${`status-pill ${sosActive ? 'red' : 'green'}`}>
                ${sosActive ? 'SOS ACTIVE' : 'READY'}
              </span>
            </div>

            ${!sosActive ? html`
              <div className="triage-grid" role="group" aria-label="Select Triage Type">
                ${TRIAGE_TYPES.map((t) => html`
                  <button
                    key=${t.id}
                    type="button"
                    className=${`triage-card ${triageType === t.id ? 'selected' : ''}`}
                    onClick=${() => setTriageType(t.id)}
                  >
                    <span className="triage-title">${t.title}</span>
                    <span className="triage-sub">${t.sub}</span>
                  </button>
                `)}
              </div>

              <div className="sos-orb-wrap">
                <button
                  type="button"
                  className=${`sos-orb-btn ${isHolding ? 'holding' : ''}`}
                  onPointerDown=${startHold}
                  onPointerUp=${cancelHold}
                  onPointerLeave=${cancelHold}
                  onPointerCancel=${cancelHold}
                >
                  <svg className="sos-orb-ring" viewBox="0 0 180 180">
                    <circle
                      cx="90"
                      cy="90"
                      r=${ringRadius}
                      fill="none"
                      stroke="rgba(255,255,255,0.18)"
                      stroke-width="6"
                    />
                    <circle
                      cx="90"
                      cy="90"
                      r=${ringRadius}
                      fill="none"
                      stroke="#FFFFFF"
                      stroke-width="6"
                      stroke-linecap="round"
                      stroke-dasharray=${ringCircumference}
                      stroke-dashoffset=${ringOffset}
                    />
                  </svg>
                  <span className="sos-orb-label">HOLD 2 SECONDS FOR SOS</span>
                </button>
              </div>
            ` : html`
              <div className="bento-grid">
                <div className="bento-tile span-2">
                  <div className="item-top">
                    <span>Assigned: ${assignedAmbulance ? assignedAmbulance.label : 'ALS-01'}</span>
                    <span className="status-pill critical">CRITICAL</span>
                  </div>
                  <div className="ecg-wrap" aria-hidden="true">
                    <svg className="ecg-svg" viewBox="0 0 220 26" preserveAspectRatio="none">
                      <path className="ecg-path" d="M0 13 L45 13 L55 13 L62 4 L68 23 L75 2 L82 20 L88 13 L135 13 L145 13 L152 4 L158 23 L165 2 L172 20 L178 13 L220 13" />
                    </svg>
                  </div>
                  <div className="item-sub tabular-nums">
                    Triage: ${triageType} • ETA: ${assignedAmbulance && assignedAmbulance.etaMin !== null ? `${assignedAmbulance.etaMin} mins` : 'Arriving'} • Driver: ${assignedAmbulance ? assignedAmbulance.driver : ''}
                  </div>
                </div>
                <div className="bento-tile span-2">
                  <div className="item-top">
                    <span>Destination: ${assignedHospital.name}</span>
                    <span className="status-pill green">ER READY</span>
                  </div>
                  <div className="item-sub tabular-nums">${assignedHospital.area} • ${assignedHospital.icuBeds} ICU beds open</div>
                </div>
              </div>
              <button
                type="button"
                className="action-btn btn-secondary"
                onClick=${resetSOS}
              >
                CANCEL / RESET SOS
              </button>
            `}
          </section>
        `}

        ${activeView === 'Ambulance Driver' && html`
          <section className="panel-card obsidian-glass">
            <div className="panel-heading">
              <span>Ambulance Driver</span>
              <span className=${`status-pill ${driverUnit.status === 'Available' ? 'green' : 'red'}`}>
                ${driverUnit.status}
              </span>
            </div>

            <div className="bento-grid">
              ${ambulances.map((amb) => html`
                <button
                  key=${amb.id}
                  type="button"
                  className=${`action-btn ${selectedDriverId === amb.id ? 'btn-active' : 'btn-secondary'}`}
                  onClick=${() => setSelectedDriverId(amb.id)}
                >
                  ${amb.id} (${amb.type})
                </button>
              `)}
            </div>

            <div className="bento-tile">
              <div className="item-top">
                <span>Active Unit: ${driverUnit.label}</span>
                <span className=${`status-pill ${driverUnit.type === 'ALS' ? 'cyan' : 'amber'}`}>${driverUnit.type}</span>
              </div>
              <div className="item-sub tabular-nums">
                Driver: ${driverUnit.driver} • ${sosActive && assignedAmbId === driverUnit.id ? `Assigned (${triageType}) → ${assignedHospital.name}` : 'Standby in Pune'}
              </div>
            </div>

            <div className="button-row">
              <button
                type="button"
                className="action-btn btn-emergency"
                onClick=${() => updateDriverStatus(driverUnit.id, 'En Route')}
              >
                EN ROUTE
              </button>
              <button
                type="button"
                className="action-btn btn-secondary"
                onClick=${() => updateDriverStatus(driverUnit.id, 'On Scene')}
              >
                ON SCENE
              </button>
              <button
                type="button"
                className="action-btn btn-secondary"
                onClick=${() => updateDriverStatus(driverUnit.id, 'Transporting')}
              >
                TRANSPORT
              </button>
              <button
                type="button"
                className="action-btn btn-active"
                onClick=${() => updateDriverStatus(driverUnit.id, 'Available')}
              >
                AVAILABLE
              </button>
            </div>
          </section>
        `}

        ${activeView === 'Hospital Command' && html`
          <section className="panel-card obsidian-glass">
            <div className="panel-heading">
              <span>Hospital Command</span>
              <span className="status-pill green">3 HOSPITALS ONLINE</span>
            </div>

            <div className="bento-grid">
              ${HOSPITALS.map((hosp) => html`
                <div key=${hosp.id} className="bento-tile">
                  <div className="item-top">
                    <span>${hosp.name}</span>
                    <span className="status-pill green tabular-nums">${hosp.icuBeds} ICU</span>
                  </div>
                  <div className="item-sub">
                    ${hosp.area}
                    ${sosActive && assignedHospitalId === hosp.id ? html` • <span className="status-pill critical">CRITICAL</span>` : ''}
                  </div>
                </div>
              `)}
            </div>

            <div className="panel-heading">
              <span>Fleet Status (2 ALS, 1 BLS)</span>
            </div>

            <div className="bento-grid">
              ${ambulances.map((amb) => html`
                <div key=${amb.id} className="bento-tile">
                  <div className="item-top">
                    <span>${amb.id}</span>
                    <span className=${`status-pill ${amb.type === 'ALS' ? 'cyan' : 'amber'}`}>
                      ${amb.type}
                    </span>
                  </div>
                  <div className="item-sub tabular-nums">
                    ${amb.status} • ${amb.driver}${amb.etaMin !== null ? ` • ${amb.etaMin}m` : ''}
                  </div>
                </div>
              `)}
            </div>
          </section>
        `}
      </main>
    </div>
  `;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
