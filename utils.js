// utils.js — Shared utilities for VitalPass Management System

// ==================== STORAGE HELPERS ====================
const DB = {
  get: (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set: (key, val) => localStorage.setItem(key, JSON.stringify(val)),
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, val) => localStorage.setItem(key, val)
};

// ==================== AUTH HELPERS ====================
function getCurrentUser() {
  const id = sessionStorage.getItem('currentUserId');
  if (!id) return null;
  const users = DB.get('users') || [];
  return users.find(u => u.id === id) || null;
}

function getCurrentPatient() {
  const user = getCurrentUser();
  if (!user) return null;
  const patients = DB.get('patients') || [];
  return patients.find(p => p.userId === user.id) || null;
}

function getCurrentStaff() {
  const user = getCurrentUser();
  if (!user) return null;
  const staff = DB.get('staff') || [];
  return staff.find(s => s.userId === user.id) || null;
}

function requireRole(role) {
  const user = getCurrentUser();
  if (!user || user.role !== role) {
    window.location.href = 'login.html';
    return false;
  }
  return true;
}

function signOut() {
  sessionStorage.removeItem('currentUserId');
  window.location.href = 'login.html';
}

// ==================== CONSENT HELPERS ====================
function getConsentCurrentVersion() {
  return DB.getItem('consentCurrentVersion') || 'v2';
}

function checkConsent(patientId) {
  const patients = DB.get('patients') || [];
  const patient = patients.find(p => p.id === patientId);
  if (!patient) return false;
  return patient.consentSignedVersion === getConsentCurrentVersion();
}

// ==================== AUDIT LOG ====================
function logAudit(userId, userRole, actionType, detail) {
  const log = DB.get('auditLog') || [];
  const entry = {
    id: 'al' + Date.now() + Math.random().toString(36).slice(2, 6),
    timestamp: new Date().toISOString(),
    userId,
    userRole,
    actionType,
    detail
  };
  log.unshift(entry);
  DB.set('auditLog', log);
}

