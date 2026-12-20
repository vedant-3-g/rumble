import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import htm from 'htm';
import { createClient } from '@supabase/supabase-js';

const html = htm.bind(React.createElement);

const SUPABASE_URL =
  (typeof window !== 'undefined' && window.ENV?.VITE_SUPABASE_URL) ||
  'https://trgqrxnrsfnksyogurkk.supabase.co';
const SUPABASE_KEY =
  (typeof window !== 'undefined' && window.ENV?.VITE_SUPABASE_ANON_KEY) ||
  'sb_publishable_wQkfEgK4VvyCkcekvdyCgQ_n-gFKBmO';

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
  { id: 'ALS-01', driver_name: 'R. Deshmukh', type: 'ALS', lat: 18.5245, lng: 73.8485, status: 'AVAILABLE' },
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
  { id: 'Cardiac / Chest Pain', title: 'Cardiac / Chest Pain', sub: 'ALS Priority • Heart', bedKey: 'cardiac_beds', requireALS: true },
  { id: 'Road Trauma / Bleeding', title: 'Road Trauma / Bleeding', sub: 'ALS Priority • Injury', bedKey: 'trauma_beds', requireALS: true },
  { id: 'Maternity / Labor', title: 'Maternity / Labor', sub: 'Obstetric Care', bedKey: 'maternity_beds', requireALS: false }
];

const DEMO_LOCATIONS = [
  { label: 'Katraj', coords: [18.4575, 73.8508] },
  { label: 'Hadapsar', coords: [18.5089, 73.9259] }
];

