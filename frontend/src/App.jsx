import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cancelClaim,
  collectClaim,
  createClaim,
  deliverClaim,
  fetchBoard
} from './api.js';
import { PickupCard } from './components/PickupCard.jsx';
import { OrganiserPanel } from './components/OrganiserPanel.jsx';
import { buildShelterShareUrl } from './utils/whatsapp.js';

const CODES_STORAGE_KEY = 'blanket_run_claim_codes_v1';
const NAME_STORAGE_KEY = 'blanket_run_volunteer_name_v1';
const AUTO_REFRESH_MS = 30000;

function formatSecondsAgo(lastUpdatedAt, nowMs) {
  if (!lastUpdatedAt) return '';
  const seconds = Math.max(0, Math.floor((nowMs - lastUpdatedAt) / 1000));
  return `Updated ${seconds} ${seconds === 1 ? 'second' : 'seconds'} ago`;
}

function formatHoursAgo(isoTime, nowMs) {
  if (!isoTime) return 24;
  const parsed = Date.parse(isoTime);
  if (Number.isNaN(parsed)) return 24;
  return Math.max(1, Math.floor((nowMs - parsed) / 3600000));
}

function loadSavedCodes() {
  try {
    const raw = JSON.parse(localStorage.getItem(CODES_STORAGE_KEY) || '{}');
    const normalized = {};
    for (const [id, entry] of Object.entries(raw || {})) {
      if (typeof entry === 'string') {
        normalized[id] = { code: entry, volunteerName: '' };
      } else if (entry && typeof entry === 'object' && entry.code) {
        normalized[id] = {
          code: entry.code,
          volunteerName: entry.volunteerName || ''
        };
      }
    }
    return normalized;
  } catch {
    return {};
  }
}