// ==================== TOAST NOTIFICATIONS ====================
function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    document.body.appendChild(container);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span class="toast-icon">${type === 'success' ? '✓' : type === 'error' ? '✕' : 'ℹ'}</span><span class="toast-msg">${message}</span>`;
  container.appendChild(toast);
  setTimeout(() => toast.classList.add('toast-show'), 10);
  setTimeout(() => {
    toast.classList.remove('toast-show');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// ==================== DATE HELPERS ====================
function formatDate(isoStr) {
  if (!isoStr) return '—';
  return new Date(isoStr).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatDateTime(isoStr) {
  if (!isoStr) return '—';
  return new Date(isoStr).toLocaleString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function isToday(isoStr) {
  if (!isoStr) return false;
  const d = new Date(isoStr);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function durationMinutes(startIso, endIso) {
  if (!startIso || !endIso) return null;
  return Math.round((new Date(endIso) - new Date(startIso)) / 60000);
}

function genId(prefix) {
  return prefix + Date.now() + Math.random().toString(36).slice(2, 6);
}

// ==================== THREE-LAYER PATH ENGINE ====================
function calculatePatientPath(patientId, packageId) {
  const patients = DB.get('patients') || [];
  const patient = patients.find(p => p.id === patientId);
  if (!patient) return { path: [], applicableSubTests: {}, prioritySubTests: {}, isPriorityLane: false };

  const packages = DB.get('packages') || [];
  const pkg = packages.find(p => p.id === packageId);
  if (!pkg) return { path: [], applicableSubTests: {}, prioritySubTests: {}, isPriorityLane: false };

  const allStations = DB.get('stations') || [];
  const clinicalRules = DB.get('clinicalRules') || [];

  // Layer 1: Package filter
  let pathIds = [...(pkg.stations || [])];
  const subTestOverrides = pkg.subTestOverrides || {};

  // Build initial sub-test map from package overrides
  let applicableSubTests = {};
  for (const stId of pathIds) {
    const st = allStations.find(s => s.id === stId);
    if (!st || !st.subTests || st.subTests.length === 0) continue;
    if (subTestOverrides[stId]) {
      applicableSubTests[stId] = [...subTestOverrides[stId]];
    } else {
      applicableSubTests[stId] = st.subTests.map(t => t.id);
    }
  }

  // Layer 2: Clinical condition filter
  const patientConditions = (patient.conditions || []).map(c => c.toLowerCase());
  const patientAge = patient.age || 0;
  const patientSex = (patient.sex || '').toLowerCase();

  let prioritySubTests = {};
  let isPriorityLane = false;

  for (const rule of clinicalRules) {
    const flag = rule.conditionFlag.toLowerCase();
    let matches = false;
    if (flag === 'senior') {
      matches = patientAge >= 60;
    } else {
      matches = patientConditions.includes(flag);
    }
    if (!matches) continue;

    if (rule.action === 'removeStation') {
      pathIds = pathIds.filter(id => id !== rule.targetStationId);
      delete applicableSubTests[rule.targetStationId];
    } else if (rule.action === 'removeSubTest' && rule.targetStationId && rule.targetSubTestId) {
      if (applicableSubTests[rule.targetStationId]) {
        applicableSubTests[rule.targetStationId] = applicableSubTests[rule.targetStationId].filter(t => t !== rule.targetSubTestId);
      }
    } else if (rule.action === 'prioritizeSubTest' && rule.targetStationId && rule.targetSubTestId) {
      if (!prioritySubTests[rule.targetStationId]) prioritySubTests[rule.targetStationId] = [];
      prioritySubTests[rule.targetStationId].push(rule.targetSubTestId);
    } else if (rule.action === 'priorityLane') {
      isPriorityLane = true;
    }
  }

  // Apply demographic sub-test filters
  for (const stId of Object.keys(applicableSubTests)) {
    const st = allStations.find(s => s.id === stId);
    if (!st || !st.subTests) continue;
    applicableSubTests[stId] = applicableSubTests[stId].filter(subTestId => {
      const sub = st.subTests.find(t => t.id === subTestId);
      if (!sub) return false;
      if (sub.applicableSex && sub.applicableSex !== 'any' && sub.applicableSex !== patientSex) return false;
      if (patientAge < (sub.minAge || 0) || patientAge > (sub.maxAge || 999)) return false;
      if (sub.excludeConditions && sub.excludeConditions.some(c => patientConditions.includes(c.toLowerCase()))) return false;
      return true;
    });
    // Remove station if all sub-tests filtered out
    if (applicableSubTests[stId].length === 0) {
      delete applicableSubTests[stId];
    }
  }

  // Layer 3: Prerequisite sequencing (topological sort)
  const stationsInPath = pathIds.map(id => allStations.find(s => s.id === id)).filter(Boolean);
  const sortedPath = topoSort(stationsInPath, pathIds);

  return { path: sortedPath, applicableSubTests, prioritySubTests, isPriorityLane };
}

function topoSort(stations, pathIds) {
  const pathSet = new Set(pathIds);
  const fixedStarts = stations.filter(s => s.isFixedStart);
  const fixedEnds = stations.filter(s => s.isFixedEnd);
  const middle = stations.filter(s => !s.isFixedStart && !s.isFixedEnd);

  const visited = new Set();
  const result = [];

  // Add fixed starts first
  for (const s of fixedStarts) {
    if (!visited.has(s.id)) { visited.add(s.id); result.push(s.id); }
  }

  // Topological sort for middle nodes
  const inDegree = {};
  const adj = {};
  for (const s of middle) { inDegree[s.id] = 0; adj[s.id] = []; }
  for (const s of middle) {
    for (const preId of (s.prerequisites || [])) {
      if (pathSet.has(preId) && adj[preId] && !fixedStarts.find(fs => fs.id === preId)) {
        adj[preId].push(s.id);
        inDegree[s.id] = (inDegree[s.id] || 0) + 1;
      }
    }
  }

  const queue = middle.filter(s => (inDegree[s.id] || 0) === 0).map(s => s.id);
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!visited.has(cur)) { visited.add(cur); result.push(cur); }
    for (const next of (adj[cur] || [])) {
      inDegree[next]--;
      if (inDegree[next] === 0) queue.push(next);
    }
  }

  // Add any unvisited middle (cycle breaker)
  for (const s of middle) {
    if (!visited.has(s.id)) { console.warn('Cycle detected at station', s.id); visited.add(s.id); result.push(s.id); }
  }

  // Add fixed ends last
  for (const s of fixedEnds) {
    if (!visited.has(s.id)) { result.push(s.id); }
  }

  return result;
}

// ==================== QUEUE ADVANCEMENT ====================
function advancePatient(sessionId) {
  const sessions = DB.get('sessions') || [];
  const sessIdx = sessions.findIndex(s => s.id === sessionId);
  if (sessIdx === -1) return;
  const session = sessions[sessIdx];

  const path = session.calculatedPath || [];
  const statuses = session.stationStatuses || [];

  // Find next station: first in path not done
  let nextStationId = null;
  for (const stId of path) {
    const st = statuses.find(s => s.stationId === stId);
    if (!st || st.status === 'pending') {
      // Check prerequisites
      const allStations = DB.get('stations') || [];
      const stObj = allStations.find(s => s.id === stId);
      const prereqs = (stObj?.prerequisites || []).filter(p => path.includes(p));
      const allPrereqsDone = prereqs.every(pId => {
        const pSt = statuses.find(s => s.stationId === pId);
        return pSt && pSt.status === 'done';
      });
      if (allPrereqsDone) { nextStationId = stId; break; }
    }
  }

  if (nextStationId) {
    session.currentStationId = nextStationId;
    // Update queue state
    const queueState = DB.get('queueState') || {};
    if (!queueState[nextStationId]) queueState[nextStationId] = [];
    if (!queueState[nextStationId].includes(sessionId)) {
      queueState[nextStationId].push(sessionId);
    }
    // Update queue position
    session.queuePositions = session.queuePositions || {};
    session.queuePositions[nextStationId] = queueState[nextStationId].indexOf(sessionId) + 1;

    // Check for reroute opportunity (shorter queue at eligible stations)
    const eligibleNext = path.filter(stId => {
      const stStatus = statuses.find(s => s.stationId === stId);
      if (stStatus && stStatus.status !== 'pending') return false;
      const allStations = DB.get('stations') || [];
      const stObj = allStations.find(s => s.id === stId);
      const prereqs = (stObj?.prerequisites || []).filter(p => path.includes(p));
      return prereqs.every(pId => { const pSt = statuses.find(s => s.stationId === pId); return pSt && pSt.status === 'done'; });
    });

    if (eligibleNext.length > 1) {
      const currentQDepth = (queueState[nextStationId] || []).length;
      const betterStation = eligibleNext.find(stId => stId !== nextStationId && (queueState[stId] || []).length < currentQDepth - 2);
      if (betterStation) session.isFlaggedReroute = true;
    }

    DB.set('queueState', queueState);
  }

  // Check if all stations done
  const allDone = path.every(stId => {
    const st = statuses.find(s => s.stationId === stId);
    return st && st.status === 'done';
  });
  if (allDone) {
    session.status = 'completed';
    session.completedAt = new Date().toISOString();
  }

  sessions[sessIdx] = session;
  DB.set('sessions', sessions);
}

// ==================== SEED DEMO DATA ====================
function seedDemoData() {
  if (DB.getItem('seeded')) return;

  DB.setItem('consentCurrentVersion', 'v2');

  const users = [
    { id: 'u1', email: 'patient1@demo.com', passwordHash: 'demo', role: 'patient', isActive: true },
    { id: 'u2', email: 'patient2@demo.com', passwordHash: 'demo', role: 'patient', isActive: true },
    { id: 'u3', email: 'patient3@demo.com', passwordHash: 'demo', role: 'patient', isActive: true },
    { id: 'u4', email: 'staff1@demo.com', passwordHash: 'demo', role: 'staff', isActive: true },
    { id: 'u5', email: 'staff2@demo.com', passwordHash: 'demo', role: 'staff', isActive: true },
    { id: 'u6', email: 'admin@demo.com', passwordHash: 'demo', role: 'admin', isActive: true }
  ];

  const stations = [
    { id: 'st1', name: 'Registration & Check-in', department: 'Admin', floor: 'Ground', avgHandlingMinutes: 10, prerequisites: [], isActive: true, isFixedStart: true, isFixedEnd: false, subTests: [] },
    { id: 'st2', name: 'Vital Signs', department: 'Nursing', floor: 'Ground', avgHandlingMinutes: 15, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st3', name: 'Physical Examination', department: 'Medical', floor: '1', avgHandlingMinutes: 20, prerequisites: ['st2'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st4', name: 'Urinalysis', department: 'Laboratory', floor: '2', avgHandlingMinutes: 15, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st5', name: 'Blood Extraction', department: 'Laboratory', floor: '2', avgHandlingMinutes: 20, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [
      { id: 'cbc', name: 'CBC', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'hbsag', name: 'HBsAg', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'fbs', name: 'FBS', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'cholipid', name: 'Cholesterol/Lipid Panel', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'uricacid', name: 'Uric Acid', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'creatinine', name: 'Creatinine', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'sgptsgot', name: 'Liver Function SGPT/SGOT', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'tsh', name: 'Thyroid Function TSH', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'psa', name: 'PSA', applicableSex: 'male', minAge: 40, maxAge: 999 }
    ]},
    { id: 'st6', name: 'Fecalysis', department: 'Laboratory', floor: '2', avgHandlingMinutes: 15, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st7', name: 'Electrocardiogram (ECG)', department: 'Cardiology', floor: '2', avgHandlingMinutes: 25, prerequisites: ['st2'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st8', name: 'Ophthalmology Screening', department: 'Ophthalmology', floor: '3', avgHandlingMinutes: 15, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st9', name: 'Hearing Assessment', department: 'ENT', floor: '3', avgHandlingMinutes: 15, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st10', name: 'Imaging / Radiology', department: 'Radiology', floor: '3', avgHandlingMinutes: 30, prerequisites: ['st2'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [
      { id: 'cxr', name: 'Chest X-Ray', applicableSex: 'any', minAge: 0, maxAge: 999, excludeConditions: ['pregnant'] },
      { id: 'wau', name: 'Whole Abdomen Ultrasound', applicableSex: 'any', minAge: 0, maxAge: 999 },
      { id: 'pus', name: 'Pelvic Ultrasound', applicableSex: 'female', minAge: 0, maxAge: 999 },
      { id: 'mammo', name: 'Mammography', applicableSex: 'female', minAge: 40, maxAge: 999 }
    ]},
    { id: 'st11', name: 'Dental Examination', department: 'Dental', floor: '1', avgHandlingMinutes: 20, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st12', name: 'Drug Testing', department: 'Laboratory', floor: '2', avgHandlingMinutes: 20, prerequisites: ['st1'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st13', name: 'Pulmonary Function Test', department: 'Pulmonology', floor: '2', avgHandlingMinutes: 25, prerequisites: ['st2'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st14', name: 'Occupational Health Assessment', department: 'Occupational Health', floor: '1', avgHandlingMinutes: 20, prerequisites: ['st3'], isActive: true, isFixedStart: false, isFixedEnd: false, subTests: [] },
    { id: 'st15', name: 'Medical Certificate Issuance', department: 'Admin', floor: 'Ground', avgHandlingMinutes: 5, prerequisites: [], isActive: true, isFixedStart: false, isFixedEnd: true, subTests: [] }
  ];

  const packages = [
    { id: 'pkg1', name: 'Basic APE', stations: ['st1','st2','st4','st5','st7','st10','st15'], subTestOverrides: { 'st5': ['cbc','hbsag','fbs'], 'st10': ['cxr'] }, companies: [] },
    { id: 'pkg2', name: 'Executive APE', stations: ['st1','st2','st3','st4','st5','st6','st7','st8','st9','st10','st11','st12','st13','st15'], subTestOverrides: { 'st5': ['cbc','hbsag','fbs','cholipid','uricacid','creatinine','sgptsgot','tsh','psa'], 'st10': ['cxr','wau','pus','mammo'] }, companies: ['comp1','comp2'] }
  ];

  const companies = [
    { id: 'comp1', name: 'Acme Corporation', packageId: 'pkg2' },
    { id: 'comp2', name: 'Global Industries', packageId: 'pkg2' },
    { id: 'comp3', name: 'Metro Healthcare', packageId: 'pkg1' }
  ];

  const staff = [
    { id: 's1', userId: 'u4', name: 'Dr. Ana Reyes', role: 'Physician', assignedStations: ['st3','st14','st15'], isActive: true },
    { id: 's2', userId: 'u5', name: 'Nurse Ben Torres', role: 'Nurse', assignedStations: ['st1','st2','st4','st5','st6','st7','st8','st9','st10','st11','st12','st13'], isActive: true }
  ];

  const patients = [
    { id: 'p1', userId: 'u1', name: 'Maria Santos', age: 34, dob: '1990-05-15', sex: 'female', bloodType: 'O+', allergies: ['Penicillin'], conditions: ['diabetic'], medications: ['Metformin 500mg'], medicalHistory: 'Diagnosed Type 2 diabetes 2019. No surgeries.', symptoms: 'Occasional fatigue, mild headaches.', consentVersion: 'v2', consentSignedVersion: 'v2', qrCode: 'QR-P1-2024001', createdAt: '2024-01-10T08:00:00Z' },
    { id: 'p2', userId: 'u2', name: 'Jasmine Cruz', age: 28, dob: '1996-08-22', sex: 'female', bloodType: 'A+', allergies: [], conditions: ['pregnant'], medications: ['Folic Acid 400mcg','Iron Supplement'], medicalHistory: 'G1P0, currently 20 weeks pregnant. No prior surgeries.', symptoms: 'Morning nausea, mild back pain.', consentVersion: 'v2', consentSignedVersion: 'v2', qrCode: 'QR-P2-2024002', createdAt: '2024-02-05T09:30:00Z' },
    { id: 'p3', userId: 'u3', name: 'Roberto Dela Cruz', age: 62, dob: '1962-03-10', sex: 'male', bloodType: 'B+', allergies: ['Aspirin','Sulfa drugs'], conditions: ['hypertensive','heart condition'], medications: ['Amlodipine 5mg','Atenolol 50mg'], medicalHistory: 'Hypertension diagnosed 2010. Mild coronary artery disease. No prior surgeries.', symptoms: 'Occasional chest tightness on exertion, mild shortness of breath.', consentVersion: 'v2', consentSignedVersion: 'v1', qrCode: 'QR-P3-2024003', createdAt: '2023-11-20T10:00:00Z' }
  ];

  const clinicalRules = [
    { id: 'cr1', conditionFlag: 'pregnant', action: 'removeStation', targetStationId: 'st10', targetSubTestId: null, description: 'Remove Imaging/Radiology for pregnant patients' },
    { id: 'cr2', conditionFlag: 'pregnant', action: 'removeSubTest', targetStationId: 'st10', targetSubTestId: 'cxr', description: 'Remove Chest X-Ray sub-test for pregnant patients' },
    { id: 'cr3', conditionFlag: 'diabetic', action: 'prioritizeSubTest', targetStationId: 'st5', targetSubTestId: 'fbs', description: 'Flag FBS as priority for diabetic patients' },
    { id: 'cr4', conditionFlag: 'senior', action: 'priorityLane', targetStationId: null, targetSubTestId: null, description: 'Senior patients get priority queue across all stations' }
  ];

  const now = Date.now();
  const sessions = [
    {
      id: 'sess1', patientId: 'p1', packageId: 'pkg1', apeType: 'Walk-In', companyName: null,
      startedAt: '2024-06-01T08:15:00Z', completedAt: '2024-06-01T12:30:00Z', status: 'completed',
      calculatedPath: ['st1','st2','st4','st5','st7','st10','st15'],
      applicableSubTests: { 'st5': ['cbc','hbsag','fbs'], 'st10': ['cxr'] },
      stationStatuses: [
        { stationId: 'st1', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-01T08:15:00Z', completedAt: '2024-06-01T08:25:00Z', data: {} },
        { stationId: 'st2', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-01T08:30:00Z', completedAt: '2024-06-01T08:45:00Z', data: { systolicBP: 118, diastolicBP: 76, heartRate: 78, weight: 58, height: 162, bmi: 22.1 } },
        { stationId: 'st4', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-01T08:50:00Z', completedAt: '2024-06-01T09:05:00Z', data: { color: 'Yellow', transparency: 'Clear', pH: 6.5, specificGravity: 1.015, glucose: 'Negative', protein: 'Negative', wbc: 2, rbc: 1, bacteria: 'None' } },
        { stationId: 'st5', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-01T09:10:00Z', completedAt: '2024-06-01T09:40:00Z', data: { cbc: { wbc: 7.2, rbc: 4.5, hemoglobin: 13.5, hematocrit: 40.2, plateletCount: 250 }, hbsag: 'Non-reactive', fbs: 105 } },
        { stationId: 'st7', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-01T09:45:00Z', completedAt: '2024-06-01T10:10:00Z', data: { heartRate: 78, rhythm: 'Normal Sinus', prInterval: 160, qrsDuration: 90, qtInterval: 400, interpretation: 'Normal ECG', findings: 'No significant abnormalities detected.' } },
        { stationId: 'st10', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-01T10:15:00Z', completedAt: '2024-06-01T10:50:00Z', data: { cxr: { findings: 'Lungs are clear. Heart size normal.', impression: 'Normal chest X-ray.' } } },
        { stationId: 'st15', status: 'done', handledByStaffId: 's1', startedAt: '2024-06-01T12:20:00Z', completedAt: '2024-06-01T12:30:00Z', data: { issued: true } }
      ],
      currentStationId: 'st15', queuePositions: {}, isFlaggedReroute: false,
      downstreamPrefill: { systolicBP: 118, diastolicBP: 76, heartRate: 78, weight: 58, height: 162 }
    },
    {
      id: 'sess2', patientId: 'p3', packageId: 'pkg2', apeType: 'Occupational', companyName: 'Acme Corporation',
      startedAt: '2024-06-02T09:00:00Z', completedAt: '2024-06-02T14:00:00Z', status: 'completed',
      calculatedPath: ['st1','st2','st3','st4','st5','st6','st7','st8','st9','st10','st11','st12','st13','st15'],
      applicableSubTests: { 'st5': ['cbc','hbsag','fbs','cholipid','uricacid','creatinine','sgptsgot','tsh','psa'], 'st10': ['cxr','wau'] },
      stationStatuses: [
        { stationId: 'st1', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T09:00:00Z', completedAt: '2024-06-02T09:10:00Z', data: {} },
        { stationId: 'st2', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T09:15:00Z', completedAt: '2024-06-02T09:30:00Z', data: { systolicBP: 145, diastolicBP: 92, heartRate: 82, weight: 78, height: 170, bmi: 27.0 } },
        { stationId: 'st3', status: 'done', handledByStaffId: 's1', startedAt: '2024-06-02T09:35:00Z', completedAt: '2024-06-02T09:55:00Z', data: { generalAppearance: 'Elderly male, alert and oriented.', heent: 'Normocephalic. PERRLA.', neck: 'Supple.', chestLungs: 'Clear bilaterally.', heart: 'RRR, S1 S2 normal.', abdomen: 'Soft, non-tender.', extremities: 'No edema.', skin: 'No rashes.', overallAssessment: 'Stable hypertension.' } },
        { stationId: 'st4', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T10:00:00Z', completedAt: '2024-06-02T10:15:00Z', data: { color: 'Yellow', transparency: 'Clear', pH: 6.0, specificGravity: 1.020, glucose: 'Negative', protein: 'Negative', wbc: 3, rbc: 1, bacteria: 'None' } },
        { stationId: 'st5', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T10:20:00Z', completedAt: '2024-06-02T10:50:00Z', data: { cbc: { wbc: 8.1, rbc: 5.0, hemoglobin: 15.0, hematocrit: 44.5, plateletCount: 220 }, hbsag: 'Non-reactive', fbs: 95, cholipid: { totalCholesterol: 210, ldl: 130, hdl: 45, triglycerides: 175 }, uricacid: 6.8, creatinine: 1.1, sgptsgot: { sgpt: 32, sgot: 28 }, tsh: 2.5, psa: 2.8 } },
        { stationId: 'st6', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T10:55:00Z', completedAt: '2024-06-02T11:10:00Z', data: { color: 'Brown', consistency: 'Formed', wbc: 0, rbc: 0, parasites: 'None' } },
        { stationId: 'st7', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T11:15:00Z', completedAt: '2024-06-02T11:40:00Z', data: { heartRate: 82, rhythm: 'Normal Sinus', prInterval: 170, qrsDuration: 95, qtInterval: 410, interpretation: 'Normal sinus rhythm.', findings: 'No acute ischemic changes.' } },
        { stationId: 'st8', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T11:45:00Z', completedAt: '2024-06-02T12:00:00Z', data: { vaRight: '20/40', vaLeft: '20/30', colorVision: 'Normal', findings: 'Mild presbyopia. Recommend corrective lenses.' } },
        { stationId: 'st9', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T12:05:00Z', completedAt: '2024-06-02T12:20:00Z', data: { rightEar: 'Mild Loss', leftEar: 'Normal', findings: 'Mild hearing loss in right ear, age-related.' } },
        { stationId: 'st10', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T12:25:00Z', completedAt: '2024-06-02T12:55:00Z', data: { cxr: { findings: 'Heart size slightly enlarged.', impression: 'Cardiomegaly. Clinical correlation advised.' }, wau: { findings: 'Liver, spleen, kidneys normal.', impression: 'Normal abdominal ultrasound.' } } },
        { stationId: 'st11', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T13:00:00Z', completedAt: '2024-06-02T13:20:00Z', data: { dentalNotes: 'Missing #16, #26.', cavities: 'Yes', gumHealth: 'Mild Gingivitis', recommendations: 'Dental consult advised.' } },
        { stationId: 'st12', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T13:25:00Z', completedAt: '2024-06-02T13:40:00Z', data: { methamphetamine: 'Negative', thc: 'Negative', otherSubstances: 'None', findings: 'No illicit substances detected.' } },
        { stationId: 'st13', status: 'done', handledByStaffId: 's2', startedAt: '2024-06-02T13:45:00Z', completedAt: '2024-06-02T13:55:00Z', data: { fvc: 3.2, fev1: 2.7, fev1fvc: 84.4, pef: 380, interpretation: 'Normal', findings: 'Pulmonary function within normal limits.' } },
        { stationId: 'st15', status: 'done', handledByStaffId: 's1', startedAt: '2024-06-02T13:56:00Z', completedAt: '2024-06-02T14:00:00Z', data: { issued: true } }
      ],
      currentStationId: 'st15', queuePositions: {}, isFlaggedReroute: false,
      downstreamPrefill: { systolicBP: 145, diastolicBP: 92, heartRate: 82, weight: 78, height: 170 }
    },
    {
      id: 'sess3', patientId: 'p2', packageId: 'pkg1', apeType: 'Walk-In', companyName: null,
      startedAt: new Date(now - 7200000).toISOString(), completedAt: null, status: 'in-progress',
      calculatedPath: ['st1','st2','st4','st5','st7','st15'],
      applicableSubTests: { 'st5': ['cbc','hbsag','fbs'] },
      stationStatuses: [
        { stationId: 'st1', status: 'done', handledByStaffId: 's2', startedAt: new Date(now-7200000).toISOString(), completedAt: new Date(now-6600000).toISOString(), data: {} },
        { stationId: 'st2', status: 'done', handledByStaffId: 's2', startedAt: new Date(now-6500000).toISOString(), completedAt: new Date(now-5600000).toISOString(), data: { systolicBP: 110, diastolicBP: 70, heartRate: 88, weight: 62, height: 158, bmi: 24.8 } },
        { stationId: 'st4', status: 'pending', handledByStaffId: null, startedAt: null, completedAt: null, data: {} },
        { stationId: 'st5', status: 'active', handledByStaffId: null, startedAt: new Date(now-900000).toISOString(), completedAt: null, data: {} },
        { stationId: 'st7', status: 'pending', handledByStaffId: null, startedAt: null, completedAt: null, data: {} },
        { stationId: 'st15', status: 'pending', handledByStaffId: null, startedAt: null, completedAt: null, data: {} }
      ],
      currentStationId: 'st5', queuePositions: { 'st5': 2 }, isFlaggedReroute: false,
      downstreamPrefill: { systolicBP: 110, diastolicBP: 70, heartRate: 88, weight: 62, height: 158 }
    }
  ];

  const queueState = { 'st1':[], 'st2':[], 'st3':['demo_1'], 'st4':[], 'st5':['sess3','demo_2'], 'st6':[], 'st7':[], 'st8':[], 'st9':[], 'st10':[], 'st11':[], 'st12':[], 'st13':[], 'st14':[], 'st15':[] };

  const auditLog = [
    { id:'al1', timestamp:'2024-06-01T08:15:00Z', userId:'u5', userRole:'staff', actionType:'SESSION_START', detail:'Started session sess1 for patient p1 (Maria Santos)' },
    { id:'al2', timestamp:'2024-06-01T12:30:00Z', userId:'u5', userRole:'staff', actionType:'SESSION_COMPLETE', detail:'Completed session sess1 for patient p1 (Maria Santos)' },
    { id:'al3', timestamp:'2024-06-01T11:35:00Z', userId:'u1', userRole:'patient', actionType:'FEEDBACK_SUBMIT', detail:'Patient p1 submitted feedback for session sess1' },
    { id:'al4', timestamp:'2024-06-02T09:00:00Z', userId:'u5', userRole:'staff', actionType:'SESSION_START', detail:'Started session sess2 for patient p3 (Roberto Dela Cruz)' },
    { id:'al5', timestamp:'2024-06-02T14:00:00Z', userId:'u5', userRole:'staff', actionType:'SESSION_COMPLETE', detail:'Completed session sess2 for patient p3 (Roberto Dela Cruz)' },
    { id:'al6', timestamp: new Date(now-7200000).toISOString(), userId:'u5', userRole:'staff', actionType:'SESSION_START', detail:'Started session sess3 for patient p2 (Jasmine Cruz)' },
    { id:'al7', timestamp:'2024-06-01T09:40:00Z', userId:'u5', userRole:'staff', actionType:'STATION_COMPLETE', detail:'Completed Blood Extraction for p1 in sess1' },
    { id:'al8', timestamp:'2024-06-02T10:50:00Z', userId:'u5', userRole:'staff', actionType:'STATION_COMPLETE', detail:'Completed Blood Extraction for p3 in sess2' },
    { id:'al9', timestamp:'2024-06-01T08:00:00Z', userId:'u6', userRole:'admin', actionType:'PACKAGE_CREATE', detail:'Created package Basic APE (pkg1)' },
    { id:'al10', timestamp:'2024-06-01T08:05:00Z', userId:'u6', userRole:'admin', actionType:'PACKAGE_CREATE', detail:'Created package Executive APE (pkg2)' }
  ];

  const feedback = [
    { id:'fb1', sessionId:'sess1', patientId:'p1', staffRating:5, systemRating:4, categories:{ courtesy:5, speed:4, clarity:5, queueSystem:4 }, comment:'Very smooth process. Staff were professional and efficient.', submittedAt:'2024-06-01T11:35:00Z' },
    { id:'fb2', sessionId:'sess2', patientId:'p3', staffRating:4, systemRating:4, categories:{ courtesy:4, speed:3, clarity:4, queueSystem:4 }, comment:'Good service overall. Wait times could be improved.', submittedAt:'2024-06-02T14:30:00Z' }
  ];

  DB.set('users', users);
  DB.set('stations', stations);
  DB.set('packages', packages);
  DB.set('companies', companies);
  DB.set('staff', staff);
  DB.set('patients', patients);
  DB.set('clinicalRules', clinicalRules);
  DB.set('sessions', sessions);
  DB.set('queueState', queueState);
  DB.set('auditLog', auditLog);
  DB.set('feedback', feedback);
  DB.setItem('seeded', 'true');
}

// ==================== CSV EXPORT ====================
function exportCSV(filename, headers, rows) {
  const escape = v => {
    const s = String(v == null ? '' : v);
    return s.includes(',') || s.includes('"') || s.includes('\n') ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [headers.map(escape).join(',')];
  rows.forEach(row => lines.push(row.map(escape).join(',')));
  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.style.display = 'none';
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); URL.revokeObjectURL(url);
}

// Auto-seed on load
seedDemoData();