function createPinIcon(color, text, pulsing = false, ringClass = 'radar-ring') {
  const ring = pulsing ? `<div class="${ringClass}"></div>` : '';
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
  const [showSmsFallback, setShowSmsFallback] = useState(false);
  const [selectedDriverId, setSelectedDriverId] = useState('ALS-01');
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [dbConnected, setDbConnected] = useState(false);
  const [supabaseWarning, setSupabaseWarning] = useState(
    hasValidSupabaseConfig ? null : 'Supabase env vars missing/invalid — running in local demo mode'
  );
  const [isSimulatingDrive, setIsSimulatingDrive] = useState(false);
  const [isBroadcastingGps, setIsBroadcastingGps] = useState(false);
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
        supabase.from('ambulances').select('*').order('id'),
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
      setActiveEmergency(null);
    }
  };

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    let watchId = null;
    if (navigator.geolocation) {
      const onPos = (pos) => {
        setPatientCoords([pos.coords.latitude, pos.coords.longitude]);
        setLocationLabel('Your Location');
        setIsSimulatedPin(false);
      };
      navigator.geolocation.getCurrentPosition(
        onPos,
        () => {
          setPatientCoords([18.4529, 73.8652]);
          setLocationLabel('Patient Pin (Drag to Move)');
          setIsSimulatedPin(true);
          showToast('GPS unavailable — drag Patient Pin to test any Pune spot');
        },
        { timeout: 3000 }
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

  const triggerSOS = async () => {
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

    const nearest = pool.reduce((best, cur) =>
      distanceSq([cur.lat, cur.lng], currentCoords) < distanceSq([best.lat, best.lng], currentCoords) ? cur : best
    );

    const openHospPool = hospitals.filter((h) => (h[triageMeta.bedKey] || 0) > 0);
    const hospPool = openHospPool.length > 0 ? openHospPool : hospitals;
    const nearestHosp = hospPool.reduce((best, cur) =>
      distanceSq([cur.lat, cur.lng], currentCoords) < distanceSq([best.lat, best.lng], currentCoords) ? cur : best
    );

    setIsHolding(false);
    setHoldProgress(0);
    setSelectedDriverId(nearest.id);

    const newEmergency = {
      patient_lat: currentCoords[0],
      patient_lng: currentCoords[1],
      triage_type: triageType,
      is_bystander: isBystander,
      status: 'ACTIVE',
      assigned_ambulance_id: nearest.id,
      assigned_hospital_id: nearestHosp.id
    };

    const { data } = await supabase.from('emergencies').insert(newEmergency).select().single();
    await supabase.from('ambulances').update({ status: 'BUSY' }).eq('id', nearest.id);

    if (data) {
      setActiveEmergency(data);
    } else {
      setActiveEmergency({ ...newEmergency, id: 'local-fallback' });
    }
    setAmbulances((prev) => prev.map((a) => (a.id === nearest.id ? { ...a, status: 'BUSY' } : a)));
    fetchOsrmRoute([nearest.lat, nearest.lng], currentCoords, [nearestHosp.lat, nearestHosp.lng]);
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
        zoom=${13}
        style=${{ height: '100%', width: '100%' }}
        scrollWheelZoom=${true}
        zoomControl=${false}
      >
        <${TileLayer}
          attribution='&copy; OpenStreetMap contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        ${allHospitals.map((hosp) => html`
          <${Marker}
            key=${hosp.id}
            position=${[hosp.lat, hosp.lng]}
            icon=${createPinIcon(hosp.isOsm ? '#38BDF8' : '#10B981', 'HOSP')}
          >
            <${Popup}>
              <strong>${hosp.name}</strong>${hosp.isOsm ? ' (OSM Nearby)' : ''}<br />
              Cardiac: ${hosp.cardiac_beds} • Trauma: ${hosp.trauma_beds} • Maternity: ${hosp.maternity_beds}
            <//>
          <//>
        `)}

        ${ambulances.map((amb) => {
          const isLive = liveGpsIds.includes(amb.id);
          const pinColor = amb.status !== 'AVAILABLE' ? '#EF4444' : (isLive ? '#10B981' : '#F59E0B');
          const ringClass = isLive ? 'live-gps-ring' : 'radar-ring';
          return html`
          <${Marker}
            key=${amb.id}
            position=${[amb.lat, amb.lng]}
            icon=${createPinIcon(
              pinColor,
              isLive ? `${amb.id} LIVE` : amb.id,
              amb.status !== 'AVAILABLE' || isLive,
              ringClass
            )}
          >
            <${Popup}>
              <strong>${amb.id} (${amb.type})${isLive ? ' • LIVE GPS' : ''}</strong><br />
              Driver: ${amb.driver_name}<br />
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
            icon=${createPinIcon('#38BDF8', isSimulatedPin ? 'DRAG PIN' : 'YOU', true, 'user-radar-ring')}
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
            pathOptions=${{ color: '#06B6D4', weight: 4, dashArray: '10 6', className: 'route-glow' }}
          />
        `}
      <//>
    </div>

    <div className="map-vignette" aria-hidden="true"></div>

    ${supabaseWarning && html`<div className="toast-banner" role="alert">${supabaseWarning}</div>`}
    ${toastMsg && html`<div className="toast-banner" role="status">${toastMsg}</div>`}

    <div className="app-shell">
      <header className="top-header obsidian-glass">
        <div className="brand-row">
          <div className="brand-title">
            <img src="./chopper.jpg" alt="rumble aid Chopper mascot" className="brand-chopper" />
            <span>rumble aid</span>
          </div>
          <div className="header-actions">
            <button type="button" className="reset-demo-btn" onClick=${resetDemoData}>
              Reset Demo Data
            </button>
          </div>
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
          <span className="legend-item"><span className="dot dot-green"></span> Hospitals (${allHospitals.length})</span>
          <span className="legend-item"><span className="dot dot-amber"></span> Available Amb</span>
          <span className="legend-item"><span className="dot dot-red"></span> Active SOS / Radar</span>
        </div>

        ${activeView === 'Patient SOS' && html`
          <section className="panel-card obsidian-glass">
            <div className="panel-heading">
              <span>Patient SOS</span>
              <div className="header-actions">
                <button
                  type="button"
                  className="collapse-btn"
                  onClick=${() => setSheetCollapsed((v) => !v)}
                >
                  ${sheetCollapsed ? 'Expand' : 'Minimize'}
                </button>
                <span className=${`status-pill ${sosActive ? 'red' : 'green'}`}>
                  ${sosActive ? 'SOS ACTIVE' : 'READY'}
                </span>
              </div>
            </div>

            ${!sheetCollapsed && (!sosActive ? html`
              <div className="sim-row">
                <span className="item-sub tabular-nums">
                  Loc: ${locationLabel} (${patientCoords[0].toFixed(4)}, ${patientCoords[1].toFixed(4)})
                </span>
                <button type="button" className="sim-btn" onClick=${simulateDemoLocation}>
                  Simulate Location near Katraj / Hadapsar
                </button>
              </div>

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
                    <circle cx="90" cy="90" r=${ringRadius} fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="6" />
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

              <button
                type="button"
                className="sms-fallback-btn"
                onClick=${() => setShowSmsFallback((v) => !v)}
              >
                Low Signal? Send Offline SMS Fallback
              </button>

              ${showSmsFallback && html`
                <div className="sms-box">
                  SOS|${patientCoords[0].toFixed(4)},${patientCoords[1].toFixed(4)}|${triageType}
                </div>
              `}
            ` : html`
              <div className="bento-grid">
                <div className="bento-tile span-2">
                  <div className="item-top">
                    <span>Assigned: ${assignedAmbulance ? `${assignedAmbulance.id} (${assignedAmbulance.type})` : 'ALS-01'}</span>
                    <span className="status-pill critical">CRITICAL</span>
                  </div>
                  <div className="ecg-wrap" aria-hidden="true">
                    <svg className="ecg-svg" viewBox="0 0 220 26" preserveAspectRatio="none">
                      <path className="ecg-path" d="M0 13 L45 13 L55 13 L62 4 L68 23 L75 2 L82 20 L88 13 L135 13 L145 13 L152 4 L158 23 L165 2 L172 20 L178 13 L220 13" />
                    </svg>
                  </div>
                  <div className="item-sub tabular-nums">
                    Triage: ${activeEmergency.triage_type}${activeEmergency.is_bystander ? ' (Bystander)' : ''} • ETA: ${routeEtaMin} mins • Golden Hour Elapsed: <strong>${formatGoldenHour(goldenSec)}</strong>
                  </div>
                </div>
                <div className="bento-tile span-2">
                  <div className="item-top">
                    <span>Share Pre-Arrival Triage Notes</span>
                  </div>
                  <div className="notes-row">
                    ${['Conscious', 'Airway Clear', 'Severe Bleeding'].map((note) => html`
                      <button
                        key=${note}
                        type="button"
                        className=${`note-chip ${triageNotes.includes(note) ? 'active' : ''}`}
                        onClick=${() => toggleTriageNote(note)}
                      >
                        ${note}
                      </button>
                    `)}
                  </div>
                </div>
                <div className="bento-tile span-2">
                  <div className="item-top">
                    <span>Destination: ${assignedHospital?.name}</span>
                    <span className="status-pill green">ER READY</span>
                  </div>
                  <div className="item-sub tabular-nums">
                    Cardiac: ${assignedHospital?.cardiac_beds} • Trauma: ${assignedHospital?.trauma_beds} • Maternity: ${assignedHospital?.maternity_beds}
                  </div>
                </div>
              </div>
              <button type="button" className="action-btn btn-secondary" onClick=${resetSOS}>
                CANCEL / RESET SOS
              </button>
            `)}
          </section>
        `}

        ${activeView === 'Ambulance Driver' && html`
          <section className="panel-card obsidian-glass">
            <div className="panel-heading">
              <span>Ambulance Driver</span>
              <span className=${`status-pill ${driverUnit?.status === 'AVAILABLE' ? 'green' : 'red'}`}>
                ${driverUnit?.status}
              </span>
            </div>

            <button
              type="button"
              className=${`action-btn ${isBroadcastingGps ? 'btn-active' : 'btn-secondary'}`}
              onClick=${() => setIsBroadcastingGps((v) => !v)}
            >
              ${isBroadcastingGps ? 'Broadcasting Live GPS (Tap to Go Offline)' : 'Go Online / Broadcast Live GPS'}
            </button>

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

            ${sosActive && activeEmergency?.assigned_ambulance_id === driverUnit?.id ? html`
              <div className="bento-tile">
                <div className="item-top">
                  <span>Incoming: ${activeEmergency.triage_type}</span>
                  <span className="status-pill critical">${activeEmergency.status}</span>
                </div>
                <div className="item-sub tabular-nums">
                  ${activeEmergency.is_bystander ? 'Bystander Report • ' : ''}Patient: ${activeEmergency.patient_lat.toFixed(4)}, ${activeEmergency.patient_lng.toFixed(4)}
                </div>
                <div className="item-sub">
                  Hospital: <strong>${assignedHospital?.name}</strong>
                </div>
              </div>

              <div className="button-row">
                <button type="button" className="action-btn btn-emergency" onClick=${acceptAndStartDrive}>
                  Accept & Start Drive
                </button>
                <button type="button" className="action-btn btn-secondary" onClick=${simulateLiveDrive}>
                  ${isSimulatingDrive ? 'Driving Live...' : 'Simulate Live Drive'}
                </button>
              </div>
              <button type="button" className="action-btn btn-active" onClick=${resetSOS}>
                Mark Arrived / Complete
              </button>
            ` : html`
              <div className="bento-tile">
                <div className="item-top">
                  <span>Active Unit: ${driverUnit?.id}</span>
                  <span className=${`status-pill ${driverUnit?.type === 'ALS' ? 'cyan' : 'amber'}`}>${driverUnit?.type}</span>
                </div>
                <div className="item-sub">
                  Driver: ${driverUnit?.driver_name} • Standby in Pune (no active emergency)
                </div>
              </div>
            `}
          </section>
        `}

        ${activeView === 'Hospital Command' && html`
          <section className="panel-card obsidian-glass">
            <div className="panel-heading">
              <span>Hospital Command</span>
              <span className="status-pill green">${allHospitals.length} HOSPITALS ONLINE</span>
            </div>

            ${hospitalsError && allHospitals.length === 0 && html`
              <div className="bento-tile">
                <div className="item-top">
                  <span>No live hospitals found nearby</span>
                  <button
                    type="button"
                    className="sim-btn"
                    onClick=${() => fetchLiveHospitals(patientCoords[0], patientCoords[1], true)}
                  >
                    Retry
                  </button>
                </div>
              </div>
            `}

        ${sosActive && html`
              <div className="bento-tile">
                <div className="item-top">
                  <span>Incoming Alert → ${assignedHospital?.name}</span>
                  <span className="status-pill critical tabular-nums">ETA ${routeEtaMin}m</span>
                </div>
                <div className="item-sub">
                  Triage: <strong>${activeEmergency.triage_type}</strong> • Unit: ${activeEmergency.assigned_ambulance_id} • Notes: ${triageNotes.length ? triageNotes.join(', ') : 'None'}
                </div>
              </div>
            `}

            <div className="bento-grid">
              ${hospitals.map((hosp) => html`
                <div key=${hosp.id} className="bento-tile">
                  <div className="item-top">
                    <span>${hosp.name}</span>
                    ${sosActive && activeEmergency?.assigned_hospital_id === hosp.id
                      ? html`<span className="status-pill critical">INCOMING</span>`
                      : html`<span className="status-pill green tabular-nums">${hosp.cardiac_beds + hosp.trauma_beds + hosp.maternity_beds} BEDS</span>`}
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
          </section>
        `}
      </main>
    </div>
  `;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