export default function App() {
  const [board, setBoard] = useState({
    areas: [],
    points: [],
    shelters: [],
    claims: [],
    mostUrgentRun: null,
    areaWeather: [],
    coldAlert: null,
    impact: { blanketsDelivered: 0, jacketsDelivered: 0, activePickups: 0 }
  });
  const [selectedArea, setSelectedArea] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyClaimId, setBusyClaimId] = useState('');
  const [pickupTab, setPickupTab] = useState('mine');

  const [volunteerName, setVolunteerName] = useState(
    () => localStorage.getItem(NAME_STORAGE_KEY) || ''
  );
  const [selectedPointId, setSelectedPointId] = useState('');
  const [selectedShelterId, setSelectedShelterId] = useState('');
  const [blankets, setBlankets] = useState(1);
  const [jackets, setJackets] = useState(0);

  const [savedCodes, setSavedCodes] = useState(loadSavedCodes);
  const [banner, setBanner] = useState(null);
  const [showOrganiser, setShowOrganiser] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [bgRefreshFailed, setBgRefreshFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const inFlightRef = useRef(false);
  const requestSeqRef = useRef(0);
  const selectedAreaRef = useRef(selectedArea);
  const isActionBusyRef = useRef(false);
  const prevPairRef = useRef('');

  selectedAreaRef.current = selectedArea;
  isActionBusyRef.current = submitting || busyClaimId !== '';

  const refreshBoard = useCallback(async (area = selectedAreaRef.current, { silent = false } = {}) => {
    if (silent) {
      if (inFlightRef.current || isActionBusyRef.current || document.visibilityState === 'hidden') {
        return;
      }
    }

    const seq = ++requestSeqRef.current;
    inFlightRef.current = true;
    if (!silent) {
      setLoading(true);
    }

    try {
      const data = await fetchBoard(area);
      // Ignore stale responses if the user switched areas or triggered a newer fetch.
      if (seq !== requestSeqRef.current || area !== selectedAreaRef.current) {
        return;
      }
      setBoard(data);
      setLastUpdatedAt(Date.now());
      setBgRefreshFailed(false);
    } catch (err) {
      if (seq !== requestSeqRef.current) {
        return;
      }
      if (silent) {
        setBgRefreshFailed(true);
      } else {
        setBanner({ type: 'error', text: err.message });
      }
    } finally {
      if (seq === requestSeqRef.current) {
        inFlightRef.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    }
  }, []);

  useEffect(() => {
    refreshBoard(selectedArea);
  }, [selectedArea, refreshBoard]);

  // Quietly refresh every 30s while visible and idle; refresh immediately when tab becomes visible.
  useEffect(() => {
    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible' && !isActionBusyRef.current) {
        refreshBoard(selectedAreaRef.current, { silent: true });
      }
    }, AUTO_REFRESH_MS);

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible' && !isActionBusyRef.current) {
        refreshBoard(selectedAreaRef.current, { silent: true });
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshBoard]);

  // Update the "Updated X seconds ago" label smoothly every 2 seconds.
  useEffect(() => {
    const tickerId = setInterval(() => setNowMs(Date.now()), 2000);
    return () => clearInterval(tickerId);
  }, []);

  const availablePoints = useMemo(
    () => board.points.filter((p) => p.blanketsAvailable > 0 || p.jacketsAvailable > 0),
    [board.points]
  );

  // Auto-select a valid point when board loads or area changes.
  useEffect(() => {
    const stillValid = availablePoints.some((p) => p.pointId === selectedPointId);
    if (!stillValid) {
      setSelectedPointId(availablePoints[0]?.pointId || '');
    }
  }, [availablePoints, selectedPointId]);

  const selectedPoint = useMemo(
    () => board.points.find((p) => p.pointId === selectedPointId) || null,
    [board.points, selectedPointId]
  );

  // Only show verified shelters in the SAME area as the selected collection point.
  const matchingShelters = useMemo(() => {
    if (!selectedPoint) return [];
    return board.shelters.filter(
      (s) =>
        s.areaName === selectedPoint.areaName &&
        !s.unverified &&
        (s.blanketsNeeded > 0 || s.jacketsNeeded > 0)
    );
  }, [board.shelters, selectedPoint]);

  useEffect(() => {
    const stillValid = matchingShelters.some((s) => s.shelterId === selectedShelterId);
    if (!stillValid) {
      setSelectedShelterId(matchingShelters[0]?.shelterId || '');
    }
  }, [matchingShelters, selectedShelterId]);

  const selectedShelter = useMemo(
    () => matchingShelters.find((s) => s.shelterId === selectedShelterId) || null,
    [matchingShelters, selectedShelterId]
  );

  const maxBlankets = useMemo(() => {
    if (!selectedPoint || !selectedShelter) return 0;
    return Math.min(selectedPoint.blanketsAvailable, selectedShelter.blanketsNeeded);
  }, [selectedPoint, selectedShelter]);

  const maxJackets = useMemo(() => {
    if (!selectedPoint || !selectedShelter) return 0;
    return Math.min(selectedPoint.jacketsAvailable, selectedShelter.jacketsNeeded);
  }, [selectedPoint, selectedShelter]);

  // Clamp only if live stock dropped below the current stepper value; never reset while editing.
  useEffect(() => {
    setBlankets((prevB) => (prevB > maxBlankets ? maxBlankets : prevB));
    setJackets((prevJ) => (prevJ > maxJackets ? maxJackets : prevJ));
  }, [maxBlankets, maxJackets]);

  useEffect(() => {
    const pairKey = `${selectedPointId}|${selectedShelterId}`;
    if (pairKey === prevPairRef.current) return;
    prevPairRef.current = pairKey;
    if (blankets === 0 && jackets === 0) {
      if (maxBlankets > 0) setBlankets(1);
      else if (maxJackets > 0) setJackets(1);
    }
  }, [selectedPointId, selectedShelterId, maxBlankets, maxJackets, blankets, jackets]);

  function saveCodeLocally(claimId, claimCode, claimVolunteerName) {
    const next = {
      ...savedCodes,
      [claimId]: { code: claimCode, volunteerName: claimVolunteerName }
    };
    setSavedCodes(next);
    localStorage.setItem(CODES_STORAGE_KEY, JSON.stringify(next));
  }

  function handleSelectPoint(point) {
    setSelectedPointId(point.pointId);
    const firstMatch = board.shelters.find(
      (s) =>
        s.areaName === point.areaName &&
        !s.unverified &&
        (s.blanketsNeeded > 0 || s.jacketsNeeded > 0)
    );
    if (firstMatch) {
      setSelectedShelterId(firstMatch.shelterId);
    }
  }

  function handleSelectShelter(shelter) {
    const matchingPoint = availablePoints.find((p) => p.areaName === shelter.areaName);
    if (matchingPoint) {
      setSelectedPointId(matchingPoint.pointId);
    }
    setSelectedShelterId(shelter.shelterId);
  }

  function handlePrefillUrgentRun(run) {
    if (!run) return;
    setSelectedPointId(run.pointId);
    setSelectedShelterId(run.shelterId);
    setBlankets(run.matchBlankets);
    setJackets(run.matchJackets);
  }

  async function handleClaimSubmit(e) {
    e.preventDefault();
    if (!selectedPoint || !selectedShelter) return;

    const cleanName = volunteerName.trim();
    if (!cleanName) {
      setBanner({ type: 'error', text: 'Please enter your name or initials.' });
      return;
    }

    localStorage.setItem(NAME_STORAGE_KEY, cleanName);
    setSubmitting(true);
    setBanner(null);

    try {
      const res = await createClaim({
        pointId: selectedPoint.pointId,
        shelterId: selectedShelter.shelterId,
        volunteerName: cleanName,
        blankets,
        jackets
      });

      saveCodeLocally(res.claim.claimId, res.claimCode, cleanName);
      setPickupTab('mine');
      setBanner({
        type: 'success',
        text: `Pickup claimed! Save your private claim code:`,
        code: res.claimCode
      });
      await refreshBoard(selectedArea);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err.message
      });
      if (err.status === 409) {
        await refreshBoard(selectedArea);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function runTransition(claimId, code, fn, successText) {
    setBusyClaimId(claimId);
    setBanner(null);
    try {
      await fn(claimId, code);
      setBanner({ type: 'success', text: successText });
      await refreshBoard(selectedArea);
    } catch (err) {
      setBanner({ type: 'error', text: err.message });
      if (err.status === 409) {
        await refreshBoard(selectedArea);
      }
    } finally {
      setBusyClaimId('');
    }
  }

  const myClaims = useMemo(
    () => board.claims.filter((c) => Boolean(savedCodes[c.claimId])),
    [board.claims, savedCodes]
  );

  const visibleClaims = pickupTab === 'mine' ? myClaims : board.claims;

  return (
    <div className="page">
      <header className="hero">
        <div className="hero-top">
          <div>
            <span className="brand-pill">❄ Winter Hacks · Community Warmth</span>
            <h1>Blanket Run</h1>
            <p>
              Turn donated blankets and winter jackets into fast, accurate deliveries.
              Pick an area, claim a run, and track every drop-off without double-claiming.
            </p>
          </div>
          <div className="hero-actions-wrap">
            <div className="hero-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowOrganiser((v) => !v)}
              >
                {showOrganiser ? 'Hide Organiser' : '+ Organiser Tools'}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => refreshBoard(selectedArea)}
                disabled={loading}
              >
                {loading ? 'Refreshing...' : '↻ Refresh'}
              </button>
            </div>
            {(bgRefreshFailed || lastUpdatedAt) && (
              <div
                className={`refresh-meta ${bgRefreshFailed ? 'is-error' : ''}`}
                aria-live="polite"
              >
                {bgRefreshFailed
                  ? "Couldn't refresh, retrying"
                  : formatSecondsAgo(lastUpdatedAt, nowMs)}
              </div>
            )}
          </div>
        </div>

        <div className="impact-strip">
          <div className="impact-box">
            <span className="impact-num">{board.impact.blanketsDelivered}</span>
            <span className="impact-label">Blankets delivered</span>
          </div>
          <div className="impact-box">
            <span className="impact-num">{board.impact.jacketsDelivered}</span>
            <span className="impact-label">Jackets delivered</span>
          </div>
          <div className="impact-box">
            <span className="impact-num">{board.impact.activePickups}</span>
            <span className="impact-label">Active volunteer runs</span>
          </div>
        </div>
      </header>

      <section className="steps-guide" aria-label="How it works">
        <div className="guide-step">
          <strong>1. Pick a neighborhood</strong>
          Match donated stock and shelter needs in the same area.
        </div>
        <div className="guide-step">
          <strong>2. Claim & get your code</strong>
          Items lock instantly so two volunteers never grab the same stock.
        </div>
        <div className="guide-step">
          <strong>3. Collect & deliver</strong>
          Use your private claim code to update status or cancel before pickup.
        </div>
      </section>

      <div className="area-bar" role="group" aria-label="Filter by area">
        <span className="area-label">Area:</span>
        <button
          type="button"
          className={`pill ${selectedArea === '' ? 'active' : ''}`}
          onClick={() => setSelectedArea('')}
        >
          All Areas
        </button>
        {board.areas.map((area) => (
          <button
            key={area}
            type="button"
            className={`pill ${selectedArea === area ? 'active' : ''}`}
            onClick={() => setSelectedArea(area)}
          >
            {area}
          </button>
        ))}
      </div>

      {showOrganiser && (
        <OrganiserPanel
          areas={board.areas}
          shelters={board.shelters}
          onClose={() => setShowOrganiser(false)}
          onCreated={async (message) => {
            setBanner({ type: 'success', text: message });
            await refreshBoard(selectedArea);
          }}
        />
      )}

      {banner && (
        <div className={`banner ${banner.type}`} role="status">
          <div className="banner-content">
            <span>{banner.text}</span>
            {banner.code && (
              <>
                <span className="code-badge">{banner.code}</span>
                <button
                  type="button"
                  className="btn-copy"
                  onClick={() => navigator.clipboard?.writeText(banner.code)}
                >
                  Copy
                </button>
              </>
            )}
          </div>
          <button type="button" className="btn-small" onClick={() => setBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {board.coldAlert && (
        <div className="banner cold-alert" role="status">
          <div className="banner-content">
            <strong>
              ❄ Cold alert tonight: {board.coldAlert.minTempC}°C
            </strong>
            <span>
              in {board.coldAlert.areaName} (×{board.coldAlert.multiplier} urgency boost)
            </span>
            {board.coldAlert.simulated && (
              <span className="sim-pill">Simulated demo</span>
            )}
          </div>
        </div>
      )}

      {board.mostUrgentRun && (
        <section className="urgent-run-card" aria-label="Most urgent run">
          <div className="urgent-run-main">
            <div className="urgent-badges">
              <span className="urgent-title-pill">★ Most Urgent Run</span>
              <span className={`urgency-tag urgency-${board.mostUrgentRun.urgency}`}>
                {board.mostUrgentRun.urgency} Urgency
              </span>
              <span className="area-tag">{board.mostUrgentRun.areaName}</span>
              {board.mostUrgentRun.coldMultiplier > 1 && (
                <span className="cold-pill">
                  ❄ ×{board.mostUrgentRun.coldMultiplier} cold boost
                  {board.mostUrgentRun.simulated ? ' (simulated)' : ''}
                </span>
              )}
            </div>
            <div className="urgent-route">
              {board.mostUrgentRun.pointName} → {board.mostUrgentRun.shelterName}
            </div>
            <div className="urgent-detail">
              Can deliver <strong>{board.mostUrgentRun.matchBlankets} blankets</strong> &amp;{' '}
              <strong>{board.mostUrgentRun.matchJackets} jackets</strong> right now · Score{' '}
              <strong>{board.mostUrgentRun.score}</strong> ({board.mostUrgentRun.reason})
            </div>
          </div>
          <button
            type="button"
            className="btn-urgent"
            onClick={() => handlePrefillUrgentRun(board.mostUrgentRun)}
          >
            Pre-fill This Run
          </button>
        </section>
      )}

      <div className="main-grid">
        <div className="stack">
          <section className="section-card">
            <h2 className="section-title">Collection Points (Ready for Pickup)</h2>
            <p className="section-sub">Live donated inventory available right now.</p>
            <div className="item-list">
              {board.points.length === 0 ? (
                <div className="empty-state">No collection points in this area yet.</div>
              ) : (
                board.points.map((point) => {
                  const hasStock = point.blanketsAvailable > 0 || point.jacketsAvailable > 0;
                  return (
                    <div
                      key={point.pointId}
                      className={`entity-card ${
                        selectedPointId === point.pointId ? 'selected' : ''
                      }`}
                    >
                      <div className="entity-top">
                        <div className="entity-name">{point.name}</div>
                        <span className="area-tag">{point.areaName}</span>
                      </div>
                      <div className="hint-text">{point.addressHint}</div>
                      <div className="counts-row">
                        <div className="counters">
                          <span className="count-chip">
                            {point.blanketsAvailable} blankets
                          </span>
                          <span className="count-chip">
                            {point.jacketsAvailable} jackets
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn-small"
                          disabled={!hasStock}
                          onClick={() => handleSelectPoint(point)}
                        >
                          {hasStock ? 'Claim from here' : 'Empty'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          <section className="section-card">
            <h2 className="section-title">Nearby Shelters (Requests)</h2>
            <p className="section-sub">
              Remaining winter items requested by shelters in your area.
            </p>
            <div className="item-list">
              {board.shelters.length === 0 ? (
                <div className="empty-state">No shelters in this area yet.</div>
              ) : (
                board.shelters.map((shelter) => {
                  const stillNeeds =
                    shelter.blanketsNeeded > 0 || shelter.jacketsNeeded > 0;
                  const canMatch = availablePoints.some(
                    (p) => p.areaName === shelter.areaName
                  );
                  const deliveredTotal =
                    (shelter.blanketsDelivered || 0) + (shelter.jacketsDelivered || 0);
                  const neededTotal =
                    (shelter.blanketsNeeded || 0) + (shelter.jacketsNeeded || 0);
                  const goalTotal = deliveredTotal + neededTotal;
                  const pct = goalTotal > 0 ? Math.round((deliveredTotal / goalTotal) * 100) : 100;
                  return (
                    <div
                      key={shelter.shelterId}
                      className={`entity-card ${
                        selectedShelterId === shelter.shelterId ? 'selected' : ''
                      }`}
                    >
                      <div className="entity-top">
                        <div className="entity-name">{shelter.name}</div>
                        <span className="area-tag">{shelter.areaName}</span>
                      </div>
                      <div className="shelter-badges">
                        {shelter.urgency && (
                          <span className={`urgency-tag urgency-${shelter.urgency}`}>
                            {shelter.urgency} Urgency
                          </span>
                        )}
                        {shelter.unverified && (
                          <span className="unverified-pill">
                            ⚠ Unverified, last confirmed{' '}
                            {formatHoursAgo(shelter.lastConfirmedAt || shelter.updatedAt, nowMs)}{' '}
                            hours ago
                          </span>
                        )}
                      </div>
                      {shelter.unverified && (
                        <div className="hint-text unverified-note">
                          Paused for Most Urgent Run and new claims until an organiser reconfirms
                          this need. Pickups already in progress are unaffected.
                        </div>
                      )}
                      <div className="hint-text">{shelter.notes}</div>
                      <div className="progress-wrap" title={`${pct}% fulfilled`}>
                        <div className="progress-track">
                          <div className="progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="progress-label">
                          {deliveredTotal} delivered · {pct}% of winter goal
                        </span>
                      </div>
                      <div className="counts-row">
                        <div className="counters">
                          <span className="count-chip need">
                            Needs {shelter.blanketsNeeded} blankets
                          </span>
                          <span className="count-chip need">
                            Needs {shelter.jacketsNeeded} jackets
                          </span>
                        </div>
                        <div className="card-btn-row">
                          <a
                            className="btn-whatsapp"
                            href={buildShelterShareUrl(
                              shelter,
                              typeof window !== 'undefined' ? window.location.origin : ''
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Share on WhatsApp
                          </a>
                          <button
                            type="button"
                            className="btn-small"
                            disabled={shelter.unverified || !stillNeeds || !canMatch}
                            onClick={() => handleSelectShelter(shelter)}
                          >
                            {shelter.unverified
                              ? 'Needs reconfirmation'
                              : !stillNeeds
                                ? 'Fulfilled'
                                : !canMatch
                                  ? 'No stock in area'
                                  : 'Deliver here'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

        <div className="stack claim-panel">
          <section className="section-card">
            <h2 className="section-title">Claim a Pickup Run</h2>
            <p className="section-sub">
              Collection point and shelter are matched automatically by area.
            </p>

            <form onSubmit={handleClaimSubmit}>
              <div className="form-group">
                <label htmlFor="volunteer-name">Your Name</label>
                <input
                  id="volunteer-name"
                  type="text"
                  maxLength={40}
                  placeholder="e.g. Maya Rao"
                  value={volunteerName}
                  onChange={(e) => setVolunteerName(e.target.value)}
                  required
                />
                <div className="field-hint">
                  Only your initials (e.g. M.R.) appear on the public board.
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="point-select">Collection Point</label>
                <select
                  id="point-select"
                  value={selectedPointId}
                  onChange={(e) => setSelectedPointId(e.target.value)}
                  disabled={availablePoints.length === 0}
                >
                  {availablePoints.length === 0 ? (
                    <option value="">No stock available in this view</option>
                  ) : (
                    availablePoints.map((p) => (
                      <option key={p.pointId} value={p.pointId}>
                        {p.name} ({p.areaName}) — {p.blanketsAvailable}B / {p.jacketsAvailable}J
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="shelter-select">Matching Shelter (Same Area)</label>
                <select
                  id="shelter-select"
                  value={selectedShelterId}
                  onChange={(e) => setSelectedShelterId(e.target.value)}
                  disabled={matchingShelters.length === 0}
                >
                  {matchingShelters.length === 0 ? (
                    <option value="">No open shelter request in this area</option>
                  ) : (
                    matchingShelters.map((s) => (
                      <option key={s.shelterId} value={s.shelterId}>
                        {s.name} ({s.areaName}) — needs {s.blanketsNeeded}B / {s.jacketsNeeded}J
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="stepper-grid">
                <div className="stepper-box">
                  <label htmlFor="blankets-input">Blankets</label>
                  <div className="stepper-limit">Max available/needed: {maxBlankets}</div>
                  <div className="stepper-controls">
                    <button
                      type="button"
                      onClick={() => setBlankets((n) => Math.max(0, n - 1))}
                      disabled={blankets <= 0}
                    >
                      -
                    </button>
                    <input
                      id="blankets-input"
                      type="number"
                      min={0}
                      max={maxBlankets}
                      step={1}
                      value={blankets}
                      onChange={(e) => {
                        const val = parseInt(e.target.value || '0', 10);
                        setBlankets(
                          Number.isNaN(val) ? 0 : Math.max(0, Math.min(val, maxBlankets))
                        );
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setBlankets((n) => Math.min(maxBlankets, n + 1))}
                      disabled={blankets >= maxBlankets}
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="stepper-box">
                  <label htmlFor="jackets-input">Jackets</label>
                  <div className="stepper-limit">Max available/needed: {maxJackets}</div>
                  <div className="stepper-controls">
                    <button
                      type="button"
                      onClick={() => setJackets((n) => Math.max(0, n - 1))}
                      disabled={jackets <= 0}
                    >
                      -
                    </button>
                    <input
                      id="jackets-input"
                      type="number"
                      min={0}
                      max={maxJackets}
                      step={1}
                      value={jackets}
                      onChange={(e) => {
                        const val = parseInt(e.target.value || '0', 10);
                        setJackets(
                          Number.isNaN(val) ? 0 : Math.max(0, Math.min(val, maxJackets))
                        );
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setJackets((n) => Math.min(maxJackets, n + 1))}
                      disabled={jackets >= maxJackets}
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="btn-primary"
                disabled={
                  submitting ||
                  !selectedPoint ||
                  !selectedShelter ||
                  blankets + jackets === 0
                }
              >
                {submitting ? 'Locking Items...' : 'Claim Pickup & Get Code'}
              </button>
            </form>
          </section>

          <section className="section-card">
            <h2 className="section-title">Volunteer Pickups</h2>
            <p className="section-sub">
              Private claim codes are never shown on the public board.
            </p>

            <div className="tabs">
              <button
                type="button"
                className={`pill ${pickupTab === 'mine' ? 'active' : ''}`}
                onClick={() => setPickupTab('mine')}
              >
                My Pickups ({myClaims.length})
              </button>
              <button
                type="button"
                className={`pill ${pickupTab === 'all' ? 'active' : ''}`}
                onClick={() => setPickupTab('all')}
              >
                All Runs ({board.claims.length})
              </button>
            </div>

            <div className="item-list">
              {visibleClaims.length === 0 ? (
                <div className="empty-state">
                  {pickupTab === 'mine'
                    ? 'You have no pickups claimed on this device yet.'
                    : 'No volunteer runs yet — claim the first pickup above!'}
                </div>
              ) : (
                visibleClaims.map((claim) => {
                  const savedEntry = savedCodes[claim.claimId];
                  return (
                    <PickupCard
                      key={claim.claimId}
                      claim={claim}
                      savedCode={savedEntry?.code || ''}
                      savedVolunteerName={
                        pickupTab === 'mine' ? savedEntry?.volunteerName || '' : ''
                      }
                      busyId={busyClaimId}
                    onCollect={(id, code) =>
                      runTransition(
                        id,
                        code,
                        collectClaim,
                        'Items marked as collected from the depot!'
                      )
                    }
                    onDeliver={(id, code, photoUploaded) =>
                      runTransition(
                        id,
                        code,
                        (cid, ccode) => deliverClaim(cid, ccode, photoUploaded),
                        'Delivery confirmed — warmth totals updated!'
                      )
                    }
                    onCancel={(id, code) =>
                      runTransition(
                        id,
                        code,
                        cancelClaim,
                        'Claim cancelled — items returned to available stock.'
                      )
                    }
                  />
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
